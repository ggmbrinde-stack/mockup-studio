import { useCallback, useEffect, useState } from "react";
import { useCore } from "../context/core-context";
import { useHost } from "../hooks/use-host";

type Row = { reportId: string; utc: string; feature: string; stage: string; code: string; delivery: string; report: Record<string, unknown> };

export function BugReports() {
  const { actions } = useCore();
  const { hostOk, evalJsx, parseResult } = useHost(actions.t);
  const [rows, setRows] = useState<Row[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState(false);
  const refresh = useCallback(() => {
    if (!hostOk) return;
    evalJsx("VB.reportList()", (result: string) => {
      const r = parseResult(result);
      if (r.ok) { setRows(Array.isArray(r.reports) ? r.reports : []); setEnabled(!!r.enabled); setError(false); }
      else setError(true);
    });
  }, [hostOk, evalJsx, parseResult]);
  useEffect(() => { refresh(); }, [refresh]);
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
  const pending = rows.filter(r => r.delivery === "pending").length;
  return (
    <details className="panel" id="bugReportsBox" onToggle={refresh}>
      <summary className="panelTitle">{actions.t("reportsTitle")}</summary>
      <div className="hint">{actions.t("reportsNotice")}</div>
      <div className="hint">{actions.t("reportsDestination")}</div>
      <label className="checkbox">
        <input type="checkbox" checked={enabled} disabled={!hostOk} onChange={e => setConsent(e.target.checked)} />
        <span>{actions.t("reportsConsent")}</span>
      </label>
      <div className="hint">{actions.t("reportsState").replace("{count}", String(pending)).replace("{state}", actions.t(enabled ? "reportsOn" : "reportsOff"))}</div>
      {error && <div className="hint" role="alert">{actions.t("reportsError")}</div>}
      <button type="button" className="btn small" onClick={refresh}>{actions.t("reportsRefresh")}</button>
      {rows.length === 0 && <div className="hint">{actions.t("reportsEmpty")}</div>}
      {rows.map(row => <div className="field" key={row.reportId}>
        <div className="hint">{row.utc} · {row.stage}/{row.code} · {actions.t("reportsDelivery" + (row.delivery === "sent" ? "Sent" : row.delivery === "pending" ? "Pending" : "Local"))}</div>
        <button type="button" className="btn small" onClick={() => setSelected(selected === row.reportId ? "" : row.reportId)}>{actions.t("reportsView")}</button>{" "}
        <button type="button" className="btn small" onClick={() => remove(row.reportId)}>{actions.t("reportsDelete")}</button>
        {selected === row.reportId && <pre className="hint" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(row.report, null, 2)}</pre>}
      </div>)}
    </details>
  );
}
