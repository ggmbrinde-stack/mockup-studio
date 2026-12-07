# Mockup Studio: Handoff

Checkpoint **2026-12-07** (fresh Command Center). Older checkpoints live in Git history and
`docs/archive/HANDOFF_2026-12-02.md`. Goal and plan: `docs/ROADMAP.md`; speed work: `docs/PERFORMANCE_PLAN.md`.

## Current state (checked 2026-12-07)

- Branch `experimental`, HEAD `095622a`, nothing unpushed. `main` = tag `3.0.8` = latest GitHub
  release (reported 2026-12-04). Version 3.0.8. Panel bundle in the tree: `dist/assets/index-Br-Eam5R.js`.
- Uncommitted: only `tmp/` (an unreviewed side CMD: never commit or ship it). The team system is
  committed on top of `095622a`, not pushed.
- `coordination/` is now in `.gitignore`, but `coordination/handoffs/complex-coding.md` is tracked
  (committed in `095622a`), so it stays tracked until the user decides. `boss.md` there is ignored.
- **Installed CEP copy is mixed** (checked with `cmp`/`diff --strip-trailing-cr`): `host/batch.jsx`,
  `host/core.jsx` match the tree; `host/agent.jsx` and `agent/run.js` match `800ab30` (line endings
  differ); `agent/vectorizer/job.js` differs from the tree (reported: it is the reviewed hang-fix
  version); installed bundle is `index-CH96TYT0.js`. A full sync waits on review of the Stop fix and
  stall detection.
- `.installer-test-XtoTOg/` in the repo root: installer-test leftover, gitignored; delete only with OK.
- Old sessions are archived (2026-12-07). Fresh, idle, no task yet: Coding, Complex Coding (started by
  the Command Center), Installer, Reviewer, Release (started by AI Setup). REA role added 2026-12-07
  (user: "yes pls"); evidence folder `C:\Users\User\Videos\GGM\evidence\rea-mockup-studio\`.

## Recent work

| Change | Files | Status |
|---|---|---|
| Team system (areas, map, renewal rule, role handoff, no subagents, Tickets, Documentation and REA roles) | `AGENTS.md`, `SKILLS.md`, `.gitignore`, `.claude/team.json`, `.claude/agents/{coder,installer,reviewer,release,tickets,docs,rea}.md`, `.claude/skills/handoff/SKILL.md`, `HANDOFF.md` | Committed 2026-12-07 (user's yes), not pushed |

Committed in `095622a` but **not reviewed, not installed:** scoped Stop (`host/agent.jsx`,
`agent/run.js`, `job.js`, `use-vectorizer.ts`, `test-daemon-cancel.cjs`) and stall detection
(`PROGRESS_PROBE`, 60 s stall error; the probe likely never matches the real DOM). Detail:
`coordination/handoffs/complex-coding.md`.

## Verified

- 2026-12-07 (this session): `node -e "JSON.parse(...team.json)"` 0; `AGENTS.md` 199 lines; every
  role in `team.json` has an `AGENTS.md` row, a `SKILLS.md` block and an existing role file (script) 0;
  `git check-ignore -v coordination/handoffs/x.md` 0 (`.gitignore:36`); `git diff --quiet -- CLAUDE.md
  .claude/settings.json` 0.
- 2026-12-05 (reported by Complex Coding, not re-run): `node tools/verify-all.cjs` 0,
  `node ../tools/verify-host.cjs` 0, `test-vectorization` 0, `test-daemon-cancel` 0 (known timing flake),
  `test-sign-in-launcher` 0. Real Illustrator export: 4 items 11 s → 6.2 s, PNGs byte-identical.

## Not verified

- A real vectorize batch after the hang, stall and Stop changes; a real Stop in Illustrator.
- **Open bug:** vectorizer.ai stalls uploads from the headless app Chrome ("Processamento 1%"); likely
  bot detection of the client identity. Evidence: `Documents\VectorizerBridge\agent-debug\slow-vectorize-2026-12-05T17-0*`.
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

1. Push the team-system commit on `experimental`.
2. Keep `coordination/handoffs/complex-coding.md` tracked, or untrack it (`git rm --cached`).
3. Identity fix: resume or not; **Test B** (one real upload) needs the user's OK.
4. Pacing (1 worker and a gap between items as default); lighter browser than Chrome (not studied).
5. Older items: commit-build CI target, README wording, `INSTALL.md` language, versioning `..\design\`
   and `..\tools\`, bug report endpoint, branch protection; Org Manager team board for this folder.

## Next action

1. With the user's yes: push `experimental` (Command Center).
2. Fresh Reviewer session on the Stop fix and stall detection in `095622a`; then Installer syncs the
   reviewed files and checks parity.
3. Only if the user resumes it: identity fix by Complex Coding from its handoff note.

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
