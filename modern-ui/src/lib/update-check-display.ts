/* A saved agent-update.json result may describe a previous installation or release.
   Only a check started by this panel session can announce an available/latest release. */
export function isFreshUpdateCheck(result: any, installedVersion: string, checkStartedAt: number): boolean {
  return checkStartedAt > 0
    && Number(result.time) >= checkStartedAt
    && String(result.current || "") === installedVersion
    && !!installedVersion;
}
export function isTargetInstalled(target: { channel: string; version: string; commit: string } | undefined,
  installedVersion: string, installedCommit: string): boolean {
  if (!target) return true;
  return target.channel === "commits" ? !!target.commit && target.commit === installedCommit
    : target.version === installedVersion && !installedCommit;
}

/* True when a stable target is older than the installed build: the updater never applies it. */
export function isOlderStableTarget(target: { version: string } | undefined, channel: string, installedVersion: string): boolean {
  if (!target || channel === "commits") return false;
  const a = String(target.version).split(".").map(Number), b = String(installedVersion).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0); }
  return false;
}

export function updateRunStatus(result: any, text: (key: string, version?: string) => string): string {
  switch (result.state) {
    case "downloading": return text("updateDownloading");
    case "installing": return text(result.restoring ? "updateRestoring" : "updateInstalling");
    case "done": return text("updateDone", result.version);
    case "restored": return text("updateRestored", result.version);
    case "timeout": return text("updateTimeout");
    case "error": {
      let message = text("updateFailed") + " " + (result.message || "");
      if (result.rollbackError) message += " " + text("updateRollbackFailed") + " " + result.rollbackError;
      if (result.rollbackError && result.backup) message += " " + text("updateBackupKept") + " " + result.backup;
      return message;
    }
    default: return "";
  }
}

export function updateCheckDisplay(
  result: any,
  installedVersion: string,
  checkStartedAt: number,
  text: (key: string, version?: string) => string,
) {
  const fresh = isFreshUpdateCheck(result, installedVersion, checkStartedAt) && !!result.latest;
  if (!fresh) {
    return { available: false, remoteVersion: "", statusText: text("updateCheckAgain"), notes: "" };
  }
  const latest = String(result.latest);
  const raw = result.notes ? String(result.notes).replace(/\r\n/g, "\n").trim() : "";
  return {
    available: result.state === "available",
    remoteVersion: latest,
    statusText: text(result.state === "available" ? "updateAvailable" : "updateUpToDate", latest),
    notes: raw ? "v" + latest.replace(/^v/i, "") + " - " + raw.replace(/[\r\n]+/g, " \u2022 ") : "",
  };
}

/* Restore-point label: version plus the local date/time parsed from the backup id
   (<version>-<ISO stamp with : and . replaced by ->, UTC). Falls back to the id. */
export function backupLabel(b: { id: string; version?: string }): string {
  const m = /^(.*?)-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-\d+Z$/.exec(b.id);
  if (!m) return (b.version || "") + " · " + b.id;
  const d = new Date(m[2] + "T" + m[3] + ":" + m[4] + ":" + m[5] + "Z");
  const p = (n: number) => String(n).padStart(2, "0");
  return (b.version || m[1]) + " · " + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
