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

export type SignInResult = "signedIn" | "signedOut" | "unknown";

/* Runs the agent's windowless sign-in check and reports its result once; any failure to
   start or answer is "unknown", never "signedIn". */
export function checkSignIn(
  evaluate: (script: string, callback?: (result: string) => void) => void,
  onResult: (result: SignInResult, reason: string) => void,
) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => { stopped = true; clearTimeout(timer); clearTimeout(timeout); };
  const finish = (result: SignInResult, reason: string) => {
    if (stopped) return;
    stop();
    onResult(result, reason);
  };
  const timeout = setTimeout(() => finish("unknown", "timeout"), 120000);

  function poll() {
    evaluate(`VB.signInStatus('${id}')`, (text) => {
      if (stopped) return;
      let s: any = null;
      try { s = JSON.parse(text); } catch { s = null; }
      if (s && s.state === "checked") {
        finish(s.signIn === "signedIn" || s.signIn === "signedOut" ? s.signIn : "unknown", String(s.reason || ""));
        return;
      }
      timer = setTimeout(poll, 700);
    });
  }

  evaluate(`VB.signInCheck('${id}')`, (started) => {
    if (stopped) return;
    if (started !== "started") { finish("unknown", String(started || "")); return; }
    timer = setTimeout(poll, 700);
  });
  return { cancel: stop };
}
