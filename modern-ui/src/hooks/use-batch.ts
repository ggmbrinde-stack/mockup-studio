import { useEffect, useMemo, useRef, useCallback } from "react";
import { useCore } from "../context/core-context";
import { useHost } from "../hooks/use-host";
import { recordBugReport } from "../lib/bug-report";
import { exportNote } from "../lib/export-note";
import { workerCap, rampWorkers, isSiteBusy, isSiteStalled, staggerWait, SLOW_ITEM_MS, SLOW_ITEMS_BACKOFF } from "../lib/batch-workers";
import { waitForHostReady } from "../lib/host-ready";

const JOB_TIMEOUT_MS = 300000; // the agent's own run timeout (daemon /run and host --timeout)
// A status file that has not changed for a whole job timeout means a lost or frozen run.
const STALL_MS = JOB_TIMEOUT_MS + 30000;
// Backstop once the run is past starting/launching, even if the status keeps changing.
const ITEM_WATCHDOG_MS = 360000;
// run.js may sit in 'launching' (rewritten every 900 ms) for a slot or a stale-daemon restart:
// up to ~330 s drain + 60 s start + 120 s slot wait. Its s.time age check never fires then.
const LAUNCH_LIMIT_MS = 600000;
// How long a batch waits for a Warm Chrome that is starting. The one bound per batch: items don't
// wait again, and run.js counts its own wait from the daemon's start, not from each item.
const WARM_START_WAIT_MS = 90000;
// Agent states past vectorizer.ai's processing: a site stall does not cancel these jobs.
const PAST_SITE: Record<string, boolean> = { result: true, downloading: true, done: true };
// The user switched documents during the overlapped export: try the next export again this often.
const EXPORT_RETRY_MS = 1000;

/* A worker slot is freed once per item: when its agent run is done (S4), or when it fails or is skipped. */
function freeSlot(b: any, j: any) {
  if (j.slotFreed) return;
  j.slotFreed = true;
  b.active = Math.max(0, (b.active || 0) - 1);
}

/* PERF log lines (all values in ms): grep-friendly "key=value", one per placed item, one at batch
   start and one batch summary. Every field is optional: an older host sends no exportSteps, an
   older agent no timings, and the line just leaves those keys out. */
const EXPORT_STEPS: [string, string][] = [
  ["tagMs", "tag"], ["prepMs", "prep"], ["addMs", "add"], ["duplicateMs", "duplicate"], ["activateMs", "activate"],
  ["fitMs", "fit"], ["exportMs", "png"], ["clearMs", "clear"], ["closeMs", "close"], ["reactivateMs", "reactivate"],
];
const AGENT_STAGES: [string, string][] = [
  ["launchMs", "launch"], ["loadMs", "load"], ["uploadMs", "upload"], ["dialogMs", "sizecheck"],
  ["vectorizeMs", "vectorize"], ["resultMs", "result"], ["downloadPageMs", "downloadpage"],
  ["exportOptionsMs", "exportoptions"], ["downloadMs", "download"],
];

const num = (v: any): number | null => (typeof v === "number" && isFinite(v) ? Math.max(0, Math.round(v)) : null);
const kv = (stages: Record<string, number>): string => Object.keys(stages).map((k) => k + "=" + stages[k]).join(" ");

function exportStages(e: any): Record<string, number> {
  const out: Record<string, number> = {};
  if (!e || typeof e !== "object") return out;
  const total = num(e.totalMs);
  if (total !== null) out.export = total;
  for (const [key, label] of EXPORT_STEPS) { const v = num(e[key]); if (v !== null) out["export." + label] = v; }
  return out;
}

/* The stages of one placed item, in pipeline order. */
function perfStages(j: any, placeMs: number): Record<string, number> {
  const s = j.agentStatus || {};
  const out: Record<string, number> = exportStages(j.exportSteps);
  const send = num(j.sendMs);
  if (send !== null) out.send = send;
  const agent = num(s.elapsedMs);
  const poll = j.doneAt && typeof s.time === "number" ? num(j.doneAt - s.time) : null;
  // Launch overhead and slot waits: time the panel waited that neither send, agent nor poll explain.
  if (agent !== null && j.doneAt && j.startedAt) out.wait = Math.max(0, j.doneAt - j.startedAt - agent - (send || 0) - (poll || 0));
  if (agent !== null) out.agent = agent;
  const t = s.timings && typeof s.timings === "object" ? s.timings : null;
  if (t) for (const [key, label] of AGENT_STAGES) { const v = num(t[key]); if (v !== null) out["agent." + label] = v; }
  if (poll !== null) out.poll = poll;
  out.place = Math.max(0, Math.round(placeMs));
  return out;
}

function perfItemLine(j: any, stages: Record<string, number>, totalMs: number | null): string {
  const s = j.agentStatus || {};
  const mode = s.viaDaemon || s.warm ? "warm" : "oneshot";
  return "PERF item=" + (j.index + 1) + " mode=" + mode + (totalMs !== null ? " total=" + totalMs : "") + " " + kv(stages) +
    (s.resultGoto ? " resultpage=" + String(s.resultGoto).replace(/\s+/g, "") : "");
}

/* Averages per stage over the placed items, and the slowest stage (breakdowns beat their totals). */
function perfSummary(all: Record<string, number>[]): { avg: Record<string, number>; slowest: string } {
  const sum: Record<string, number> = {}, count: Record<string, number> = {};
  for (const st of all) for (const k of Object.keys(st)) { sum[k] = (sum[k] || 0) + st[k]; count[k] = (count[k] || 0) + 1; }
  const avg: Record<string, number> = {};
  for (const k of Object.keys(sum)) avg[k] = Math.round(sum[k] / count[k]);
  const has = (prefix: string) => Object.keys(avg).some((k) => k.indexOf(prefix + ".") === 0);
  let slowest = "";
  for (const k of Object.keys(avg)) {
    if ((k === "export" && has("export")) || (k === "agent" && has("agent"))) continue;
    if (!slowest || avg[k] > avg[slowest]) slowest = k;
  }
  return { avg, slowest: slowest ? slowest + ":" + avg[slowest] : "" };
}

export function useBatch() {
  const { actions } = useCore();
  const { hostOk, evalJsx, parseResult, friendlyError } = useHost(actions.t);
  /* Stable holder: .current always resolves to the newest state, so callbacks created in an
     earlier render never read a stale snapshot. */
  const live = useMemo(() => ({ get current() { return actions.live; } }), [actions]);
  const launchQueueRef = useRef<Array<Function>>([]);
  const launchingRef = useRef(false);
  // S4 frees a slot before placement, so placements queue here: one placeSVG in flight, in order.
  const placeQueueRef = useRef<Array<Function>>([]);
  const placingRef = useRef(false);
  const placeGenRef = useRef(0);
  const daemonTriesRef = useRef<Record<number, number>>({});
  const restartingRef = useRef(false); // a stale Warm Chrome is being restarted
  const staleFailedRef = useRef(false); // that restart timed out in this batch: fail, don't re-arm
  const lastUploadAtRef = useRef(0); // the last upload start, across batches (stagger)

  const lastBatchStatusRef = useRef("");

  const batchLabel = useCallback((key: string, vars: any): string => {
    let s = actions.t(key);
    vars = vars || {};
    for (const k of Object.keys(vars)) {
      s = s.replace(new RegExp("\\{" + k + "\\}", "g"), String(vars[k]));
    }
    return s;
  }, [actions.t]);

  const batchStageLabel = useCallback((s: any): string => {
    const map: Record<string, string> = {
      starting: "statusAgentLaunch", launching: "statusAgentLaunch", loading: "statusAgentLoading",
      uploading: "statusUploading", vectorizing: "statusVectorizing", result: "statusResult",
      downloading: "statusDownloading", placing: "statusPlacing", done: "statusPlacing",
      error: "statusAgentError", loginRequired: "statusLoginRequired",
    };
    return actions.t(map[s && s.state] || "statusVectorizing");
  }, [actions.t]);

  const batchProgressStage = useCallback((b: any): string => {
    if (!b || !b.jobs) return "";
    let st = "";
    for (let i = 0; i < b.jobs.length; i++) {
      const j = b.jobs[i];
      if (j && (j.phase === "agent" || j.phase === "place") && j.stageLabel) { st = " · " + j.stageLabel; break; }
    }
    return st;
  }, []);

  const updateBatchStatus = useCallback((prefix?: string, batchOverride?: any) => {
    /* The batch is passed explicitly right after it is created: React commits the state a
       tick later, so live.current.batch still reads null at that moment. */
    const b = batchOverride || live.current.batch;
    if (!b) return;
    const key = "statusBatchProgress";
    const stage = batchProgressStage(b);
    let msg: string;
    if (actions.t(key)) {
      msg = batchLabel(key, { done: b.doneCount, n: b.total, active: b.active || 0, stage: stage });
    } else {
      msg = batchLabel("statusBatch", { i: Math.min((b.doneCount || 0) + 1, b.total), n: b.total, stage: stage ? stage.replace(/^ · /, "") : actions.t("statusVectorizing") });
    }
    /* Batch polling runs every 350–450 ms and several stages fire in the same tick, so the
       repeat is dropped here. A ref, not state, because two calls can land before React
       commits the first. Explicit statuses go through setStatus and are never hidden. */
    const text = (prefix ? (prefix + " ") : "") + msg;
    // Exports paused on another document: the same "switch back" line placement uses.
    const detail = b.exportPaused ? actions.t("switchDoc") + " " + (b.docName || "") : (b.docName || "");
    if (text + " | " + detail === lastBatchStatusRef.current) return;
    lastBatchStatusRef.current = text + " | " + detail;
    actions.setStatus(text);
    actions.setDetail(detail);
  }, [live.current.batch, actions, batchLabel, batchProgressStage]);

  /* prepareBatch leaves its hidden temp document open for the per-item exports; it is closed here
     once, off the critical path (after the last export once the first upload is on its way, or at
     finish/cancel/abort; the next prepareBatch closes a leftover). */
  const closeTempDoc = useCallback((b: any) => {
    b.tempDocOpen = false;
    try { evalJsx("VB.closeBatchTempDoc ? VB.closeBatchTempDoc() : ''", (txt: string) => {
      const r = parseResult(txt);
      if (r && r.closed) actions.log("PERF batch-tempclose ms=" + (r.closeMs || 0));
      else if (r && r.ok === false) actions.log("Temp document not closed: " + (r.error || ""));
    }); } catch { }
  }, [evalJsx, parseResult, actions]);

  const finishBatch = useCallback((detail?: string) => {
    const b = live.current.batch;
    if (!b || b.finished) return;
    /* scheduleBatch() and batchMaybeFinish() can both reach the last item before React
       commits batch: null. The flag keeps one completion, one history row, one event. */
    b.finished = true;
    const perf = perfSummary(b.perfStages || []);
    actions.log("PERF batch-summary items=" + b.total + " ok=" + b.ok + " failed=" + b.failed + " skipped=" + b.skipped +
      (b.cancelled ? " cancelled=1" : "") + " workers=" + (b.workers || 1) + (b.clickAt ? " wall=" + (Date.now() - b.clickAt) : "") +
      (Object.keys(perf.avg).length ? " avg: " + kv(perf.avg) : "") + (perf.slowest ? " slowest=" + perf.slowest : ""));
    if (b.stalled) actions.log("PERF batch-stalled placed=" + b.ok + " cancelled=" + (b.stallCancelled || 0) + " notSent=" + (b.notSent || 0));
    const success = !b.cancelled && b.ok === b.total && b.failed === 0 && b.skipped === 0;
    if (!success && !b.cancelled) recordBugReport(b.reportStage || "agent", b.reportCode || "failed", { ...live.current.settings, batchWorkers: b.workers || live.current.settings.batchWorkers },
      Date.now() - (b.startedAt || Date.now()), "not_requested", { message: b.reportMessage, agentState: b.reportAgentState });
    const statusKey = b.cancelled ? "statusBatchCancelled" : b.stalled ? "statusBatchStalled" : success ? "statusBatchDone" : "statusBatchPartial";
    const msg = batchLabel(statusKey, { ok: b.ok, n: b.total, failed: b.failed || 0, notSent: b.notSent || 0 });
    actions.setStatus(msg);
    actions.setDetail(detail || ("ok " + b.ok + "/" + b.total + (b.failed ? (", failed " + b.failed) : "") + (b.skipped ? (", skipped " + b.skipped) : "")));
    actions.addHistory(success ? "batchPlaced" : "batchFailed", b.docName || "", success, msg);
    actions.events.emit("batch:finished", { cancelled: !!b.cancelled, ok: b.ok, failed: b.failed, skipped: b.skipped, total: b.total, docName: b.docName || "" });
    if (b.tempDocOpen) closeTempDoc(b);
    try { evalJsx("VB.restoreBatchNotes()", () => { }); } catch { }
    actions.setState({ batch: null, busy: false, waiting: false, runStartedAt: 0, exportMs: 0 });
    actions.updateButtons();
  }, [live, actions, batchLabel, evalJsx, closeTempDoc]);

  /* scheduleBatch must be defined before batchFailJob/batchSkipJob/vectorize which
     reference it. It reads live.current for settings and batch, and calls
     startBatchJob/finishBatch/updateBatchStatus. Deps mirror those reads. */
  const scheduleBatch = useCallback((token: number, batchOverride?: any) => {
    const b = live.current.batch || batchOverride;
    if (!b || b.cancelled || token !== live.current.runToken) return;
    b.scheduled = true; // the batch is past its Warm Chrome wait: a finished export may start an upload
    const limit = Math.max(1, b.workers || 1); // picked at batch start, lowered by backOff
    while (!b.stalled && (b.active || 0) < limit && b.next < b.total) {
      if (b.jobs[b.next] && !b.jobs[b.next].exported) break; // its PNG is still exporting: exportNext comes back
      // Uploads start at least STAGGER_MS apart; come back when the gap has passed.
      const wait = staggerWait(lastUploadAtRef.current, Date.now());
      if (wait > 0) {
        if (!b.staggerTimer) b.staggerTimer = setTimeout(() => { b.staggerTimer = 0; scheduleBatch(token, b); }, wait);
        break;
      }
      const j = b.jobs[b.next++]; if (!j) continue;
      lastUploadAtRef.current = Date.now();
      if (!b.firstUploadAt) {
        b.firstUploadAt = Date.now();
        // export = the prepareBatch call (tags + the first PNG); the other PNGs export meanwhile.
        actions.log("PERF batch-start items=" + b.total + " workers=" + (b.workers || 1) + " firstUpload=" + (b.firstUploadAt - b.clickAt) +
          " export=" + (b.prepMs || 0) + (j.exportSteps ? " first: " + kv(exportStages(j.exportSteps)) : ""));
      }
      startBatchJob(j, token, b);
    }
    // The first upload is on its way (host calls run in order): export the next PNG, or close the
    // temp document once every PNG is out.
    if (!b.exportsDone) exportNext(token, b); else if (b.tempDocOpen && b.next > 0) closeTempDoc(b);
    if ((b.active || 0) <= 0 && (b.doneCount || 0) >= b.total) finishBatch();
  }, [live, actions, startBatchJob, finishBatch, updateBatchStatus, closeTempDoc]);

  const batchMaybeFinish = useCallback(() => {
    const b = live.current.batch;
    if (!b || b.cancelled) return;
    if ((b.doneCount || 0) >= b.total && (b.active || 0) <= 0) finishBatch();
  }, [live.current.batch, finishBatch]);

  const batchFailJob = useCallback((j: any, reason: string, token: number) => {
    const b = live.current.batch;
    if (!b || !j || j.done) return;
    b.reportStage = j.phase === "place" ? "placement" : j.phase === "pending" ? "export" : "agent";
    b.reportCode = reason === "no status" ? "no_status" : reason === "no SVG" ? "no_svg" : reason === "login required" ? "login_required" : /^stuck:/.test(reason) ? "timeout" : "failed";
    b.reportMessage = reason || ""; b.reportAgentState = j.lastState || "";
    j.done = true; j.phase = "failed"; b.failed++; b.doneCount++; freeSlot(b, j);
    actions.addHistory("batchFailed", "#" + (j.index + 1), false, reason || "error");
    actions.log("Batch item " + (j.index + 1) + " failed: " + (reason || ""));
    if (isSiteBusy(reason)) backOff(b, /^stuck:|not processing/i.test(reason) ? "stall" : "busy");
    if (isSiteStalled(reason)) stopOnStall(b);
    if (!b.cancelled) { updateBatchStatus(); scheduleBatch(token); batchMaybeFinish(); }
    else batchMaybeFinish();
  }, [live.current.batch, actions, updateBatchStatus, scheduleBatch, batchMaybeFinish]);

  const batchSkipJob = useCallback((j: any, reason: string, token: number) => {
    const b = live.current.batch;
    if (!b || !j || j.done) return;
    b.reportStage = "bounds"; b.reportCode = reason === "emptyBounds" ? "empty_bounds" : "skipped";
    j.done = true; j.phase = "skipped"; b.skipped++; b.doneCount++; freeSlot(b, j);
    actions.addHistory("batchSkipped", "#" + (j.index + 1), false, reason || "");
    if (!b.cancelled) { updateBatchStatus(); scheduleBatch(token); batchMaybeFinish(); }
    else batchMaybeFinish();
  }, [live.current.batch, actions, updateBatchStatus, scheduleBatch, batchMaybeFinish]);

  const batchJobStatusPath = useCallback((j: any): string => {
    const base = live.current.bridgeFolder || "";
    if (!base) return "";
    return base.replace(/[\\\/]+/g, "/") + "/agent-status-" + String(live.current.runToken || 0) + "-" + j.index + ".json";
  }, [live.current.bridgeFolder, live.current.runToken]);

  const runLaunchQueue = useCallback(() => {
    if (launchingRef.current) return;
    const task = launchQueueRef.current.shift();
    if (!task) return;
    launchingRef.current = true;
    let released = false;
    task(() => {
      if (released) return;
      released = true;
      launchingRef.current = false;
      setTimeout(runLaunchQueue, 150);
    });
  }, []);

  const enqueueLaunch = useCallback((task: Function) => {
    launchQueueRef.current.push(task);
    runLaunchQueue();
  }, [runLaunchQueue]);

  const refreshDaemon = useCallback(() => {
    if (!hostOk) return;
    evalJsx("VB.daemonStatus()", (txt: string) => {
      const s = parseResult(txt);
      if (s && (s.port || s.state)) actions.setState({ daemon: s as any });
    });
  }, [hostOk, evalJsx, parseResult, actions, live]);

  const daemonTarget = useCallback((): any => {
    const d = live.current.daemon || {};
    const port = parseInt(String(d.port), 10);
    const key = d.token ? String(d.token) : "";
    if (!(port > 0) || !key) return null;
    return { port: port, token: key };
  }, [live.current.daemon]);

  const ensureAgentPaths = useCallback((cb: () => void) => {
    const p = live.current.agentPaths;
    if (p && p.run && p.profile && p.out) return cb();
    evalJsx("VB.toJSON(VB.agentPaths())", (txt: string) => {
      const r = parseResult(txt);
      if (r && r.run && r.profile && r.out) actions.setState({ agentPaths: r });
      cb();
    });
  }, [evalJsx, parseResult, actions, live.current.agentPaths, live]);

  const tryDaemonSubmit = useCallback((j: any, token: number): boolean => {
    if (!live.current.settings.warmDaemon) return false;
    if (staleFailedRef.current) {
      batchFailJob(j, actions.t("statusWarmRestartFailed"), token);
      return true;
    }
    if (restartingRef.current) {
      // Hold items until the restarted daemon is up: a per-item Chrome would share its profile.
      j.phase = "agent";
      j.stageLabel = actions.t("statusWaitingSlot");
      updateBatchStatus();
      setTimeout(() => { if (token === live.current.runToken && live.current.batch && !live.current.batch.cancelled && !j.done) launchBatchAgent(j, token); }, 900);
      return true;
    }
    const target = daemonTarget();
    const paths = live.current.agentPaths;
    if (!target || !paths || !paths.out || !paths.profile) return false;
    const tries = daemonTriesRef.current[j.index] || 0;
    if (tries > 30) {
      actions.log("Warm Chrome had no free slot for item " + (j.index + 1) + "; running it separately.");
      return false;
    }
    let xhr: any;
    try { xhr = new XMLHttpRequest(); } catch { return false; }
    const alive = () => token === live.current.runToken && !!live.current.batch && !live.current.batch.cancelled && !j.done;
    try {
      xhr.open("POST", "http://127.0.0.1:" + target.port + "/run", true);
      xhr.setRequestHeader("Content-Type", "application/json");
      xhr.setRequestHeader("X-VB-Token", target.token);
      xhr.timeout = 8000;
    } catch { return false; }
    xhr.onload = function () {
      if (!alive()) return;
      const code = xhr.status;
      if (code === 200 || code === 202) {
        j.sendMs = Date.now() - (j.sendT0 || Date.now());
        actions.addHistory("batchSent", "#" + (j.index + 1), true, "warm Chrome");
        pollBatchJob(j, token);
        return;
      }
      let stale = false;
      try { stale = !!JSON.parse(xhr.responseText || "{}").stale; } catch { }
      if (stale && staleFailedRef.current) return batchFailJob(j, actions.t("statusWarmRestartFailed"), token);
      if (stale && !restartingRef.current) {
        // Old code after an update: restart it once (ctl waits for its runs), requeue like busy.
        restartingRef.current = true;
        actions.log("Warm Chrome runs old code; restarting it after its current runs.");
        waitForWarmDaemon(workerCap(live.current.settings.batchWorkers), token, () => { restartingRef.current = false; });
      }
      if (stale || code === 503 || code === 409) {
        j.stageLabel = actions.t("statusWaitingSlot");
        updateBatchStatus();
        setTimeout(() => { if (alive()) launchBatchAgent(j, token); }, 800);
        return;
      }
      if (code === 401) refreshDaemon();
      actions.log("Warm Chrome refused item " + (j.index + 1) + " (HTTP " + code + "); running it separately.");
      launchAgentProcess(j, token);
    };
    xhr.onerror = xhr.ontimeout = function () {
      if (!alive()) return;
      actions.log("Warm Chrome is not answering on port " + target.port + "; running item " + (j.index + 1) + " separately.");
      actions.setState({ daemon: { state: "unknown", busy: false } });
      launchAgentProcess(j, token);
    };
    try {
      j.sendT0 = Date.now();
      xhr.send(JSON.stringify({
        png: j.pngPath, out: paths.out, profile: paths.profile, debug: paths.debug,
        work: paths.work, status: j.statusPath, timeout: JOB_TIMEOUT_MS,
      }));
      daemonTriesRef.current[j.index] = tries + 1;
      j.phase = "agent";
      j.stageLabel = tries ? actions.t("statusWaitingSlot") : actions.t("statusUploading");
      j.agentStartedAt = j.agentStartedAt || Date.now();
      updateBatchStatus();
    } catch { return false; }
    return true;
  }, [live, actions, daemonTarget, updateBatchStatus, refreshDaemon, evalJsx]);

  const launchBatchAgent = useCallback((j: any, token: number) => {
    const b = live.current.batch;
    if (!b || b.cancelled || token !== live.current.runToken || j.done) return;
    j.pollSince = 0; // the time limits count from the next accepted launch, not from queueing
    if (tryDaemonSubmit(j, token)) return;
    launchAgentProcess(j, token);
  }, [live.current.batch, live.current.runToken, tryDaemonSubmit, launchAgentProcess]);

  function launchAgentProcess(j: any, token: number) {
    const b = live.current.batch;
    if (!b || b.cancelled || token !== live.current.runToken || j.done) return;
    j.agentStartedAt = Date.now();
    const spArg = j.statusPath ? (", " + JSON.stringify(j.statusPath)) : "";
    enqueueLaunch((release: () => void) => {
      if (token !== live.current.runToken || !live.current.batch || live.current.batch.cancelled || j.done) { release(); return; }
      j.sendT0 = Date.now();
      try { evalJsx(`VB.agentStart('run', ${JSON.stringify(j.pngPath)}${spArg})`, (started: any) => {
        release();
        j.sendMs = Date.now() - j.sendT0;
        if (token !== live.current.runToken || !live.current.batch || live.current.batch.cancelled) return;
        if (String(started) !== "started") {
          const s = String(started || "");
          if (j.busyRetries < 12 && /busy|previous run is still starting|profile/i.test(s)) {
            j.busyRetries++; j.stageLabel = actions.t("statusAgentLaunch");
            setTimeout(() => launchBatchAgent(j, token), 1200);
            return;
          }
          return batchFailJob(j, s || "agent start failed", token);
        }
        actions.addHistory("batchSent", "#" + (j.index + 1), true, "export " + actions.fmtElapsed(j.exportMs || 0));
        pollBatchJob(j, token);
      }); } catch (e) {
        release();
        batchFailJob(j, String(e || "agent start failed"), token);
      }
    });
  }

  function pollBatchJob(j: any, token: number) {
    const b = live.current.batch;
    if (!b || b.cancelled || token !== live.current.runToken || j.done) return;
    if (j.phase !== "agent") return;
    const spArg = j.statusPath ? ("(" + JSON.stringify(j.statusPath) + ")") : "()";
    evalJsx(`VB.agentStatus${spArg}`, (text: string) => {
      if (token !== live.current.runToken || !live.current.batch || live.current.batch.cancelled || j.done) return;
      let s: any = {};
      try { s = JSON.parse(String(text || "{}")); } catch { s = {}; }
      const now = Date.now();
      const launchPhase = !!s && (s.state === "starting" || s.state === "launching");
      if (!j.pollSince) { j.lastChangeAt = now; j.lastStatusText = ""; j.launchSince = 0; }
      // The watchdog waits while the run is still starting/launching; LAUNCH_LIMIT_MS bounds that phase.
      if (!j.pollSince || launchPhase) j.pollSince = now;
      if (!launchPhase) j.launchSince = 0; else if (!j.launchSince) j.launchSince = now;
      if (String(text || "") !== j.lastStatusText) { j.lastStatusText = String(text || ""); j.lastChangeAt = now; }
      const terminal = s && (s.state === "done" || s.state === "error" || s.state === "loginRequired");
      if (!terminal) {
        const shown = (s && s.state) || "no status";
        if (now - j.lastChangeAt > STALL_MS) return batchFailJob(j, "stuck: " + shown, token);
        if (j.launchSince && now - j.launchSince > LAUNCH_LIMIT_MS) return batchFailJob(j, "stuck: " + shown + " (time limit)", token);
        if (now - j.pollSince > ITEM_WATCHDOG_MS) return batchFailJob(j, "stuck: " + shown + " (time limit)", token);
      }
      if (!s || !s.state) {
        const age0 = Date.now() - (j.agentStartedAt || Date.now());
        if (age0 > 60000 && !j.lastStatusAt) return batchFailJob(j, "no status", token);
        return setTimeout(() => pollBatchJob(j, token), 450);
      }
      j.lastStatusAt = Date.now();
      j.lastState = s.state; // stopOnStall lets jobs past the site (result, download) finish
      if (s.state === "vectorizing") { if (!j.vecSince) j.vecSince = now; else if (now - j.vecSince > SLOW_ITEM_MS) slowItem(b, j); }
      j.stageLabel = batchStageLabel(s);
      updateBatchStatus();
      const age = Date.now() - Number(s.time || 0);
      const noPid = !(s.pid || s.browserPid || s.viaDaemon || s.daemon);
      j._startRetries = j._startRetries || 0;
      if (s.state === "starting" && noPid && age > 25000 && j._startRetries < 2) {
        j._startRetries++;
        j.stageLabel = actions.t("statusAgentLaunch");
        actions.log("Batch item " + (j.index + 1) + ": relaunching (stale start, attempt " + j._startRetries + "/2)");
        return launchBatchAgent(j, token);
      }
      if (s.state === "starting" && noPid && age > 150000) return batchFailJob(j, "stuck: starting", token);
      if (s.state === "launching" && age > 180000) return batchFailJob(j, "stuck: launching", token);
      if (s.state === "starting" && !noPid && age > 150000) return batchFailJob(j, "stuck: starting", token);
      if (s.state === "loginRequired") return batchFailJob(j, "login required", token);
      if (s.state === "error" || s.state === "done") {
        const note = exportNote(actions.t, s.exportApplied);
        if (note) actions.log("Batch item " + (j.index + 1) + ": " + note);
      }
      if (s.state === "error") return batchFailJob(j, s.message || "agent error", token);
      if (s.state === "done") {
        if (!s.svgPath) return batchFailJob(j, "no SVG", token);
        // S4: a Warm Chrome run is finished, so its slot goes to the next item while this one is
        // placed. Not a one-shot run: it writes 'done' before closing its Chrome, which still holds
        // the profile, so that slot frees in the place callback as before.
        j.doneAt = Date.now(); j.agentStatus = s;
        if (s.timings && Number(s.timings.vectorizeMs) > SLOW_ITEM_MS) slowItem(b, j);
        if (s.viaDaemon || s.warm) { freeSlot(b, j); scheduleBatch(token); }
        return placeBatchJob(j, s.svgPath, s, token);
      }
      setTimeout(() => pollBatchJob(j, token), 350);
    });
  }

  /* An item past SLOW_ITEM_MS on the site. One slow item is usually one complex image, so the
     batch backs off only once SLOW_ITEMS_BACKOFF items have been slow; each item counts once. */
  function slowItem(b: any, j: any) {
    if (!b || j.slow) return;
    j.slow = true;
    b.slowCount = (b.slowCount || 0) + 1;
    if (b.slowCount >= SLOW_ITEMS_BACKOFF) backOff(b, "slow");
  }

  /* Overlap: after prepareBatch's first PNG the others export one at a time while the first uploads
     run. Host calls run in order, so an export never collides with a placement. Each export checks
     the batch's jobId (another batch: abort) and document (another one in front: pause, retry). */
  function exportNext(token: number, b: any) {
    if (!b || b.exporting || b.exportsDone || b.cancelled || b.stalled || token !== live.current.runToken) return;
    const j = b.jobs.find((x: any) => !x.exported);
    if (!j) { b.exportsDone = true; return; }
    b.exporting = true;
    const t0 = Date.now();
    try { evalJsx(`VB.exportBatchItem(${j.index}, ${b.size}, ${JSON.stringify(String(b.jobId))}, true)`, (txt: string) => {
      b.exporting = false;
      // Stopped (Stop, or a site stall that keeps its downloads running): the temp document closes after
      // this export, nothing else exports, and a late result or failure changes nothing.
      if (b.cancelled || b.stalled || token !== live.current.runToken) return;
      let r: any = null;
      try { r = parseResult(txt); } catch { r = null; }
      if (r && r.error === "docChanged") {
        // The user is on another document: wait for them (uploads and placements go on as they do),
        // try again every EXPORT_RETRY_MS. Stop ends it through the cancelled check in exportNext.
        if (!b.exportPaused) {
          b.exportPaused = true;
          actions.log("Batch export paused at item " + (j.index + 1) + ": switch back to " + (b.docName || "the source document") + ".");
          updateBatchStatus();
        }
        b.exporting = true; // one retry timer holds the pump
        setTimeout(() => { b.exporting = false; exportNext(token, b); }, EXPORT_RETRY_MS);
        return;
      }
      if (b.exportPaused) {
        b.exportPaused = false;
        actions.log("Batch export resumed at item " + (j.index + 1) + ".");
        updateBatchStatus();
      }
      if (!r || !r.ok || !r.pngPath) return abortBatch(token, b, j, String((r && r.error) || txt || "exportFailed"));
      j.pngPath = r.pngPath; j.exported = true;
      if (!j.union && r.union) j.union = r.union; // prepareBatch's bounds win; the mock host sends only these
      j.exportSteps = r.exportSteps || { totalMs: Date.now() - t0 };
      if (b.jobs.every((x: any) => x.exported)) exportsDone(b);
      if (b.scheduled) scheduleBatch(token, b); // starts this item if a slot is free, then the next export
      else exportNext(token, b); // still waiting for Warm Chrome: keep exporting
    }); } catch (e) {
      b.exporting = false;
      abortBatch(token, b, j, String(e || "exportFailed"));
    }
  }

  function exportsDone(b: any) {
    b.exportsDone = true;
    const avg = perfSummary(b.jobs.map((x: any) => exportStages(x.exportSteps))).avg;
    actions.log("PERF batch-export items=" + b.total + " wall=" + (Date.now() - b.clickAt) + (Object.keys(avg).length ? " avg: " + kv(avg) : ""));
  }

  /* A failed export ends the whole batch, as before the overlap (docChanged pauses instead): the
     jobs already running are stopped like a Stop (placed items stay), nothing else starts, and the
     panel shows the export error. */
  function abortBatch(token: number, b: any, j: any, error: string) {
    if (b.cancelled || token !== live.current.runToken) return;
    b.cancelled = true;
    actions.log("Batch export failed at item " + (j.index + 1) + ": " + error + "; the batch stops.");
    recordBugReport("export", "failed", live.current.settings, 0);
    actions.setState({ runToken: token + 1, busy: false, waiting: false, runStartedAt: 0, batch: null, exportMs: 0 });
    actions.updateButtons();
    actions.setStatus(actions.t("statusExportFailed") + " " + friendlyError(error));
    actions.setDetail(b.ok ? ("ok " + b.ok + "/" + b.total) : "");
    actions.addHistory("exportFailed", "#" + (j.index + 1), false, error);
    if (b.tempDocOpen) closeTempDoc(b);
    try { evalJsx("VB.restoreBatchNotes()", () => { }); } catch { }
    const paths = b.jobs.map((x: any) => x.statusPath).filter(Boolean);
    if (paths.length) {
      const scope = JSON.stringify(encodeURIComponent(JSON.stringify(paths)));
      try { evalJsx(`VB.agentStopAll ? VB.agentStopAll(${scope}) : VB.agentStop()`, () => { }); } catch { }
    }
    actions.events.emit("batch:finished", { cancelled: true, ok: b.ok, failed: b.failed, skipped: b.skipped, total: b.total, docName: b.docName || "" });
  }

  /* vectorizer.ai stopped processing images (the agent's SiteStalled error): after one stall it holds
     every upload, so the batch stops there. Jobs still waiting on the site are cancelled (only those
     jobs: Warm Chrome stays up); jobs past it (result, download, placement) finish; items never sent
     are skipped, so the user can run them again later. Busy and slow only back off (backOff). */
  function stopOnStall(b: any) {
    if (!b || b.stalled || b.cancelled) return;
    b.stalled = true; b.stallCancelled = 0; b.notSent = 0;
    const held: string[] = [];
    for (const j of b.jobs) {
      if (j.done) continue;
      if (j.phase === "pending") {
        j.done = true; j.phase = "skipped"; b.skipped++; b.doneCount++; b.notSent++;
        actions.addHistory("batchSkipped", "#" + (j.index + 1), false, "not sent");
      } else if (j.phase === "agent" && !PAST_SITE[j.lastState]) {
        j.done = true; j.phase = "failed"; b.failed++; b.doneCount++; freeSlot(b, j); b.stallCancelled++;
        if (j.statusPath) held.push(j.statusPath);
        actions.addHistory("batchFailed", "#" + (j.index + 1), false, "cancelled: vectorizer.ai stalled");
      }
    }
    actions.log("vectorizer.ai stopped processing images; the batch stops: " + b.stallCancelled + " waiting job(s) cancelled, " + b.notSent + " not sent.");
    if (held.length) {
      const scope = JSON.stringify(encodeURIComponent(JSON.stringify(held)));
      try { evalJsx(`VB.agentStopAll ? VB.agentStopAll(${scope}) : ''`, () => { }); } catch { }
    }
    if (b.tempDocOpen) closeTempDoc(b);
  }

  /* The site is slowing us down: one upload at a time for the rest of this batch (no cooldown:
     a batch is minutes long, and a burst is what made the site slow). */
  function backOff(b: any, cause: string) {
    if (!b || b.cancelled || (b.workers || 1) <= 1) return;
    b.workers = 1;
    actions.log("PERF workers=1 reason=backoff batch=" + b.total + " cause=" + cause);
  }

  function placeBatchJob(j: any, svgPath: string, _statusObj: any, token: number) {
    const b = live.current.batch;
    if (!b || b.cancelled || token !== live.current.runToken || j.done) return;
    j.phase = "place"; j.stageLabel = actions.t("statusPlacing"); updateBatchStatus();
    placeQueueRef.current.push((release: () => void) => {
      if (token !== live.current.runToken || !live.current.batch || live.current.batch.cancelled || j.done) return release();
      const placeT0 = Date.now();
      const payload = {
        svgPath: svgPath,
        union: j.union,
        layerName: "Vectorizer",
        hideOriginal: !!live.current.settings.hideOriginal,
        docFullName: j.docFullName || b.docFullName,
        docName: j.docName || b.docName,
        batchIndex: j.index,
        batchJobId: j.jobId || b.jobId || "",
      };
      const encoded = encodeURIComponent(JSON.stringify(payload));
      try { evalJsx(`VB.placeSVG(${JSON.stringify(encoded)})`, (result: string) => {
        release();
        if (token !== live.current.runToken || !live.current.batch || j.done) return;
        const r = parseResult(result);
        const totalMs = Date.now() - (j.startedAt || placeT0);
        const stages = perfStages(j, Date.now() - placeT0);
        (b.perfStages = b.perfStages || []).push(stages);
        actions.log(perfItemLine(j, stages, b.clickAt ? Date.now() - b.clickAt : null));
        if (r.ok) {
          j.done = true; j.phase = "done"; b.ok++; b.doneCount++; freeSlot(b, j);
          actions.addHistory("batchPlaced", "#" + (j.index + 1), true, (r.embedded ? "" : "(linked) ") + actions.fmtElapsed(totalMs));
        } else {
          b.reportStage = "placement"; b.reportCode = r.error === "docChanged" ? "doc_changed" : "failed";
          j.done = true; j.phase = "failed"; b.failed++; b.doneCount++; freeSlot(b, j);
          actions.addHistory("batchFailed", "#" + (j.index + 1), false, (r.error || "place failed") + " · " + actions.fmtElapsed(totalMs));
        }
        // The slot is already free (S4); the batch is busy until every item is placed.
        const busy = b.doneCount < b.total;
        if (!b.cancelled) { actions.setState({ busy, waiting: busy }); actions.updateButtons(); updateBatchStatus(); scheduleBatch(token); batchMaybeFinish(); }
        else batchMaybeFinish();
      }); } catch (e) {
        release();
        batchFailJob(j, String(e || "place failed"), token);
      }
    });
    runPlaceQueue();
  }

  function runPlaceQueue() {
    if (placingRef.current) return;
    const task = placeQueueRef.current.shift();
    if (!task) return;
    placingRef.current = true;
    let released = false;
    const gen = placeGenRef.current;
    task(() => {
      // A late callback from before a reset must not unlock the new batch's queue.
      if (released || gen !== placeGenRef.current) return;
      released = true;
      placingRef.current = false;
      setTimeout(runPlaceQueue, 0);
    });
  }

  const waitForWarmDaemon = useCallback((workers: number, token: number, done: () => void, batchOverride?: any) => {
    const deadline = Date.now() + 20000;
    // A daemon that is starting gets its whole start (Chrome's launch cap is 60 s), not a one-shot run.
    const startDeadline = Date.now() + WARM_START_WAIT_MS;
    // A stale daemon is restarted only once its runs finish, so allow up to one job timeout.
    const staleDeadline = Date.now() + 330000;
    let lastStart = 0, sawStale = false, first = true;
    function poll() {
      if (token !== live.current.runToken || !(live.current.batch || batchOverride)) return;
      evalJsx("VB.daemonStatus()", (text: string) => {
        if (token !== live.current.runToken || !(live.current.batch || batchOverride)) return;
        const s = parseResult(text) || {};
        if (s && (s.port || s.state)) actions.setState({ daemon: s as any });
        const running = (s.state === "running" || s.state === "ready");
        const cur = parseInt(s.workers, 10);
        if (first && !running) actions.log("Waiting for Warm Chrome to get ready…");
        first = false;
        if (running && (!isFinite(cur) || cur >= workers)) {
          if (sawStale) actions.log("Warm Chrome restarted: code updated");
          return done();
        }
        // A running daemon that did not grow (ctl keeps it when a resize fails): use the pages it has.
        if (running && lastStart && Date.now() - lastStart > 5000) {
          actions.log("Warm Chrome kept " + cur + " workers (wanted " + workers + "); continuing with them.");
          return done();
        }
        sawStale = sawStale || !!s.codeUpdated;
        // ctl refuses to stop a busy stale daemon ("stale-busy"), so ask again now and then.
        if (!lastStart || (s.codeUpdated && Date.now() - lastStart > 15000)) {
          lastStart = Date.now();
          evalJsx(`VB.agentStart('daemon-start', '', ${JSON.stringify(String(workers))})`, (r: any) => {
            if (String(r) !== "started") actions.log("Warm Chrome start failed: " + r);
          });
        }
        if (Date.now() > (sawStale ? staleDeadline : s.state === "starting" ? startDeadline : deadline)) {
          if (sawStale) staleFailedRef.current = true;
          actions.log(sawStale ? "Warm Chrome did not restart in time; the remaining items fail." : "Warm Chrome was not ready in time; continuing with per-item launches.");
          return done();
        }
        setTimeout(poll, 500);
      });
    }
    poll();
  }, [live.current.runToken, live.current.batch, evalJsx, parseResult, actions, live]);

  const vectorize = useCallback(() => {
    if (live.current.busy || live.current.waiting || live.current.login) return;
    if (live.current.update.downloading) { actions.showError(actions.t("updateVectorizePaused")); return; }
    if (!hostOk) { actions.showError(actions.t("errorHost")); return; }
    /* A new attempt hides the previous failure instead of leaving it on screen. */
    actions.setState({ _errorText: "" });
    lastBatchStatusRef.current = "";
    // A placeSVG callback lost in an earlier batch must not block this one.
    placeGenRef.current++; placeQueueRef.current = []; placingRef.current = false;
    const token = (live.current.runToken || 0) + 1;
    actions.setState({ runToken: token, busy: true, batch: null });
    actions.updateButtons();
    actions.setStatus(actions.t("statusExporting"));
    actions.setDetail("");
    const size = parseInt(String(live.current.settings.pngLongSide), 10);
    const sizeFinite = isFinite(size) ? size : 1700;
    // Never export into a save in progress (Ctrl+S): Illustrator froze or crashed. Wait until it answers.
    waitForHostReady({
      probe: (answer) => evalJsx("VB.ping()", answer),
      alive: () => token === live.current.runToken,
      onBusy: () => {
        actions.log("Illustrator did not answer within 1 s (saving?); the batch waits for it.");
        actions.setStatusKey("statusHostBusy");
      },
      onReady: (waited, ms) => {
        if (waited) { actions.log("Illustrator answered after " + Math.round(ms / 1000) + " s; the batch starts."); actions.setStatus(actions.t("statusExporting")); }
        startExport();
      },
      onGiveUp: (ms) => {
        actions.log("Illustrator stayed busy for " + Math.round(ms / 1000) + " s; the batch did not start.");
        actions.setState({ busy: false });
        actions.updateButtons();
        actions.setStatusKey("statusHostStillBusy");
        actions.setDetail("");
      },
      // Error answers, not silence: the host scripts are broken (VB.ping missing), not saving.
      onHostError: (answer) => {
        actions.log("Illustrator answered the batch check with errors (" + String(answer).slice(0, 80) + "); the batch did not start.");
        actions.setState({ busy: false });
        actions.updateButtons();
        actions.setStatusKey("statusHostError");
        actions.setDetail("");
        actions.showError(actions.t("errorHost"));
      },
    });
    function startExport() {
    const exportT0 = Date.now();
    // Tags every item and exports only the first PNG; exportNext does the rest during the uploads.
    evalJsx(`VB.prepareBatch(${sizeFinite}, 1)`, (result: string) => {
      // Stopped during the export: no batch to finish, but its temp document may be open.
      if (token !== live.current.runToken) return closeTempDoc({});
      const r = parseResult(result);
      const exportMs = Date.now() - exportT0;
      if (!r.ok) {
        recordBugReport("export", "failed", live.current.settings, 0);
        actions.setState({ busy: false });
        actions.updateButtons();
        actions.setStatus(actions.t("statusExportFailed") + " " + friendlyError(String(r.error || "")));
        actions.setDetail("");
        actions.addHistory("exportFailed", "", false, r.error || "");
        return;
      }
      const count = parseInt(String(r.count), 10) || 0;
      if (count <= 0) { actions.setState({ busy: false }); actions.updateButtons(); actions.setStatus(actions.t("batchNoItems")); return; }
      const jobs: any[] = [];
      const pngPaths = Array.isArray(r.pngPaths) ? r.pngPaths : [];
      const items = Array.isArray(r.items) ? r.items : [];
      for (let i = 0; i < count; i++) {
        const it = items[i] || {};
        const union = it.union || null;
        const pngPath = pngPaths[i] || it.pngPath || "";
        // An older host exports every PNG in prepareBatch: then all items are ready.
        jobs.push({ index: i, phase: "pending", done: false, union: union, pngPath: pngPath, exported: !!pngPath, statusPath: "", stageLabel: "", startedAt: 0, exportMs: 0, agentStartedAt: 0, lastStatusAt: 0, busyRetries: 0, _startRetries: 0, docFullName: "", docName: "", jobId: "", exportSteps: it.exportSteps || null });
      }
      const batch: any = {
        total: count, next: 0, ok: 0, failed: 0, skipped: 0, doneCount: 0, active: 0, cancelled: false, startedAt: Date.now(),
        docFullName: r.docFullName || "", docName: r.docName || "", jobId: r.jobId || String(Date.now()), jobs: jobs,
        clickAt: exportT0, prepMs: exportMs, size: sizeFinite, workers: 1, tempDocOpen: true, perfStages: [] as Record<string, number>[],
      };
      actions.setState({ waiting: true, runStartedAt: Date.now(), batch });
      daemonTriesRef.current = {};
      restartingRef.current = false;
      staleFailedRef.current = false;
      const cap = workerCap(live.current.settings.batchWorkers);
      // One-shot runs (Warm Chrome off) go one at a time.
      const pick = rampWorkers(count, live.current.settings.warmDaemon ? cap : 1);
      batch.workers = pick.n;
      actions.log("PERF workers=" + pick.n + " reason=" + pick.reason + " batch=" + count);
      if (jobs.every((jb) => jb.exported)) exportsDone(batch);
      function beginParallelBatch() {
        if (token !== live.current.runToken) return;
        updateBatchStatus(undefined, batch);
        if (!live.current.settings.warmDaemon) return scheduleBatch(token, batch);
        ensureAgentPaths(() => {
          if (token !== live.current.runToken) return;
          waitForWarmDaemon(cap, token, () => scheduleBatch(token, batch), batch);
          // Export behind the first Warm Chrome check (uploads go over HTTP, not through the host).
          exportNext(token, batch);
        });
      }
      if (!live.current.bridgeFolder && hostOk) {
        evalJsx("VB.getBridgeFolderPath()", (bp: string) => {
          actions.setState({ bridgeFolder: String(bp || "").replace(/^"|"$/g, "") });
          beginParallelBatch();
        });
      } else {
        beginParallelBatch();
      }
    });
    } // startExport
  }, [live, actions, evalJsx, parseResult, friendlyError, updateBatchStatus, ensureAgentPaths, waitForWarmDaemon, hostOk, closeTempDoc]);

  function startBatchJob(j: any, token: number, batchOverride?: any) {
    const b = live.current.batch || batchOverride;
    if (!b || b.cancelled || token !== live.current.runToken || !j || j.done) return;
    j.phase = "agent"; j.startedAt = Date.now(); b.active = (b.active || 0) + 1;
    j.stageLabel = actions.t("statusUploading"); updateBatchStatus();
    actions.setState({ busy: (b.active > 0), waiting: (b.active > 0) });
    actions.updateButtons();
    j.docFullName = j.docFullName || b.docFullName || ""; j.docName = j.docName || b.docName || "";
    j.jobId = j.jobId || b.jobId || "";
    if (!j.union) return batchSkipJob(j, "emptyBounds", token);
    if (!j.pngPath) return batchFailJob(j, "export produced no PNG", token);
    j.statusPath = batchJobStatusPath(j); j.agentStartedAt = Date.now(); j.lastStatusAt = 0; j.busy = 0; j.busyRetries = 0; j._startRetries = 0;
    updateBatchStatus();
    launchBatchAgent(j, token);
  }

  // Expose on window.VBPanel: the components trigger vectorize through it
  useEffect(() => {
    (window as any).VBPanel = (window as any).VBPanel || {};
    (window as any).VBPanel.queue = (window as any).VBPanel.queue || {};
    (window as any).VBPanel.queue.batchLabel = batchLabel;
    (window as any).VBPanel.queue.updateBatchStatus = updateBatchStatus;
    (window as any).VBPanel.queue.scheduleBatch = scheduleBatch;
    (window as any).VBPanel.queue.finishBatch = finishBatch;
    (window as any).VBPanel.queue.vectorize = vectorize;
  }, [batchLabel, updateBatchStatus, scheduleBatch, finishBatch, vectorize]);

  return { vectorize, updateBatchStatus, finishBatch, scheduleBatch, batchLabel };
}
