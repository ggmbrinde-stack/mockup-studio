import { useEffect, useRef, useState } from "react";
import { useCore } from "../context/core-context";
import { useHost } from "../hooks/use-host";

type Mode = "upscale" | "restore";
type Stage = "idle" | "exporting" | "starting" | "submitting" | "processing" | "downloading" | "placing" | "done" | "error" | "offline_check";
const CODES = new Set(["missing_key", "bad_source", "bad_image", "auth", "forbidden", "rate_limit", "response_too_large", "api_error", "bad_response", "task_failed", "timeout", "bad_result", "write_failed", "network"]);

export function MagnificPanel() {
  const { state, actions } = useCore();
  const { hostOk, evalJsx, parseResult } = useHost(actions.t);
  const [mode, setMode] = useState<Mode>("upscale");
  const [scale, setScale] = useState("2x");
  const [armed, setArmed] = useState(false);
  const [job, setJob] = useState<{ id: string; offline: boolean } | null>(null);
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState("");
  const [resultSaved, setResultSaved] = useState(false);
  const deadline = useRef(0);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 8000);
    return () => clearTimeout(timer);
  }, [armed]);
  useEffect(() => {
    if (!job) return;
    let stopped = false;
    const poll = () => {
      if (stopped) return;
      if (Date.now() > deadline.current) { setJob(null); setStage("error"); setError("timeout"); return; }
      evalJsx(`VB.magnificStatus(${JSON.stringify(job.id)})`, (text: string) => {
        if (stopped) return;
        const r = parseResult(text);
        if (r.state === "error") { setStage("error"); setError(CODES.has(r.code) ? r.code : "api_error"); setJob(null); return; }
        if (r.state === "done") {
          setJob(null);
          if (job.offline) { setStage("offline_check"); return; }
          setResultSaved(true); setStage("placing");
          evalJsx(`VB.magnificPlace(${JSON.stringify(job.id)})`, (placed: string) => {
            const p = parseResult(placed);
            if (p.ok) setStage("done");
            else { setStage("error"); setError(p.error === "docChanged" ? "doc_changed" : "place_failed"); }
          });
          return;
        }
        if (["submitting", "processing", "downloading"].includes(r.stage)) setStage(r.stage as Stage);
        setTimeout(poll, 900);
      });
    };
    poll();
    return () => { stopped = true; };
  }, [job, evalJsx, parseResult]);
  const launch = (id: string, offline: boolean) => {
    deadline.current = Date.now() + 12 * 60 * 1000;
    setJob({ id, offline }); setStage("starting");
  };
  const offlineCheck = () => {
    if (!hostOk || job) return;
    setError(""); setResultSaved(false);
    evalJsx("VB.magnificSelfTest()", (text: string) => {
      const r = parseResult(text);
      if (r.ok && /^[0-9a-f]{24}$/.test(r.id)) launch(r.id, true);
      else { setStage("error"); setError("test_failed"); }
    });
  };
  const start = () => {
    if (!hostOk || job || state.busy || state.waiting || state.login) return;
    if (!armed) { setArmed(true); return; }
    setArmed(false); setError(""); setResultSaved(false); setStage("exporting");
    evalJsx(`VB.magnificPrepare(${JSON.stringify(scale)}, ${JSON.stringify(mode)})`, (text: string) => {
      const r = parseResult(text);
      if (!r.ok || !/^[0-9a-f]{24}$/.test(r.id)) { setStage("error"); setError(r.error || "export_failed"); return; }
      evalJsx(`VB.magnificStart(${JSON.stringify(r.id)}, ${JSON.stringify(scale)}, ${JSON.stringify(mode)})`, (started: string) => {
        if (!parseResult(started).ok) { setStage("error"); setError("launch_failed"); return; }
        launch(r.id, false);
      });
    });
  };
  const openResults = () => { if (hostOk) evalJsx("VB.openFolder(VB.magnificPaths().results)"); };
  const busy = !!job || stage === "exporting" || stage === "placing";
  return (
    <details className="panel" id="magnificBox">
      <summary className="panelTitle">{actions.t("magnificTitle")}</summary>
      <div className="hint">{actions.t("magnificHint")}</div>
      <div className="field">
        <label htmlFor="magnificMode">{actions.t("magnificMode")}</label>
        <select id="magnificMode" value={mode} disabled={busy} onChange={e => { setMode(e.target.value === "restore" ? "restore" : "upscale"); setArmed(false); }}>
          <option value="upscale">{actions.t("magnificUpscale")}</option>
          <option value="restore">{actions.t("magnificRestore")}</option>
        </select>
      </div>
      {mode === "upscale" && <div className="field">
        <label htmlFor="magnificScale">{actions.t("magnificScale")}</label>
        <select id="magnificScale" value={scale} disabled={busy} onChange={e => { setScale(e.target.value === "4x" ? "4x" : "2x"); setArmed(false); }}>
          <option value="2x">2×</option><option value="4x">4×</option>
        </select>
      </div>}
      <div className="hint">{actions.t("magnificCredits")}</div>
      <div className="row">
        <button type="button" className="btn small" disabled={!hostOk || busy} onClick={offlineCheck}>{actions.t("magnificTest")}</button>
        <button type="button" className="btn primary small" disabled={!hostOk || busy || state.busy || state.waiting || state.login} onClick={start}>
          {actions.t(armed ? "magnificConfirm" : "magnificStart")}
        </button>
      </div>
      <div className="hint" role="status">{stage !== "idle" ? actions.t("magnificStage_" + stage) : ""}</div>
      {error && <div className="hint" role="alert">{actions.t("magnificError_" + (CODES.has(error) ? error : error === "doc_changed" ? "doc_changed" : error === "place_failed" ? "place_failed" : "generic"))}</div>}
      {resultSaved && <div className="hint">{actions.t("magnificSaved")}</div>}
      <button type="button" className="btn small" disabled={!hostOk} onClick={openResults}>{actions.t("magnificOpenResults")}</button>
    </details>
  );
}
