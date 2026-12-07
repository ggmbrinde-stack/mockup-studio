# Mockup Studio: Handoff

Checkpoint **2026-12-07** (fresh Command Center). Older checkpoints live in Git history and
`docs/archive/HANDOFF_2026-12-02.md`. Goal and plan: `docs/ROADMAP.md`; speed work: `docs/PERFORMANCE_PLAN.md`.

## Current state (checked 2026-12-07)

- Branch `experimental`: team system (`2a6dee8`) and quick wins committed on top of `92deef4`, not
  pushed. `main` = tag `3.0.8` (reported 2026-12-04). Version 3.0.8. Panel bundle: `dist/assets/index-zPKPXd5h.js`.
- Uncommitted: only `tmp/` (an unreviewed side CMD: never commit or ship it).
- **Installed CEP copy matches the tree** (Installer: 42 runtime files, 0 hash mismatches; `job.js`
  re-synced after the 90 s change, `cmp` 0). The unused old bundle `index-CH96TYT0.js` is still in the
  installed folder; delete only with the user's OK.
- `coordination/` is ignored by Git; `complex-coding.md` was untracked 2026-12-07 (user's yes).
- `.installer-test-XtoTOg/` in the repo root: installer-test leftover, gitignored; delete only with OK.
- Sessions (2026-12-07), all idle: Coding, Complex Coding, REA (started by the Command Center), Installer,
  Reviewer, Release (started by AI Setup). REA evidence: `C:\Users\User\Videos\GGM\evidence\rea-mockup-studio\`.

## Recent work

| Change | Files | Status |
|---|---|---|
| Team system | `AGENTS.md`, `SKILLS.md`, `.claude/**`, `.gitignore` | Committed `2a6dee8` |
| Vectorize quick wins 1-4 of `docs/VECTORIZE_SPEED_IDEAS.md`: stall exit on the real progress bars (90 s), stricter done signal, parked Warm Chrome page, temp doc closed off the critical path | `agent/vectorizer/job.js`, `agent/daemon/server.js`, `host/batch.jsx`, `hooks/use-batch.ts`, `hooks/use-vectorizer.ts`, tests, `dist/` | Reviewed (no blockers), installed, user-tested, committed |
| Scoped Stop (`095622a`) | `host/agent.jsx`, `agent/run.js`, `use-vectorizer.ts` | Reviewed 2026-12-07 (no blockers; 2 rare should-fix), installed |

Analysis and reviews (outside Git), notes folder
`%APPDATA%\Claude\side-session-notes\local_1215c3e4-aa59-4e05-850b-fc3ec88a6227\`: `vectorize-flow-*.md`,
`vectorize-speed-ideas-*.md`, `quick-wins-review.md`, `stop-fix-review.md`.

## Verified

- 2026-12-07 user test in Illustrator (log pasted in chat): 3 runs, 9/9 placed, no stall. Our own time
  per item ~8.5 s → 5.3 s (1 item) and 3.4 s (in a batch); parked page load 2-4 ms; size check 0-1 ms;
  Stop during export closed the temp doc. Site time 8-45 s per item, so the stall limit went to 90 s.
- 2026-12-07 quick wins, re-run by the Command Center: build, verify, `verify-all`, `verify-host`,
  `test-vectorization`, `test-daemon-cancel`, `test-sign-in-launcher`, `node --check`: all 0.

- 2026-12-07 (this session): `node -e "JSON.parse(...team.json)"` 0; `AGENTS.md` 199 lines; every
  role in `team.json` has an `AGENTS.md` row, a `SKILLS.md` block and an existing role file (script) 0;
  `git check-ignore -v coordination/handoffs/x.md` 0 (`.gitignore:36`); `git diff --quiet -- CLAUDE.md
  .claude/settings.json` 0.
- 2026-12-05 (reported by Complex Coding, not re-run): `node tools/verify-all.cjs` 0,
  `node ../tools/verify-host.cjs` 0, `test-vectorization` 0, `test-daemon-cancel` 0 (known timing flake),
  `test-sign-in-launcher` 0. Real Illustrator export: 4 items 11 s → 6.2 s, PNGs byte-identical.

## Not verified

- The stall exit on a real stall (no stall happened in the 2026-12-07 test), and a Stop while vectorizing.
- **The 12-05 stall ("Processamento 1%") did not occur on 2026-12-07**; cause still unproven (suspected:
  client identity of the headless Chrome, or 2-worker bursts). Evidence: `Documents\VectorizerBridge\agent-debug\slow-vectorize-2026-12-05T17-0*`.
- Reviewer M1 of stability step 2 (ExtendScript read share mode).
- The team system has not yet been used by a fresh specialist session.

## Where findings live (outside Git)

Shared notes `%APPDATA%\Claude\side-session-notes\local_d8f60ab2-cb43-4d7d-b5d8-3a2d2ad1bf0e\`:
`vectorizer-ai-study-2026-12-05.md`, `stability-audit-2026-12-05.md`, `speed-and-bugs-analysis-2026-12-04.md`.

## Decisions to preserve

- Reliability and speed of the vectorize pipeline before features (user, 2026-12-05).
- Never lower image quality or size to save time; no document kept open between batches (2026-12-05).
- The vectorizer.ai study stays read-only; no extra uploads without the user's OK (risk of a block).
- **Identity fix is stopped by the user** (2026-12-07); do not resume it without the user's word.
- Team system as in BOG Studio; no subagents for project work (user, 2026-12-07).
- Colleagues get only `main`/stable builds. Work happens in this checkout. English only. `dist/` is
  committed; the installer stays one `.cmd`; publishing stays disabled; no tags or releases unasked.

## Open decisions (user)

1. Push the quick-wins commit on `experimental`.
2. Next speed step from `docs/VECTORIZE_SPEED_IDEAS.md` (proposed: overlap export with upload; reuse SVG for repeats).
3. Batch behaviour after a stalled item: keep uploading the rest (today) or stop the batch.
4. Workers: the user's setting is 2; parallel jobs took 42-45 s on 2026-12-07. Identity fix stays stopped.
5. Older items: commit-build CI target, README wording, `INSTALL.md` language, versioning `..\design\`
   and `..\tools\`, bug report endpoint, branch protection; Org Manager team board for this folder.

## Next action

1. With the user's yes: push `experimental` (Command Center).
2. The speed step the user picks: Complex Coding builds, Reviewer checks, Installer syncs, user tests.
3. Reviewer should-fix items left for later: 2 rare Stop cases (`stop-fix-review.md`).

## First message for a fresh session of each role

Start each in this folder, named `Mockup Studio · <Role>`, with the model and effort from `AGENTS.md`.
Paste the block as the first message. The Reviewer gets a review brief instead of a handoff.

```text
You are Mockup Studio · Command Center. AGENTS.md is loaded. Read HANDOFF.md, your block in SKILLS.md
and coordination/handoffs/command-center.md if it exists; check Git against HANDOFF.md. Then list
what you read and any mismatch, and wait. No subagents; no commit, push or session start without my yes.
```

```text
You are Mockup Studio · Coding. Read .claude/agents/coder.md, your block "Coding and Complex Coding"
in SKILLS.md and coordination/handoffs/coding.md if it exists. Then list what you read and wait for
a brief from the Command Center. No subagents.
```

```text
You are Mockup Studio · Complex Coding. Read .claude/agents/coder.md, your block "Coding and Complex
Coding" in SKILLS.md and coordination/handoffs/complex-coding.md. Then list what you read and wait for
a brief. Do not resume the identity fix without my word. No subagents.
```

```text
You are Mockup Studio · Installer. Read .claude/agents/installer.md, your block "Installer" in SKILLS.md
and coordination/handoffs/installer.md if it exists. Then list what you read and wait for a brief.
No subagents.
```

```text
You are Mockup Studio · REA. Read .claude/agents/rea.md, your block "REA" in SKILLS.md and
coordination/handoffs/rea.md if it exists. Then list what you read and wait for a brief. No uploads,
sign-ins or live captures without my OK. No subagents.
```

```text
You are Mockup Studio · Reviewer, fresh for one review. Read .claude/agents/reviewer.md and your block
"Reviewer" in SKILLS.md (no handoff file). Then list what you read and wait for the review brief.
No subagents; read-only.
```

```text
You are Mockup Studio · Release. Read .claude/agents/release.md, your block "Release" in SKILLS.md and
coordination/handoffs/release.md if it exists. Then list what you read and wait. Every merge, tag,
push and release needs my yes. No subagents.
```

```text
You are Mockup Studio · Tickets. Read .claude/agents/tickets.md, your block "Tickets" in SKILLS.md and
coordination/handoffs/tickets.md if it exists. Then list what you read and wait for a brief. Notion
writes only with my yes. No subagents.
```

```text
You are Mockup Studio · Documentation. Read .claude/agents/docs.md, your block "Documentation" in
SKILLS.md and coordination/handoffs/documentation.md if it exists. Then list what you read and wait
for a brief. No subagents.
```

The Boss is the AI Setup session; it is set up by the user, not from this file.

## Resume

Read `AGENTS.md`, then this file. Confirm `git status`, `git log -1` and the claims above before relying
on them. Do not commit, push or publish without approval.
