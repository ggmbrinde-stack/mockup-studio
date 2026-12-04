import { useCore } from "../context/core-context";
import { useState } from "react";
import { commitsChannelEnabled, setCommitsChannelEnabled } from "../lib/update-channel";
import { isOlderStableTarget, isTargetInstalled } from "../lib/update-check-display";

export function UpdatesPanel() {
  const { state, actions } = useCore();
  const u = state.update;
  const [commitsOn, setCommitsOn] = useState(commitsChannelEnabled);
  const toggleCommits = (e: React.MouseEvent) => {
    if (!e.altKey) return;
    e.preventDefault();
    const on = !commitsOn;
    setCommitsChannelEnabled(on);
    setCommitsOn(on);
    if (!on && u.channel !== "stable") {
      actions.setState({ updateArmed: false, update: { ...u, channel: "stable", targets: [], selectedId: "", available: false, notes: "", statusText: "" } });
      v()?.startUpdate?.("check", "stable");
    }
  };
  const controlsDisabled = u.checking || u.downloading || u.needsRestart;
  const batchLive = !!(state.busy || state.waiting || state.batch);
  const applyDisabled = controlsDisabled || batchLive;
  const selected = u.targets.find(target => target.id === u.selectedId);
  const older = isOlderStableTarget(selected, u.channel, state._appVersion);
  const canApply = !!selected && !older && !isTargetInstalled({ ...selected, channel: u.channel }, state._appVersion, u.installedCommit);
  const v = () => (window as any).VBPanel?.vectorizer;
  const openReleaseNotes = () => {
    const repo = ((window as any).VBADMIN && (window as any).VBADMIN.updateRepo) || "ggmbrinde-stack/mockup-studio";
    const url = "https://github.com/" + repo + "/releases";
    try {
      const cep = (window as any).cep;
      if (cep && cep.util && cep.util.openURLInDefaultBrowser) { cep.util.openURLInDefaultBrowser(url); return; }
    } catch { }
    try { window.open(url, "_blank"); } catch { }
  };
  return (
    <details className="panel" id="updatesBox" open>
      <summary className="panelTitle" onClick={toggleCommits}>{actions.t("updatesTitle")}</summary>
      <div className="hint" id="updateVersionText">
        {state._appVersion ? actions.t("updatesCurrent").replace("{version}", state._appVersion) : ""}
        {" · " + actions.t("updatesInstalledCommit").replace("{commit}", u.installedCommit ? u.installedCommit.slice(0, 10) : actions.t("updatesUnknownCommit"))}
      </div>
      {commitsOn && <div className="field">
        <label htmlFor="updateChannel">{actions.t("updatesChannel")}</label>
        <select id="updateChannel" value={u.channel} disabled={controlsDisabled} onChange={e => {
          const channel = e.target.value === "commits" ? "commits" : "stable";
          actions.setState({ updateArmed: false, update: { ...u, channel, targets: [], selectedId: "", available: false, notes: "", statusText: "" } });
          v()?.startUpdate?.("check", channel);
        }}>
          <option value="stable">{actions.t("updatesStable")}</option>
          <option value="commits">{actions.t("updatesCommits")}</option>
        </select>
      </div>}
      {u.targets.length > 0 && <div className="field">
        <label htmlFor="updateTarget">{actions.t("updatesSelectTarget")}</label>
        <select id="updateTarget" value={u.selectedId} disabled={controlsDisabled} onChange={e => actions.setState({ updateArmed: false, update: { ...u, selectedId: e.target.value, available: false } })}>
          <option value="" disabled>{actions.t("updatesChooseTarget")}</option>
          {u.targets.map(target => <option key={target.id} value={target.id} disabled={isOlderStableTarget(target, u.channel, state._appVersion)}>
            {target.version + (target.commit ? " · " + target.commit.slice(0, 10) + " · " + target.date : "")}
          </option>)}
        </select>
        {selected && <div className="hint" id="updateSelectedText">{actions.t("updatesSelected")}: {selected.version}{selected.commit ? " · " + selected.commit.slice(0, 10) + " · " + selected.date : ""}</div>}
      </div>}
      {older && <div className="hint" id="updateOlderText">{actions.t("updatesOlderVersion")}</div>}
      <div className={u.notes ? "updateNotes show" : "updateNotes"} id="updateNotes">{u.notes}</div>
      <div className="actions">
        <button id="whatsNewBtn" className="btn small" type="button" aria-haspopup="dialog">{actions.t("whatsNewBtn")}</button>
        <button id="releaseNotesBtn" className="btn small" type="button" onClick={openReleaseNotes}>{actions.t("releaseNotes")}</button>
        <button id="checkUpdateBtn" className="btn small" disabled={controlsDisabled} onClick={() => v()?.startUpdate?.("check", u.channel)}>{actions.t("checkUpdates")}</button>
        {canApply && (
          <button id="applyUpdateBtn" className="btn small" disabled={applyDisabled} onClick={() => v()?.armOrApplyUpdate?.(u.channel, u.selectedId)}>
            {state.updateArmed ? actions.t("updateConfirm") : actions.t("updateNow")}
          </button>
        )}
        {u.backups.some(b => b.valid) && (
          <button id="restoreUpdateBtn" className="btn small" disabled={applyDisabled} onClick={() => v()?.armOrRestoreUpdate?.(u.channel, u.selectedBackup)}>{state.updateRestoreArmed ? actions.t("updatesConfirmRestore") : actions.t("restorePrevious")}</button>
        )}
      </div>
      {u.backups.length > 0 && <div className="field">
        <label htmlFor="updateBackup">{actions.t("updatesRestorePoint")}</label>
        <select id="updateBackup" value={u.selectedBackup} disabled={controlsDisabled} onChange={e => actions.setState({ update: { ...u, selectedBackup: e.target.value } })}>
          {u.backups.map(b => <option key={b.id} value={b.id} disabled={!b.valid}>
            {b.valid ? b.version + (b.commit ? " · " + b.commit.slice(0, 10) : " · " + actions.t("updatesUnknownCommit")) + " · " + b.id
              : b.id + " · " + actions.t("updatesInvalidBackup") + ": " + b.reason}
          </option>)}
        </select>
      </div>}
      {batchLive && <div className="hint" id="updateBatchHint">{actions.t("updateFinishFirst")}</div>}
      <div className="hint" id="updateStatusText">{u.statusText}</div>
      {u.needsRestart && <div className="updateWarn" id="updateRestartWarn">{actions.t("updateRestartWarn")}</div>}
    </details>
  );
}
