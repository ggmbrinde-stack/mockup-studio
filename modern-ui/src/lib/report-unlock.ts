/* Unlocking the shipped Notion key (Brief G). The panel starts `node bug-reports.js --unlock` itself through CEP's
   process API and writes the team password to its stdin with `cep.process.stdin(pid, data)` (CEP 9-12 call it
   `stdin`; there is no `writeStdin`, see CEP-Resources CEPEngine_extensions.js): the password never goes through the host (ExtendScript
   could only pass it in a file or on a command line), never into argv, a file, the log or settings. */

export type UnlockResult = { ok: boolean; state?: string; error?: string };

export type CepProcess = {
  createProcess: (...args: string[]) => any;
  stdout: (pid: number, callback: (data: string) => void) => any;
  stdin: (pid: number, data: string) => any;
  onquit?: (pid: number, callback: () => void) => any;
  terminate?: (pid: number) => any;
};

/* CEP's process API, or null when this CEP build has none. */
export function cepProcess(): CepProcess | null {
  try {
    const p = (window as any).cep && (window as any).cep.process;
    return p && typeof p.createProcess === "function" && typeof p.stdout === "function" && typeof p.stdin === "function" ? p : null;
  } catch { return null; }
}

/* How long the Unlock button rests after `failures` wrong passwords in a row: a short pause, then a longer one. */
export function unlockWaitMs(failures: number): number {
  return failures >= 5 ? 60000 : failures > 0 ? 2000 : 0;
}

/* Runs one unlock. `done` is called exactly once with the agent's one-line JSON answer, or an error. */
export function runUnlock(proc: CepProcess, node: string, script: string, password: string,
  done: (result: UnlockResult) => void, timeoutMs = 60000): void {
  let finished = false, out = "", pid = -1;
  const finish = (r: UnlockResult) => {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    done(r);
  };
  const timer = window.setTimeout(() => {
    try { if (pid >= 0 && proc.terminate) proc.terminate(pid); } catch { }
    finish({ ok: false, error: "timeout" });
  }, timeoutMs);
  if (!node || !script || !password) { finish({ ok: false, error: !password ? "wrong" : "launch" }); return; }
  try {
    const started = proc.createProcess(node, script, "--unlock");
    pid = typeof started === "number" ? started : started && !started.err && typeof started.data === "number" ? started.data : -1;
  } catch { pid = -1; }
  if (pid < 0) { finish({ ok: false, error: "launch" }); return; }
  // The agent's one-line JSON answer, or "failed" for anything else.
  const answer = (line: string) => {
    try {
      const r = JSON.parse(line);
      finish(r && typeof r.ok === "boolean" ? { ok: r.ok, state: r.state, error: r.error } : { ok: false, error: "failed" });
    } catch { finish({ ok: false, error: "failed" }); }
  };
  // CEP answers {err}: non-zero means the call did not take. End the child (it would wait on stdin) and stop now.
  const refused = (res: any) => {
    if (!res || !res.err) return false;
    try { if (proc.terminate) proc.terminate(pid); } catch { }
    finish({ ok: false, error: "launch" });
    return true;
  };
  try {
    const reading = proc.stdout(pid, (data: string) => {
      out += String(data || "");
      const nl = out.indexOf("\n");
      if (nl >= 0) answer(out.slice(0, nl));
    });
    if (refused(reading)) return;
    // On exit, an answer that came without its newline (or in a last chunk) still counts.
    if (proc.onquit) proc.onquit(pid, () => window.setTimeout(() => {
      const rest = out.trim();
      if (rest) answer(rest); else finish({ ok: false, error: "failed" });
    }, 500));
    refused(proc.stdin(pid, password + "\n"));
  } catch { finish({ ok: false, error: "launch" }); }
}
