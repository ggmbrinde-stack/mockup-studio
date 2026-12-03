# Mockup Studio: AI Agent Context

> **Scope: no unrequested behaviour changes.** Do not change host/agent contracts, batch/placement
> semantics or the runtime flow unless the user asked for exactly that. UI/UX, installer, updater and
> release work proceed when explicitly requested. Keep source and the installed CEP copy in sync: after
> a change is complete, the Installer copies the touched runtime files and checks parity.

Shared entry point for every coding agent (Claude Code first; Codex, OpenCode and others can read it
too). Claude Code loads this file automatically while no `CLAUDE.md` exists; if one is ever added it must
start with `@AGENTS.md`. Then read only what the task needs: `HANDOFF.md` for current state, `DESIGN.md`
for UI work, `SKILLS.md` for tools, `ARCHITECTURE.md` for layer detail.

**Language:** English for all docs, handoffs, reports, commit messages and code comments. Panel UI
strings stay bilingual (EN + PT) through `modern-ui/src/locales/`.

## Purpose

CEP panel for **Adobe Illustrator 2025/2026+ on Windows** (`com.bestofgifts.vectorizerbridge`, panel
name "Mockup Studio"). Exports selected items to PNG, vectorizes them on **vectorizer.ai** with a hidden
Node/Puppeteer agent, and places editable SVGs on the `Vectorizer` layer fitted to the original bounds.
Also: SVG history/re-place, optional Warm Chrome daemon, a user-triggered updater, Magnific image tools
(in development), local bug reports, and a vectorize shortcut (default `Ctrl+Shift+Ç`, panel focus only).

Current release: **3.0.7**. `CSXS/manifest.xml` (bundle and both extensions), `modern-ui/package.json`,
`CHANGELOG.md`, `README.md` and `ARCHITECTURE.md` carry the version; keep them in agreement on release.

## Paths

- **Repository:** `C:\Users\User\Videos\GGM\repos\mockup-studio\`, remote
  `https://github.com/ggmbrinde-stack/mockup-studio.git`.
- **Branches (since 2026-12-03):** `experimental` is the everyday working branch. `main` holds tested
  releases only: merge `experimental` into `main` and tag the version (`3.0.7` style, no `v`) only when
  a release is approved. Short-lived extra branches only when two sessions must work in parallel,
  merged back into `experimental`. The commit-build workflows still target a `develop` branch that does
  not exist, so pushes to `experimental` start no CI and no commit builds; retargeting them is an
  Installer task that needs approval.
- **Installed CEP copy:** `%APPDATA%\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge\`
- **Runtime/user data (never in Git):** `%USERPROFILE%\Documents\VectorizerBridge\` (downloads, status
  and daemon files, logs, debug, browser profile, backups, Magnific results, bug reports).
- **Workspace shell (outside Git, unversioned):** `..\design\` (`.pen` design files, notes, previews) and
  `..\tools\` (`verify-host.cjs`, `fake-illustrator.cjs`, `illustrator-selftest.jsx`, `smoke-agent.cjs`).
  A `git clean` cannot reach them, but they have no backup in Git either.
- **Old checkout (historical, preserve):** `C:\Users\User\Videos\BestOfGifts_Master\repos\mockup-studio\`.

## Architecture

- **Panel (3.0.0+):** React 19 + Vite + Tailwind with Radix/shadcn-style primitives in `modern-ui/`.
  `npm --prefix modern-ui run build` writes straight to repo-root `dist/`; `CSXS/manifest.xml` loads
  `./dist/index.html`. `dist/` is committed: the updater, the installer and CI all need it.
  `window.VBPanel.{core,bridge,queue,vectorizer}` are re-implemented in TypeScript
  (`context/core-context.tsx`, `hooks/use-host.ts`, `hooks/use-batch.ts`, `hooks/use-vectorizer.ts`) and
  must keep those global names.
- **Legacy native panel (pre-3.0.0, not loaded):** `index.html`, `js/`, `modules/`, `css/`. Keep them:
  `agent/update.js` still lists `index.html`, `js/bridge/host.js`, `js/admin-config.js` and
  `js/whats-new.js` as required files.
- **Host (ExtendScript ES3, cached; a full Illustrator restart is needed after a change).** Loaded by
  `modern-ui/src/hooks/use-host.ts` in this order: `json` → `core` → `batch` → `export` → `import` →
  `place` → `agent` → `magnific` → `reports` → `watch` (`.jsx` in `host/`). `import.jsx` must load before
  `place.jsx` or it overrides the fixed `VB.placeSVG`. `ai.jsx` (Gemini) is disabled but kept.
  `common.jsx` is a compatibility copy. API namespace: `VB.*` on `$.global`.
- **Agent (Node, outside Illustrator, `agent/`):** one dependency, `puppeteer-core ^25.16.0`.
  Entrypoints `run.js`, `login.js`, `autologin.js`, `update.js`, `magnific.js`, `bug-reports.js`,
  `daemon.js`, `daemon-ctl.js`; stable wrappers `lib.js` → `core/lib.js` and `job.js` →
  `vectorizer/job.js` (the updater requires both); modules `vectorizer/export-options.js`,
  `daemon/server.js`, `daemon/ctl.js`, `magnific/client.js`, `magnific/self-test.js`. PowerShell helpers `update-applier.ps1` and
  `update-request-lock.ps1`. `hidden-launcher.exe` (built from `tools/HiddenLauncher.cs`) starts the
  sibling PowerShell launcher without a console window; `host/agent.jsx` and the updater require it.

## Key contracts and invariants (do not break)

- **Per-item batch:** each selected item is exported, vectorized and placed as its own SVG; preserve
  `VB_BATCH=<jobId>:<index>` tagging/resolve, per-item original `union` bounds and per-item
  hide-original. One selected item is a one-item batch. "Whole selection as one image" is deferred.
- **Document safety:** auto/batch placement enforces the source-document check (`docChanged`).
  History/manual Place passes `allowAnyDoc:true`, `hideOriginal:false` and fits to the active artboard
  when the union is missing; it must work on any open document. Never save, close or overwrite the
  user's document.
- **SVG import (AI 2026):** `vector-effect="non-scaling-stroke"` breaks `placedItems.add()+embed()`
  (error 129); `place.jsx` uses `groupItems.createFromFile` first, with fallbacks.
- **Agent/daemon:** the Warm Chrome daemon is one browser on `vectorizer-profile` (exclusive lock) with
  reusable pages; workers clamped 1-4 (default 1). `/run` acks `202 {accepted,viaDaemon}` when a slot is
  free, `503` when saturated; `run.js` polls its per-job status file and falls back to one-shot only when
  the daemon is unreachable. Stop daemon runs through `daemon-ctl stop`; never `taskkill` daemon PIDs and
  never delete `agent-daemon.json` after a single unanswered `/health` probe (the daemon writes it before
  Chrome serves).
- **Panel event bus:** `VB.core.events` / `actions.events` `{on,off,emit}` with `poll:tick`,
  `batch:finished` and `shortcut:changed`; the panel hooks and `App.tsx` depend on these names.
- **Status/launch:** per-job status files `agent-status-<runToken>-<index>.json`; pre-launch `starting`;
  bounded stale-launch takeover; one stale relaunch; stuck bounds for `launching`/`starting`.
- **Parallel safety:** never use `Browser.setDownloadBehavior` (browser-global); `vectorizer/job.js`
  captures SVGs through per-page CDP `Fetch` only. Prefer 1-2 workers on Windows.
- **Keyboard shortcut:** `state.settings.vectorizeShortcut` `{ctrl,shift,alt,key,code,label}`, default
  `{ctrl:true, shift:true, alt:false, key:186, code:"Semicolon", label:"Ctrl+Shift+Ç"}`
  (`SettingsAccordion.tsx`), persisted in `localStorage` `vb_settings`; Set/Reset emit
  `shortcut:changed` and `App.tsx` re-registers it with `CSInterface.registerKeyEventsInterest`. Panel
  focus only (a CEP limitation, not a global hotkey).
- **Installer/updater safety:** updates are user-triggered only, HTTPS with a host allowlist, SHA-256
  digest required, staged validation before the install is touched, backup + rollback, one update
  request at a time, never applied at startup. `ExtensionBundleVersion` must match `n[.n[.n[.n]]]`; a
  `-test` suffix makes CEP drop the manifest and the panel disappears.
- **Packaging:** never ship `agent/node_modules/`, `agent-downloads/`, status/daemon/log/debug/profile/
  backup files or temp ZIPs (`.gitignore` enforces this). Consumers get agent dependencies through
  `npm install --omit=dev`, which `install.ps1` runs for them.
- **Publishing:** `commit-build-publish.yml` stays disabled until `COMMIT_BUILD_PUBLISH_ENABLED=true` is
  set deliberately (see `docs/PUBLISHING_SECURITY.md`). Never push `develop`, tag or create releases
  without explicit approval.
- **Paid services:** Magnific runs and any vectorizer.ai API use cost money; offline/fake checks only
  unless the user approves a paid run.
- **Locale keys:** every `t()` key must exist in both `modern-ui/src/locales/en.ts` and `pt.ts`
  (checked by `npm --prefix modern-ui run verify`).

## ExtendScript constraints

ES3 only in `host/*.jsx`: no `JSON` (use `host/json.jsx` / `VB.toJSON` / `VB.fromJSON`), no `let`/`const`,
no arrow functions, no modern array/object helpers, no `trim()`. Always return safe JSON strings to the
panel. Panel code (TypeScript, CEP Chromium) and agent code (Node) are not ES3-limited.

## Roles (Command Center workflow)

One main session, the **Command Center**, talks to the user. It handles small tasks itself, splits
bigger work into task briefs, hands them to specialists, checks the results and reports once. Claude
Code specialists are defined in `.claude/agents/`; any other agent can follow the same briefs.

| Role | Owns (may edit) | Does not |
|---|---|---|
| **Command Center** | All Markdown docs (`*.md`, `docs/`), `.claude/`, `.gitignore`; the release version bump in `CSXS/manifest.xml` and `modern-ui/package.json`; Git, with user approval | Large code changes when a specialist fits |
| **Coding** (`coder`) | `modern-ui/**` except `dist/` output (includes `src/`, `scripts/`, `public/`, configs), `host/**`, `agent/**` except the Installer files below, legacy `index.html`, `js/`, `css/`, `modules/`; tests `tools/verify-*.cjs`, `test-vectorization`, `test-daemon-cancel`, `test-magnific`, `test-bug-reports`, `test-sign-in-launcher`, `test-update-display` | Installer files, Git, publishing |
| **Installer** (`installer`) | `install.ps1`, `uninstall.ps1`, `Install-Mockup-Studio.cmd`, `tools/build-installer-cmd.ps1`, `tools/installer-*`, `tools/setup-menu.ps1`, `tools/backup-manifest.cjs`, `tools/make-release-zip.cjs`, `tools/publish-commit-builds.cjs`, `tools/HiddenLauncher.cs`, `agent/hidden-launcher.exe`, the updater engine `agent/update*.js` and `agent/update*.ps1`, `.github/workflows/*`; tests `test-installer`, `test-installer-menu`, `test-maintenance`, `test-updater`, `test-commit-publish`; syncing the installed CEP copy | Product code, Git, publishing |
| **Reviewer** (`reviewer`) | Nothing (read-only) | Edits, Git writes |

The updater is split: Installer owns the engine (`agent/update*`); Coding owns its panel UI
(`UpdatesPanel.tsx`, `UpdateBanner.tsx`, `lib/update-check-display.ts`) and the host bridge in
`host/agent.jsx`. A change across both is two briefs, run one after the other.

Other roles (design, research) are brought in only when a task needs them.

- **Generated files:** `dist/` comes from `npm --prefix modern-ui run build`. The role making a panel
  change builds to verify it; never two builds at once; the Installer rebuilds last before packaging.
- **Task brief:** goal; owned files; what to read (files or sections, not transcripts); contracts and
  QA level; done-when (acceptance + checks); what needs approval.
- **Parallel work:** run briefs at the same time only when their files do not overlap and at most one
  of them builds. Use this checkout, not git worktrees: `../tools/verify-host.cjs` always tests
  `../mockup-studio`, and Claude Code worktrees start from `main` without `node_modules` or uncommitted
  work.
- **Results:** specialists return changed files, checks run with exit codes, and what was not verified.
  The Command Center re-runs the key checks before reporting; QA level 2-3 changes get a Reviewer pass.
- **Handoff:** at milestones or before pausing, update `HANDOFF.md` (Claude Code: `/handoff`).

## Workflow and approval

| Intent | Route |
|---|---|
| Small isolated UI/copy/style fix | **Fast:** inspect → fix → focused checks → two-line report |
| New feature, shared component/token, installer/agent/host change | **Full:** understand → reuse existing code → implement → one polish pass (UI) → verify → report/handoff |
| Planning, review, comparison, research | **Planning only:** no code edits |
| Resume | Read `AGENTS.md` → `HANDOFF.md` → verify Git state and files → continue |

Always: read the affected code first, assess blast radius (shared styles, host/agent contracts,
installer and updater are high impact even for tiny diffs), preserve behaviour, accessibility, both
locales and dirty work in the tree, and report exactly what was and was not verified. Never skip
verification because a task looks small.

**Ask first:** `git commit`, `push`, `merge`, `rebase`, `tag`, `stash`, `restore`, branch switches;
`npm install`/`npm ci` or new dependencies; running the real installer, `install.ps1`,
`tools/test-installer.cjs` or anything else that writes the registry; enabling workflows or creating
releases; paid API calls; Notion writes; deleting files. Routine CEP sync of touched files (Commands
below) needs no extra approval.
**Never:** `git clean`, `git reset --hard`, force-push, closing Illustrator with unsaved documents.

## Quality levels

| Level | Typical work | Required checks |
|---|---|---|
| **1 Basic** | Isolated panel copy/style edit | Read code + Git state; `npm --prefix modern-ui run build`; `npm --prefix modern-ui run verify`; `node --check` on any touched agent JS |
| **2 Extended** | Shared components/tokens, new control, batch/queue/history UI | Level 1 + affected states (idle/running/error/signed-out), keyboard/focus, both locales, widths 240/320/460 px, one polish pass |
| **3 Critical** | `host/*.jsx`, `agent/*`, installer/updater, placement or batch semantics | Level 2 + `node tools/verify-all.cjs` (includes the only ES3/host harness) + the focused `tools/test-*.cjs`, contract review, failure/recovery paths, Reviewer pass, real Illustrator test when available |

Report with: **Verified** (required checks passed), **Partially verified** (name the missing checks),
**Blocked/Failed**. A browser preview is not proof the CEP panel works; host changes need a full
Illustrator restart before they count as verified.

## Commands

Run from the repository root.

```powershell
npm --prefix modern-ui run build       # React panel -> dist/ (overwrites dist/)
npm --prefix modern-ui run verify      # dist/ assets, VB.* calls vs host/*.jsx, t() keys vs en/pt, tour targets
node tools/verify-all.cjs              # six offline suites + JS syntax check, incl. ../tools/verify-host.cjs
node tools/test-vectorization.cjs      # batch/placement/Warm Chrome simulations with the real host code
node tools/test-daemon-cancel.cjs      # Warm Chrome stop/cancel safety
node tools/test-updater.cjs            # updater apply/restore/locks (disposable fixtures)
node tools/test-update-display.cjs     # Updates panel status display
node tools/test-commit-publish.cjs     # commit-build publisher logic (offline)
node tools/test-magnific.cjs           # Magnific worker/client/host with fakes (no API call)
node tools/test-bug-reports.cjs        # local reports, redaction, mocked delivery
node tools/test-sign-in-launcher.cjs   # sign-in handover and hidden launcher
node --check agent/<file>.js           # syntax check for touched agent JS
```

`test-updater.cjs` and `test-commit-publish.cjs` need Windows `tar` (run them from PowerShell; Git
Bash's GNU `tar` fails on `C:` paths). Installer tests: `test-installer-menu.cjs` and
`test-maintenance.cjs` use disposable profiles without real registry writes and can run freely;
`test-installer.cjs` runs the real `install.ps1`, which writes `PlayerDebugMode` to the real
`HKCU\Software\Adobe\CSXS.*`, so ask first.

**Sync to the installed panel** (Installer role, after a completed change):

```powershell
$src = "C:\Users\User\Videos\GGM\repos\mockup-studio"
$dst = "$env:APPDATA\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge"
Copy-Item "$src\dist\*" "$dst\dist\" -Recurse -Force
Copy-Item "$src\host\*.jsx" "$dst\host\" -Force
```

Agent changes: copy the touched files under `agent\` (never `node_modules`); dependency changes need the
installer. Verify parity with `Get-FileHash` afterwards. Reload rules: panel files on panel reopen;
`host/*.jsx` after a full Illustrator quit/reopen; `agent/*` after stopping the Warm Chrome daemon.

Not runnable from an agent session: a real Illustrator run, a signed-in vectorizer.ai run, a paid
Magnific call, a GitHub Actions run. Say so instead of implying they passed.

## Knowledge sources

- **Notion** holds decisions and background, not code. Claude Code reads it through the claude.ai Notion
  connector (verified 2026-12-03); load the `notion-workspace` skill first. Key pages:
  [Mockup Studio brief](https://app.notion.com/p/408b6705ae1f816faee7f698ca103873),
  [Claude Migration & Setup](https://app.notion.com/p/42bb6705ae1f81039e4dc0831d5976b3),
  [AI UI research & decisions](https://app.notion.com/p/414b6705ae1f81cb8188f72828318549),
  [Smart Command Center](https://app.notion.com/p/422b6705ae1f8115ab85e83f90a097d5).
  Never write to Notion unless asked.
- **pen.dev** holds visual design intent in `..\design\VectorizerBridge-3.0.0.pen` (current) and
  `VectorizerBridge-UI.pen` (pre-3.0.0). A `.pen` frame is not implemented code. Reuse the panel's
  existing primitives in `modern-ui/src/components/ui/` before adding components; no new UI libraries
  without approval. Pen MCP is not configured in Claude Code on this PC.
- Git, the files and the checks win over any document, including this one.

## Known risks and deferred work

- The vectorizer.ai DOM flow (`#FileInput-Field`, `.App-downloadLink`, `button.export_download_button`)
  is the most fragile part; a site redesign breaks it.
- `stuck: starting` under parallel load on Windows; use `workers=1` when diagnosing.
- `VB._batch` job state is module-global in `host/batch.jsx`; overlapping batches remain a risk.
- `..\design\` and `..\tools\` are outside Git with no backup there.
- `DESIGN.md` still describes the pre-3.0.0 native panel in places; refresh pending.

## Open decisions (do not resolve unilaterally)

1. **Freeze wording.** `README.md` says "Development frozen for UI/UX work", while installer, updater,
   Magnific and bug-report work continued with approval. Current rule: no unrequested behaviour changes.
2. **Versioning `..\design\` and `..\tools\`** in Git or elsewhere.
3. **Bug report destination:** remote sending needs an approved company HTTPS endpoint and policy
   (`docs/BUG_REPORT_PLAN.md`).

## File map

- Panel: `modern-ui/src/{App.tsx,main.tsx,components/,components/ui/,context/,hooks/,lib/,locales/,mock/}`,
  build output `dist/`
- Host: `host/{json,core,batch,export,import,place,agent,magnific,reports,watch,ai,common}.jsx`
- Agent: see Architecture; `agent/package.json`, `agent/package-lock.json`
- Install/update: `Install-Mockup-Studio.cmd` (single file, rebuilt by `tools/build-installer-cmd.ps1`),
  `install.ps1`, `uninstall.ps1`, `agent/update.js`, `agent/update-applier.ps1`
- CI: `.github/workflows/commit-build.yml`, `commit-build-pr.yml`, `commit-build-publish.yml`
- Docs: `AGENTS.md`, `HANDOFF.md`, `DESIGN.md`, `SKILLS.md`, `ARCHITECTURE.md`, `README.md`,
  `CHANGELOG.md`, `INSTALL.md`, `UPDATE.md`, `docs/{MAGNIFIC,BUG_REPORT_PLAN,PUBLISHING_SECURITY}.md`,
  `docs/archive/` (history only, never a task)
