# Mockup Studio: Handoff

Checkpoint **2026-12-07** (Command Center). Older checkpoints live in Git history and
`docs/archive/HANDOFF_2026-12-02.md`. Goal and plan: `docs/ROADMAP.md`; speed work: `docs/PERFORMANCE_PLAN.md`.

## Current state (checked 2026-12-07)

- Branch `experimental`, HEAD `800ab30` (stability steps 1-5), **1 commit not pushed**. `main` = tag
  `3.0.8` = latest GitHub release (reported 2026-12-04). Version 3.0.8.
- Uncommitted: 16 entries (11 M, 1 D, 4 untracked: `coordination/`, `dist/assets/index-Br-Eam5R.js`,
  `docs/PERFORMANCE_PLAN.md`, `tmp/`). `tmp/` is an unreviewed side CMD: never commit or ship it.
- Panel bundle in the tree: `dist/assets/index-Br-Eam5R.js`.
- **Installed CEP copy is mixed:** `host/batch.jsx`, `host/core.jsx` match the tree; installed
  `agent/vectorizer/job.js` is the reviewed hang-fix version (not the tree's); installed bundle is
  `index-CH96TYT0.js` (PERF lines, without the Stop fix); `host/agent.jsx`, `agent/run.js` are the
  `800ab30` versions. A full sync waits on review of the Stop fix and stall detection.
- `.installer-test-XtoTOg/` in the repo root: a leftover from an installer test, gitignored. Delete only
  with the user's OK.
- All specialist sessions are stopped (user, 2026-12-05 "stop all sessions"; Complex Coding told
  2026-12-07 not to continue the identity fix).

## Work in the tree (uncommitted)

| Change | Files | Status |
|---|---|---|
| Export step timers + PERF log lines (`PERF batch-start/item/batch-summary`) | `host/batch.jsx`, `host/core.jsx`, `modern-ui/src/hooks/use-batch.ts` | Reviewed, installed |
| One temp document per batch (paste, export, delete; no switch per item) | `host/batch.jsx`, `host/core.jsx` | Reviewed, real-Illustrator byte-identical PNGs, installed |
| Size-dialog skip by the PNG's own pixel count (`pngPixels`) | `agent/vectorizer/job.js` | Reviewed, installed |
| Hang fix: Node-side `pollPage`, upload ack, slow-state snapshots, `PAGE_CLOSED` | `agent/vectorizer/job.js`, `tools/test-vectorization.cjs` | Reviewed, installed |
| Scoped Stop: `viaDaemon`/`oneShot` markers, `VB._agentStopPath`, `agentStopAll(pathList)`, kill only own one-shot runs by command line, skip sign-in files | `host/agent.jsx`, `agent/run.js`, `job.js`, `use-vectorizer.ts`, `tools/test-daemon-cancel.cjs`, `dist/` | Offline checks pass; **not reviewed, not installed** |
| Stall detection (heuristic `PROGRESS_PROBE`, 60 s stall error) | `job.js`, `tools/test-vectorization.cjs` | **Not reviewed, not installed**; probe likely never matches the real DOM |
| Docs | `docs/ROADMAP.md`, `docs/PERFORMANCE_PLAN.md` | Done |

Per-change detail, wrong turns and the identity-fix plan: `coordination/handoffs/complex-coding.md`.

## Verified

- 2026-12-05 (reported by Complex Coding, after the last code change; not re-run since):
  `node tools/verify-all.cjs` 0, `node ../tools/verify-host.cjs` 0, `test-vectorization` 0,
  `test-daemon-cancel` 0, `test-sign-in-launcher` 0, `node --check` on touched agent JS 0.
  `verify-all` takes ~100 s; `test-daemon-cancel` has a known timing flake (passes on re-run).
- 2026-12-05 real Illustrator (COM, `Documents\VectorizerBridge\test\export-test.ai`): export ~3.4 s →
  ~1.5 s per item after the first; 4 items 11 s → 6.2 s; PNGs byte-identical.
- 2026-12-05 Test A: manual vectorize in the visible Sign-in Chrome on `vectorizer-profile` works, so the
  account and profile are fine.

## Not verified

- A real vectorize batch after the hang, stall and Stop changes; a real Stop in Illustrator.
- **Open bug:** vectorizer.ai stalls uploads from the headless app Chrome ("Processamento 1%"); likely
  bot detection of the client identity (hard-coded UA Chrome/156 vs real 158; bare-string `setUserAgent`
  wipes Sec-CH-UA). Evidence: `Documents\VectorizerBridge\agent-debug\slow-vectorize-2026-12-05T17-0*`.
- Reviewer M1 of stability step 2 (ExtendScript read share mode).

## Where findings live (outside Git)

Shared notes `%APPDATA%\Claude\side-session-notes\local_d8f60ab2-cb43-4d7d-b5d8-3a2d2ad1bf0e\`:
`vectorizer-ai-study-2026-12-05.md` (real site ids, WebSocket protocol, size limit 3,145,828 px,
identity hypothesis, pacing note), `stability-audit-2026-12-05.md`, `speed-and-bugs-analysis-2026-12-04.md`.

Per session, state held only in its context (nothing else outside Git or these files):
- **Coding:** nothing. **Installer:** nothing. **Release:** nothing.
- **Complex Coding:** everything written to `coordination/handoffs/complex-coding.md`.
- **Reviewer:** its Stop-fix review was stopped before it reported; no findings exist. Re-run it fresh.
- **vectorizer.ai study:** findings in `vectorizer-ai-study-2026-12-05.md`; the REA pass was
  interrupted and its unfinished parts are lost.

## Decisions to preserve

- Reliability and speed of the vectorize pipeline before features (user, 2026-12-05).
- Never lower image quality or size to save time; no document kept open between batches (2026-12-05).
- The vectorizer.ai study stays read-only; no extra uploads without the user's OK (risk of a block).
- Colleagues get only `main`/stable builds. Work happens in this checkout. English only.
- `dist/` is committed; the installer stays one `.cmd`; publishing stays disabled; no tags or releases
  unasked. Specialists are standing sessions `Mockup Studio · <Role>` (see `AGENTS.md`).

## Open decisions (user)

1. **Commit split** for the uncommitted work (proposed 2026-12-07, awaiting a yes) and the push.
2. **Identity fix** (coherent UA + `userAgentMetadata`, `offsetParent` fix, real progress ids, size
   limit, S5): resume or not; **Test B** (one real upload) needs the user's OK.
3. **Pacing:** 1 worker and a gap between items as the default, or keep today's.
4. Lighter browser than Chrome (user idea, 2026-12-05): not studied; Puppeteer needs Chromium-family.
5. Older items: commit-build CI target, README wording, `INSTALL.md` language, versioning `..\design\`
   and `..\tools\`, bug report endpoint, branch protection.

## Next action

1. With the user's yes: commit and push (Command Center).
2. Reviewer pass on the Stop fix and stall detection (fresh Reviewer session), then Installer syncs the
   reviewed files and checks parity.
3. If the user resumes it: identity fix by a fresh Complex Coding session from its handoff note, then a
   real batch and Stop in Illustrator after a full restart.

## Resume

Read `AGENTS.md`, then this file. Confirm `git status`, `git log -1` and the claims above before relying
on them. Do not commit, push or publish without approval.
