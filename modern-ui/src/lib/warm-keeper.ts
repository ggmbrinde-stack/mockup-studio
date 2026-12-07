/* Keeps Warm Chrome running without the user: the panel restarts it after a sign-in, a crash or
   an idle exit (once the user is back), with bounded retries so a broken Chrome never loops.
   Pure rules, tested by tools/test-vectorization.cjs. */
export const KEEP_WARM_IDLE_MS = 60 * 60 * 1000;       // the daemon's own idle exit: a user away this long gets no restart until they come back
export const RESTART_BACKOFF_MS = [15000, 60000, 180000]; // wait after the 1st, 2nd, 3rd failed start
export const MAX_START_ATTEMPTS = 4;                    // then give up until the panel reopens or Warm Chrome is switched on again

export type Keeper = { attempts: number; nextAt: number; gaveUp: boolean };

export function newKeeper(): Keeper {
  return { attempts: 0, nextAt: 0, gaveUp: false };
}

/* The keeper's view of VB.daemonStatus(): a stale record without codeUpdated is a daemon that died
   without its shutdown (no heartbeat for 3 min), so it counts as stopped. ctl start checks its
   process identity before it starts a new one; nothing is killed and no record is deleted here. */
export function keeperState(status: any): string {
  const st = String((status && status.state) || "");
  return st === "stale" && !(status && status.codeUpdated) ? "stopped" : st;
}

/* Should the panel start Warm Chrome now? Only when it is stopped (see keeperState; starting,
   stopping and stale-after-an-update settle on their own or through a batch), nothing is running
   (a batch, a one-shot run or a sign-in may hold the profile), the user was active within the idle
   window, and the backoff allows it. */
export function keeperShouldStart(k: Keeper, daemonState: string, now: number, lastActivityAt: number, busy = false): boolean {
  if (busy || k.gaveUp || daemonState !== "stopped") return false;
  if (now - lastActivityAt >= KEEP_WARM_IDLE_MS) return false;
  return now >= k.nextAt;
}

/* After a start request. "later": the host refused for now (a sign-in holds the profile), not a
   failure. Every other request counts as an attempt until Warm Chrome is seen running. */
export function keeperStarted(k: Keeper, result: "started" | "failed" | "later", now: number): Keeper {
  if (result === "later") { k.nextAt = now + RESTART_BACKOFF_MS[0]; return k; }
  k.attempts++;
  if (k.attempts >= MAX_START_ATTEMPTS && result === "failed") k.gaveUp = true;
  k.nextAt = now + RESTART_BACKOFF_MS[Math.min(k.attempts, RESTART_BACKOFF_MS.length) - 1];
  return k;
}

/* Seen running: the next stop gets a fresh set of attempts. A stop seen after MAX_START_ATTEMPTS
   starts that never came up also gives up. */
export function keeperSaw(k: Keeper, daemonState: string): Keeper {
  if (daemonState === "running" || daemonState === "ready") { k.attempts = 0; k.nextAt = 0; k.gaveUp = false; }
  else if (daemonState === "stopped" && k.attempts >= MAX_START_ATTEMPTS) k.gaveUp = true;
  return k;
}
