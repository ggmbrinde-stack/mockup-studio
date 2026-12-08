import { hostBridge } from "../hooks/use-host";

type Stage = "export" | "bounds" | "launch" | "agent" | "placement" | "daemon_start" | "daemon_stop" | "cancellation";
type Code = "failed" | "skipped" | "empty_bounds" | "no_status" | "no_svg" | "timeout" | "login_required" | "doc_changed" | "cancelled" | "stop_failed";
type Stop = "not_requested" | "stopped" | "failed" | "unknown";
type ReportSettings = { warmDaemon?: boolean; batchWorkers?: number; pngLongSide?: number; vx?: object };
/* What the failure said, for the automatic report: the agent's message and its last state, when known. */
export type ReportDetail = { message?: string; agentState?: string };

/* The panel log lines (core-context registers them), so a report carries the run that led to it. */
let logSource: () => string[] = () => [];
export function setBugReportLogSource(fn: () => string[]) { logSource = fn; }

/* PNG size and the vectorizer.ai export choices, in one line (enums and numbers only). */
export function exportSettingsText(settings: ReportSettings): string {
  const vx: any = settings.vx || {};
  const onOff = (v: unknown) => (v ? "on" : "off");
  return [
    "PNG " + (Number(settings.pngLongSide) || 0) + " px",
    "preset " + String(vx.preset || "general"),
    "svg " + String(vx.svgVersion || "") + (vx.adobe ? " adobe" : ""),
    "draw " + String(vx.draw || ""), "stack " + String(vx.stack || ""), "group " + String(vx.group || ""),
    "curves " + String(vx.curves || ""), "line fit " + String(vx.lineFit || ""),
    "stroke " + String(vx.strokeWidth ?? "") + (vx.strokeFixed ? " fixed" : ""),
    "gap filler " + onOff(vx.gapFiller), "native shapes " + onOff(vx.nativeShapes), "fixed size " + onOff(vx.fixedSize),
  ].join(" · ");
}

export function recordBugReport(stage: Stage, code: Code, settings: ReportSettings, elapsedMs: number, daemonStop: Stop = "not_requested", detail: ReportDetail = {}) {
  if (!hostBridge.hostOk) return;
  const cancelled = stage === "cancellation";
  const data: Record<string, unknown> = { feature: stage.startsWith("daemon_") ? "daemon" : "vectorize", stage, code,
    warmChrome: settings.warmDaemon === true, workers: Math.max(1, Math.min(4, Number(settings.batchWorkers) || 1)),
    elapsedMs: Math.max(0, Math.min(3600000, Math.floor(elapsedMs || 0))), daemonStop };
  if (!cancelled) {
    let lines: string[] = [];
    try { lines = logSource().slice(-100).map((l) => String(l).slice(0, 400)); } catch { /* a report never needs the log */ }
    data.details = { message: String(detail.message || "").slice(0, 2000), agentState: String(detail.agentState || ""),
      exportSettings: exportSettingsText(settings), panelLog: lines };
  }
  try {
    hostBridge.evalJsx(`VB.reportEvent(${JSON.stringify(encodeURIComponent(JSON.stringify(data)))})`, (result: string) => {
      // Cancellations stay local; a failure report goes to the team in the background (host checks the switch).
      if (cancelled) return;
      let ok = false;
      try { ok = !!JSON.parse(String(result || "{}")).ok; } catch { ok = false; }
      if (ok) try { hostBridge.evalJsx("VB.reportSend ? VB.reportSend() : ''", () => {}); } catch { /* never interrupts a run */ }
    });
  } catch { /* reporting must never interrupt a run */ }
}
