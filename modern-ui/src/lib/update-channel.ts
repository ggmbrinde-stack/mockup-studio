/* The "commit builds" update channel is an owner-only tool. It stays off unless this key is set
   on the PC itself (localStorage, never shipped); Alt+click on the Updates title toggles it. */
const KEY = "vb_commits_channel";

export function commitsChannelEnabled(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function setCommitsChannelEnabled(on: boolean): void {
  try { if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY); } catch { }
}

/* Every check, apply and restore goes through this: a colleague can never end up on "commits". */
export function effectiveChannel(channel: string): "stable" | "commits" {
  return channel === "commits" && commitsChannelEnabled() ? "commits" : "stable";
}
