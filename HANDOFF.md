# Mockup Studio: Handoff

Fresh start for Claude Code on **2026-12-03**. Earlier Codex-era checkpoints are preserved verbatim in
`docs/archive/HANDOFF_2026-12-02.md`; they are history, not tasks. Codex sessions are not continued.

## Update 2026-12-04

- Committed `e37aec3` on `experimental` (Warm Chrome fingerprint restart, sign-in check, per-launch logs,
  update refusals while vectorizing/for older versions, early updater status, Vectorize paused during an
  update). Reviewer approved; user tested item 6 (panel refuses Update during a batch).
- **Released 3.0.8:** `22606ac` (version bump, Commits channel hidden behind the owner opt-in
  `vb_commits_channel`, Alt+click the Updates title; version-proof installer tests). `main` = `experimental`
  = tag `3.0.8` = GitHub release (Latest) with `mockup-studio-3.0.8.zip` (23729b0b…) and the CMD
  `0CBFD0C8…13EF5D`. Live 3.0.7 → 3.0.8 updater check and apply passed on a disposable copy.
- Drime `C:\Users\User\Drime\Drime\Instaladores` holds the 3.0.8 CMD; LEIA-ME.txt updated (old CMD
  368B9F93… backed up in the session scratchpad). Installed copy is 3.0.8 in parity.
- Not verified: in-panel update + restart on a real install, a colleague PC, a 3.0.8 What's new card
  (none exists since 3.0.2).
- Later: gate the Warm Chrome toggle and sign-in check during an update (Reviewer nit).
- **After 3.0.8 (on `experimental`):** settings view behind ⚙ (`9b48ff8`); installer/updater plan items
  1-5 and 7-8 (one-key install, Repair after Check, PlayerDebugMode check, keep-5 backups, Restore hint,
  "Update to vX" dialog, dated restore points). Reviewer approved; all four installer/updater suites 0;
  user tested in Illustrator. Keep-5 starts with the first update applied after this build is installed.
  Reviewer lows for later: half-deleted backup orphan (L1), stale restore list after an update (L2),
  "Update to v" label during a restore download (L3). Plan item 9 (remember owner channel) skipped.

## Update 2026-12-05

- Goal set by the user: reliability and speed of the vectorize pipeline before features
  (`docs/ROADMAP.md`, Stability plan). Stability audit in the session notes
  (`stability-audit-2026-12-05.md`).
- **Stability steps 1-5 done**, each Reviewer-approved and synced to the installed CEP copy:
  1. test-vectorization fixed; verify-all now runs 9 checks incl. the pipeline suites (~79 s).
  2. `writeJsonAtomic` in `agent/core/lib.js` (rename retries + direct-write fallback) for job status,
     `agent-daemon.json` and ctl's stopping hint.
  3. Stalled items fail as `stuck: <state>` (330 s no change, 6 min watchdog paused while
     starting/launching, 10 min launch limit); `runToken` seeded from `Date.now()`.
  4. Optional per-stage `timings` in the done status and "Item N timings" log lines; no blind size-dialog
     wait; Warm Chrome slots freed on done with a one-at-a-time place queue.
  5. One `daemon-stop` per Stop; jobs stop writing (and never download) once their status is `cancelled`
     (`writeJobStatus`).
- Not verified: a real Illustrator batch and Stop after these steps (needs a full Illustrator restart);
  Reviewer M1 of step 2 (ExtendScript read share mode).

## Current state (checked 2026-12-03)

- **Checkout:** `C:\Users\User\Videos\GGM\repos\mockup-studio`, branch `experimental` (renamed from
  `migration/2026-11-30`, which was removed from GitHub). HEAD `1986e3c` (verify-all fix) on top of
  `3f6c281` (session setup) and `d0fe697` (feature work); nothing pushed. **Uncommitted:** the reviewed
  PNG export fix (`host/core.jsx`, `batch.jsx`, `export.jsx`, `tools/test-vectorization.cjs`,
  `test-magnific.cjs`), the rebuilt `Install-Mockup-Studio.cmd`, the standing-sessions edits to
  `AGENTS.md`/`SKILLS.md`; untracked `tmp/` (an unreviewed side CMD, do not ship). Edits outside Git:
  `../tools/fake-illustrator.cjs`, `../tools/verify-host.cjs` (new export-scale and size-guard cases).
- **Branches:** `main` = release 3.0.7 at `707cb37`, now tagged `3.0.7`; `experimental` = everyday work.
  No other branches on GitHub. See Branches in `AGENTS.md`.
- **Releases:** the newest GitHub release is **3.0.0**; 3.0.1 to 3.0.7 were never published, so the
  panel's stable update check cannot offer them. Colleagues got 3.0.7 from the CMD installer.
- **Version:** 3.0.7 (`CSXS/manifest.xml`).
- **Panel bundle:** `dist/assets/index-0r6sFMfQ.js`; no `modern-ui/src` file is newer than it.
- **Installed CEP copy** (`%APPDATA%\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge`): synced
  2026-12-03; every file in `host/`, `dist/`, `agent/` (without `node_modules`) matches the working tree
  by SHA-256 (rechecked by the Command Center).
- **Installer:** `Install-Mockup-Studio.cmd` rebuilt 2026-12-03 from the working tree with the PNG fix,
  SHA-256 `144D6F45…30761B5`; 61 embedded files match the source, menu/maintenance tests exit 0.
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
| `VB.exportSelection` gained a `pixelLimit` parameter | Check updated in `1986e3c` | `host/export.jsx` |
| PNG export fix (uncommitted): Illustrator ignores PNG `resolution`, so exports were 1 px/pt; new `VB.exportPng` sets a percentage scale (cap 776.19%, about 2 MP; Magnific up to 6 MP), activates the temp doc and retries once on a missing file; `duplicateFailed`/`artboardFailed` kept as own codes | Reviewer approved twice; offline checks pass; focus-loss cause is unproven | `host/core.jsx`, `batch.jsx`, `export.jsx`; notes `png-export-failure-diagnosis.md` (session notes) |
| Claude Code setup and doc reset (this session) | Done | `AGENTS.md`, `SKILLS.md`, this file, `.claude/`, `.gitignore`, `docs/archive/` |

`CHANGELOG.md` has no entries yet for most of these; write them at release time.

## Verified 2026-12-03 (exit codes)

- `npm --prefix modern-ui run verify`: 0
- `node tools/test-vectorization.cjs`, `test-daemon-cancel.cjs`, `test-update-display.cjs`,
  `test-magnific.cjs`, `test-bug-reports.cjs`, `test-sign-in-launcher.cjs`: all 0
- `node tools/test-updater.cjs`, `test-commit-publish.cjs`: 0 from PowerShell (they fail in Git Bash
  because GNU `tar` cannot handle `C:` paths)
- `node --check` on `agent/update.js`, `login.js`, `autologin.js`, `daemon/ctl.js`: 0
- `node tools/verify-all.cjs`: **0** (6 checks, incl. `../tools/verify-host.cjs` as "panel wiring").
  The *whats-new / tour* suite is retired (legacy panel); `js/whats-new.js` still has no 3.0.7 entry,
  so the live What's new button stays hidden. Re-point the suite to `modern-ui/src/locales` at release.
- After the PNG fix: `verify-host`, `verify-all`, `test-vectorization`, `test-magnific` all 0 (rerun by
  the Command Center); `test-installer-menu`, `test-maintenance` 0 (Installer).
- Permission rules: `git clean` is denied for Bash (tested); the PowerShell rules load but were not
  exercised.
- Independent review of this setup (general-purpose agent following `reviewer.md`): 2 important and
  4 minor findings (missing PowerShell rules, unowned files, overlapping test ownership, dropped
  packaging/event rules, small factual slips), all fixed in this session.

Not run today: panel build, `test-installer.cjs` (writes the registry), lint.

## Not verified

Real Illustrator load of the current code, signed-in vectorizer.ai run, live Warm Chrome, a real
install or CMD run on this PC, that Illustrator honours the PNG scale and writes nothing from an
inactive document (the PNG fix's premise), larger-input upload time and Magnific cost, GitHub Actions, a paid Magnific run,
remote bug reports, the Drime remote copy, PowerShell permission rules.

## Decisions to preserve

- Git is the code truth, Notion holds decisions, this file holds short current state. English only.
- `dist/` is committed. The installer stays one `.cmd` file. Gemini stays disabled. No new packaging
  formats without approval.
- Publishing stays disabled until deliberately enabled; never push `develop`, tag or release unasked.
- **Installer/updater plan approved 2026-12-04** (`installer-updater-plan-2026-12-04.md`, session notes):
  auto-detect + banner dialog + one-click Update (no silent install; the user-triggered contract stays);
  hide the Commit builds channel except on the user's PC; keep the last 5 backups. Order: hide channel
  (Coding) → CMD one-key install + Repair after Check (Installer) → PlayerDebugMode check (Installer) →
  banner dialog + dated restore points (Coding) → backup retention (Installer). Starts after the Warm
  Chrome commit.
- **Colleagues get only `main`/stable builds** (decided 2026-12-03). An `experimental` CMD is for the
  user's own PC. Path to colleagues: merge into `main`, bump the version, tag, publish a release
  (each approved). Open: the panel's update channel selector still offers "commits" to everyone.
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
specialists are standing sessions named `Mockup Studio · <Role>` (Coding, Complex Coding, Installer,
Reviewer) in sidebar section `Mockup_Studio`, briefed by `SendMessage` and reporting back the same way
(`notify_when_idle` does not reach them); nobody messages the Boss session unless the user says so;
subagents only for quick jobs; UI/UX gets its own chat later. The old
checkout keeps three local branches (all already in `main`) and stale worktree links from OpenCode,
Onlook and Orca; left untouched.

## Next action

1. **User test in Illustrator** after a full quit and reopen: panel opens, version, one and several
   items, cancel, Warm Chrome, sign-in; a 100 pt item should export at about 776 px; switch documents
   during a batch; watch for `exportFailed`.
2. After a passing test, with approval: commit the PNG fix, the rebuilt CMD and the doc edits.
3. Later: Reviewer nit (invalid-size early return in `VB.exportResolution` lacks `fitPixels`, unreachable
   today); re-point the whats-new suite and add a What's new entry at release.

## Resume

Read `AGENTS.md`, then this file. Confirm `git status`, `git log -1` and the claims above before
relying on them. Update this file with `/handoff` at milestones. Do not commit, push or publish
without approval.
