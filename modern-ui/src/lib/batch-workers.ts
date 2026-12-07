/* Batch worker count: the batch picks it, the user never has to. Pure rules, tested by
   tools/test-vectorization.cjs. */
export const RAMP_MAX = 3;          // never more than 3 parallel uploads, whatever the setting
export const SLOW_ITEM_MS = 20000;  // an item longer than this on the site means the site is slowing us down
export const STAGGER_MS = 1500;     // at least this long between two upload starts

/* The daemon's page count: the user's setting (1-4), never above the ramp's maximum. */
export function workerCap(setting: any): number {
  const n = parseInt(String(setting), 10);
  return Math.min(RAMP_MAX, Math.max(1, Math.min(4, isFinite(n) ? n : 1)));
}

/* 1 worker for 1-4 images, 2 from 5, 3 from 8; never above the cap. */
export function rampWorkers(size: number, cap: number): { n: number; reason: "ramp" | "cap" } {
  const ramp = size >= 8 ? 3 : size >= 5 ? 2 : 1;
  return cap < ramp ? { n: Math.max(1, cap), reason: "cap" } : { n: ramp, reason: "ramp" };
}

/* A failed item whose reason says the site is busy, overloaded or stalled. */
export function isSiteBusy(reason: string): boolean {
  return /overloaded|not processing your image|^stuck:/i.test(String(reason || ""));
}

/* Milliseconds to wait before the next upload may start (0 = now). */
export function staggerWait(lastStartAt: number, now: number): number {
  return lastStartAt ? Math.max(0, lastStartAt + STAGGER_MS - now) : 0;
}
