export function startSignIn(
  evaluate: (script: string, callback?: (result: string) => void) => void,
  mode: "login" | "autologin",
  onWaiting: () => void,
  onResult: (result: string) => void,
) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let stopped = false;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = setTimeout(() => {
    cancel();
    onResult("timeout");
  }, 33000);

  function cancel() {
    if (cancelled) return;
    cancelled = true;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(timeout);
    evaluate(`VB.signInHandover('cancel', '${id}')`);
  }

  function poll(polling: boolean) {
    evaluate(`VB.signInHandover('${mode}', '${id}', ${polling})`, (result) => {
      if (stopped) return;
      if (result === "waiting") {
        onWaiting();
        timer = setTimeout(() => poll(true), 500);
        return;
      }
      stopped = true;
      clearTimeout(timeout);
      onResult(result);
    });
  }

  timer = setTimeout(() => poll(false), 0);
  return { cancel, statusScript: `VB.signInStatus('${id}')` };
}
