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
