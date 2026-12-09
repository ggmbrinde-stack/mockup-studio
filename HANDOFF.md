# Mockup Studio: Handoff

Checkpoint **2026-12-09** (Command Center), after the 3.0.9 release. Older checkpoints live in Git history and
`docs/archive/`. Milestone record: `docs/archive/MILESTONE_3.0.9.md`. Goal and plan: `docs/ROADMAP.md`;
speed work: `docs/PERFORMANCE_PLAN.md`, `docs/VECTORIZE_SPEED_IDEAS.md`.

## Current state (checked 2026-12-09)

- **3.0.9 is released.** `main` = `experimental` = tag `3.0.9` (`68da0b3`, annotated). GitHub release 3.0.9
  is latest (not draft or pre-release): `mockup-studio-3.0.9.zip` `sha256:12eaa5c7…` (the only .zip) and
  `Install-Mockup-Studio.cmd` `sha256:58f285c6…`. The real 3.0.8 updater run against GitHub reports 3.0.9.
- `experimental` also carries the 3.0.9 docs commit (milestone record, REFERENCE/ROADMAP fixes, this file).
- Bundle `dist/assets/index-jQqrypeh.js`. Installed CEP copy = 3.0.9 (Installer: 57/57 files, 0 mismatches).
  8 old bundles are still in the installed folder; delete only with the user's yes.
- `tmp/` is an unreviewed side CMD: never commit or ship it.
- **Credential:** `agent/notion-report.local.json` (plain Notion key) exists in the repo folder and the
  installed copy, gitignored. Never read, print or commit it. The repo copy can go once the user agrees.
  The team password was rotated on 2026-12-08 after a first one was pasted in chat; it is never written down here.
- Sessions renewed 2026-12-09 from `coordination/handoffs/{complex-coding,installer,release,coding}.md`.

## Open work (not built or not tested)

| Item | Status |
|---|---|
| Speed idea 6: reuse the SVG for repeated artwork (no upload) | Planned next speed step; not started |
| Bug reports panel "doesn't work" (user, 2026-12-07) | Set aside by the user; no break found yet |
| Colleague "No download started" fix | Shipped; no real Custom-preset test |
| Notion reports | Shipped; no real send yet (needs the user's yes: adds a row) |
| Colleague update 3.0.8 → 3.0.9 | Shipped; first real colleague update is the test |
| Left for now by the user | "9 selected · 3 at once" label, "Starting the background vectorizer…" text, watchdog (back-off only) |

Briefs and reviews: notes folder `%APPDATA%\Claude\side-session-notes\local_1215c3e4-aa59-4e05-850b-fc3ec88a6227\`.

## Verified (2026-12-08/09 unless dated)

- `test-bug-reports`, `verify-host`, `verify-all` 0 (Command Center and Complex Coding).
- 2026-12-09 (Command Center): `gh api …/releases/latest` = 3.0.9, assets and digests as above; the 3.0.8 updater
  (`git archive 3.0.8`, `node agent/update.js --action check`) exit 0, state `available`, 3.0.8 → 3.0.9.
  Reviewer: updater fix no blocker (`review-3.0.9-updater.md`). `main`, tag and release checked with `git ls-remote`.
- `test-installer-menu` against the committed rebuilt CMD, `test-maintenance`, `test-updater` 0 (Installer);
  `test-commit-publish` 0 in PowerShell (fails in Git Bash: GNU tar path issue). CMD payload: 64 files,
  0 hash mismatches, 0 `*.local.json`, `.enc.json` included.
- Real console setup by the user: `.enc.json` written; repo and installed copies identical; no `ntn_`/`secret_`
  inside; key ~49 chars. `--status` = `active`.
- 2026-12-07: full suite incl. `test-vectorization`, `test-daemon-cancel`, `test-sign-in-launcher`,
  `test-update-display`, `npm verify` 0; user tests 9/9 placed (2 workers: 65 s for 9).

## Not verified

- Unlock with the team password on a second PC.
- One real report to Notion (needs the user's yes; adds a row).
- The 3.0.9 CMD as a real install on a colleague PC (the disposable 3.0.8 → 3.0.9 test passed).
- A real Custom-preset export (colleague bug); REA capture of the export page (one upload, user OK).
- The 12-05 stall cause; Reviewer M1 (ExtendScript read share mode).

## Decisions to preserve

- Reliability and speed before features; never lower image quality; no document kept open between batches.
- Identity fix stopped by the user (2026-12-07). Max workers 2 (2026-12-07). Stall = stop the batch.
- **Repo is public:** the Notion key ships only encrypted; the team password never goes in Git, chat or
  tickets. A new setup = new password + CMD rebuild. Everything key-related runs from the CMD menu (2026-12-08).
- Colleagues get only `main`/stable. Work in this checkout. English only. `dist/` committed; one `.cmd`
  installer; publishing disabled; no tags or releases unasked. No subagents for project work.

## Open decisions (user)

1. Next work: speed idea 6, the Bug reports panel issue, or the real tests (Custom preset, one Notion send).
2. Keep or remove the panel's team-password field (kept for now).
3. Deletes waiting for a yes: the repo's plain `.local.json`, 8 old installed bundles, installer temp folders
   (`ms-upd309-*`, `ms-menu-*`, `ms-maint-*`), `%TEMP%\ms308check`.
4. Later Reviewer nits: double download on re-click, evidence clean-up, Stop during the 120 s wait,
   closed-document names, consent for old opt-ins, no HTTPS_PROXY; 2 rare Stop cases (`stop-fix-review.md`).

## Next action

1. The user picks the next work; the Command Center briefs one specialist.
2. With the user's yes: one real Notion test report, then the deletes above.
3. Tell colleagues to update to 3.0.9 and unlock once with the team password (given privately).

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

The project Boss is on demand only; the Global Boss lives outside this repo. Neither is started from this file.

## Resume

Read `AGENTS.md`, then this file. Confirm `git status`, `git log -1` and the claims above before relying
on them. Do not commit, push or publish without approval.
