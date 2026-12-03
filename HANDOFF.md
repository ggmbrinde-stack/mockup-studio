# Mockup Studio: Handoff

Fresh start for Claude Code on **2026-12-03**. Earlier Codex-era checkpoints are preserved verbatim in
`docs/archive/HANDOFF_2026-12-02.md`; they are history, not tasks. Codex sessions are not continued.

## Current state (checked 2026-12-03)

- **Checkout:** `C:\Users\User\Videos\GGM\repos\mockup-studio`, branch `experimental` (renamed from
  `migration/2026-11-30`, which was removed from GitHub). Committed: `d0fe697` (feature work) and the
  docs/Claude Code setup commits after it. **Uncommitted:** the session setup (new `CLAUDE.md` and
  `docs/REFERENCE.md`, `AGENTS.md` trimmed with session models, extra ask rules, role-file updates).
- **Branches:** `main` = release 3.0.7 at `707cb37`, now tagged `3.0.7`; `experimental` = everyday work.
  No other branches on GitHub. See Branches in `AGENTS.md`.
- **Releases:** the newest GitHub release is **3.0.0**; 3.0.1 to 3.0.7 were never published, so the
  panel's stable update check cannot offer them. Colleagues got 3.0.7 from the CMD installer.
- **Version:** 3.0.7 (`CSXS/manifest.xml`).
- **Panel bundle:** `dist/assets/index-0r6sFMfQ.js`; no `modern-ui/src` file is newer than it.
- **Installed CEP copy** (`%APPDATA%\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge`): present,
  3.0.7, but **out of date**: it runs `index-Bpp3PyyK.js`; `dist/index.html`, `host/agent.jsx`,
  `host/batch.jsx`, `host/magnific.jsx`, `agent/autologin.js`, `agent/login.js`, `agent/update.js`,
  `agent/daemon/ctl.js` and `agent/update-applier.ps1` differ from source; `agent/update-request-lock.ps1`
  and `agent/hidden-launcher.exe` are missing there.
- **Installer:** `Install-Mockup-Studio.cmd` was last written 2026-12-03 09:32, before the panel rebuild
  at 09:41, so it may embed the older bundle. Payload not checked today.
- **Preserved, do not touch:** old checkout `C:\Users\User\Videos\BestOfGifts_Master\repos\mockup-studio`;
  recovery checkpoint `..\_migration-checkpoint-20261202\` and the two `..\Mockup-Studio-*-20261202.zip`.
  Drime remote copy: reported pending since 2026-12-02.

## Work on `experimental` not yet in `main`

| Area | Status | Details |
|---|---|---|
| Magnific upscale/restore | Offline tests pass; no real API call | `docs/MAGNIFIC.md` |
| Local bug reports | Local only; remote sending needs an approved endpoint | `docs/BUG_REPORT_PLAN.md` |
| Updater: channels, version selector, dependency match, single request lock | Offline tests pass | `UPDATE.md` |
| Commit-build CI (3 workflows) | Never run on GitHub; publisher disabled by design | `docs/PUBLISHING_SECURITY.md` |
| Installer maintenance menu (Check/Repair/Restore) | Disposable-profile tests reported passing 2026-12-02 | `INSTALL.md` |
| Vectorization repair, Warm Chrome cancellation | Simulations pass | `host/batch.jsx`, `host/agent.jsx` |
| Sign-in handover + hidden launcher (2026-12-03, undocumented until now) | Test passes | `modern-ui/src/lib/sign-in-handover.ts`, `VB.signInHandover` in `host/agent.jsx`, `agent/hidden-launcher.exe` from `tools/HiddenLauncher.cs` |
| `VB.exportSelection` gained a `pixelLimit` parameter | Breaks one legacy check (below) | `host/export.jsx` |
| Claude Code setup and doc reset (this session) | Done | `AGENTS.md`, `SKILLS.md`, this file, `.claude/`, `.gitignore`, `docs/archive/` |

`CHANGELOG.md` has no entries yet for most of these; write them at release time.

## Verified 2026-12-03 (exit codes)

- `npm --prefix modern-ui run verify`: 0
- `node tools/test-vectorization.cjs`, `test-daemon-cancel.cjs`, `test-update-display.cjs`,
  `test-magnific.cjs`, `test-bug-reports.cjs`, `test-sign-in-launcher.cjs`: all 0
- `node tools/test-updater.cjs`, `test-commit-publish.cjs`: 0 from PowerShell (they fail in Git Bash
  because GNU `tar` cannot handle `C:` paths)
- `node --check` on `agent/update.js`, `login.js`, `autologin.js`, `daemon/ctl.js`: 0
- `node tools/verify-all.cjs`: **1**. 5 of 7 checks pass (six suites plus a JS syntax check),
  including `../tools/verify-host.cjs`. Failing:
  - *whats-new / tour* (known since 2026-11-27): legacy `js/whats-new.js` has no 3.0.7 entry and its
    keys are missing from the legacy locales.
  - *gemini in chrome* (new): `tools/verify-ai-image.cjs` expects the old two-parameter
    `exportSelection` signature. Gemini is disabled, so this is a stale check, not a user-facing bug.
- Permission rules: `git clean` is denied for Bash (tested); the PowerShell rules load but were not
  exercised.
- Independent review of this setup (general-purpose agent following `reviewer.md`): 2 important and
  4 minor findings (missing PowerShell rules, unowned files, overlapping test ownership, dropped
  packaging/event rules, small factual slips), all fixed in this session.

Not run today: panel build, installer tests (`test-installer*.cjs`, `test-maintenance.cjs`), lint.

## Not verified

Real Illustrator load of the current code, signed-in vectorizer.ai run, live Warm Chrome, a real
install or CMD run on this PC, CMD payload against current source, GitHub Actions, a paid Magnific run,
remote bug reports, the Drime remote copy, PowerShell permission rules.

## Decisions to preserve

- Git is the code truth, Notion holds decisions, this file holds short current state. English only.
- `dist/` is committed. The installer stays one `.cmd` file. Gemini stays disabled. No new packaging
  formats without approval.
- Publishing stays disabled until deliberately enabled; never push `develop`, tag or release unasked.
- Work happens in this checkout (no git worktrees, see `AGENTS.md` Roles). Old checkout and recovery
  checkpoint are kept; no cleanup or deletion without approval.

## Open decisions (user)

1. **Commit builds:** retarget the three commit-build workflows from `develop` to `experimental`, or
   keep commit builds off. Publishing security notes in `docs/PUBLISHING_SECURITY.md`.
2. **Publish releases:** whether to publish 3.0.7 (or the next version) as a GitHub release.
3. **README "development frozen" wording** versus ongoing approved work.
4. **`INSTALL.md` is Portuguese** (user-facing): translate, or keep for Portuguese-speaking colleagues.
5. Versioning `..\design\` and `..\tools\`; bug report endpoint; branch protection for `main` and
   `experimental` (none set; `gh` is logged in and can apply it).

Decided 2026-12-03: everyday branch is `experimental`; `agent/hidden-launcher.exe` is committed;
specialists (Coding, Installer, Reviewer) run as separate sessions by default, subagents only for
quick jobs, with the models and efforts in `AGENTS.md` Roles; UI/UX gets its own chat later. The old
checkout keeps three local branches (all already in `main`) and stale worktree links from OpenCode,
Onlook and Orca; left untouched.

## Next action

1. **Coding session** (Sonnet 5.5, medium; QA 1): fix or retire the two failing legacy suites so `verify-all` returns 0.
2. **Installer session** (QA 3): rebuild the CMD from the current `dist/`, verify payload hashes; then, with
   approval, install on this PC and test in Illustrator (panel opens, version, one and several items,
   cancel, Warm Chrome).

## Resume

Read `AGENTS.md`, then this file. Confirm `git status`, `git log -1` and the claims above before
relying on them. Update this file with `/handoff` at milestones. Do not commit, push or publish
without approval.
