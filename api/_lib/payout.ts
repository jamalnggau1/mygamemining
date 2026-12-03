// Pembayaran WD OTOMATIS (2026-12-01, owner): server mengirim USDT
// (Jetton TON) dari dompet payout khusus ke alamat pemain saat admin
// menekan "Setujui" di Kendali — admin tidak lagi membuka dompet
// sendiri, menyalin hash, dan menandai dibayar manual.
//
// KEAMANAN — BACA SEBELUM MENYENTUH FILE INI:
// - Seed/mnemonic dompet payout TIDAK PERNAH ada di kode, di git, di
//   chat, atau di tes sebagai nilai asli. Satu-satunya sumber: env var
//   PAYOUT_WALLET_MNEMONIC (Vercel Production). Owner yang menambahkannya
//   sendiri di dashboard Vercel.
// - Env var tidak ada → fitur NONAKTIF dan approve berperilaku persis
//   seperti alur manual lama (fail-closed, lihat isAutoPayoutEnabled).
// - Dompet payout adalah dompet TERPISAH dari dompet utama owner —
//   isinya hanya float payout (USDT + sedikit TON untuk gas, ±0,015 TON
//   terpakai per kirim; 0,1 TON ditempel ke pesan, kelebihannya kembali).
// - Kirim bersifat idempotent di sisi game (lihat updateWithdrawal di
//   api/_lib/game.ts): klaim atomik pending→approved + payout_status
//   'sending' SEBELUM mengirim; kirim ulang hanya dari 'idle'/'failed',
//   atau verifikasi-ulang dari 'sending' yang sudah punya msg hash.
// - Verifikasi SELALU server-side terhadap data on-chain (TonAPI jetton
//   history: penerima + jumlah + hanya event SETELAH pengiriman);
//   hash dari pengirim hanya dipakai sebagai petunjuk, bukan bukti.

import {
  Address,
  beginCell,
  external,
  storeMessage,
  toNano,
  type Cell,
} from "@ton/core";
import { toRawAddress } from "./ton.js";

/** Library TON (@ton/ton + @ton/crypto) dimuat MALAS (dynamic import),
 *  bukan static import — pelajaran 2026-12-01: static import di file
 *  ini membuat fungsi /api/game di Vercel crash saat cold start
 *  (FUNCTION_INVOCATION_FAILED di SEMUA request, bahkan GET — game mati
 *  total; crash ter-reproduksi di preview deployment). Dengan dynamic
 *  import, modul game tetap termuat walau library TON bermasalah di
 *  environment itu; kegagalan baru muncul saat approve/retry
 *  benar-benar mengirim, ditangkap sebagai error biasa, dan WD tetap
 *  bisa dibayar manual. @ton/core tetap static import: sudah terbukti
 *  jalan di Vercel berbulan-bulan lewat api/_lib/ton.ts. */
type TonLibs = {
  TonClient: typeof import("@ton/ton").TonClient;
  WalletContractV4: typeof import("@ton/ton").WalletContractV4;
  internal: typeof import("@ton/ton").internal;
  JettonMaster: typeof import("@ton/ton").JettonMaster;
  mnemonicValidate: typeof import("@ton/crypto").mnemonicValidate;
  mnemonicToWalletKey: typeof import("@ton/crypto").mnemonicToWalletKey;
};
let tonLibs: Promise<TonLibs> | null = null;
async function loadTonLibs(): Promise<TonLibs> {
  if (!tonLibs) {
    tonLibs = (async (): Promise<TonLibs> => {
      try {
        const ton = await import("@ton/ton");
        const crypto = await import("@ton/crypto");
        return {
          TonClient: ton.TonClient,
          WalletContractV4: ton.WalletContractV4,
          internal: ton.internal,
          JettonMaster: ton.JettonMaster,
          mnemonicValidate: crypto.mnemonicValidate,
          mnemonicToWalletKey: crypto.mnemonicToWalletKey,
        };
      } catch {
        throw new Error("Library TON tidak bisa dimuat di server");
      }
    })();
    // Bila gagal, jangan cache kegagalan — percobaan berikut boleh coba lagi.
    tonLibs.catch(() => {
      tonLibs = null;
    });
  }
  return tonLibs;
}

/** Bentuk KeyPair dari @ton/crypto (publicKey/secretKey Buffer) —
 *  ditulis struktural supaya file ini tidak perlu import type dari
 *  @ton/crypto sama sekali. */
type PayoutKeyPair = { publicKey: Buffer; secretKey: Buffer };

/** Master contract USDT (Jetton) di TON mainnet — alamat PUBLIK. */
export const USDT_JETTON_MASTER = Address.parse(
  "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs",
);

/** 1 USDT = 1.000.000 unit (desimal 6). */
const USDT_BASE_UNITS = 1_000_000;

/** TON yang ditempel ke pesan transfer Jetton (kelebihan kembali ke
 *  dompet payout sebagai response; yang benar-benar terpakai ±0,015 TON). */
const ATTACHED_TON = toNano("0.1");
/** TON yang diteruskan ke jetton wallet penerima (untuk memproses
 *  transfer masuk + notifikasi). */
const FORWARD_TON = toNano("0.01");

const TONAPI_BASE = "https://tonapi.io";

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Transport pengiriman — satu-satunya titik yang menyentuh chain.
 *  Di-inject di tes supaya TIDAK PERNAH ada request ke chain asli. */
export interface PayoutTransport {
  sendUsdt(
    toAddress: string,
    amountUsdt: number,
    comment?: string,
  ): Promise<{ msgHash: string }>;
  verifyUsdt(
    msgHash: string,
    toAddress: string,
    amountUsdt: number,
    sinceSec?: number,
  ): Promise<{ ok: boolean; txHash?: string }>;
}

let payoutTransport: PayoutTransport | null = null;

/** Test seam: ganti transport (ikuti pola setTonFetchForTests di
 *  api/_lib/ton.ts). */
export function setPayoutTransportForTests(
  t: PayoutTransport | null,
): void {
  payoutTransport = t;
}
export function resetPayoutTransportForTests(): void {
  payoutTransport = null;
}

/** Test seam untuk fetch TonAPI saat verifikasi (dipakai bila transport
 *  asli diuji dengan fetch stub). */
let payoutFetch: typeof fetch = globalThis.fetch;
export function setPayoutFetchForTests(f: typeof fetch): void {
  payoutFetch = f;
}
export function resetPayoutFetchForTests(): void {
  payoutFetch = globalThis.fetch;
}

/** Auto-payout aktif hanya bila seed dompet payout tersedia. */
export function isAutoPayoutEnabled(): boolean {
  return Boolean(process.env.PAYOUT_WALLET_MNEMONIC?.trim());
}

/** Memuat dompet payout dari mnemonic env. Seed TIDAK PERNAH ditulis
 *  ke log/error — pesan error hanya menyebut seed "tidak valid". */
export async function loadPayoutWallet(): Promise<{
  address: Address;
  keyPair: PayoutKeyPair;
}> {
  const mnemonic = process.env.PAYOUT_WALLET_MNEMONIC?.trim();
  if (!mnemonic) throw new Error("PAYOUT_WALLET_MNEMONIC belum di-set");
  const words = mnemonic.split(/\s+/);
  const libs = await loadTonLibs();
  // Validasi eksplisit: mnemonicToWalletKey TIDAK memeriksa checksum —
  // tanpa ini, seed yang salah ketik akan diam-diam menurunkan dompet
  // lain (uang bisa terkirim dari alamat yang salah).
  let valid = false;
  try {
    valid = await libs.mnemonicValidate(words);
  } catch {
    valid = false;
  }
  if (!valid) throw new Error("Seed dompet payout tidak valid");
  let keyPair: PayoutKeyPair;
  try {
    keyPair = await libs.mnemonicToWalletKey(words);
  } catch {
    throw new Error("Seed dompet payout tidak valid");
  }
  const contract = libs.WalletContractV4.create({
    publicKey: keyPair.publicKey,
    workchain: 0,
  });
  return { address: contract.address, keyPair };
}

/** Alamat jetton wallet USDT + saldo USDT dompet payout, dibaca lewat
 *  TonAPI — BUKAN lewat panggilan get-method toncenter.
 *
 *  Latar (2026-12-01, WD pertama owner gagal live): `getWalletAddress`
 *  on-chain via toncenter publik (tanpa API key) gagal dengan
 *  "Tidak bisa membaca jetton wallet payout" — toncenter publik
 *  dibatasi 1 req/detik/IP dan IP egress Vercel dipakai bersama,
 *  jadi panggilan kedua (setelah getSeqno) kena 429. TonAPI sudah
 *  dipakai verifikasi (tanpa key) dan mengembalikan alamat + saldo
 *  dalam SATU panggilan REST — sekaligus memberi cek saldo sebelum
 *  kirim, supaya transfer yang pasti gagal (saldo kurang) tidak
 *  dikirim sama sekali.
 *
 *  Akun yang belum pernah menerima USDT → TonAPI 404 → error yang
 *  jelas (dompet payout perlu diisi USDT dulu), bukan error baca. */
export async function getPayoutJettonWallet(
  payoutAddress: Address,
  fetchImpl?: typeof fetch,
): Promise<{ walletAddress: Address; balanceUsdt: number }> {
  const f = fetchImpl ?? payoutFetch;
  let res: Response;
  try {
    res = await f(
      `${TONAPI_BASE}/v2/accounts/${payoutAddress.toString()}/jettons/${USDT_JETTON_MASTER.toString()}`,
      { headers: { Accept: "application/json" } },
    );
  } catch {
    throw new Error(
      "Tidak bisa menghubungi TonAPI untuk membaca dompet payout",
    );
  }
  if (res.status === 404) {
    throw new Error(
      "Dompet payout belum punya USDT — kirim USDT ke alamat dompet payout dulu",
    );
  }
  if (!res.ok) {
    throw new Error("Tidak bisa membaca dompet payout (TonAPI)");
  }
  let data: {
    balance?: string;
    wallet_address?: { address?: string } | null;
  };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    throw new Error("Tidak bisa membaca dompet payout (TonAPI)");
  }
  const walletRaw = data.wallet_address?.address;
  if (!walletRaw) {
    throw new Error(
      "Dompet payout belum punya USDT — kirim USDT ke alamat dompet payout dulu",
    );
  }
  let walletAddress: Address;
  try {
    walletAddress = Address.parse(walletRaw);
  } catch {
    throw new Error("Tidak bisa membaca dompet payout (TonAPI)");
  }
  let balanceUsdt = 0;
  try {
    balanceUsdt = Number(BigInt(data.balance ?? "0")) / USDT_BASE_UNITS;
  } catch {
    balanceUsdt = 0;
  }
  return { walletAddress, balanceUsdt };
}

/** Seqno dompet payout lewat TonAPI (`GET /v2/wallet/{addr}/seqno`).
 *  Toncenter publik (yang dipakai sebelumnya) dibatasi 1 req/detik/IP
 *  dan IP egress Vercel dipakai bersama — getSeqno di sana kena 429
 *  (WD owner 2026-12-01). TonAPI jauh lebih longgar; dicoba hingga
 *  3× bila gagal sesaat. */
export async function getWalletSeqnoViaTonApi(
  payoutAddress: Address,
  fetchImpl?: typeof fetch,
): Promise<number> {
  const f = fetchImpl ?? payoutFetch;
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(1000);
    let res: Response;
    try {
      res = await f(
        `${TONAPI_BASE}/v2/wallet/${payoutAddress.toString()}/seqno`,
        { headers: { Accept: "application/json" } },
      );
    } catch (e) {
      lastError = shortPayoutError(e);
      continue;
    }
    if (!res.ok) {
      lastError = `HTTP ${res.status}`;
      continue;
    }
    try {
      const data = (await res.json()) as { seqno?: number };
      if (typeof data.seqno !== "number") {
        lastError = "jawaban TonAPI tanpa seqno";
        continue;
      }
      return data.seqno;
    } catch {
      lastError = "jawaban TonAPI tidak bisa dibaca";
      continue;
    }
  }
  throw new Error(
    `Tidak bisa membaca dompet payout (jaringan TON)${lastError ? `: ${lastError}` : ""}`,
  );
}

/** Bungkus body yang sudah ditandatangani menjadi pesan eksternal
 *  LENGKAP (ext_in_msg_info + tujuan + body) — persis yang dibuat
 *  `provider.external()` di @ton/ton sebelum mengirim.
 *
 *  Latar (2026-12-01, WD owner gagal lagi): `createTransfer` hanya
 *  mengembalikan BODY yang ditandatangani (tanda tangan + pesan),
 *  BUKAN pesan eksternal — amplopnya dibuat provider saat
 *  `wallet.send`. Perbaikan sebelumnya mengirim body mentah ke
 *  TonAPI, dan lite server menolaknya: "external message is not a
 *  (Message Any)". Helper ini membangun amplopnya secara eksplisit.
 *  `init` tidak disertakan: dompet payout sudah aktif (seqno terbaca),
 *  sama seperti logika provider (init hanya bila belum ter-deploy). */
export function buildExternalMessageCell(
  to: Address,
  body: Cell,
): Cell {
  const ext = external({ to, body });
  return beginCell().store(storeMessage(ext)).endCell();
}

/** Kirim pesan eksternal LENGKAP (sel BOC berisi Message, dibuat
 *  `buildExternalMessageCell`) ke jaringan TON lewat TonAPI
 *  (`POST /v2/blockchain/message`) — BUKAN lewat toncenter publik.
 *
 *  Latar (2026-12-01): `wallet.send` via toncenter kena 429
 *  ("Request failed with status code 429") karena endpoint publik
 *  itu dibatasi 1 req/detik/IP dan IP egress Vercel dipakai bersama
 *  — bukan karena game mengirim terlalu banyak. TonAPI sudah dipakai
 *  untuk baca + verifikasi dan endpoint kirimnya bisa dipakai tanpa
 *  API key (teruji live: BOC tidak valid ditolak 406, bukan 401).
 *
 *  Aman diulang: pesan yang sama membawa seqno yang sama — bila
 *  kiriman pertama ternyata sudah diterima, kiriman ulang ditolak
 *  jaringan (seqno sudah terpakai), tidak pernah double-kirim.
 *  Hanya 429/5xx yang diulang (maks 3×); 4xx lain langsung gagal. */
export async function sendBocViaTonApi(
  message: Cell,
  fetchImpl?: typeof fetch,
): Promise<void> {
  const f = fetchImpl ?? payoutFetch;
  const boc = message.toBoc().toString("base64");
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(attempt === 1 ? 1000 : 2000);
    let res: Response;
    try {
      res = await f(`${TONAPI_BASE}/v2/blockchain/message`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ boc }),
      });
    } catch (e) {
      lastError = shortPayoutError(e);
      continue;
    }
    if (res.ok) return;
    const status = res.status;
    let detail = `HTTP ${status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (typeof data.error === "string" && data.error) detail = data.error;
    } catch {
      // Biarkan detail = HTTP {status}.
    }
    lastError = detail;
    if (status !== 429 && (status < 500 || status >= 600)) break;
  }
  throw new Error(`TonAPI menolak pengiriman: ${lastError}`);
}

/** Catatan transfer yang ditempel di setiap WD otomatis — tampil di
 *  Tonviewer sebagai memo di bawah transaksi, seperti
 *  "@pixlandsbot withdraw #51801" (owner 2026-12-03). Nomornya sama
 *  dengan nomor #N di pengumuman channel (dihitung pemanggil sebelum
 *  kirim: jumlah WD terbayar + 1). */
export function buildWdTransferComment(wdNumber: number): string {
  return `@astra_mining_bot withdraw #${wdNumber}`;
}

/** Body pesan transfer Jetton standar (op 0xf8a7ea5): query_id, jumlah,
 *  penerima, response_destination (kelebihan TON kembali ke dompet
 *  payout), tanpa custom payload, forward TON 0,01 (sudah dikirim ke
 *  penerima di setiap WD sejak awal — komentar ini TIDAK menambah
 *  biaya), plus forward payload opsional: bila `comment` diisi, payload
 *  berisi sel komentar teks standar TON (op 0 + string) sehingga
 *  Tonviewer menampilkannya sebagai memo transaksi. */
export function buildUsdtTransferBody(args: {
  queryId: bigint;
  amountUsdt: number;
  to: Address;
  responseDestination: Address;
  comment?: string;
}): Cell {
  const builder = beginCell()
    .storeUint(0xf8a7ea5, 32)
    .storeUint(args.queryId, 64)
    .storeCoins(BigInt(Math.round(args.amountUsdt * USDT_BASE_UNITS)))
    .storeAddress(args.to)
    .storeAddress(args.responseDestination)
    .storeBit(0)
    .storeCoins(FORWARD_TON);
  if (args.comment) {
    builder.storeBit(1).storeRef(
      beginCell()
        .storeUint(0, 32)
        .storeStringTail(args.comment)
        .endCell(),
    );
  } else {
    builder.storeBit(0);
  }
  return builder.endCell();
}

/** Kirim USDT asli dari dompet payout. Mengembalikan hash pesan
 *  eksternal (dipakai verifikasi + sebagai txRef sementara). */
async function sendUsdtReal(
  toAddress: string,
  amountUsdt: number,
  comment?: string,
): Promise<{ msgHash: string }> {
  const { address, keyPair } = await loadPayoutWallet();
  let to: Address;
  try {
    to = Address.parse(toAddress);
  } catch {
    throw new Error("Alamat dompet pemain tidak valid");
  }
  const { WalletContractV4, internal } = await loadTonLibs();
  // createTransfer hanya menandatangani lokal (tanpa jaringan) —
  // tidak perlu TonClient; semua baca + kirim kini lewat TonAPI.
  const wallet = WalletContractV4.create({
    publicKey: keyPair.publicKey,
    workchain: 0,
  });
  const seqno = await getWalletSeqnoViaTonApi(address);
  // Alamat + saldo jetton wallet dibaca lewat TonAPI (satu panggilan
  // REST) — panggilan get-method toncenter untuk ini gagal live
  // 2026-12-01 (rate limit toncenter publik). Saldo dicek dulu:
  // transfer yang pasti gagal karena saldo kurang tidak dikirim.
  const { walletAddress: jettonWalletAddress, balanceUsdt } =
    await getPayoutJettonWallet(address);
  if (balanceUsdt < amountUsdt) {
    throw new Error(
      `Saldo USDT dompet payout tidak cukup (${balanceUsdt} USDT, butuh ${amountUsdt} USDT)`,
    );
  }
  const queryId =
    BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
  const body = buildUsdtTransferBody({
    queryId,
    amountUsdt,
    to,
    responseDestination: address,
    comment,
  });
  const message = wallet.createTransfer({
    seqno,
    secretKey: keyPair.secretKey,
    messages: [
      internal({ to: jettonWalletAddress, value: ATTACHED_TON, body }),
    ],
  });
  // createTransfer hanya mengembalikan BODY yang ditandatangani —
  // bungkus dulu menjadi pesan eksternal lengkap (lihat
  // buildExternalMessageCell), lalu hash AMPLOPnya yang dipakai
  // sebagai msg hash (itulah hash pesan yang tampil di explorer).
  const envelope = buildExternalMessageCell(address, message);
  const msgHash = envelope.hash().toString("hex");
  try {
    await sendBocViaTonApi(envelope);
  } catch (e) {
    throw new Error(
      `Gagal mengirim ke jaringan TON: ${shortPayoutError(e)}`,
    );
  }
  return { msgHash };
}

type TonApiJettonHistory = {
  events?: Array<{
    event_id?: string;
    timestamp?: number;
    actions?: Array<{
      type?: string;
      JettonTransfer?: {
        sender?: { address?: string };
        recipient?: { address?: string };
        amount?: string;
      };
    }>;
  }>;
};

/** Verifikasi on-chain lewat TonAPI jetton history dompet payout:
 *  cari event JettonTransfer SETELAH pengiriman (sinceSec) dengan
 *  penerima + jumlah yang sama. Mencoba hingga 4× dengan jeda 2 detik
 *  (±8 detik — blok TON ~5 detik; pola yang sama dengan
 *  verifyGramTransaction di api/_lib/ton.ts). */
export async function verifyUsdtReal(
  msgHash: string,
  toAddress: string,
  amountUsdt: number,
  sinceSec?: number,
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean; txHash?: string }> {
  const { address } = await loadPayoutWallet();
  const toRaw = toRawAddress(toAddress);
  const expected = BigInt(
    Math.round(amountUsdt * USDT_BASE_UNITS),
  ).toString();
  if (!toRaw) return { ok: false };
  const f = fetchImpl ?? payoutFetch;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(2000);
    let res: Response;
    try {
      res = await f(
        `${TONAPI_BASE}/v2/accounts/${address.toString()}/jettons/${USDT_JETTON_MASTER.toString()}/history?limit=10`,
        { headers: { Accept: "application/json" } },
      );
    } catch {
      return { ok: false };
    }
    if (!res.ok) return { ok: false };
    let data: TonApiJettonHistory;
    try {
      data = (await res.json()) as TonApiJettonHistory;
    } catch {
      return { ok: false };
    }
    for (const ev of data.events ?? []) {
      // Hanya event SETELAH pengiriman — entri lama (WD sebelumnya
      // dengan jumlah + penerima yang sama) tidak boleh memverifikasi
      // kiriman baru.
      if (sinceSec !== undefined && (ev.timestamp ?? 0) < sinceSec)
        continue;
      for (const action of ev.actions ?? []) {
        const jt =
          action.type === "JettonTransfer"
            ? action.JettonTransfer
            : undefined;
        if (!jt) continue;
        const recRaw = jt.recipient?.address
          ? toRawAddress(jt.recipient.address)
          : null;
        if (recRaw === toRaw && jt.amount === expected) {
          return {
            ok: true,
            txHash:
              typeof ev.event_id === "string" ? ev.event_id : msgHash,
          };
        }
      }
    }
  }
  return { ok: false };
}

const realPayoutTransport: PayoutTransport = {
  sendUsdt: sendUsdtReal,
  verifyUsdt: (msgHash, toAddress, amountUsdt, sinceSec) =>
    verifyUsdtReal(msgHash, toAddress, amountUsdt, sinceSec),
};

export function getPayoutTransport(): PayoutTransport {
  return payoutTransport ?? realPayoutTransport;
}

/** Terkirim tapi belum terverifikasi on-chain — uang MUNGKIN sudah
 *  jalan, jadi pemanggil TIDAK BOLEH mengirim ulang buta; simpan
 *  msgHash sebagai txRef dan verifikasi-ulang nanti. */
export class PayoutNotVerifiedError extends Error {
  readonly msgHash: string;
  constructor(msgHash: string) {
    super("Transfer terkirim tapi belum terverifikasi on-chain");
    this.msgHash = msgHash;
  }
}

/** Kirim + verifikasi dalam satu langkah. Sukses → hash transaksi
 *  on-chain. Gagal kirim → throw error biasa. Terkirim tapi belum
 *  terverifikasi → throw PayoutNotVerifiedError (bawa msgHash). */
export async function executePayout(
  toAddress: string,
  amountUsdt: number,
  comment?: string,
): Promise<{ msgHash: string; txHash: string }> {
  const t = getPayoutTransport();
  const sinceSec = Math.floor(Date.now() / 1000);
  const { msgHash } = await t.sendUsdt(toAddress, amountUsdt, comment);
  const v = await t.verifyUsdt(msgHash, toAddress, amountUsdt, sinceSec);
  if (!v.ok) throw new PayoutNotVerifiedError(msgHash);
  return { msgHash, txHash: v.txHash ?? msgHash };
}

/** Pesan error pengiriman yang aman ditampilkan di Kendali: satu baris,
 *  maks 200 karakter, tanpa detail sensitif (seed tidak pernah masuk
 *  ke pesan error — lihat loadPayoutWallet). */
export function shortPayoutError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/\s+/g, " ").trim().slice(0, 200) || "Pengiriman gagal";
}
