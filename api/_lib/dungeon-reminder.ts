// Pengingat buka Gua Kegelapan (2026-12-04, perintah pemilik).
//
// Dikirim 5 jam sebelum jendela buka (Sabtu 00:00 WITA) ke SEMUA
// pemain Telegram, masing-masing dalam bahasanya (player.language).
// Cron Vercel: "0 11 * * 5" (Jumat 11:00 UTC = Jumat 19:00 WITA).
//
// Anti double-kirim: satu baris per jendela di dungeon_reminders
// (migrasi 0021) — klaim atomik INSERT ... ON CONFLICT DO NOTHING
// + RETURNING. Bila cron jalan dua kali / retry, jalan kedua
// melihat klaim sudah ada dan tidak mengirim apa-apa. Bila
// pengiriman gagal total (throw), klaim dihapus lagi supaya cron
// berikutnya bisa mencoba ulang. Satu pemain yang pesannya gagal
// (mis. memblokir bot) dihitung failed dan tidak menghentikan
// yang lain — sama seperti pengingat tidak aktif.
//
// Logika seleksi + pengiriman tinggal di sini supaya endpoint cron
// (/api/cron/dungeon-reminder.ts, dipanggil Vercel Cron 1×/minggu)
// tetap tipis (hanya auth CRON_SECRET + panggil runDungeonReminder)
// dan supaya logikanya bisa dites langsung tanpa HTTP.

import { eq, isNotNull } from "drizzle-orm";
import * as schema from "../../deploy/neon/schema.pg.js";
import { type Db } from "./store.js";
import { dungeonWeekStart } from "./game.js";
import { normalizeLang, serverStrings, type Lang } from "./i18n.js";
import { sendTelegramMessage } from "./stars.js";

/** Jendela kirim yang diterima di sekitar 5 jam sebelum buka
 *  (toleransi cron Vercel yang telat/lebih awal beberapa menit). */
export const REMINDER_MIN_MS = 4 * 60 * 60 * 1000;
/** Batas atas jendela kirim (6 jam sebelum buka). */
export const REMINDER_MAX_MS = 6 * 60 * 60 * 1000;

/** Sabtu 00:00 WITA pembuka jendela BERIKUTNYA setelah `nowMs`.
 *  dungeonWeekStart mengembalikan Sabtu 00:00 WITA TERAKHIR
 *  pada/sebelum now — tambah 7 hari untuk Sabtu berikutnya. */
export function nextDungeonWindowStart(nowMs: number): Date {
  return new Date(dungeonWeekStart(nowMs).getTime() + 7 * 24 * 60 * 60 * 1000);
}

/** Teks pengingat dalam bahasa pemain (default "id"). TANPA tautan
 *  di teks — link hanya ada di tombol "Mainkan" di bawah pesan
 *  (tombol itu mengikuti bahasa penerima). */
export function dungeonReminderText(lang: Lang = "id"): string {
  return serverStrings(lang).dungeonReminderText();
}

export type ReminderRecipient = {
  id: number;
  telegramId: number;
  language: Lang;
};

/** Semua pemain dengan telegram_id (pemain web lama tanpa Telegram
 *  dilewati — tidak ada chat untuk dikirimi). Satu query saja. */
export async function selectReminderRecipients(
  db: Db,
): Promise<ReminderRecipient[]> {
  const players = await db
    .select({
      id: schema.player.id,
      telegramId: schema.player.telegramId,
      language: schema.player.language,
    })
    .from(schema.player)
    .where(isNotNull(schema.player.telegramId));
  const out: ReminderRecipient[] = [];
  for (const p of players) {
    if (p.telegramId === null) continue;
    out.push({
      id: p.id,
      telegramId: p.telegramId,
      language: normalizeLang(p.language),
    });
  }
  return out;
}

/** Mengirim pengingat ke semua pemain bila jendela buka 4–6 jam
 *  lagi. `send` bisa di-stub di tes; default-nya
 *  sendTelegramMessage (Bot API). `sent` = pesan terkirim;
 *  `failed` = pesan gagal (pemain itu tidak dihitung terkirim).
 *  `alreadySent` = jendela ini sudah pernah dikirimi (klaim ada);
 *  `notTime` = sekarang bukan 4–6 jam sebelum buka. */
export async function runDungeonReminder(
  db: Db,
  opts: {
    now?: Date;
    send?: (chatId: number, text: string, lang?: Lang) => Promise<boolean>;
  } = {},
): Promise<{
  sent: number;
  failed: number;
  alreadySent: boolean;
  notTime: boolean;
  windowStart: string;
}> {
  const now = opts.now ?? new Date();
  const start = nextDungeonWindowStart(now.getTime());
  const diff = start.getTime() - now.getTime();
  if (diff < REMINDER_MIN_MS || diff > REMINDER_MAX_MS) {
    return {
      sent: 0,
      failed: 0,
      alreadySent: false,
      notTime: true,
      windowStart: start.toISOString(),
    };
  }
  // Klaim atomik: satu baris per jendela. RETURNING kosong =
  // jendela ini sudah diklaim (sudah dikirim / sedang dikirim).
  const claimed = await db
    .insert(schema.dungeonReminders)
    .values({ windowStart: start })
    .onConflictDoNothing()
    .returning({ windowStart: schema.dungeonReminders.windowStart });
  if (claimed.length === 0) {
    return {
      sent: 0,
      failed: 0,
      alreadySent: true,
      notTime: false,
      windowStart: start.toISOString(),
    };
  }
  const send =
    opts.send ??
    ((chatId: number, text: string, lang?: Lang) =>
      sendTelegramMessage({ chatId, text, parseMode: "HTML", lang }));
  try {
    const recipients = await selectReminderRecipients(db);
    let sent = 0;
    let failed = 0;
    for (const r of recipients) {
      let ok = false;
      try {
        ok = await send(r.telegramId, dungeonReminderText(r.language), r.language);
      } catch {
        ok = false;
      }
      if (ok) sent++;
      else failed++;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return {
      sent,
      failed,
      alreadySent: false,
      notTime: false,
      windowStart: start.toISOString(),
    };
  } catch (e) {
    // Gagal total (bukan per-pemain): lepas klaim supaya cron
    // berikutnya bisa mencoba ulang jendela yang sama.
    await db
      .delete(schema.dungeonReminders)
      .where(eq(schema.dungeonReminders.windowStart, start));
    throw e;
  }
}
