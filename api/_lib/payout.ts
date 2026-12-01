// STUB SEMENTARA — HANYA UNTUK BISECT DI PREVIEW (2026-12-01).
// /api/game crash (FUNCTION_INVOCATION_FAILED) di production + preview
// sejak push auto-payout; lazy import @ton/ton TIDAK memperbaikinya.
// Stub ini mematikan SELURUH isi payout.ts (tanpa import @ton/* sama
// sekali) untuk membuktikan apakah crash-nya dari modul ini atau dari
// tempat lain. JANGAN DI-PUSH KE MAIN. File asli: ~/workspace/payout-backup/payout-lazy.ts

export class PayoutNotVerifiedError extends Error {}

export function isAutoPayoutEnabled(): boolean {
  return false;
}

export function shortPayoutError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface PayoutTransport {
  sendUsdt(
    toAddress: string,
    amountUsdt: number,
  ): Promise<{ msgHash: string }>;
  verifyUsdt(
    msgHash: string,
    toAddress: string,
    amountUsdt: number,
    sinceSec?: number,
  ): Promise<{ ok: boolean; txHash?: string }>;
}

export function getPayoutTransport(): PayoutTransport {
  throw new Error("payout stub: disabled");
}

export async function executePayout(): Promise<{ txHash: string }> {
  throw new Error("payout stub: disabled");
}

// Stub untuk pemakaian tes/internal — tidak dipakai game.ts.
export const USDT_JETTON_MASTER = "stub" as unknown as import("@ton/core").Address;
export function setPayoutTransportForTests(): void {}
export function resetPayoutTransportForTests(): void {}
export function setPayoutFetchForTests(): void {}
export function resetPayoutFetchForTests(): void {}
export async function loadPayoutWallet(): Promise<never> {
  throw new Error("payout stub: disabled");
}
export function buildUsdtTransferBody(): never {
  throw new Error("payout stub: disabled");
}
export async function verifyUsdtReal(): Promise<{ ok: boolean }> {
  return { ok: false };
}
