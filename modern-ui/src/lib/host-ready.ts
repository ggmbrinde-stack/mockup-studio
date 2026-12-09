/* Wait until Illustrator answers before a batch starts. While Illustrator saves (Ctrl+S) its
   ExtendScript engine answers nothing, and a batch that exports into that froze or crashed it.
   So the batch first sends one tiny call (VB.ping) and starts when it answers "ok".

   - Answered in time: onReady at once, no status change.
   - No answer within answerMs (or an answer that is not "ok"): onBusy once, then keep waiting.
     Only one probe is ever in flight: an unanswered one is waited for, never sent again
     (evalScript calls queue up behind the save); an answer that is not "ok" is asked again
     on the next tick.
   - limitMs without "ok": onGiveUp (no batch, no export).
   - errorLimit answers in a row that are not "ok" (VB.ping missing after a partial host load gives
     EvalScript errors at once): onHostError, not "saving?". Unanswered probes never count here.
   - alive() false (Stop, or a newer run): ends quietly; a late answer is ignored.
   Decisions read Date.now(); timers only wake the check, so their order does not matter.
   Only the start of a batch is checked: a save that begins during a batch is not watched. */
export const HOST_ANSWER_MS = 1000;
export const HOST_WAIT_LIMIT_MS = 2 * 60 * 1000;
export const HOST_TICK_MS = 500;
export const HOST_ERROR_ANSWERS = 3;

export type HostReadyOptions = {
  probe: (answer: (result: string) => void) => void;
  alive: () => boolean;
  onBusy: () => void;
  onReady: (waited: boolean, waitedMs: number) => void;
  onGiveUp: (waitedMs: number) => void;
  onHostError: (lastAnswer: string) => void;
  errorLimit?: number;
  answerMs?: number;
  limitMs?: number;
  tickMs?: number;
};

export function waitForHostReady(o: HostReadyOptions): void {
  const answerMs = o.answerMs || HOST_ANSWER_MS;
  const limitMs = o.limitMs || HOST_WAIT_LIMIT_MS;
  const tickMs = o.tickMs || HOST_TICK_MS;
  const errorLimit = o.errorLimit || HOST_ERROR_ANSWERS;
  const t0 = Date.now();
  let done = false, busy = false, inFlight = false, sentAt = 0, errors = 0;
  const markBusy = () => { if (!busy) { busy = true; o.onBusy(); } };
  function send() {
    inFlight = true; sentAt = Date.now();
    o.probe((result: string) => {
      inFlight = false;
      if (done) return;
      if (!o.alive()) { done = true; return; }
      if (String(result) === "ok") { done = true; o.onReady(busy, Date.now() - t0); return; }
      if (++errors >= errorLimit) { done = true; o.onHostError(String(result)); return; }
      markBusy();
    });
  }
  function tick() {
    if (done) return;
    if (!o.alive()) { done = true; return; }
    if (Date.now() - t0 >= limitMs) { done = true; o.onGiveUp(Date.now() - t0); return; }
    if (inFlight && Date.now() - sentAt >= answerMs) markBusy();
    if (!inFlight) send();
    setTimeout(tick, tickMs);
  }
  send();
  setTimeout(tick, tickMs);
}
