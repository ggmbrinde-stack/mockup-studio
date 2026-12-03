import { hostBridge } from "../hooks/use-host";

type Stage = "export" | "bounds" | "launch" | "agent" | "placement" | "daemon_start" | "daemon_stop" | "cancellation";
type Code = "failed" | "skipped" | "empty_bounds" | "no_status" | "no_svg" | "timeout" | "login_required" | "doc_changed" | "cancelled" | "stop_failed";
type Stop = "not_requested" | "stopped" | "failed" | "unknown";

export function recordBugReport(stage: Stage, code: Code, settings: { warmDaemon?: boolean; batchWorkers?: number }, elapsedMs: number, daemonStop: Stop = "not_requested") {
  if (!hostBridge.hostOk) return;
  const data = { feature: stage.startsWith("daemon_") ? "daemon" : "vectorize", stage, code,
    warmChrome: settings.warmDaemon === true, workers: Math.max(1, Math.min(4, Number(settings.batchWorkers) || 1)),
    elapsedMs: Math.max(0, Math.min(3600000, Math.floor(elapsedMs || 0))), daemonStop };
  try { hostBridge.evalJsx(`VB.reportEvent(${JSON.stringify(encodeURIComponent(JSON.stringify(data)))})`, () => {}); } catch { /* reporting must never interrupt a run */ }
}
