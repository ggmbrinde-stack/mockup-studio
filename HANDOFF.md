# Project Handoff — Mockup Studio

## PC migration checkpoint (2026-11-30; GitHub saved, Drime pending)

The current working checkout is `C:\Users\user\Videos\BestOfGifts_Master\repos\mockup-studio`, starting from `main` at `707cb37cc67e13942122251dc199bcc882fea1f1` (`origin/main`). The designated Git agent is this session; it created `migration/2026-11-30` to avoid the `develop` publishing workflow. The migration source commit is `97f777575ae9bcdd13a250fe66eab0fdcbfdd8c1` on GitHub; its 46 changed file blobs matched the old worktree, the old panel asset was removed, and the branch ref was verified. This final handoff correction is a subsequent branch commit; compare the branch head on the new PC. The new PC checkout should be `C:\Users\User\Videos\GGM\repos\mockup-studio`. The existing work belongs to the installer, updater, vectorization and Warm Chrome sessions described below; this checkpoint adds to their handoffs. **Drime copy/verification is pending. Do not call the migration backup complete until the transfer folder is copied and checked.**

### Work to resume

- Vectorization: original per-item union bounds, honest skipped/failed reporting, fallback slot release, and Warm Chrome cancellation/retry safety are implemented; the focused disposable regressions pass. Illustrator and a signed-in vectorizer.ai round trip remain untested. Host JSX requires a complete Illustrator restart after an installation.
- Updater: live installed-manifest version display, Stable/Commit channels, exact SHA target selection, digest and metadata checks, verified backup/rollback/Restore, and a retry-safe publishing workflow are in the worktree. The `develop` workflow retains 20 builds. No GitHub Actions run or real Illustrator update has been performed. `docs/BUG_REPORT_PLAN.md` is planning only; remote reports need a company HTTPS endpoint, authentication, retention policy and test endpoint.
- Installer: the checked-in CMD currently embeds an older panel/updater payload than the present source. Rebuild it only after coordinating with installer work. Registry writes are denied in this environment, and live CEP is not synchronized. The installer session details and known limitations are in `docs/INSTALLER_SESSION.md`.
- Publishing safety: `.github/workflows/commit-build.yml` is triggered only by `develop` pushes; a migration branch avoids its release publishing. Do not merge, tag or push `develop` as part of migration. A further independent review of branch protection and live GitHub publication is still needed.

### Verification on old PC

Passed on 2026-11-30: `node tools/test-updater.cjs`, `node tools/test-commit-publish.cjs`, `node tools/test-update-display.cjs`, `node tools/test-vectorization.cjs`, `node tools/test-daemon-cancel.cjs`, `npm --prefix modern-ui run verify`, and `node tools/test-installer.cjs` in disposable fixtures. The updater fixture compared packaged updater, host and panel bytes to the worktree. `node tools/test-installer-menu.cjs` failed its initial healthy Check: the CMD embeds `dist/assets/index-uiz8UFQE.js` while this checkout now builds `dist/assets/index-DT5nu0rE.js`. It exited 2 for the fixture, correctly flagging the mismatch. The installer needs a coordinated rebuild and rerun. `node tools/test-maintenance.cjs` timed out during a disposable Restore action while other installer fixtures were running; rerun it separately on the new PC. Real Illustrator, signed-in vectorizer.ai, live CEP sync, GitHub Actions publishing and remote update remain unverified.

### Non-Git assets and transfer

The old workspace shell `C:\Users\user\Videos\BestOfGifts_Master\vector_illust\` contains 25 design files (`design/`, including both `.pen` sources, notes, preview PNGs and design scripts) and four standalone host test tools (`tools/fake-illustrator.cjs`, `illustrator-selftest.jsx`, `smoke-agent.cjs`, `verify-host.cjs`). They were copied without removing originals into this checkout's **untracked, unstaged** `_DRIME_TRANSFER_20261130/` folder. It contains the 29 files, `SHA256SUMS.csv`, `RESTORE.txt`, and `Mockup-Studio-Migration-Assets-20261130.zip` (514851 bytes, SHA-256 `c1717a73cfc49fcb24e77101020858647b19b9253b71ad2fa0ffb6d0b3871b63`). Source and transfer folder sizes and hashes match. **Drime destination verification is pending.** The configured sync root is `C:\Users\user\Drime\Drime`; this session cannot write there. The folder also holds `Mockup-Studio-Source-Snapshot-20261130.zip` (reviewed repository files) plus `SOURCE-SNAPSHOT-CHECKSUMS.csv` as a fallback if the GitHub branch cannot be reached. Compare the snapshot ZIP's SHA-256 to the value in the final migration report. Copy the transfer folder into Drime and compare both ZIP hashes and both checksum manifests against the local transfer folder. On the new PC restore `design/` and `tools/` beside the checkout or update path references. Never stage `_DRIME_TRANSFER_20261130/` in Git. Dependencies, caches, temp exports, cookies, browser profiles, credentials and user artwork are excluded.

### New PC setup

Install Git, Node.js/npm, Google Chrome or Edge, and Adobe Illustrator with CEP support. Clone the migration branch into `C:\Users\User\Videos\GGM\repos\mockup-studio`; restore the design/tools ZIP after verifying its checksum. Run `npm ci --prefix modern-ui`, `npm install --omit=dev --prefix agent`, `npm --prefix modern-ui run build`, `npm --prefix modern-ui run verify`, and the focused `node tools/test-*.cjs` checks as needed. Review `AGENTS.md`, `UPDATE.md` and `INSTALL.md` before installing. The old `AGENTS.md` source, workspace-shell and installed CEP examples refer to `BestOfGifts_Master\vector_illust` and the old username; adjust them to the new PC. Runtime files under `Documents\VectorizerBridge` and the signed-in browser profile are intentionally not migrated by this source backup; sign in again. Do not close Illustrator with unsaved documents to force a reload.

---

## Current checkpoint - Warm Chrome cancellation (2026-11-30)

Cancellation in `host/agent.jsx` now keeps `agent-daemon.json` available for `daemon-ctl stop` and no longer kills daemon PIDs by taskkill. The controller marks it stopping, waits for its recorded daemon/browser processes to exit, and only then clears the pointer. Startup reserves the profile record before spawning a daemon; a timed-out live startup, malformed record, or unanswered live daemon blocks one-shot fallback. Dead stale records can clear for retry. The React panel waits for the stopped state before reporting a manual stop or resizing workers. Host changes need a full Illustrator restart after a future install.

`tools/test-daemon-cancel.cjs` uses a disposable fake daemon and the actual host stop function: active cancellation plus immediate retry, stale/dead and unanswered/live records, startup timeout, malformed record and forced one-shot safety. It passed alongside panel build/verify and existing vectorization/updater fixtures. No live CEP folder or user data was changed, and no real Illustrator/browser session was tested. `docs/BUG_REPORT_PLAN.md` specifies local redacted reports and opt-in remote delivery; neither reporting nor remote sending is implemented. Remote work requires a company endpoint, authentication decision, retention/access policy and test endpoint. Installer/updater work remains uncommitted and preserved.

---

## Current checkpoint - optional commit-build updater (2026-11-30)

Uncommitted work adds a `develop` push workflow for exact-SHA commit-build prereleases (newest 20 retained), `build-info.json` in the runtime ZIP, Stable/Commit channels and explicit target/restore-point selection in the React panel, and a separate `agent/update-applier.ps1` for verified backups and truthful rollback. Stable releases remain the default; no release, commit build or live CEP install was published or performed. `UPDATE.md` documents selection, retention and switching back to stable. Existing installer and vectorization edits were preserved.

Disposable `tools/test-updater.cjs` fixtures cover exact older/newer commit selection, same-version stable selection, digest and package validation, verified backups, failed backup, partial apply/Restore recovery, failed rollback, corrupt backups and lock contention. `tools/test-update-display.cjs` covers stale/fresh status, commit identity and run status. Build and panel verify passed. The old `../tools/verify-host.cjs` path is absent in this checkout; `tools/test-vectorization.cjs` exercises host and batch behavior. The workflow has not run on GitHub, no live Illustrator panel/update was exercised, and the host change requires a full Illustrator restart after a future install. The installer CMD was not rebuilt to avoid interfering with installer work; its embedded runtime is older than this worktree.

---

## Current checkpoint - installer maintenance (2026-11-28)

Reviewer follow-up: Check now exits 2 for unhealthy/missing installations, and the CMD menu carries that result through Quit unless a later action succeeds. A shared exclusive per-user lock is acquired by the CMD menu and all direct mutating PowerShell entrypoints; child helpers inherit the held lock. Mutating actions append a PowerShell transcript at `Documents/VectorizerBridge/installer-log.txt`, shown at action start. Check remains read-only and creates no log. Disposable CMD tests assert unhealthy exit status, cross-entry lock refusal, preserved install and persistent restore log. Actual fresh install still stops at Adobe registry denial in this environment.

Follow-up hardening: the CMD menu now serializes change actions with an exclusive per-user lock and asks before Install or update. Both menu and direct install refuse a newer installed version, directing intentional downgrades to Restore. Check also reports npm and the Chrome/Edge path used by the agent. Partial folders without a manifest can be uninstalled. An interrupted swap with exactly one intact moved-aside panel can be recovered on retry; ambiguous remnants stop for manual review. Copies skip junctions. Expanded actual-CMD fixtures cover older/newer/partial/absent installs, cancellation, a competing lock, and partial uninstall. The fresh CMD install reaches dependency and registry setup but this sandbox denies Adobe registry writes; live Illustrator remains unverified.

Independent reviewer found uninstall did not wait for recorded agent PIDs; it now uses the same guard as install/restore. Backup metadata identifies whether the source matched the bundled files, a previously trusted backup, or was only a structurally checked snapshot of an older unknown build. The CMD menu and direct mutating PowerShell entrypoints share the same lock; cross-entry lock refusal is covered by `tools/test-installer-menu.cjs`.

The CMD menu now has Check current installation, Repair app, Restore previous version, Install or update, Remove, Open my files and Quit. Check compares the installed version/build and required files with the bundled build, verifies Node and Puppeteer, and uses a matching validated backup to check older builds. Repair uses the staged `install.ps1 -Clean` path. A healthy prior installation is copied into `Documents/VectorizerBridge/backups/installer`, with a full file-hash manifest, before replacement. Restore presents saved versions/builds, verifies the selected backup and staged copy, waits for recorded agent PIDs to exit, swaps folders and rolls back on failure. Damaged current installs are still repairable, but are not represented as validated backups. User artwork, profile, settings and SVGs are preserved.

Disposable tests: `tools/test-maintenance.cjs` passed healthy/broken check (including a corrupt nonessential host file), repair, backup, successful restore, missing/corrupt backup, a recorded agent, an invalid daemon PID, a held folder and failure recovery. `tools/test-installer-menu.cjs` passed the actual CMD menu for check, no-backup message, broken check and selected restore from a folder with spaces. Cleanup rejects junction targets and skips nested junctions. Registry writes and live Illustrator were unavailable in this sandbox, so the final install inside Illustrator remains unverified. No commit, push or publication.

---

## Current checkpoint — Updates version display (2026-11-27)

The React Updates panel now displays `state._appVersion`, the same live installed `CSXS/manifest.xml` value as the footer. It never takes the installed version from `agent-update.json`. The footer separates the release version and localized build timestamp. Saved `checking`, `available` and `uptodate` results are treated as previous checks: no stale release notes, latest version or Update button appears as a fresh result. A new check started in this panel session must report a timestamp at or after its start and the matching installed manifest version before the result is presented as fresh. The up-to-date wording now correctly says no newer *published release*, even if a local build is ahead. Updater download/apply/restore and installer logic were not changed.

`node tools/test-update-display.cjs` passed cached/fresh and available/up-to-date cases. `npm --prefix modern-ui run build` and `npm --prefix modern-ui run verify` passed, and `dist/index.html` points to the rebuilt asset containing the new EN/PT status copy. The existing installer and vectorization changes were preserved. Per explicit request, no CEP install/sync, installer rebuild, commit, push or release was performed. Live Illustrator panel and GitHub Releases check were not exercised here; the embedded CMD installer still contains the prior panel build until distribution work is authorized.

---

## Current checkpoint — vectorization repair (2026-11-27)

In this `repos/mockup-studio` checkout, `host/batch.jsx` now returns each selected item's original `union` with its prepared PNG. The React batch hook records success only when all items are placed, reports skipped/failed completion as issues in EN/PT, and releases the serialized fallback launch slot after a host response or stale/cancelled task. Per-item placement, `batchJobId` and document identity checks remain intact. Focused simulations in `tools/test-vectorization.cjs` cover single/multiple/consecutive runs with Warm Chrome off, direct daemon and daemon fallback, cancellation, launch/agent/place failures, skipped bounds and the real host document-change guard. `npm --prefix modern-ui run build` and `npm --prefix modern-ui run verify` passed. The rebuilt `Install-Mockup-Studio.cmd` contains 49 payload files; hashes of `host/batch.jsx`, `dist/index.html` and the built asset match source.

The installer work in the checkpoint below was preserved, including its uncommitted changes. The live CEP folder exists, but writes to `%APPDATA%\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge` were denied in this session; its files were **not** synchronized. Illustrator was not running and no live vectorizer.ai/Illustrator run or host reload was performed. A full Illustrator restart is required after a successful copy/install to load the changed JSX. `../tools/verify-host.cjs` is absent from this checkout; the broader `tools/verify-all.cjs` suite has an unrelated, existing failure in the legacy what's-new/tour check (no 3.0.7 entry and missing legacy localization keys). The focused simulation and React panel verifier pass. No commit, push or publish was made.

---

## Current checkpoint — installer repair (2026-11-27)

This checkout is `repos/mockup-studio` at version 3.0.7. The older 3.0.0 checkpoint below is historical; verify Git state before relying on it.

`install.ps1` stages runtime files and loadable Puppeteer dependencies before replacing the live CEP folder, and restores the prior install if the swap fails. Clean install uses `-Clean` to reinstall dependencies without first uninstalling. The menu propagates child failures; uninstall uses `robocopy` to remove deep `node_modules` paths; the CMD has unique extraction paths. The disabled Google Flow Chrome bridge is no longer bundled. The release ZIP builder includes `dist/` and validates local HTML assets.

The rebuilt CMD passed disposable Windows profile tests for fresh install, update, clean install, failed npm preserving the prior installation, and uninstall preserving user data (`tools/test-installer.cjs`) before the final registry guard. A local Node/npm archive exercised the private Node bootstrap through successful Puppeteer loading. This sandbox denies all Adobe HKCU registry writes, so the final CMD now fails clearly with exit 1 and preserves the prior install; a full final install here cannot be verified. React verification and offline updater apply passed. The live CEP copy was not modified. A real nodejs.org download and live Illustrator panel remain unverified. Detailed criteria: `docs/INSTALLER_SESSION.md`. Do not push or publish without a user request.

---

Updated: **2026-11-24**
Project: **Mockup Studio** — Adobe Illustrator CEP panel (`com.bestofgifts.vectorizerbridge`), v3.0.0
Last agent: Code (3.0.0 release + updater verification)
Repository/location: `C:\Users\user\Videos\BestOfGifts_Master\vector_illust\VectorizerBridge`
Remote: `https://github.com/ggmbrinde-stack/mockup-studio.git`
Branch: `main` (in sync with `origin/main`)
HEAD: `40f5185 chore(release): 3.0.0 for the React panel`

## Current task

**3.0.0 is shipped.** The panel UI is now the React/Vite app in `modern-ui/`, built to repo-root
`dist/`, and `CSXS/manifest.xml` loads `./dist/index.html`. The release is published on GitHub
(`3.0.0`, asset `mockup-studio-3.0.0.zip`, 294,055 bytes, digest `sha256:fde8e331…`) and an existing
2.5.0 install was proven to update from it and restore back.

## Decisions to preserve

- This repository is the single source of truth for code. The workspace shell `..\` (`design\`,
  `tools\`, legacy `HANDOFF.md`, release zips) is **outside Git** — see "Blockers".
- Behaviour stays frozen for the UI/UX phase: no unrequested behaviour changes; release/installer work
  needs explicit approval. `AGENTS.md` states this interpretation explicitly.
- The panel is React 19 + Vite + Tailwind with Radix/shadcn-style primitives in `modern-ui/`. Build
  output goes to repo-root `dist/` and is committed — `MainPath`, the updater and both installers all
  depend on `dist/index.html` existing.
- `window.VBPanel.{core,bridge,queue,vectorizer}` are re-implemented in TypeScript
  (`context/core-context.tsx`, `hooks/use-host.ts`, `hooks/use-batch.ts`, `hooks/use-vectorizer.ts`)
  and must keep those global names: host scripts, the flyout menu and shortcut registration use them.
- `AGENTS.md` holds project rules; `DESIGN.md` holds visual standards; `SKILLS.md` the capability
  inventory; `ARCHITECTURE.md` the layer reference; this file holds state.

## Completed and verified

3.0.0 (commits `ecb34f8` → `403bca3` → `40f5185`, pushed to `origin/main`):
- React panel replaces the native UI; legacy `index.html`/`js/`/`modules/` stay in the tree but are
  not loaded.
- Version 3.0.0 across `CSXS/manifest.xml` (bundle + both extensions), `CHANGELOG.md`, `README.md`,
  `AGENTS.md`, `UPDATE.md`, `modern-ui/package.json` + lock.
- Release plumbing: `dist/index.html` added to `REQUIRED_FILES` (`agent/update.js`), `install.ps1` and
  `install-online.ps1`; `install.ps1` no longer copies `native-panel-backup*`.
- Updater proven offline: 2.5.0 install → apply 3.0.0 → status `done`, backup `2.5.0-<stamp>`,
  real `dist/` in place → restore → 2.5.0 with the old `dist` byte-identical, status `restored`.
  Guards also pass: archive without `dist/index.html` is rejected before the install is touched; a
  restore with no backup reports `No previous version is backed up yet.`
- Updater proven from GitHub: sandbox 2.5.0 → `check` → `available 3.0.0` with release notes → `apply`
  (real download, digest verified) → 3.0.0 → `restore` → 2.5.0.
- Installed CEP copy synced: manifest 3.0.0, `dist` bundle `index-Bi7AhOc8.js`, `agent/update.js`
  with `dist/index.html`.

Prior (2.4.0–2.5.0, `396b380`): What's-new card + tour, AI image editor (Gemini in Chrome), warm
daemon, modularized host/agent. Prior (2.3.x): batch/placement fixes, installers, design tokens.

## In progress / not verified

- **Panel-side "Restore previous version" button not re-verified.** Illustrator was running but CEP
  debug ports 8088/8089/8090 were down, so `VB.updateBackups()` could not be evaluated. The restore
  path itself is verified through `agent/update.js --action restore`.
- **3.0.0 panel not visually reviewed** in a live Illustrator session (idle/running/error/signed-out,
  panel widths 240/320/460 px, floating `?view=window` layout). The bundle builds and was exercised
  through CDP for the custom-PNG-size fix, not as a full visual pass.
- **AI image flow** (Use selection → Gemini → auto-place) still has no end-to-end Illustrator run.
- **Doc drift fixed 2026-11-24:** the five superseded files (`PROJECT_STATE_2026-11-06.md`,
  `PROJECT_STATE_2026-11-10.md`, `ARCHITECTURE_PLAN.md`, `CHANGES_2026-11-06.md`, `RELEASE_PROMPT.md`)
  moved to `docs/archive/` with banners and an index; nothing in the working set describes the native
  panel any more.

## Changed files

Committed `40f5185` (3.0.0 bump): `CSXS/manifest.xml`, `CHANGELOG.md`, `README.md`, `AGENTS.md`,
`UPDATE.md`, `modern-ui/package.json`, `modern-ui/package-lock.json`.

Committed `403bca3` (release prep): `agent/update.js`, `install.ps1`, `install-online.ps1`,
`UPDATE.md`, `CHANGELOG.md`, `dist/` (built output).

Committed `ecb34f8` (React panel, 69 files): `modern-ui/` (new app), `dist/` build, manifest
`MainPath`, `host/watch.jsx`, `js/admin-config.js`, `js/whats-new.js`.

Uncommitted (this session): `ARCHITECTURE.md` + `HANDOFF.md` refreshed to 3.0.0. Untracked and
deliberately uncommitted: `native-panel-backup-20261123/`.

## Tests / checks

- QA level: **Critical** (manifest/build/installer/updater).
- Completion status: **Verified** for build, updater apply/restore (offline and from GitHub), staged
  validation guards and the installed-copy sync; **Partially verified** for the panel itself (no live
  Illustrator visual pass, in-panel restore button not evaluated).
- Passed: `npm --prefix modern-ui run build` (exit 0), `node ../tools/verify-host.cjs` (all checks),
  `node --check agent/update.js`, `npx oxlint` (31 warnings, 0 errors).
- Not run: live Illustrator panel review, AI image round trip, signed-in vectorizer.ai run, warm-daemon
  start, in-panel restore click.

## Blockers

- **Untracked assets:** `..\design\VectorizerBridge-UI.pen`, `..\design\NOTES-ui-redesign.md`,
  `..\tools\*.cjs`. Versioning them needs a user decision.
- **CEP debug port unavailable** while Illustrator runs, so panel state cannot be inspected from here;
  a full Illustrator restart is needed to load 3.0.0 anyway.
- **Notion access is agent-dependent:** only the Freebuff chat can read the workspace pages.

## Next recommended environment

**Illustrator**, after a full quit/reopen so CEP loads 3.0.0.

## Next action

1. Restart Illustrator, open the panel, confirm the React UI renders and the version footer reads 3.0.0.
2. Create one backup (apply an update, or copy a backup folder), then confirm **Restore previous
   version** appears in *Updates* and works from the panel.
3. Visual pass at 240/320/460 px and in the floating window; then the AI image round trip.

## Resume protocol

Read `AGENTS.md`, then this file, then `ARCHITECTURE.md` for layers. Verify the claims against
`git status`, `git log -1`, the installed CEP copy and a build/`node ../tools/verify-host.cjs` before
trusting them. If a prior agent ended without writing a handoff, reconstruct state from files and Git
— never invent progress. Do not commit, push, publish or overwrite uncommitted work without approval.
