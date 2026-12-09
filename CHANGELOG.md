# Changelog — Mockup Studio

## 3.0.11 — 2026-12-09

> **Error reports:** unlock with the new team password (ask the team).

### Fixed
- **Unlocking error reports from the panel works.** Entering the team password in Settings › Error reports did nothing, because the panel could not pass it to the helper. It now does, and shows a clear error at once if Illustrator blocks the helper.
- **"Sign-in window open" appears once in the log** instead of being repeated several times a second.

### Changed
- **New team key for error reports.** The previous key could not be unlocked, so 3.0.11 ships a new encrypted key. Unlock it once per PC with the new team password, from the panel or the installer's **Error reports** menu.

### Known
- Vectorizing during Ctrl+S has not yet been tested in a real Illustrator. Please report it if Illustrator still misbehaves while saving.

## 3.0.10 — 2026-12-09

### Fixed
- **Error reports work again.** A host script error stopped reports from being sent. Settings › Error reports now shows a status line with a coloured dot, so you can see at a glance whether reports are on and working.
- **"Warm Chrome record is unreadable" is fixed.** The panel now reads the Warm Chrome record even when it was saved with a byte-order mark, retries the save for longer, and writes the start record in one safe step. If the record is broken and no Chrome is using the profile, it is set aside as `agent-daemon.json.bad-<time>` and Warm Chrome starts fresh.
- **Vectorize waits while Illustrator is saving.** If Illustrator is busy (for example during Ctrl+S), the batch waits up to 2 minutes and then starts by itself, instead of risking an Illustrator crash.

### Known
- Vectorizing during Ctrl+S has not yet been tested in a real Illustrator. Please report it if Illustrator still misbehaves while saving.

## 3.0.9 — 2026-12-08

### Faster
- **Batches pick their own speed.** 1 worker for 1-4 images, 2 from 5 images, capped by the worker setting. A batch drops back to 1 worker when the site is slow or busy, and uploads start at least 1.5 s apart.
- **Export overlaps upload.** The next image is exported while the previous one uploads, all in one hidden temporary document per batch. In a real test, our own time per item fell from about 8.5 s to 5.3 s for one image and 3.4 s in a batch.
- **Warm Chrome reuses its pages.** A page waits on the vectorizer.ai home page, so the next job skips the page load.

### Fixed
- **"No download started"** is handled: the export form is fitted, falls back to the General preset if needed, and the download is clicked once more before the item fails. Screenshots are kept as evidence. Export notes are shown in EN and PT.
- **Stalled items and batches stop cleanly.** An item that makes no progress for 90 s fails as "stuck". A stalled batch stops new uploads and marks the items that were not sent as skipped.
- **Batch status is reliable.** Status files are written atomically, so a finished item is no longer lost, and a cancelled job stops downloading.
- **No long wait for the image-size dialog** when the PNG is already under the site's limit.
- **Hangs while waiting for the site** are detected and reported instead of blocking the run.
- **Restore previous version** accepts backups made by 3.0.8 and earlier, and a restore never brings back an old unlocked key.

### Changed
- **Warm Chrome stays on.** The panel restarts a stopped or crashed Warm Chrome by itself, never during a batch or sign-in. Stop cancels only the running jobs; Chrome keeps running and exits after 60 idle minutes.
- **Settings menu behind a gear button.** Settings, Updates, Bug reports and Log open in their own view; Back or Escape returns to the main panel.
- **Clearer updates.** The update banner opens an "Update to vX" dialog with the notes and a restart warning. Restore points show their version and date.
- **One-click installer.** Enter installs when the panel is missing or older, a failed Check offers Repair, and backups keep the newest 5.

### Added
- **Automatic bug reports to the team.** After a failure, a small redacted report goes to the team's Notion bug list in the background, rate-limited, with a one-time notice and an on/off switch. The Notion key ships only encrypted; a team password unlocks it once per PC from the installer's new **Error reports** menu or the panel.

> **Note:** updating from 3.0.8 through the panel removes a hand-placed `notion-report.local.json`. Unlock error reports once with the team password afterwards.

## 3.0.8 — 2026-12-04

### Fixed
- **PNGs are exported at the requested size.** Illustrator ignores the PNG24 resolution option, so every export came out at 1 px per point. `VB.exportPng` now sets a percentage scale (capped at about 2 MP; Magnific up to 6 MP), makes the temporary document active right before export, retries once when no file appears, and reports the real size after the 28 MB guard. Batch preparation keeps `duplicateFailed` and `artboardFailed` as their own error codes.
- **Warm Chrome restarts itself when its code changes** (fingerprint, stale flag and restart lock), and SVG downloads are captured on any vectorizer.ai subdomain.
- **Sign-in is checked before a run** against the vectorizer.ai account page, including its Portuguese labels.
- **One agent launch can no longer block another**: each launch logs to its own file instead of a shared log.

### Changed
- **Updates are safe while you work.** The updater refuses to install while a vectorization is running or when the target is older than the installed version, and writes its status as soon as it holds the update lock. The panel disables Update during a batch and pauses Vectorize while an update installs (EN + PT).
- **Updater:** choose a version from the list, matching agent dependencies are checked, only one update request runs at a time, and the file swap runs in a separate applier script.
- **Installer maintenance menu:** read-only checks of the installation and the bundled build, Repair, and Restore from a validated backup by version and build. Backups cover every saved file, including agent dependencies; restore stages and verifies first and rolls back on failure. It waits for recorded agent processes to exit before swapping the extension folder and never stops unrelated Node or Chrome processes.
- **Installer repair:** panel files and loadable agent dependencies are staged and verified before an installation is replaced (a clean install keeps the previous panel if dependencies fail); Node/npm execution and the minimum Node version are validated, with checksum verification for official Node LTS downloads kept; setup fails clearly if every Adobe CEP registry write is denied; deep `node_modules` paths are removed safely and the CMD uses unique extraction paths.
- **Release ZIP includes the React `dist/` build** and its referenced assets; the disabled Google Flow Chrome bridge is no longer bundled in the CMD.
- **The agent launches without a console window** through `agent/hidden-launcher.exe`, which every update package now requires.

### Added
- **Magnific image tools (in development):** Creative 2x/4x upscale and Precision restoration of a selected image or artwork, with a free offline test. A real run needs an API key and an explicit paid-run confirmation.
- **Bug reports:** a small redacted report is saved locally after vectorization or Warm Chrome failures and cancellations, and you can view and delete it in the panel. Nothing is sent anywhere.

## 3.0.7 — 2026-11-27

### Fixed
- **Setup no longer opens Notepad instead of installing.** Node.js ships `npm`, `npm.cmd` and `npm.ps1` in one folder, and PowerShell resolves the bare name `npm` to `npm.ps1`. Step 2 then asked `cmd.exe` to run that path for `npm --version`; cmd cannot run a `.ps1`, so Windows handed it to the `.ps1` file association — Notepad opened the npm script and the install stalled there. `install.ps1` now resolves `npm.cmd` (or `npm.exe`, or the launcher next to the `node.exe` it found) and uses that exact path for the version check and for `npm install`.

### Changed
- **Version bumped to 3.0.7** across `CSXS/manifest.xml`, `modern-ui/package.json`, `README.md`, `ARCHITECTURE.md`, `AGENTS.md` and `CHANGELOG.md`.

## 3.0.6 — 2026-11-27

### Added
- **Setup installs Node.js itself again.** A PC without Node.js for 3.0.5 got a correct but dead-end "Node.js was not found" message. Setup now fetches the official Node.js LTS Windows build, checks it against nodejs.org's `SHASUMS256.txt`, and unpacks it into `%LOCALAPPDATA%\Programs\nodejs` — the same folder `host/agent.jsx` already searches — so no admin rights and no PATH change are involved. An existing Node.js (on `PATH` or a private copy left by an earlier setup) is preferred and never touched; the download only happens when neither is usable, and it cleans up its temp zip/folder afterwards.
- **The setup menu explains the download instead of refusing.** A missing Node is announced before *Install or update* and before *Clean install* removes the old panel, including the fact that it needs internet and that a failed clean install leaves the panel removed.

### Changed
- **Version bumped to 3.0.6** across `CSXS/manifest.xml`, `modern-ui/package.json`, `README.md`, `ARCHITECTURE.md`, `AGENTS.md` and `CHANGELOG.md`.

### Notes
- Offline PCs are still first-class: when the download cannot reach nodejs.org, setup fails with one clear message naming both fallbacks (go online, or install Node.js LTS yourself) before copying anything.

## 3.0.5 — 2026-11-27

### Fixed
- **The installer no longer reports success when it cannot finish.** A PC without Node.js used to get a yellow warning that scrolled past, an `all required present` success and exit 0 — then a panel that failed at the first sign-in. `install.ps1` now throws before copying anything, and the setup menu checks Node before *Install or update* and before *Clean install* removes the existing panel, so a missing Node leaves the machine exactly as it was.
- **The panel shows the real error instead of a sign-in timeout.** `puppeteer-core` is loaded on first use rather than at require time, so a missing dependency is written to the status file as an `error` with the reason, naming the `npm install --omit=dev` command that fixes it, instead of the process dying before it could write anything.
- **Agent launches use a PowerShell launcher instead of `.vbs`.** Windows 11 ships without VBScript and managed PCs block `.vbs`, which made every start vanish silently and left the panel waiting for a status that never came. Launchers are `.ps1` files started hidden through a one-line `.cmd` trampoline. The host also refuses to start when `node.exe` cannot be found (it now also searches `PATH`) and says so in the panel.

### Changed
- **Version bumped to 3.0.5** across `CSXS/manifest.xml`, `modern-ui/package.json`, `README.md`, `ARCHITECTURE.md`, `AGENTS.md` and `CHANGELOG.md`.

## 3.0.4 — 2026-11-27

### Added
- **One-file offline installer (`Install-Mockup-Studio.cmd`).** The panel, `install.ps1`, `uninstall.ps1` and the setup menu are embedded in a single double-clickable `.cmd` as a base64 zip. It unpacks to `%TEMP%\MockupStudioSetup`, installs from there, and deletes the temp copy when it exits — no repository, no release download, no SHA-256 or Node.js bootstrap step.
- **Arrow-key setup menu.** *Install or update*, *Clean install*, *Remove from this computer*, *Open my files* and *Quit*, with the installed version in the header, a confirmation before the destructive entries and a numbered fallback when the console is redirected (`VB_NO_UI=1`, logs).
- **`tools/build-installer-cmd.ps1`.** Rebuilds the `.cmd` from the repository after any change under `dist/`, `host/`, `js/`, `agent/`, `CSXS/` or the installers, and fails with the missing file names instead of shipping an incomplete payload.

### Changed
- **`install.ps1` mirrors runtime files only.** It copies the panel runtime (including `dist/`) into the extension folder, prunes the docs, installers and stale assets that older installers left inside it, and verifies version, file count and required files before reporting success.
- **`install-online.ps1` is retired** and archived to `docs/archive/install-online.ps1`; `README.md`, `INSTALL.md` and `AGENTS.md` now document the single file.
- **Version bumped to 3.0.4** across `CSXS/manifest.xml`, `modern-ui/package.json`, `README.md`, `ARCHITECTURE.md`, `AGENTS.md` and `CHANGELOG.md`.

### Fixed
- **Clean install completes.** Uninstalling and then installing again — the menu's *Clean install* path — exits 0 and verifies with `all required present`: leftovers from the previous copy are pruned instead of being merged into the fresh install.

## 3.0.2 — 2026-11-25

### Added
- **Parallel PNG export.** `prepareBatch` now exports all selected items in a single ExtendScript pass, returns an array of `pngPaths`, and the panel launches 4 warm-daemon workers concurrently. 10 items drop from ~5 min to ~1.5 min (3-4× speedup).

### Changed
- **Version bumped to 3.0.2** across `CSXS/manifest.xml`, `modern-ui/package.json`, `js/whats-new.js`, locales and `CHANGELOG.md`.

## 3.0.1 — 2026-11-25

### Added
- **Proactive update banner.** When a new version is available, a banner appears at the top of the panel with the version number, a Download update button and a Dismiss button that remembers the choice for the session.
- **Two-step update confirmation.** The Update now button arms on first click (showing “Confirm update?”), and a second click within 8 seconds downloads and installs — preventing accidental updates.
- **Opt-in What's New tour.** The What's New card now has a “Show me” button that walks through the new update banner and the updated Updates section; it no longer auto-plays on version change.

### Changed
- **Version bumped to 3.0.1** across `CSXS/manifest.xml`, `modern-ui/package.json`, `js/whats-new.js` and `CHANGELOG.md`.

## 3.0.0 — 2026-11-24

### Added
- **The panel is a React app now (`modern-ui/`).** The interface moved from hand-written DOM code to a Vite + React + Tailwind build that ships as `dist/`; `CSXS/manifest.xml` loads `./dist/index.html` (and the floating-window variant). Everything the panel did is still there — settings, history and re-place, bounded parallel batches with per-item progress, updates, the AI image editor, the setup wizard and both locales — but the UI renders from a single state store instead of several scripts mutating the DOM behind each other.
- **The panel survives its own bugs.** A render error is caught by an error boundary that shows the message and a Reload button instead of leaving a blank panel.

### Changed
- **Release archives must contain `dist/`.** The manifest points the panel at `dist/index.html`, so `agent/update.js` and `install.ps1` now refuse a tree without it: an update can no longer install a panel that will not open.
- **`install.ps1` skips `native-panel-backup-*`**, so a source install no longer copies the pre-migration snapshot into the extension.

### Fixed
- **Batches always finish.** Completion is idempotent, so a batch can no longer hang on its last item after everything was placed.
- **Settings → PNG size → Custom works again.** Choosing Custom reveals the size field, and the number is committed on Enter or blur instead of rejecting every keystroke below 100.
- **Cancel and error copy interpolate their numbers** (`{ok}`/`{n}` no longer render literally), and the error box can be dismissed and clears itself.
- **The host scripts load reliably** — the CEP `SystemPath` lookup used a numeric extension id.

### Notes
- Existing installs get this through *Updates → Check for updates*. The updater backs up the current version first, and **Restore previous version** brings it back; restart Illustrator after either operation, because CEP caches the panel per process.

## 2.5.0 — 2026-11-16

### Added
- **AI image editor (Gemini in Chrome): image generation on the Google AI Plus subscription.** *Use selection* exports the artwork to `Documents/VectorizerBridge/gemini/source`, *Open Gemini in Chrome* copies the prompt and opens `gemini.google.com` in a chromeless app window of the user's own Chrome, so the image work runs on the plan they already pay for — no API key, no Google Cloud billing. The user generates and downloads there; *Choose result…* (or a recent file from the results folder) previews the image and *Place in Illustrator* adds it to a `Gemini Image` layer, sized to the artwork that was exported. Four prompt templates cover product mockups, background edits, product photography and general edits.
- **Nothing in the browser is automated.** No page is driven, no session, cookie or profile data is read, the Downloads folder is not watched and nothing is uploaded silently: the workflow prepares files and opens a window, and every action inside Gemini stays the user's own. Chrome is started with `--app=` (a chromeless window on the user's own profile, no `--user-data-dir`), so it reads as part of the panel and the session it uses is the one they already have.
- **A local workspace per request.** Each export gets an id (`gm-<timestamp>`) with the PNG in `gemini/source` and its prompt/document metadata in `gemini/requests`; downloaded results live in `gemini/results`. Only source images and request records older than seven days are cleaned — results are never deleted.
- **The download comes back by itself.** After *Open Gemini in Chrome* the panel watches `gemini/results` for an image newer than the moment Gemini was opened, previews it and places it on the `Gemini Image` layer — the same "press one button and the result lands in the document" ending a vectorize run has. Opening Gemini states that folder's full path and opens it in Explorer, so the download has an obvious home. Only that folder is scanned, never the Downloads tree, and choosing a result by hand stops the watch. Automatic placement is pinned to the document the source was exported from: switch files while Gemini is working and the result is shown for you to place yourself instead of landing in the wrong document. (Generation itself still happens in Gemini: automating that would mean driving the consumer site with the signed-in Google account.)

### Changed
- `VB.exportSelection` takes an optional output path. The Gemini source images therefore reuse the same selection handling, artboard fit and pixel budget as a vectorize run, instead of a second exporter that could drift.

### Removed
- **The Google AI Studio (API key) Gemini block is gone.** Image work now goes through the browser workflow above, which needs no key and adds no billing, so the paid API path, its `/gemini` daemon route and the `secrets.json` key handling were removed with it.

### Notes
- The automatic return only sees files saved into `gemini/results` — point Chrome's download folder there once, or use *Save as* into it. Anything saved elsewhere still needs *Choose result…*, and the watch gives up after 15 minutes.

## 2.4.0 — 2026-11-16

### Added
- **"What's new" card and a feature tour.** The first time the panel opens after a version change it says what that build added; *Show me* walks through the new controls — it opens the real section and outlines the actual field instead of showing a slide. The text lives in `js/whats-new.js`, shipped with the build and never fetched, so it cannot be replaced remotely and always matches the installed version; acknowledgement is stored per version in `ms.whatsNewSeen`. A *What's new* button in Updates replays the tour.

## 2.3.10 — 2026-11-12

### Fixed
- **Oversized artwork no longer dead-ends a run.** With PNG size on *Original (1 px/pt)*, a large canvas was exported at one pixel per point: a 10 631 × 10 715 pt artwork became a **108.6 MP** PNG. vectorizer.ai stops at 3 megapixels and 30 MB and answers a bigger upload with its pre-crop dialog instead of vectorizing, so the panel waited out its timeout and reported “Download link not found”. The export is now budgeted in **pixels**: 2,097,252 px (the engine's own default, below the 3,145,728 hard limit), still under the 2400 dpi ceiling, and the PNG is re-exported smaller if it lands above 28 MB. The panel logs when an item was reduced, and to what.
- **A pre-crop dialog is accepted** if it still appears (an older PNG, unusual art), so the run continues with the reduced image rather than hanging. If no download follows, the error now says the image was above the limit instead of “Download link not found”.
- **The result wait is 240 s instead of 120 s.** vectorizer.ai asks clients for an idle timeout of at least 180 s, so the old cap could abandon a trace that was still running.

### Changed
- The host test suite loads `core.jsx` for the export tests, matching the order the panel actually uses.

## 2.3.9 — 2026-11-12

### Fixed
- **Batch items are no longer lost at “Starting the background vectorizer…”.** With warm Chrome on, the panel now posts each job straight to the daemon over localhost HTTP: no VBS, no cmd, no second node process per image. The old launcher is kept only for a batch without a warm browser, where it now writes uniquely named files per attempt and checks they exist on disk before running them, so a launch can no longer vanish silently.
- Successful batches no longer report `viaDaemon: false` on jobs the daemon served.
- **`panel-settings.json` no longer overrides the speed defaults.** It is re-seeded with them once (like localStorage was), and settings that arrive from that file now start or stop warm Chrome to match instead of leaving a daemon running while the box says it is off.

### Changed
- The daemon requires a token (from `agent-daemon.json`) on every job, so an ordinary web page cannot make it read local files, and answers the CORS preflight the panel needs. When every worker is busy it waits for a free one and shows “Waiting for a free worker…” instead of failing the item.

## 2.3.8 — 2026-11-12

Speed pass. No change to what gets vectorized — the same PNG goes to the same site — but less time is spent waiting for things that were already known.

### Added
- **Warm Chrome and two parallel workers are now the default.** Both existed but were off, so a fresh install took the slowest path: a cold Chrome launch and a cold page per item, one item at a time. An existing install's saved settings are re-seeded for these two keys once, then left alone.
- **The daemon is started whenever warm Chrome is on, including for a single worker.** It used to be started only for two or more workers, so after the ten-minute idle shutdown a batch quietly reverted to cold launches for every item. The daemon also pre-warms one page per worker instead of one, so items that start together no longer each pay a page create and a cold navigation.

### Fixed
- **1.2 s of dead time per item.** After clicking the site's download button the agent waited a fixed 1.2 s for a possible login redirect before reading the download. That wait now runs alongside the download itself and ends as soon as the file arrives.

## 2.3.7 — 2026-11-12

### Added
- **A floating window.** The manifest now declares a second, modeless extension — *Window > Extensions > Vectorizer Bridge (floating)* — showing the same page in a compact layout (`index.html?view=window`): selection line, Vectorize, Cancel, status. It floats anywhere, resizes freely (260×160 up to 1400×1200) and stays open when the docked panel is closed.
- **Live selection.** `host/watch.jsx` runs a scheduled ExtendScript check and dispatches a CSXS event only when the document or selection actually changes, so the panel shows “4 selected — poster.ai” straight away instead of being stale until the next click. The task is cancelled when the panel unloads.
- **Shared settings.** Panel settings are mirrored to `Documents\VectorizerBridge\panel-settings.json`, because CEP keeps `localStorage` per extension id and the floating window is a separate extension. Both windows now agree on PNG size, hide-original, warm Chrome, workers and language.

### Fixes
- **The docked panel no longer overflows at narrow widths.** `MinSize`/`MaxSize` are declared (240×200 minimum), buttons stack under 280 px, the credit line hides there, and nothing exceeds the viewport at 240, 260, 300, 380 or 420 px (measured).

## 2.3.6 — 2026-11-12

### Fixes
- **The online installer could not install the agent's dependencies on machines where `npm` resolves to a PowerShell shim** (scoop, nvm and some Node installers provide `npm.ps1`). The installer ran `npm` through `cmd.exe`, which cannot execute a `.ps1`: it did nothing and exited 0, so setup copied the panel and then failed at "npm reported success but puppeteer-core is missing" — on a machine where running `npm install` by hand worked fine. The installer now maps a `.ps1` result to the sibling `npm.cmd` (or the bare command name), and a failure prints the npm output instead of only its verdict. Verified against a clean install: 23 agent packages installed, `puppeteer-core` present.

### Added
- **Admin configuration for every new install.** `js/admin-config.js` sets the defaults a fresh panel starts with, can skip the first-run card entirely, and can carry studio credentials so `agent/autologin.js` signs in on its own — falling back to the normal one-click sign-in when there are no credentials, the password is rejected, or a captcha appears.

## 2.3.5 — 2026-11-12

### Fixes
- **Every item after the first in a parallel batch stalled.** The wait for the vectorized result used puppeteer's default `requestAnimationFrame` polling, and Chrome throttles background renderers — in a batch only the active page gets frames, so the other items' waits never ran and each sat out its full 40 s timeout before falling through to the fallback. The wait now polls on a 250 ms timer, and the agent's Chrome is started with `--disable-background-timer-throttling`, `--disable-backgrounding-occluded-windows` and `--disable-renderer-backgrounding`. Measured against a local stand-in for the site: the second item took 41 s before, both items finish in ~2 s now.
- **Two or more items with Warm Chrome off failed immediately.** Each one-shot job launches its own Chrome on the same profile, so the second was refused with a profile-in-use error. The batch now runs one item at a time unless Warm Chrome is on, and logs why.
- **The warm daemon could run more jobs than it has workers.** The slot check ran before `await readJson()`, so two simultaneous `/run` requests both passed it and every later admission was off by one. The slot is reserved before the body is read (verified: `workers=1` with two simultaneous requests → one 202, one 503).
- **One item's failed POST no longer deletes `agent-daemon.json`** unless `/health` also fails, so a transient error cannot make the other items launch competing Chromes on the same profile.

## 2.3.4 — 2026-11-11

### Added
- **First-run setup in the panel:** the first time it opens, the panel shows a three-step intro — language, a one-time sign-in to vectorizer.ai, and the defaults that matter (PNG size, hide original, warm Chrome). It is stored per CEP profile and can be replayed from Settings → “Run setup again”.
- **Installer checks your Illustrator:** setup now reads the Illustrator versions installed on the computer and compares them with the range the release's manifest lists (this build: ILST 29.0+, i.e. Illustrator 2025 or newer). A supported version is named on screen; if Illustrator is installed but too old, setup stops before changing anything and says which version is needed; if no Illustrator is found it warns and continues.

## 2.3.3 — 2026-11-11

### UI
- **Fluid panel:** the panel now fills whatever height it is docked at instead of always scrolling. The three sections share the space (`clamp(64px, 11vh, 150px)` each) with their own scroll areas, wide docks (≥ 820 px) switch to a two-column grid and short docks get a compact layout.
- **Collapsible sections:** History, Log and Updates are `<details>` like Settings; each closes to a 30 px summary, and History's Refresh button no longer toggles the section.
- **Updates shows the notes:** a check now prints the GitHub release notes ("What's new") under the version line, so the panel says what changed instead of only a number.

### Installer
- `install-online.ps1` is a 7-step guided setup: release lookup, SHA-256 verification, package validation, Node, daemon stop, backup, copy, unsigned-CEP enable and verification, with a byte-identical rollback on failure.
- Installs a private Node.js LTS in `%LOCALAPPDATA%\Programs\nodejs` when the machine has no usable Node — no admin rights, no PATH change.
- The one-line command works on PowerShell 5.1 (`irm` output is line-joined before `iex`).

### Fixes
- **Parallel batches (Windows):** a 6-item run at `workers=4` ended 3/6 with `stuck: starting` and `Download link not found`.
  - `agent/run.js` deleted `agent-daemon.json` on the first unanswered `/health` probe. The daemon writes that file before Chrome is serving, so the other items concluded it was gone and each started its own Chrome on the same profile — the profile-lock pile-up behind `stuck: starting`. It now waits up to 20 s for the daemon and only removes the file when it is more than 3 minutes stale.
  - `js/queue/batch.js` serializes agent launches instead of firing every VBS/cmd/node launcher at once, waits for the warm daemon (sized to the batch's worker count) before scheduling items, and relaunches a stale start once instead of three times.
  - `agent/vectorizer/job.js` retries the result-page download link for ~10 s instead of failing on the first look, waits up to 30 s for the export page, and allows 120 s for the captured SVG download.

## 2.3.2 — 2026-11-11

### Fixes
- **Updater download host:** GitHub now serves release assets from `release-assets.githubusercontent.com` after a redirect. That host was missing from the updater's allowlist, so "Check for updates" reported an available version but "Update now" always refused with `Refusing an unexpected update host`. Added it to the allowlist; the digest check, staging, backup and rollback are unchanged.

## 2.3.1 — 2026-11-11

### UI
- **Design tokens:** the panel palette now lives in one `:root` block instead of scattered hex values.
- **Contrast:** muted text, version and attribution raised to WCAG AA (6.1:1 / 5.1:1); accent darkened from `#1a73e8` (4.3:1) to `#0b57d0` (6.1:1); success and error colours strengthened.
- **Title:** now neutral instead of red — red is reserved for errors.
- **Keyboard:** visible `:focus-visible` rings on every button, summary, input and select, plus hover/active states.
- **Density:** 26 px / 24 px minimum button heights, upright 11.5 px hints, `overflow-wrap` instead of `word-break: break-all`.
- **Scrolling:** long SVG/activity lists cap at 260 px and the log at 200 px, so the footer no longer drifts a screen away.
- **Narrow panels:** the settings grid collapses to one column below 340 px and the primary button is full width.
- **Details affordance:** `▸`/`▾` marker on the Settings summary.
- **Accessibility:** status line is `role="status" aria-live="polite"`; history rows carry `✓`/`✕` so status is not colour-only.
- **Copy:** "Recent activity" is localised (`recentActivity`); the SVG history button says "Show in folder" instead of "Open", matching `VB.revealFile`.
- **Cleanup:** removed the hidden duplicate History title, moved inline styles (shortcut row, `#jsError`) into the stylesheet.

### Fixes carried since 2.3.0
- Installer: runtime-only copy, source==destination guard, real `-Force`, npm exit-code and `puppeteer-core` verification, stale-doc pruning.
- Uninstaller: stops the warm daemon before deleting, `-RemoveDebugMode` clears CSXS 9–16.
- Warm Chrome: `agent/daemon-ctl.js` now calls `main()` instead of silently doing nothing.
- Agent: `fetchTimer` declared outside the `try`, so batch items no longer fail after download.
- Updater: explicit confirm, SHA-256 verification, staged validation, backup and rollback, "Restore previous version".

## 2.3.0 — 2026-11-11

### Fixes
- **Manifest:** numeric `ExtensionBundleVersion` (2.3.0). CEP rejected `2.3.0-test` ("Wrong symbol '-' in version") and the panel never loaded.
- **Warm daemon:** `agent/daemon/ctl.js` required a nonexistent `./lib`; now `../core/lib`. Start/stop/status work again.
- **Agent:** an abandoned Fetch wait can no longer become an unhandled rejection; the daemon logs stray rejections instead of dying.
- **Daemon liveness:** `agent-daemon.json` is heartbeated every minute and the host treats 3 min of silence as stale (was 30).
- **Batch:** PNG files are per job+index (`vectorizer_export_batch_<jobId>_<index>.png`), so overlapping runs cannot overwrite an upload in flight.
- **Placement:** file-busy retry checks `File.open()`'s return value, and only a 256-char header is read instead of the whole SVG.
- **Original PNG preset:** `pngLongSide = 0` survives settings load and the batch path.
- **i18n:** added the missing `pngLongSide` key; rewrote `pt.js` as clean UTF-8 (it was double-encoded mojibake).
- **Cancelled batch:** emits `batch:finished`, so the SVG history refreshes after a cancel.
- **Removed:** the self-updater (it downloaded a third-party GitHub zip and robocopied it over the installed extension at startup), the dead `host/vectorize-shortcut.jsx` path and the unused `js/core/namespace.js`.
- **Installer:** mirrors only runtime files (`index.html`, `CSXS`, `css`, `host`, `js`, `modules`, `agent`), prunes docs/installers left in the extension by older versions, sets `PlayerDebugMode` for CSXS 9-16 and installs `npm install --omit=dev` when `agent/node_modules` is missing. It now refuses to run from inside the installed folder (source == destination), aborts when Illustrator is open unless `-Force` is passed, fails loudly on a non-zero npm exit or a missing `puppeteer-core`, and prints the verified manifest version and file count at the end.
- **Uninstaller:** stops the warm daemon before deleting the folder, and `-RemoveDebugMode` now clears CSXS 9-16 (it only handled 11/12 while the installer set more).
- **Cleanup:** removed the now-dead extension-version plumbing (`getLocalVersion`/`VB.getExtensionVersion`/`state.appVersion`) and the two orphaned update locale keys.
- **Tests:** `tools/verify-host.cjs` now covers the shipped modular host scripts (`core.jsx`, `batch.jsx`, `place.jsx`); removed the broken ESM `.js` duplicates.

## 2.2.0 — 2026-11-10 (development freeze for UI/UX)
### Modularization
- **Panel (CEP):** split monolithic `js/panel.js` into `js/core/app.js` (state/settings/i18n/logging/poll scheduler + event bus), `js/bridge/host.js` (CSInterface/evalScript, host load/parse/errors), `js/queue/batch.js` (bounded parallel batch scheduler), `modules/vectorizer/vectorizer.js` (vectorizer flow, sign-in/cancel, SVG history, warm daemon, UI/init). `js/panel.js` is now bootstrap. Added `core.events` (`poll:tick`, `batch:finished`) as queue↔module interface.
- **Host (ExtendScript):** split by responsibility — `host/core.jsx` (shared helpers/bounds/paths/history listing), `host/batch.jsx` (batch prepare/export/resolve), `host/export.jsx` (single-selection export), `host/place.jsx` (SVG place/import), `host/agent.jsx` (agent/daemon launch/status/stop). `host/json.jsx` retained; `host/common.jsx`/`host/import.jsx` kept as compatibility copies (panel now loads modular set).
- **Agent (Node):** split into `agent/core/lib.js`, `agent/vectorizer/job.js`, `agent/daemon/server.js`, `agent/daemon/ctl.js` with backward-compatible entrypoint wrappers (`agent/lib.js`, `agent/job.js`, `agent/daemon.js`, `agent/daemon-ctl.js`) so `run.js`/`login.js`/host launch paths remain unchanged.

### Stability (carried into this release)
- History → Place works on any open document (`allowAnyDoc`, artboard fit; batch/auto placement keeps strict doc check).
- Safer defaults: `batchWorkers` default 1; warm daemon/workers clamped; reduced `stuck: starting` (launcher handshake delay) and removed browser-global `Browser.setDownloadBehavior` contention in parallel jobs.

### Housekeeping
- Version bumped to 2.2.0 (`CSXS/manifest.xml`).
- Added `.gitignore` to exclude `agent/node_modules/`, runtime artifacts, logs, and local temp files from source distribution.
- Development **frozen for UI/UX work**: avoid behavior/flow changes; keep source and installed CEP in sync when UI changes are made.

## 2026-11-06
- See `docs/archive/CHANGES_2026-11-06.md` and `docs/archive/PROJECT_STATE_2026-11-06.md` for v1/v2.1 baseline, batch v1, SVG import fix, daemon, and hardening history.
