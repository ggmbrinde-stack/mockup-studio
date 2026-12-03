> **Archived 2026-12-03.** Brief for the 2026-11-27 Codex installer repair session (old checkout path, old model names). Its acceptance criteria are still a useful checklist for the Installer role; the paths and session setup are not current.

# Mockup Studio - installer repair session

Prepared: 2026-11-27
Recommended model: GPT-6.2 Astra, High reasoning effort.

## Goal and authorization

The user requests a dedicated installer session and wants the installer fully working. Implement installer and packaging repairs, rebuild the deliverable, and verify it. Do not stop after an audit or plan. Publishing, pushing, and destructive operations against the user's real installation are not part of this handoff. Use disposable test environments for clean-install and uninstall tests. Preserve user files, profiles, settings and artwork.

## Workspace and starting evidence

Repository: `C:\Users\user\Videos\BestOfGifts_Master\repos\mockup-studio`

Read `AGENTS.md` first, then this file, `INSTALL.md`, `UPDATE.md`, and relevant implementation files. Verify the current Git state before editing. Some older documents point to `vector_illust\VectorizerBridge`; that is not this checkout. `HANDOFF.md` is stale and still describes 3.0.0.

At the preceding audit, HEAD was `707cb37`, the working tree was clean, and the manifest/package reported 3.0.7. The installed extension reported 3.0.7 and all compared runtime files matched the repository. All 52 files inspected inside the embedded `.cmd` installer matched their source counterparts. This establishes parity, not a successful fresh installation.

## Files to examine

- `Install-Mockup-Studio.cmd`: generated deliverable; edit its generator/header instead.
- `tools/installer-header.txt`: extraction, temporary paths, Chrome bridge copy, menu launch and cleanup.
- `tools/build-installer-cmd.ps1`: payload generation and required-file validation.
- `tools/setup-menu.ps1`: install/update, clean install, uninstall, environment checks and exit handling.
- `install.ps1`: Node/npm discovery, official Node download, runtime copying, dependency installation and verification.
- `uninstall.ps1`: removal and preservation of runtime data.
- `tools/make-release-zip.cjs`: separate release archive generation.
- `agent/update.js`: archive validation, backup and rollback compatibility.
- `host/agent.jsx`, `agent/core/lib.js`: runtime Node discovery and dependency loading; inspect compatibility before proposing any change.
- `CSXS/manifest.xml`, `dist/index.html`, `modern-ui/package.json`, `INSTALL.md`, `README.md`, `CHANGELOG.md` and `HANDOFF.md`.

## Confirmed findings and historical failures

1. The release ZIP builder omits `dist/`. A ZIP generated during the audit had 41 files and no `dist/index.html` or `dist/assets/*`. The manifest loads the React panel from `dist/index.html`; the updater requires it and should reject this archive. Fix the inclusion list and validate every local asset the panel references. The embedded `.cmd` installer already includes `dist/`; do not confuse these packaging paths.
2. Earlier installations opened Notepad instead of running npm because PowerShell resolved bare `npm` to `npm.ps1`, which was then passed to cmd.exe. Version 3.0.7 explicitly resolves `npm.cmd`/`npm.exe`. Verify this fix through execution, including paths with spaces.
3. Earlier PCs without Node were falsely reported as successfully installed, then failed at sign-in. Current setup can download official Node LTS with checksum verification. Verify discovery, minimum supported version, npm availability and meaningful failure reporting. Merely finding an executable or directory is insufficient.
4. Agent startup formerly depended on VBScript. It now uses PowerShell launchers. Verify installer output is sufficient for the runtime launcher to find Node and load Puppeteer. Do not reintroduce VBScript.
5. Dependency installation happens after runtime files are copied. Check failure/recovery behavior if npm or the network fails: an existing working installation should be recoverable, and setup must not claim success with a broken agent.
6. Clean install currently removes the existing extension before the subsequent install finishes. Investigate staging/prerequisites and recovery so avoidable dependency/download failures do not destroy the working installation. Test only in a disposable environment.
7. The installer uses shared fixed extraction paths under TEMP. Check collisions between simultaneous/stale launches, cleanup boundaries, error paths and quoting. Resolve and validate absolute targets before recursive deletion or moving; keep filesystem operations within one shell.
8. Google Flow and Gemini are disabled in the React panel, but setup still bundles/copies the Chrome Flow bridge. Decide installer behavior consistent with disabled features; do not silently re-enable them. This is a packaging cleanup, not permission to resume AI development.
9. Installation documentation still claims fully offline setup and lists Node as a manual requirement in places. Explain accurately when Node/npm downloads require internet, while preserving an offline path when prerequisites are already available.

## Acceptance checks

Use focused automated tests or controlled simulations where useful. Distinguish simulation, real Windows execution, and real Illustrator verification in the result.

- The final `.cmd` works from a folder with spaces and does not require this repository, git, administrator rights or manually typed PowerShell commands.
- Fresh install succeeds with supported Node/npm already present.
- Missing Node takes the documented official, checksum-verified bootstrap path. Test bad checksum, unreachable network and extraction failure safely without changing the user's global Node installation.
- Unsupported Node, missing/broken npm and missing/corrupt Puppeteer produce a clear error and nonzero failure result, rather than success followed by a sign-in timeout.
- Install/update and clean install preserve user data and handle existing installations predictably. A failure must not be reported as success; retain or restore a working prior install where feasible.
- The menu handles interactive and redirected/plain output, cancellation, removal and Quit with correct results and no accidental second action.
- Illustrator-running checks are clear. Never close Illustrator or discard documents automatically.
- Uninstall removes the test extension while leaving `Documents\VectorizerBridge`, its profile, results and settings intact.
- The embedded payload contains the complete React build and required host/agent files, excludes development dependencies/runtime user artifacts, and matches the final source hashes.
- The separate release ZIP includes `dist/` and all referenced assets and passes updater archive validation.
- Rebuild the panel only when needed and rebuild the installer after all relevant changes. Keep intended versions consistent; do not publish a release or invent a version bump unnecessarily.
- Run React verification, PowerShell parsing and relevant JavaScript checks. Repeat them only when fixes or unresolved concerns justify it.
- Synchronize changed runtime files with the installed CEP extension if permissions allow, then verify hashes. If sandbox permissions block the installed destination, report that exact remaining limitation; do not claim synchronization.
- If feasible, start Illustrator after installation, open Mockup Studio, verify the panel loads and test agent readiness. Browser rendering alone is not Illustrator verification. Never use paid services or expose credentials.

## Separate application defects - preserve scope

The preceding audit also reproduced two vectorization defects in isolated host/panel simulations: `prepareBatch` does not return the `items[].union` bounds consumed by `use-batch.ts`, so items are skipped; the fallback launch queue never releases its slot, blocking subsequent launches. `host/import.jsx` overrides `VB.placeSVG` after `host/place.jsx` loads, and the Original PNG option converts zero to 1700. These are application issues, not evidence that file installation itself failed. Report them separately if they block an end-to-end acceptance test; do not silently expand this session into unrelated vectorization repairs.

## Required outcome

Return the rebuilt installer location, a short explanation of fixes, a pass/fail/not-run table for the scenarios above, and any concrete remaining blocker. Update relevant installation documentation and the project handoff. Use the project's Verified / Partially verified / Blocked or Failed vocabulary honestly. The goal is an executable, tested installer deliverable, not another research report.
