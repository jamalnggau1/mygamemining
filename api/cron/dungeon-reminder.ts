// Cron mingguan: pengingat buka Gua Kegelapan (2026-12-04).
//
// GET /api/cron/dungeon-reminder — dipanggil Vercel Cron 1×/minggu
// (vercel.json crons, "0 11 * * 5" = Jumat 11:00 UTC = Jumat 19:00
// WITA, 5 jam sebelum jendela Sabtu 00:00 WITA buka). Auth: header
// Authorization: Bearer CRON_SECRET (env var di Vercel; 401 bila
// hilang/salah — tanpa ini siapa pun bisa memicu pengiriman pesan
// massal). Logika seleksi + pengiriman ada di
// api/_lib/dungeon-reminder.ts; endpoint ini hanya memeriksa auth
// lalu memanggilnya.
//
// ?dry=1 (dengan auth yang valid) hanya menghitung jendela +
// penerima tanpa mengirim — untuk memeriksa logika di preview
// tanpa spam pemain.
//
// Setup pemilik (sebelum push): jalankan
// deploy/neon/migration-0021-dungeon-reminder.sql di Neon, lalu
// pastikan CRON_SECRET sudah di-set di Vercel Production (satu
// string rahasia apa saja; sama dengan yang dipakai pengingat
// tidak aktif) dan redeploy. Setelah deploy, periksa dashboard
// Vercel → Cron Jobs bahwa cron-nya terdaftar.

import { getDb } from "../_lib/store.js";
import {
  runDungeonReminder,
  selectReminderRecipients,
  nextDungeonWindowStart,
} from "../_lib/dungeon-reminder.js";

type Req = {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
};
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
};

export default async function handler(req: Req, res: Res): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  if (req.method && req.method !== "GET") {
    res.status(405).json({ ok: false, error: "method not allowed" });
    return;
  }
  const secret = process.env.CRON_SECRET;
  const auth = req.headers?.authorization;
  const value = Array.isArray(auth) ? auth[0] : auth;
  if (
    !secret ||
    typeof value !== "string" ||
    value !== `Bearer ${secret}`
  ) {
    res.status(401).json({ ok: false, error: "unauthorized" });
    return;
  }
  try {
    const db = getDb();
    const dry = req.query?.dry;
    if (dry === "1" || (Array.isArray(dry) && dry.includes("1"))) {
      const now = new Date();
      const start = nextDungeonWindowStart(now.getTime());
      const recipients = await selectReminderRecipients(db);
      res.status(200).json({
        ok: true,
        dry: true,
        windowStart: start.toISOString(),
        hoursUntil: (start.getTime() - now.getTime()) / 3_600_000,
        recipients: recipients.length,
      });
      return;
    }
    const result = await runDungeonReminder(db);
    res.status(200).json({ ok: true, ...result });
  } catch {
    res.status(500).json({ ok: false, error: "internal error" });
  }
}
