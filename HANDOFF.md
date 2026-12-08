# Mockup Studio: Handoff

Checkpoint **2026-12-08** (Command Center). Older checkpoints live in Git history and
`docs/archive/HANDOFF_2026-12-02.md`. Goal and plan: `docs/ROADMAP.md`; speed work: `docs/PERFORMANCE_PLAN.md`.

## Current state (checked 2026-12-08)

- Branch `experimental`, HEAD `c662cf4`; 3 commits not pushed (`47bb81d` quick wins, `bbb6b24` dynamic
  workers, `c662cf4` always-warm Chrome). `main` = tag `3.0.8`. Version 3.0.8. Bundle `dist/assets/index-BMvJBAkv.js`.
- Uncommitted (~50 entries): Briefs C-H, the CI retarget develop→experimental, the Boss-on-demand rule edits,
  `Install-Mockup-Studio.cmd` rebuilt 2026-12-08 (SHA-256 `364d0b70…`), new `agent/notion-report.enc.json`.
  `tmp/` is an unreviewed side CMD: never commit or ship it.
- **Installed CEP copy matches the tree** (Installer 2026-12-08: 51 runtime files, 0 mismatches; plus
  `bug-reports.js` re-synced by the Command Center, `cmp` 0). Old bundles still installed; user may delete.
- **Credential:** `agent/notion-report.local.json` (plain Notion key) exists in the repo and the installed copy,
  gitignored. Never read, print or commit it. The repo copy can go once the user agrees.

## Work in the tree

| Change | Status |
|---|---|
| C: export overlaps upload (`VB.prepareBatch`, `exportBatchItem`) | Reviewed, user-tested 9/9 |
| D: stop the batch on a stall (`statusBatchStalled`), max workers 2 | Reviewed, user-tested |
| E: colleague "No download started" fix (export form, re-click, redirect, evidence) | Reviewed; no real Custom-preset test |
| F: automatic bug reports to Notion (`agent/bug-reports.js`, `docs/BUG_REPORT_PLAN.md`) | Reviewed; no real send yet |
| G/H: encrypted team key + CMD menu "Error reports" (status, unlock, setup, forget) | Reviewed (no blocker, 2 should-fixes done); user ran setup |
| Installer: `*.local.json` kept by update/repair/restore, excluded from CMD/ZIP/backups; CI on `experimental` | Reviewed, tests 0 |

Briefs and reviews: notes folder `%APPDATA%\Claude\side-session-notes\local_1215c3e4-aa59-4e05-850b-fc3ec88a6227\`.

## Verified (2026-12-08 unless dated)

- `test-bug-reports`, `verify-host`, `verify-all` 0 (Command Center and Complex Coding).
- `test-installer-menu` against the committed rebuilt CMD, `test-maintenance`, `test-updater` 0 (Installer);
  `test-commit-publish` 0 in PowerShell (fails in Git Bash: GNU tar path issue). CMD payload: 64 files,
  0 hash mismatches, 0 `*.local.json`, `.enc.json` included.
- Real console setup by the user: `.enc.json` written; repo and installed copies identical; no `ntn_`/`secret_`
  inside; key ~49 chars. `--status` = `active`.
- 2026-12-07: full suite incl. `test-vectorization`, `test-daemon-cancel`, `test-sign-in-launcher`,
  `test-update-display`, `npm verify` 0; user tests 9/9 placed (2 workers: 65 s for 9).

## Not verified

- Unlock with the team password on a real console (user may test: Forget, then Unlock).
- One real report to Notion (needs the user's yes; adds a row).
- The rebuilt CMD as a real install; an update from 3.0.8 (Installer's disposable test, at release).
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

1. Commit and push `experimental`; then release 3.0.9 to `main` (version bump means a CMD rebuild).
2. Keep or remove the panel's team-password field (kept for now).
3. Later Reviewer nits: double download on re-click, evidence clean-up, Stop during the 120 s wait,
   closed-document names, consent for old opt-ins, no HTTPS_PROXY; 2 rare Stop cases (`stop-fix-review.md`).

## Next action

1. With the user's yes: commit `experimental` in logical commits and push (Command Center).
2. Release 3.0.9 (Release session, each step with the user's yes; Installer rebuilds the CMD after the bump).
3. With the user's yes: one real Notion test report; delete the repo's plain `.local.json`.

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
