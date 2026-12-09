import { useCallback, useEffect, useRef, useState } from "react";
import { useCore } from "../context/core-context";
import { useHost } from "../hooks/use-host";
import { cepProcess, runUnlock, unlockWaitMs } from "../lib/report-unlock";

type Row = { reportId: string; utc: string; feature: string; stage: string; code: string; delivery: string; report: Record<string, unknown> };
type KeyState = { state: string; node?: string; script?: string };

const NOTICE_KEY = "ms.reportsNoticeSeen";
const RETRY_MS = 30 * 60 * 1000;

/* Shown once (EN/PT): failure reports go to the Mockup Studio team; the switch is in Settings › Bug reports. While the
   key is still locked on this PC (Brief G) it says reports start once the team password is entered. */
export function ReportsNotice() {
  const { actions } = useCore();
  const { hostOk, evalJsx, parseResult } = useHost(actions.t);
  const [show, setShow] = useState(() => { try { return !localStorage.getItem(NOTICE_KEY); } catch { return false; } });
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    if (!show || !hostOk) return;
    evalJsx("VB.reportKeyState ? VB.reportKeyState() : ''", (result: string) => {
      const r = parseResult(result);
      setLocked(!!r.ok && r.state === "locked");
    });
  }, [show, hostOk, evalJsx, parseResult]);
  if (!show) return null;
  const ok = () => { try { localStorage.setItem(NOTICE_KEY, "1"); } catch { } setShow(false); };
  return (
    <div className="hint" id="reportsNotice" role="status">
      {actions.t(locked ? "reportsNoticeLocked" : "reportsNoticeOnce")}{" "}
      <button type="button" className="btn small" onClick={ok}>{actions.t("reportsNoticeOk")}</button>
    </div>
  );
}

/* Brief G: "active" when this PC has the unlocked key, "locked" when only the shipped encrypted key is there
   (the team password field shows), "none" (or unknown) shows nothing. The password lives only in the field
   until Unlock, then goes to the agent's stdin (lib/report-unlock.ts) and the field is cleared. */
export function TeamUnlock({ keyState, onUnlocked }: { keyState: KeyState; onUnlocked: () => void }) {
  const { actions } = useCore();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [resting, setResting] = useState(false);
  const [message, setMessage] = useState("");
  const failures = useRef(0);
  if (keyState.state === "active") return <div className="hint" id="reportsKeyActive" role="status">{actions.t("reportsActive")}</div>;
  if (keyState.state !== "locked") return null;
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const pw = password;
    setPassword("");
    if (busy || resting || !pw) return;
    const proc = cepProcess();
    // No process API in this CEP build: a repair would not help, so say that this panel cannot unlock here.
    if (!proc) { setMessage("reportsUnlockUnsupported"); return; }
    if (!keyState.node || !keyState.script) { setMessage("reportsUnlockFailed"); return; }
    setBusy(true); setMessage("");
    runUnlock(proc, keyState.node, keyState.script, pw, (r) => {
      setBusy(false);
      if (r.ok) { failures.current = 0; actions.log(actions.t("reportsActive")); onUnlocked(); return; }
      if (r.error !== "wrong") { setMessage("reportsUnlockFailed"); return; }
      failures.current += 1;
      setMessage(failures.current >= 5 ? "reportsUnlockWait" : "reportsWrongPassword");
      setResting(true);
      window.setTimeout(() => { setResting(false); if (failures.current >= 5) failures.current = 0; }, unlockWaitMs(failures.current));
    });
  };
  return (
    <form className="field" id="reportsUnlockForm" onSubmit={submit}>
      <div className="hint">{actions.t("reportsUnlockHint")}</div>
      <label htmlFor="reportsTeamPassword">{actions.t("reportsTeamPassword")}</label>
      <input id="reportsTeamPassword" type="password" autoComplete="off" spellCheck={false} value={password}
        disabled={busy} onChange={e => setPassword(e.target.value)} />
      <div>
        <button type="submit" className="btn small" disabled={busy || resting || !password}>{actions.t(busy ? "reportsUnlocking" : "reportsUnlock")}</button>
      </div>
      {message && <div className="hint" role="alert">{actions.t(message)}</div>}
    </form>
  );
}

/* One line that says where error reports stand on this PC. Order: host problem, switched off, locked, on. */
export function reportsStatus(hostOk: boolean, loaded: boolean, failed: boolean, enabled: boolean, key: string) {
  if (!hostOk || failed) return { id: "notReady", key: "reportsStatusNotReady", color: "var(--danger)" };
  if (!loaded) return null;
  if (!enabled) return { id: "off", key: "reportsStatusOff", color: "var(--text-muted)" };
  if (key === "locked") return { id: "locked", key: "reportsStatusLocked", color: "var(--warning)" };
  if (key === "active") return { id: "on", key: "reportsStatusOn", color: "var(--success)" };
  return { id: "local", key: "reportsStatusLocal", color: "var(--success)" };
}
function pendingText(t: (k: string) => string, n: number) { return n > 0 ? " · " + t("reportsStatusPending").replace("{count}", String(n)) : ""; }

export function BugReports() {
  const { actions } = useCore();
  const { hostOk, evalJsx, parseResult } = useHost(actions.t);
  const [rows, setRows] = useState<Row[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState(false);
  const [keyState, setKeyState] = useState<KeyState>({ state: "" });
  // Status line inputs: a missing or unparsable VB.reportList result, or a failed VB.reportKeyState (reports.jsx
  // did not load). A plain reportList {ok:false} (say, an unreadable report folder) only shows the reportsError alert.
  const [listLoaded, setListLoaded] = useState(false);
  const [listBroken, setListBroken] = useState(false);
  const [keyFailed, setKeyFailed] = useState(false);
  const refresh = useCallback(() => {
    if (!hostOk) return;
    evalJsx("VB.reportList()", (result: string) => {
      const r = parseResult(result);
      if (r.ok) { setRows(Array.isArray(r.reports) ? r.reports : []); setEnabled(!!r.enabled); setError(false); }
      else setError(true);
      setListBroken(!r.ok && r.error === "badResponse");
      setListLoaded(true);
    });
    evalJsx("VB.reportKeyState ? VB.reportKeyState() : ''", (result: string) => {
      const r = parseResult(result);
      setKeyFailed(!r.ok);
      setKeyState(r.ok && typeof r.state === "string" ? { state: r.state, node: String(r.node || ""), script: String(r.script || "") } : { state: "" });
    });
  }, [hostOk, evalJsx, parseResult]);
  useEffect(() => { refresh(); }, [refresh]);
  // Reports that could not be sent (offline) are retried every 30 min while the panel is open; never at startup.
  useEffect(() => {
    if (!hostOk) return;
    const id = window.setInterval(() => {
      evalJsx("VB.reportList()", (result: string) => {
        const r = parseResult(result);
        if (r.ok && r.enabled && Array.isArray(r.reports) && r.reports.some((x: Row) => x.delivery === "pending")) evalJsx("VB.reportSend ? VB.reportSend() : ''", () => { });
      });
    }, RETRY_MS);
    return () => window.clearInterval(id);
  }, [hostOk, evalJsx, parseResult]);
  const setConsent = (choice: boolean) => {
    evalJsx(`VB.reportConsent(${choice ? "true" : "false"})`, (result: string) => {
      if (!parseResult(result).ok) setError(true);
      refresh();
    });
  };
  const remove = (id: string) => {
    if (!/^[0-9a-f]{24}$/.test(id)) return;
    evalJsx(`VB.reportDelete(${JSON.stringify(id)})`, (result: string) => {
      if (!parseResult(result).ok) setError(true);
      if (selected === id) setSelected("");
      refresh();
    });
  };
  // Reports saved while the key was locked go out right after unlocking.
  const unlocked = () => { refresh(); evalJsx("VB.reportSend ? VB.reportSend() : ''", () => { }); };
  const pending = rows.filter(r => r.delivery === "pending").length;
  const status = reportsStatus(hostOk, listLoaded, listBroken || keyFailed, enabled, keyState.state);
  return (
    <details className="panel" id="bugReportsBox" onToggle={refresh}>
      <summary className="panelTitle">{actions.t("reportsTitle")}</summary>
      {status && <div className="field" id="reportsStatus" role="status" data-status={status.id} style={{ display: "flex", alignItems: "flex-start", gap: "var(--space-2)", fontWeight: 600 }}>
        <span aria-hidden="true" style={{ flex: "none", width: 10, height: 10, marginTop: 4, borderRadius: "50%", background: status.color }} />
        <span style={{ overflowWrap: "anywhere" }}>{actions.t(status.key)}{status.id === "on" || status.id === "local" ? pendingText(actions.t, pending) : ""}</span>
      </div>}
      <div className="hint">{actions.t("reportsNotice")}</div>
      <div className="hint">{actions.t("reportsDestination")}</div>
      <div className="field">
        <label className="checkbox">
          <input type="checkbox" checked={enabled} disabled={!hostOk} onChange={e => setConsent(e.target.checked)} />
          <span>{actions.t("reportsConsent")}</span>
        </label>
      </div>
      {keyState.state !== "active" && <TeamUnlock keyState={keyState} onUnlocked={unlocked} />}
      {error && <div className="hint" role="alert">{actions.t("reportsError")}</div>}
      <div><button type="button" className="btn small" onClick={refresh}>{actions.t("reportsRefresh")}</button></div>
      {rows.length === 0 && <div className="hint">{actions.t("reportsEmpty")}</div>}
      {rows.map(row => <div className="field" key={row.reportId}>
        <div className="hint">{row.utc} · {row.stage}/{row.code} · {actions.t("reportsDelivery" + (row.delivery === "sent" ? "Sent" : row.delivery === "pending" ? "Pending" : "Local"))}</div>
        <div>
          <button type="button" className="btn small" onClick={() => setSelected(selected === row.reportId ? "" : row.reportId)}>{actions.t("reportsView")}</button>{" "}
          <button type="button" className="btn small" onClick={() => remove(row.reportId)}>{actions.t("reportsDelete")}</button>
        </div>
        {selected === row.reportId && <pre className="hint" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(row.report, null, 2)}</pre>}
      </div>)}
    </details>
  );
}
