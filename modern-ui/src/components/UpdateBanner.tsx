import { useState } from "react";
import { useCore } from "../context/core-context";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

export function UpdateBanner() {
  const { state, actions } = useCore();
  const u = state.update;
  const [open, setOpen] = useState(false);
  const selected = u.targets.find(t => t.id === u.selectedId);
  const batchLive = !!(state.busy || state.waiting || state.batch);
  const ver = selected ? selected.version + (selected.commit ? " · " + selected.commit.slice(0, 10) : "") : "";
  if (state._updateDismissed) return null;
  let text = "";
  let showButton = false;
  if (u.downloading) { text = actions.t("updateDownloading"); showButton = true; }
  else if (u.staged) text = actions.t("updateDone").replace("{version}", u.stagedVersion || u.remoteVersion || "");
  else if (u.available && selected) {
    text = actions.t("updateBannerText").replace("{version}", selected.version + (selected.commit ? " · " + selected.commit.slice(0, 10) : ""));
    showButton = true;
  } else return null;

  return (
    <div id="updateBanner" className="update-banner">
      <span id="updateBannerText" className="update-banner-text">{text}</span>
      {showButton && (
        <button
          id="updateBannerBtn"
          className="btn primary"
          type="button"
          disabled={u.downloading}
          onClick={() => setOpen(true)}
        >
          {actions.t("updateBannerBtn").replace("{version}", ver)}
        </button>
      )}
      <button
        id="updateBannerClose"
        className="btn small"
        type="button"
        aria-label={actions.t("updateBannerDismiss")}
        onClick={() => {
          try { sessionStorage.setItem("vb_update_dismissed", "1"); } catch { }
          actions.setState({ _updateDismissed: true });
        }}
      >
        &#x2715;
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{actions.t("updateDialogTitle").replace("{version}", ver)}</DialogTitle>
            <DialogDescription>{actions.t("updateDialogWarn")}</DialogDescription>
          </DialogHeader>
          <div className="hint" id="updateDialogNotes">{u.notes || actions.t("updateNoNotes")}</div>
          {batchLive && <div className="hint">{actions.t("updateFinishFirst")}</div>}
          <DialogFooter>
            <button className="btn small" type="button" onClick={() => setOpen(false)}>{actions.t("cancel")}</button>
            <button id="updateDialogGo" className="btn primary" type="button" disabled={batchLive || u.downloading}
              onClick={() => { setOpen(false); (window as any).VBPanel?.vectorizer?.startUpdate?.("apply", u.channel, u.selectedId); }}>
              {actions.t("updateDialogGo")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
