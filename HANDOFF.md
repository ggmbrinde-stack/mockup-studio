# Mockup Studio: Handoff

Checkpoint **2026-12-09, evening** (Command Center), after the 3.0.10 release. Older checkpoints live in Git
history and `docs/archive/`. Milestone records: `docs/archive/MILESTONE_3.0.9.md`, `MILESTONE_3.0.10.md`
(Documentation, in progress). Goal and plan: `docs/ROADMAP.md`; speed work: `docs/PERFORMANCE_PLAN.md`,
`docs/VECTORIZE_SPEED_IDEAS.md`.

## Current state (checked 2026-12-09)

- **3.0.10 is released.** `main` = `experimental` = tag `3.0.10` (annotated `842e491b`) → `4fc7754`, pushed, no
  unpushed commits. GitHub release 3.0.10 is latest (not draft or pre-release), with 2 assets:
  `mockup-studio-3.0.10.zip` `sha256:eba2a11e…` (386,724 B, 58 files) and `Install-Mockup-Studio.cmd` `sha256:a57ff41d…`.
- Manifest 3.0.10. Bundle `dist/assets/index-f5-b7OxL.js` (the only one). Installed CEP copy = 3.0.10; its
  `dist/` and changed agent/host files match the repo (`diff -rq`, `cmp`).
- Working tree: only `tmp/` untracked (unreviewed side CMD; never commit or ship it).
- `mockup-studio-3.0.10.zip` sits at the repo root (gitignored).
- **Credential:** the repo's plain `agent/notion-report.local.json` was deleted 2026-12-09; the installed copy
  keeps its unlocked key. Never read, print or commit `*.local.json`. The team password is never written down.
- Sessions: the Command Center and all specialists were renewed 2026-12-09. Specialists are nested under
  this Command Center in sidebar section `Mockup_Studio`. The Reviewer is started fresh per review.

## What 3.0.10 changed (since 3.0.9)

| Area | Change | Status |
|---|---|---|
| Error reports | `host/reports.jsx`: an unquoted ES3 `export` key stopped the file loading; the Settings status line has a colour dot | Real Illustrator: On/Off toggle works |
| Warm Chrome record | BOM-tolerant shared reader, rename retry ~1.2 s, atomic ctl start record, self-heal to `agent-daemon.json.bad-<ts>` only after 3 quiet min and with a free profile `lockfile` | Tests only; the colleague's real file not seen |
| Save wait | `VB.ping` 1 s before a batch; while Illustrator is busy it waits up to 2 min, then starts (`lib/host-ready.ts`) | Tests and mock only |
| CI | `tools/test-updater.cjs` lock-fixture wait 30 s (`e663dbd`) | Commit builds green since |

Reviews (notes folder `%APPDATA%\Claude\side-session-notes\local_187ae32f-02d3-45aa-9842-1201c4db9dac\`):
`review-3.0.10-reports-daemon.md`, `review-3.0.10-round2.md` (no blockers; S1, N1, N4, R1, R4 fixed).

## Verified (2026-12-09)

- `node tools/verify-all.cjs` 0 (9/9), `npm --prefix modern-ui run verify` 0, `node tools/test-bug-reports.cjs` 0,
  `node ../tools/verify-host.cjs` 0 (Command Center, on the final tree before release).
- `node tools/test-updater.cjs` 0 in PowerShell (it fails in Git Bash: GNU tar path issue).
- Commit builds: run 48281715822 (`e663dbd`) and 48332308242 (`4fc7754`) success.
- `git ls-remote` and `gh api …/releases/latest`: refs, tag, assets and digests as above; notes contain no key.
- A real 3.0.9 updater (`git archive 3.0.9` in the scratchpad, `node agent/update.js --action check`) exit 0:
  state `available`, 3.0.9 → 3.0.10.
- User in real Illustrator on the installed candidate: Error reports On → Off → On; Warm Chrome batches 9/9 and
  1/1 placed; a Stop gave a local cancellation report; `Documents\VectorizerBridge\bug-reports\` now exists.
- Installer (reported): CMD payload 0 mismatches, 0 `*.local.json`, `.enc.json` included; ZIP 58 files match.

## Not verified

- Ctrl+S during Vectorize in real Illustrator (the user deferred it; the release notes say so).
- A colleague's real update to 3.0.10, and whether the colleague's broken `agent-daemon.json` heals.
- One real Notion report; unlock with the team password on a second PC.
- A real Custom-preset export (colleague bug from 3.0.8).

## Decisions to preserve

- Reliability and speed before features; never lower image quality; no document kept open between batches.
- Max workers 2; a stall stops the batch; the identity fix is stopped (2026-12-07).
- Save wait: only a save in progress blocks, the panel waits then starts by itself, checked only at batch
  start (user, 2026-12-09).
- **Repo is public:** the Notion key ships only encrypted; the team password never goes in Git, chat or tickets.
- Colleagues get only `main`/stable. Work in this checkout. English only. `dist/` committed; one `.cmd`
  installer; publishing workflow disabled; no tags or releases unasked.
- A Command Center commit can be handed to Release (user, 2026-12-09).

## Open decisions (user)

1. Next work: test Ctrl+S during Vectorize; speed idea 6 (reuse the SVG for repeated artwork); one real Notion test report.
2. Reviewer minors left open: M1 (sync retry can block the daemon ~1.2 s), R2, R3, R5, `ctl stop` with an
   unreadable record; older nits in `stop-fix-review.md`.
3. Deletes waiting for a yes: two empty `%TEMP%\vb-lockprobe-*` folders; the repo-root ZIP once it is no longer needed.
4. Keep or remove the panel's team-password field (kept for now).

## Next action

1. Send colleagues the 3.0.10 update message (EN/PT drafted in the Command Center chat); the password goes privately.
2. Ask the colleague who hit "Warm Chrome record is unreadable" to update and report; collect
   `agent-daemon.json(.bak)` and `agent-log.txt` if it repeats (Complex Coding).
3. With the user's OK: the real Ctrl+S test, then the next work item.

## First message for a fresh session of each role

Start each in this folder, named `Mockup Studio · <Role>`, with the model and effort from `AGENTS.md`.
The Command Center starts the specialists with `start_session` so they nest under it (see the memory note).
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

The project Boss is on demand only; the Global Boss lives outside this repo. Neither is started from this file.

## Resume

Read `AGENTS.md`, then this file. Confirm `git status`, `git log -1` and the claims above before relying
on them. Do not commit, push or publish without approval.
