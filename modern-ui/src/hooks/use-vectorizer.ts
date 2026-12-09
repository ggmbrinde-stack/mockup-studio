import { useEffect, useMemo, useRef, useCallback } from "react";
import { useCore } from "../context/core-context";
import { hostBridge, setHostOk, getCS, useHost } from "../hooks/use-host";
import { effectiveChannel } from "../lib/update-channel";
import { isFreshUpdateCheck, updateCheckDisplay, updateRunStatus } from "../lib/update-check-display";
import { recordBugReport } from "../lib/bug-report";
import { exportNote } from "../lib/export-note";
import { workerCap } from "../lib/batch-workers";
import { newKeeper, keeperShouldStart, keeperStarted, keeperSaw, keeperState } from "../lib/warm-keeper";
import { startSignIn, checkSignIn } from "../lib/sign-in-handover";

/* The host scripts are loaded once per panel, whatever React does with its effects. */
let booted = false;

export function useVectorizer() {
  const { actions } = useCore();
  const { evalJsx, parseResult, friendlyError } = useHost(actions.t);
  /* Stable holder: .current always resolves to the newest state, so callbacks created in an
     earlier render never read a stale snapshot. */
  const live = useMemo(() => ({ get current() { return actions.live; } }), [actions]);
  const daemonPollTimerRef = useRef<any>(null);
  // Keeps Warm Chrome up without the user (lib/warm-keeper.ts).
  const keeperRef = useRef(newKeeper());
  const keeperBusyRef = useRef(false);
  const lastActivityRef = useRef(Date.now());
  const activityCheckRef = useRef(0);
  const updatePollTimerRef = useRef<any>(null);
  const updateTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const updateStartTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const updateSeenRef = useRef(false);
  const updateRequestRef = useRef("");
  const updateConfirmArmedRef = useRef(false);
  const updateConfirmTimerRef = useRef<any>(null);
  const armedTargetRef = useRef("");
  const restoreConfirmRef = useRef("");
  const checkStartedAtRef = useRef(0);
  const signRequest = useRef<ReturnType<typeof startSignIn> | null>(null);
  const checkRequest = useRef<ReturnType<typeof checkSignIn> | null>(null);
  useEffect(() => () => { signRequest.current?.cancel(); checkRequest.current?.cancel(); }, []);
  useEffect(() => () => {
    clearTimeout(updatePollTimerRef.current);
    clearTimeout(updateTimeoutRef.current);
    updateRequestRef.current = "";
  }, []);

  const setSvgHistory = useCallback((files: any[]) => {
    actions.setState({ _svgFiles: files || [] });
  }, [actions]);

  const refreshSvgHistory = useCallback(() => {
    if (!hostBridge.hostOk) return;
    evalJsx("VB.listVectorizedSvgs(30)", (text: string) => {
      const r = parseResult(text);
      setSvgHistory(r && r.ok && r.files ? r.files : []);
    });
  }, [evalJsx, parseResult, setSvgHistory]);

  const revealFile = useCallback((path: string) => {
    if (!hostBridge.hostOk) return;
    evalJsx(`VB.revealFile ? VB.revealFile(${JSON.stringify(path || "")}) : VB.openFolder(${JSON.stringify(path || "")})`);
  }, [evalJsx]);

  /* Manual Place from the history: any open document, original stays visible. */
  const placeHistoryFile = useCallback((f: any) => {
    if (!hostBridge.hostOk) return;
    actions.setStatus(actions.t("statusPlacing"));
    const payload = { svgPath: f.path || "", layerName: "Vectorizer", hideOriginal: false, allowAnyDoc: true };
    evalJsx(`VB.placeSVG(${JSON.stringify(encodeURIComponent(JSON.stringify(payload)))})`, (res: string) => {
      const r = parseResult(res);
      if (r.ok) { actions.setStatusKey("statusPlaced"); actions.addHistory("placed", f.name || "", true, "from history"); refreshSvgHistory(); }
      else { actions.setStatus(actions.t("statusPlaceFailed") + " " + friendlyError(String(r.error || ""))); }
    });
  }, [actions, evalJsx, parseResult, friendlyError, refreshSvgHistory]);

  const signIn = useCallback(() => {
    if (live.current.busy || live.current.waiting || live.current.login) return;
    if (!hostBridge.hostOk) { actions.showError(actions.t("errorHost")); return; }
    actions.setState({ _errorText: "", login: true, loginKind: "handover" });
    signRequest.current = startSignIn(evalJsx, "login", () => {
      actions.setStatusKey("statusClosingWarmChrome");
    }, (started) => {
      if (started !== "started") {
        signRequest.current = null;
        actions.setState({ login: false, loginKind: "" });
        actions.setStatus(actions.t("statusAgentError") + " " + (started === "timeout" ? actions.t("errorWarmChromeHandover") : started));
        return;
      }
      actions.setState({ login: true, loginKind: "login", waitStartedAt: Date.now(), lastStatusAt: 0 });
      actions.setStatusKey("statusSignInOpen");
      actions.setDetail(actions.t("statusSignInHint"));
    });
  }, [live, actions, evalJsx]);

  const cancel = useCallback(() => {
    const ownedSignIn = !!signRequest.current;
    signRequest.current?.cancel();
    signRequest.current = null;
    const wasRunning = live.current.waiting || live.current.login || live.current.busy;
    const wasVectorizing = !!(live.current.waiting || live.current.busy || live.current.batch);
    const elapsed = actions.runElapsedMs();
    const b = live.current.batch;
    actions.setState({ runToken: (live.current.runToken || 0) + 1 });
    if (b) b.cancelled = true;
    actions.setState({ busy: false, waiting: false, login: false, loginKind: "", waitStartedAt: 0, lastStatusAt: 0, runStartedAt: 0, pngPath: "", union: null });
    if (b) {
      actions.setStatus(actions.t("statusBatchCancelled").replace("{ok}", String(b.ok || 0)).replace("{n}", String(b.total || 0)));
      actions.setDetail(elapsed ? ("⏱ " + actions.fmtElapsed(elapsed)) : "");
      actions.addHistory("batchFailed", b.docName || "", false, "cancelled at " + (b.doneCount || 0) + "/" + (b.total || 0));
      actions.setState({ batch: null });
      /* finishBatch does this too; a cancelled batch must not leave its VB_BATCH
         notes/tags on the document until the next run happens to clear them. */
      try { evalJsx("VB.restoreBatchNotes()", () => { }); } catch { }
      // The batch's hidden temp document may still be open (closed after the first upload).
      if (b.tempDocOpen) { b.tempDocOpen = false; try { evalJsx("VB.closeBatchTempDoc ? VB.closeBatchTempDoc() : ''", () => { }); } catch { } }
      actions.events.emit("batch:finished", { cancelled: true, ok: b.ok || 0, failed: b.failed || 0, skipped: b.skipped || 0, total: b.total || 0, docName: b.docName || "" });
    } else {
      actions.setStatus(actions.t("statusCancelled"));
      actions.setDetail(elapsed ? ("⏱ " + actions.fmtElapsed(elapsed) + " · " + actions.t("statusCancelled")) : actions.t("statusCancelled"));
    }
    if (wasRunning && !ownedSignIn) {
      // Stop only this batch's runs; leftovers of earlier batches are never touched.
      const paths = b && Array.isArray(b.jobs) ? b.jobs.map((j: any) => j.statusPath).filter(Boolean) : null;
      const scope = paths ? JSON.stringify(encodeURIComponent(JSON.stringify(paths))) : "";
      evalJsx(`VB.agentStopAll ? VB.agentStopAll(${scope}) : VB.agentStop()`, (out: string) => {
        if (!wasVectorizing) return;
        // Stop cancels the jobs only; Warm Chrome is never asked to stop here.
        const failed = String(out || "").indexOf("ok") !== 0;
        recordBugReport("cancellation", "cancelled", live.current.settings, elapsed, failed ? "failed" : "not_requested");
      });
      setTimeout(() => { if (hostBridge.hostOk) evalJsx("VB.agentStatus()"); }, 1200);
    }
  }, [live, actions, evalJsx, parseResult]);

  const handleLoginState = useCallback((s: any) => {
    if (s.state === "loginOpen" || s.state === "loginWindow") {
      // Polled every 400 ms while the window is open: setStatusKey logs it only when the status changes.
      actions.setStatusKey("statusSignInOpen");
    } else if (s.state === "loginClosed") {
      signRequest.current = null;
      actions.setState({ login: false, loginKind: "" });
      actions.setStatus(actions.t("statusSignInChecking"));
      actions.setDetail("");
      checkRequest.current?.cancel();
      checkRequest.current = checkSignIn(evalJsx, (result) => {
        checkRequest.current = null;
        actions.setStatus(actions.t(result === "signedIn" ? "statusSignedIn" : result === "signedOut" ? "statusNotSignedIn" : "statusSignInUnknown"));
        if (result === "signedIn") actions.addHistory("signedIn", "", true, "");
      });
    } else if (s.state === "error") {
      signRequest.current = null;
      actions.setState({ login: false, loginKind: "" });
      actions.setStatus(actions.t("statusAgentError") + " " + (s.message || ""));
    }
  }, [actions, evalJsx]);

  const placeSvg = useCallback((svgPath: string) => {
    const u = live.current.union;
    if (live.current.batch) return;
    if (!u) {
      recordBugReport("bounds", "empty_bounds", live.current.settings, actions.runElapsedMs());
      actions.setStatus(actions.t("statusAgentError") + " " + actions.t("errorEmptyBounds"));
      const e0 = actions.runElapsedMs();
      actions.setState({ runStartedAt: 0 });
      actions.setDetail(e0 ? "⏱ " + actions.fmtElapsed(e0) : "");
      return;
    }
    actions.setStatus(actions.t("statusPlacing"));
    const placeT0 = Date.now();
    const payload = { svgPath: svgPath, union: u, layerName: "Vectorizer", hideOriginal: !!live.current.settings.hideOriginal, docFullName: live.current.docFullName, docName: live.current.docName };
    const encoded = encodeURIComponent(JSON.stringify(payload));
    const fileName = String(svgPath).replace(/^.*[\/]/, "");
    evalJsx(`VB.placeSVG(${JSON.stringify(encoded)})`, (result: string) => {
      const r = parseResult(result);
      const placeMs = Date.now() - placeT0;
      const totalMs = actions.runElapsedMs();
      const exportMs = live.current.exportMs;
      const docName = live.current.docName;
      actions.setState({ runStartedAt: 0 });
      const timing = "⏱ total " + actions.fmtElapsed(totalMs) + " (export " + actions.fmtElapsed(exportMs) + ", place " + actions.fmtElapsed(placeMs) + ")";
      if (r.ok) {
        if (r.embedded) { actions.setStatusKey("statusPlaced"); actions.setDetail(timing); }
        else { actions.setStatus(actions.t("statusPlacingLinked")); actions.setDetail(timing + (r.error ? " · " + r.error : "")); }
        actions.addHistory("placed", fileName, true, (r.embedded ? "" : "(linked) ") + timing);
        refreshSvgHistory();
        actions.log("Placed: " + svgPath + (r.embedded ? "" : " (linked)") + " — " + timing);
      } else {
        recordBugReport("placement", r.error === "docChanged" ? "doc_changed" : "failed", live.current.settings, totalMs);
        actions.setStatus(actions.t("statusPlaceFailed") + " " + friendlyError(String(r.error || "")));
        actions.setDetail((r.error === "docChanged" ? actions.t("switchDoc") + " " + docName + " · " : "") + timing);
        actions.addHistory("placeFailed", fileName, false, (r.error || "") + " · " + timing);
        actions.log("Place failed: " + (r.error || "unknown") + " — " + timing);
      }
    });
  }, [live, actions, evalJsx, parseResult, refreshSvgHistory, friendlyError]);

  const handleRunState = useCallback((s: any) => {
    if (live.current.runStartedAt) actions.setRunTimerDetail("");
    if (s.state === "done" || s.state === "error") { const note = exportNote(actions.t, s.exportApplied); if (note) actions.log(note); }
    switch (s.state) {
      case "starting": case "launching": case "loading": case "uploading":
      case "vectorizing": case "result": case "downloading": {
        const map: Record<string, string> = { starting: "statusAgentLaunch", launching: "statusAgentLaunch", loading: "statusAgentLoading", uploading: "statusUploading", vectorizing: "statusVectorizing", result: "statusResult", downloading: "statusDownloading" };
        const stKey = map[s.state] || "statusVectorizing";
        if (stKey === "statusVectorizing") actions.setStatusKey(stKey); else actions.setStatus(actions.t(stKey));
        break;
      }
      case "loginRequired":
        recordBugReport("agent", "login_required", live.current.settings, actions.runElapsedMs(), "not_requested", { message: s.message || "", agentState: "loginRequired" });
        actions.setState({ waiting: false, shortcutStatusPath: "" });
        actions.setStatusKey("statusLoginRequired");
        actions.setDetail((s.message || actions.t("statusSignInHint")) + (live.current.runStartedAt ? " · ⏱ " + actions.fmtElapsed(actions.runElapsedMs()) : ""));
        actions.addHistory("loginRequired", "", false, actions.fmtElapsed(actions.runElapsedMs()));
        actions.setState({ runStartedAt: 0 });
        break;
      case "error": {
        recordBugReport("agent", "failed", live.current.settings, actions.runElapsedMs(), "not_requested", { message: s.message || "" });
        actions.setState({ waiting: false, shortcutStatusPath: "" });
        const elapsed = actions.runElapsedMs();
        actions.setState({ runStartedAt: 0 });
        actions.setStatus(actions.t("statusAgentError") + " " + (s.message || ""));
        let detail = s.message || "";
        if (elapsed) detail = (detail ? detail + " · " : "") + "⏱ " + actions.fmtElapsed(elapsed);
        actions.setDetail(detail);
        actions.addHistory("vectorizeFailed", "", false, (s.message || "") + (elapsed ? " · " + actions.fmtElapsed(elapsed) : ""));
        break;
      }
      case "done":
        actions.setState({ waiting: false, shortcutStatusPath: "" });
        if (!s.svgPath) recordBugReport("agent", "no_svg", live.current.settings, actions.runElapsedMs());
        if (s.svgPath) { if (s.elapsedMs) actions.setRunTimerDetail("agent " + actions.fmtElapsed(Number(s.elapsedMs))); placeSvg(s.svgPath); }
        else { const e2 = actions.runElapsedMs(); actions.setState({ runStartedAt: 0 }); actions.setStatus(actions.t("statusAgentError") + " (no SVG)"); actions.setDetail(e2 ? "⏱ " + actions.fmtElapsed(e2) : ""); }
        break;
    }
  }, [live, actions, placeSvg]);

  const pollOnce = useCallback(() => {
    if (!hostBridge.hostOk) return;
    if (live.current.batch) return;
    if (live.current.loginKind === "handover") return;
    if (!live.current.waiting && !live.current.login) return;
    const spArg = live.current.shortcutStatusPath ? ("(" + JSON.stringify(live.current.shortcutStatusPath) + ")") : "()";
    const runToken = live.current.runToken;
    evalJsx(signRequest.current?.statusScript || `VB.agentStatus${spArg}`, (text: string) => {
      if (live.current.runToken !== runToken || live.current.loginKind === "handover") return;
      let s: any = {};
      try { s = JSON.parse(String(text || "{}")); } catch { return; }
      if (!s || !s.state || (live.current.login && s.state === "signInStarting")) {
        if (live.current.lastStatusAt === 0 && live.current.waitStartedAt && Date.now() - live.current.waitStartedAt > 60000) {
          const wasLogin = live.current.login;
          if (wasLogin) {
            signRequest.current?.cancel();
            signRequest.current = null;
          }
          actions.setState({ waiting: false, login: false, loginKind: "", waitStartedAt: 0, shortcutStatusPath: "" });
          actions.setStatus(actions.t("statusAgentError") + " " + actions.t("errorAgentStart"));
          if (!wasLogin) {
            actions.addHistory("vectorizeFailed", "", false, "no status");
            recordBugReport("launch", "no_status", live.current.settings, actions.runElapsedMs());
          }
        }
        return;
      }
      actions.setState({ lastStatusAt: Date.now() });
      if (live.current.waiting && live.current.waitStartedAt && Date.now() - live.current.waitStartedAt > 90000 &&
        (s.state === "starting" || s.state === "launching") &&
        Number(s.time || 0) > 0 && (Date.now() - Number(s.time || 0)) > 90000) {
        actions.setState({ waiting: false, waitStartedAt: 0, shortcutStatusPath: "" });
        actions.setStatus(actions.t("statusAgentError") + " " + actions.t("errorAgentStart"));
        actions.addHistory("vectorizeFailed", "", false, "stuck: " + s.state);
        recordBugReport("launch", "timeout", live.current.settings, actions.runElapsedMs());
        return;
      }
      if (live.current.login) handleLoginState(s);
      else if (live.current.waiting) handleRunState(s);
    });
  }, [live, actions, evalJsx, handleLoginState, handleRunState]);

  const refreshDaemonStatus = useCallback(() => {
    if (!hostBridge.hostOk) return;
    evalJsx("VB.daemonStatus()", (text: string) => {
      const r = parseResult(text);
      if (r && (r.state || r.ok === false)) actions.setState({ daemon: { ...live.current.daemon, ...(r as any), ui: "" } });
    });
  }, [actions, evalJsx, parseResult]);

  const waitForWarmStop = useCallback((onStopped?: () => void) => {
    const deadline = Date.now() + 15000;
    function poll() {
      evalJsx("VB.daemonStatus()", (text: string) => {
        const r = parseResult(text);
        if (r?.state === "stopped") {
          actions.setState({ daemon: { state: "stopped", busy: false, ui: "" } });
          actions.log("Warm Chrome stopped.");
          if (onStopped) onStopped();
        } else if (Date.now() >= deadline) {
          recordBugReport("daemon_stop", "timeout", live.current.settings, 15000, "failed");
          actions.setState(prev => ({ ...prev, daemon: { ...prev.daemon, ui: "error" } }));
          actions.log("Warm Chrome stop could not be confirmed. Its profile remains guarded.");
        } else setTimeout(poll, 500);
      });
    }
    poll();
  }, [actions, evalJsx, parseResult]);

  /* onStart: the keeper's callback. Without one this is an explicit start (panel open, the switch
     turned on), which also gives the keeper a fresh set of attempts. */
  const ensureDaemonRunning = useCallback((onStart?: (result: "running" | "started" | "failed" | "later") => void) => {
    if (!onStart) keeperRef.current = newKeeper();
    if (!hostBridge.hostOk || !live.current.settings.warmDaemon) { onStart?.("later"); return; }
    const want = workerCap(live.current.settings.batchWorkers);
    evalJsx("VB.daemonStatus()", (text: string) => {
      const r = parseResult(text);
      const running = !!(r && (r.state === "running" || r.state === "ready"));
      const cur = parseInt(r && r.workers, 10);
      if (running && (!isFinite(cur) || cur === want)) { actions.setState({ daemon: { ...live.current.daemon, ...(r as any), ui: "" } }); onStart?.("running"); return; }
      actions.setState({ daemon: { ...(r || live.current.daemon), ui: "starting" } as any });
      function startDaemon() {
        evalJsx(`VB.agentStart('daemon-start', '', ${JSON.stringify(String(want))})`, (started: any) => {
          if (String(started) !== "started") {
            // A sign-in holds the profile: not a failure, the keeper tries again later.
            const later = /sign-in/i.test(String(started));
            onStart?.(later ? "later" : "failed");
            if (later) { actions.setState(prev => ({ ...prev, daemon: { ...prev.daemon, ui: "" } })); return; }
            recordBugReport("daemon_start", "failed", live.current.settings, 0);
            actions.log("Warm daemon start failed: " + started);
            actions.setState(prev => ({ ...prev, daemon: { ...prev.daemon, ui: "error" } }));
          } else {
            onStart?.("started");
            if (r && r.codeUpdated) actions.log("Warm Chrome restarted: code updated");
            setTimeout(refreshDaemonStatus, 1500);
            setTimeout(refreshDaemonStatus, 5000);
            setTimeout(refreshDaemonStatus, 10000);
          }
        });
      }
      // Another worker count: ctl resizes the running pool, no restart.
      if (running && isFinite(cur) && cur !== want) actions.log("Warm Chrome workers " + cur + " -> " + want);
      startDaemon();
    });
  }, [live, actions, evalJsx, parseResult, refreshDaemonStatus]);

  /* Restarts a stopped Warm Chrome (after a sign-in, a crash, or an idle exit once the user is back).
     Runs from the daemon poll and on panel activity; bounded by the keeper's backoff and attempts. */
  const keepWarm = useCallback(() => {
    if (!hostBridge.hostOk || !live.current.settings.warmDaemon || keeperBusyRef.current) return;
    keeperBusyRef.current = true;
    evalJsx("VB.daemonStatus()", (text: string) => {
      const r = parseResult(text) || {};
      const st = keeperState(r);
      const k = keeperSaw(keeperRef.current, st);
      const wasGivenUp = live.current.daemon?.ui === "error";
      if (r.state || r.ok === false) actions.setState({ daemon: { ...live.current.daemon, ...(r as any), ui: k.gaveUp ? "error" : "" } });
      if (k.gaveUp && !wasGivenUp) actions.log("Warm Chrome could not start; vectorizing still works, more slowly.");
      // A batch has its own wait-and-start; a one-shot run or a sign-in may hold the profile.
      const running = !!(live.current.busy || live.current.waiting || live.current.batch || live.current.login);
      if (!keeperShouldStart(k, st, Date.now(), lastActivityRef.current, running)) { keeperBusyRef.current = false; return; }
      ensureDaemonRunning((result) => {
        keeperBusyRef.current = false;
        if (result !== "running") keeperStarted(keeperRef.current, result, Date.now());
      });
    });
  }, [live, actions, evalJsx, parseResult, ensureDaemonRunning]);

  const stopWarmDaemon = useCallback(() => {
    if (!hostBridge.hostOk) return;
    actions.setState(prev => ({ ...prev, daemon: { ...prev.daemon, ui: "stopping" } }));
    evalJsx("VB.agentStart('daemon-stop', '')", (r: any) => {
      if (String(r) === "started") waitForWarmStop();
      else {
        recordBugReport("daemon_stop", "stop_failed", live.current.settings, 0, "failed");
        actions.setState(prev => ({ ...prev, daemon: { ...prev.daemon, ui: "error" } }));
        actions.log("Warm Chrome stop failed: " + r);
      }
    });
  }, [actions, evalJsx, waitForWarmStop]);

  // --- Updater UI ---
  // Every change is user-triggered; "apply" still needs a second click within 8 s.

  const updateText = useCallback((key: string, value?: string): string => {
    let s = actions.t(key) || "";
    return value ? s.replace("{version}", value) : s;
  }, [actions]);

  /* Centralized disarm: clears the confirm ref + timer and resets updateArmed.
     Called whenever the armed state must be dropped so the ref and the banner
     can never drift out of sync. */
  const disarmUpdate = useCallback(() => {
    updateConfirmArmedRef.current = false;
    armedTargetRef.current = "";
    restoreConfirmRef.current = "";
    if (updateConfirmTimerRef.current) try { clearTimeout(updateConfirmTimerRef.current); } catch { }
    updateConfirmTimerRef.current = null;
    actions.setState({ updateArmed: false, updateRestoreArmed: false });
  }, [actions]);

  const renderUpdate = useCallback((r: any) => {
    if (!r || !r.state) return;
    const u = live.current.update;
    const st = String(r.state);
    const staged = st === "done";
    const installed = actions.extensionVersion();
    const check = (st === "available" || st === "uptodate")
      ? updateCheckDisplay(r, installed, checkStartedAtRef.current, updateText) : null;
    const empty = st === "noBuilds" && isFreshUpdateCheck(r, installed, checkStartedAtRef.current);
    const checking = st === "checking" && isFreshUpdateCheck(r, installed, checkStartedAtRef.current);
    const freshResult = check && check.statusText !== updateText("updateCheckAgain");
    const targets = freshResult && Array.isArray(r.targets) ? r.targets : [];
    const backups = Array.isArray(r.backups) ? r.backups : [];
    let statusText = "";
    switch (st) {
      case "checking": statusText = updateText(checking ? "updateChecking" : "updateCheckAgain"); break;
      case "available":
      case "uptodate": statusText = check!.statusText; break;
      case "noBuilds": statusText = updateText(empty ? "updateNoBuilds" : "updateCheckAgain"); break;
      default: statusText = updateRunStatus(r, updateText); break;
    }
    const notes = check ? check.notes : "";
    actions.setState({
      updateArmed: st === "available" && check?.available ? u && live.current.updateArmed : false,
      update: {
        ...u,
        channel: r.channel === "commits" || r.channel === "stable" ? effectiveChannel(r.channel) : effectiveChannel(u.channel),
        targets: check || empty ? targets : u.targets,
        selectedId: check || empty ? (targets.find((t: any) => t.id === r.selectedId)?.id || "") : u.selectedId,
        backups: Array.isArray(r.backups) ? backups : u.backups,
        selectedBackup: Array.isArray(r.backups) ? (backups.find((b: any) => b.valid && b.id === u.selectedBackup)?.id || backups.find((b: any) => b.valid)?.id || "") : u.selectedBackup,
        installedCommit: check || empty ? String(r.installed?.commit || "") : u.installedCommit,
        hasBackups: Array.isArray(r.backups) ? backups.some((b: any) => b.valid) : u.hasBackups,
        available: check ? check.available : false,
        checking: st === "checking",
        downloading: st === "downloading" || st === "installing",
        staged,
        remoteVersion: check ? check.remoteVersion : r.latest || r.version || (staged ? u.remoteVersion : "") || "",
        stagedVersion: staged ? String(r.version || "") : u.stagedVersion,
        current: installed,
        statusText,
        notes,
        needsRestart: staged || st === "restored",
      },
    });
    if (st !== "available" || !check?.available) disarmUpdate();
  }, [live, actions, updateText]);

  const finishUpdate = useCallback((result: any) => {
    updateRequestRef.current = "";
    clearTimeout(updatePollTimerRef.current);
    clearTimeout(updateTimeoutRef.current);
    clearTimeout(updateStartTimerRef.current);
    renderUpdate(result);
  }, [renderUpdate]);

  const pollUpdate = useCallback((id: string) => {
    updatePollTimerRef.current = setTimeout(() => {
      if (updateRequestRef.current !== id) return;
      evalJsx(`VB.updateStatus(${JSON.stringify(id)})`, (txt: string) => {
        if (updateRequestRef.current !== id) return;
        const r = parseResult(txt);
        if (r?.state && !["checking", "downloading", "installing"].includes(r.state)) {
          finishUpdate(r);
          return;
        }
        if (r?.state) { updateSeenRef.current = true; renderUpdate(r); }
        pollUpdate(id);
      });
    }, 1000);
  }, [evalJsx, parseResult, renderUpdate, finishUpdate]);

  const startUpdate = useCallback((action: string, requested = "stable", targetId = "") => {
    const channel = effectiveChannel(requested);
    if (!hostBridge.hostOk) { actions.showError(actions.t("errorHost")); return; }
    if (updateRequestRef.current || live.current.update.needsRestart) return;
    const cur = live.current;
    if (action !== "check" && (cur.busy || cur.waiting || cur.batch)) { actions.showError(actions.t("updateFinishFirst")); return; }
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    updateRequestRef.current = id;
    updateSeenRef.current = false;
    if (action === "check") checkStartedAtRef.current = Date.now();
    renderUpdate(action === "check"
      ? { state: "checking", current: actions.extensionVersion(), time: checkStartedAtRef.current, channel }
      : { state: "installing", restoring: action === "restore" });
    updateTimeoutRef.current = setTimeout(() => {
      if (updateRequestRef.current === id) finishUpdate({ state: "timeout" });
    }, 180000);
    /* A dead launcher never writes a status file: fail fast instead of waiting out the 180 s. */
    if (action !== "check") {
      updateStartTimerRef.current = setTimeout(() => {
        if (updateRequestRef.current === id && !updateSeenRef.current) finishUpdate({ state: "error", message: actions.t("updateNotStarted") });
      }, 20000);
    }
    pollUpdate(id);
    evalJsx(`VB.startUpdate(${JSON.stringify(action)}, ${JSON.stringify(channel)}, ${JSON.stringify(targetId)}, ${JSON.stringify(id)})`, (res: any) => {
      if (updateRequestRef.current !== id) return;
      const out = String(res || "");
      if (out !== "started") {
        if (action === "check") checkStartedAtRef.current = 0;
        finishUpdate({ state: "error", message: out.replace(/^error:\s*/, "") });
      }
    });
  }, [actions, live, evalJsx, renderUpdate, pollUpdate, finishUpdate]);

  const armOrApplyUpdate = useCallback((channel: string, targetId: string) => {
    if (!targetId || updateRequestRef.current || live.current.update.needsRestart) return;
    if (updateConfirmArmedRef.current && armedTargetRef.current === targetId) {
      disarmUpdate();
      startUpdate("apply", channel, targetId);
      return;
    }
    updateConfirmArmedRef.current = true;
    armedTargetRef.current = targetId;
    actions.setState({ updateArmed: true });
    updateConfirmTimerRef.current = setTimeout(() => {
      disarmUpdate();
    }, 8000);
  }, [actions, live, startUpdate, disarmUpdate]);

  const armOrRestoreUpdate = useCallback((channel: string, backupId: string) => {
    if (!backupId || updateRequestRef.current || live.current.update.needsRestart) return;
    if (restoreConfirmRef.current === backupId) {
      disarmUpdate(); startUpdate("restore", channel, backupId); return;
    }
    restoreConfirmRef.current = backupId;
    actions.setState({ updateRestoreArmed: true });
    updateConfirmTimerRef.current = setTimeout(disarmUpdate, 8000);
  }, [actions, live, disarmUpdate, startUpdate]);

  const autoCheckUpdates = useCallback(() => {
    if (!hostBridge.hostOk) return;
    try { if (sessionStorage.getItem("vb_update_dismissed") === "1") return; } catch { }
    startUpdate("check");
  }, [startUpdate]);

  const init = useCallback(() => {
    if (booted) return;
    booted = true;
    if (!getCS()) {
      actions.showError("CSInterface failed: CSInterface is not available");
      actions.setStatusKey("statusHostError");
      return;
    }
    actions.setStatus(actions.t("statusLoadingHost"));
    hostBridge.loadHost((result: string) => {
      if (String(result) !== "ok") {
        setHostOk(false);
        actions.showError(actions.t("errorHost") + " (" + result + ")");
        actions.setStatusKey("statusHostError");
        return;
      }
      setHostOk(true);
      actions.setStatusKey("statusReady");
      actions.setDetail("");
      evalJsx("VB.getBridgeFolderPath()", (bp: string) => {
        actions.setState({ bridgeFolder: String(bp || "").replace(/^"|"$/g, "") });
      });
      refreshDaemonStatus();
      refreshSvgHistory();
      setTimeout(() => { try { autoCheckUpdates(); } catch { } }, 1500);
      if (live.current.settings.warmDaemon) ensureDaemonRunning();
      evalJsx("VB.selfTest()", (selfTest: string) => {
        const st = parseResult(selfTest);
        actions.log("Host self-test: " + selfTest);
        if (!st.ok || !st.parsed) actions.showError(actions.t("errorJson") + " (" + selfTest + ")");
      });
    });
  }, [live, actions, evalJsx, parseResult, refreshDaemonStatus, refreshSvgHistory, autoCheckUpdates, ensureDaemonRunning]);

  useEffect(() => {
    init();
    const onPoll = () => pollOnce();
    const onBatchFinished = () => { try { refreshSvgHistory(); } catch { } };
    actions.events.on("poll:tick", onPoll);
    actions.events.on("batch:finished", onBatchFinished);
    if (daemonPollTimerRef.current) try { clearTimeout(daemonPollTimerRef.current); } catch { }
    function scheduleDaemonPoll() {
      daemonPollTimerRef.current = setTimeout(() => {
        if (live.current.settings.warmDaemon) keepWarm();
        scheduleDaemonPoll();
      }, 15000);
    }
    scheduleDaemonPoll();
    // The user is here: a Warm Chrome that left on idle comes back now (at most every 10 s).
    const onActivity = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now - activityCheckRef.current < 10000 || !live.current.settings.warmDaemon) return;
      activityCheckRef.current = now;
      keepWarm();
    };
    window.addEventListener("pointerdown", onActivity, true);
    window.addEventListener("keydown", onActivity, true);
    window.addEventListener("focus", onActivity);
    return () => {
      window.removeEventListener("pointerdown", onActivity, true);
      window.removeEventListener("keydown", onActivity, true);
      window.removeEventListener("focus", onActivity);
      actions.events.off("poll:tick", onPoll);
      actions.events.off("batch:finished", onBatchFinished);
      if (daemonPollTimerRef.current) try { clearTimeout(daemonPollTimerRef.current); } catch { }
      disarmUpdate();
    };
  }, [init, pollOnce, refreshSvgHistory, keepWarm, actions.events, live.current.settings.warmDaemon, disarmUpdate]);

  // Expose on window.VBPanel: the components reach the vectorizer through it.
  useEffect(() => {
    const g = window as any;
    g.VBPanel = g.VBPanel || {};
    g.VBPanel.vectorizer = {
      signIn, cancel, ensureDaemonRunning, stopWarmDaemon, refreshSvgHistory, revealFile, placeHistoryFile,
      armOrApplyUpdate, armOrRestoreUpdate, startUpdate,
    };
  }, [signIn, cancel, ensureDaemonRunning, stopWarmDaemon, refreshSvgHistory, revealFile, placeHistoryFile, armOrApplyUpdate, armOrRestoreUpdate, startUpdate]);

  return { signIn, cancel, ensureDaemonRunning, stopWarmDaemon, refreshSvgHistory };
}
