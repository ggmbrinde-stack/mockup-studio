import { useCore } from "../context/core-context";

export function VectorizeButton() {
  const { state, actions } = useCore();
  return (
    <>
      <button
        id="vectorizeBtn"
        className="btn primary"
        onClick={() => (window as any).VBPanel?.queue?.vectorize?.()}
        disabled={!state._hostOk || state.busy || state.waiting || state.login || state.update.downloading}
      >
        {actions.t("vectorizeBtn")}
      </button>
      {state.update.downloading && <div className="hint" id="vectorizePausedHint">{actions.t("updateVectorizePaused")}</div>}
      <div className="hint">{actions.t("vectorizeHint")}</div>
    </>
  );
}
