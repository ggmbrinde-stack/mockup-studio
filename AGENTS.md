# Mockup Studio: AI Agent Context

> **Scope: no unrequested behaviour changes.** Do not change host/agent contracts, batch/placement
> semantics or the runtime flow unless the user asked for exactly that. UI/UX, installer, updater and
> release work proceed when explicitly requested. Keep source and the installed CEP copy in sync: after
> a change is complete, the Installer copies the touched runtime files and checks parity.

Shared entry point for every coding agent (Claude Code, Codex, OpenCode). Claude Code loads it through
`CLAUDE.md`, which only imports `@AGENTS.md`; keep project rules here. Read only what the task needs:
`HANDOFF.md` (current state, open decisions), `docs/REFERENCE.md` (all test commands, CEP sync, file map,
Notion links, known risks), `ARCHITECTURE.md` (layer detail), `SKILLS.md` (tools), `DESIGN.md` (UI).

**Language:** English for docs, handoffs, reports, commits and comments; panel UI strings stay EN + PT.

## Purpose

CEP panel for **Adobe Illustrator 2025/2026+ on Windows** (`com.bestofgifts.vectorizerbridge`, panel
name "Mockup Studio"). Exports selected items to PNG, vectorizes them on **vectorizer.ai** with a hidden
Node/Puppeteer agent, and places editable SVGs on the `Vectorizer` layer fitted to the original bounds.
Also: SVG history/re-place, optional Warm Chrome daemon, a user-triggered updater, Magnific image tools
(in development), local bug reports, and a vectorize shortcut (default `Ctrl+Shift+Ç`, panel focus only).

Current release: **3.0.7**. `CSXS/manifest.xml` (bundle and both extensions), `modern-ui/package.json`,
`CHANGELOG.md`, `README.md` and `ARCHITECTURE.md` carry the version; keep them in agreement on release.

## Paths

- **Repository:** `C:\Users\User\Videos\GGM\repos\mockup-studio\`, remote `ggmbrinde-stack/mockup-studio`.
- **Branches:** `experimental` is the everyday branch. `main` holds tested releases only (tags like
  `3.0.7`, no `v`) and is all colleagues get; merges, tags and releases belong to the Release session.
  The commit-build workflows target a nonexistent `develop`, so pushes start no CI (Installer task).
- **Installed CEP copy:** `%APPDATA%\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge\`
- **Runtime/user data (never in Git):** `%USERPROFILE%\Documents\VectorizerBridge\` (downloads, status
  and daemon files, logs, debug, browser profile, backups, Magnific results, bug reports).
- **Workspace shell (outside Git, no backup there):** `..\design\` (`.pen` files, notes, previews) and
  `..\tools\` (`verify-host.cjs`, `fake-illustrator.cjs`, `illustrator-selftest.jsx`, `smoke-agent.cjs`).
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
  `daemon/server.js`, `daemon/ctl.js`, `magnific/client.js`, `magnific/self-test.js`. PowerShell helpers
  `update-applier.ps1` and `update-request-lock.ps1`. `hidden-launcher.exe` (built from
  `tools/HiddenLauncher.cs`) starts the sibling PowerShell launcher without a console window;
  `host/agent.jsx` and the updater require it.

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

## Roles and sessions

One main session, the **Command Center**, talks to the user. It handles small tasks itself, splits
bigger work into task briefs, hands them to specialists, checks the results and reports once.

**Specialists are standing sessions** (decided 2026-12-03) in this checkout, filed in the sidebar section
`Mockup_Studio` and named `Mockup Studio · <Role>`. Each follows its role file in `.claude/agents/`
(`coder.md`, `installer.md`, `reviewer.md`, `release.md`) and waits idle. The Command Center sends it a brief
(`SendMessage` with `notify_when_idle`) and checks its report; the user can chat with it directly. Quick
jobs nobody needs to talk to may run as subagents. UI/UX gets its own chat later; not in this setup.

| Session (`Mockup Studio · …`) | Model | Effort |
|---|---|---|
| Command Center | Opus 5.5 | medium |
| Coding (tests, scripts, small fixes; QA 1-2) | Sonnet 5.5 | medium |
| Complex Coding (`host/`, `agent/`, placement, batch; QA 3) | Opus 5.5 | high |
| Installer | Opus 5.5 | high |
| Reviewer (QA 2-3 only) | Opus 5.5 | medium |
| Release (`main`, tags, GitHub releases; release days only) | Opus 5.5 | medium |

**Token budget:** small fixes stay in the Command Center; one specialist works at a time; briefs give
file paths and done-when, never pasted code or transcripts; when any session gets long, archive it and
start a fresh one with the same name and model (the Command Center runs `/handoff` first).

| Role | Owns (may edit) | Does not |
|---|---|---|
| **Command Center** | All Markdown docs (`*.md`, `docs/`), `.claude/`, `.gitignore`; commits and pushes on `experimental`, with user approval | Large code changes when a specialist fits; `main`, tags, releases |
| **Coding** (`coder`) | `modern-ui/**` except `dist/` output (includes `src/`, `scripts/`, `public/`, configs), `host/**`, `agent/**` except the Installer files below, legacy `index.html`, `js/`, `css/`, `modules/`; tests `tools/verify-*.cjs`, `test-vectorization`, `test-daemon-cancel`, `test-magnific`, `test-bug-reports`, `test-sign-in-launcher`, `test-update-display` | Installer files, Git, publishing |
| **Installer** (`installer`) | `install.ps1`, `uninstall.ps1`, `Install-Mockup-Studio.cmd`, `tools/build-installer-cmd.ps1`, `tools/installer-*`, `tools/setup-menu.ps1`, `tools/backup-manifest.cjs`, `tools/make-release-zip.cjs`, `tools/publish-commit-builds.cjs`, `tools/HiddenLauncher.cs`, `agent/hidden-launcher.exe`, the updater engine `agent/update*.js` and `agent/update*.ps1`, `.github/workflows/*`; tests `test-installer`, `test-installer-menu`, `test-maintenance`, `test-updater`, `test-commit-publish`; syncing the installed CEP copy | Product code, Git, publishing |
| **Reviewer** (`reviewer`) | Nothing (read-only by instruction; it still has a shell) | Edits, Git writes |
| **Release** (`release`) | Merging into `main`, tags, GitHub releases, repo settings (each with the user's yes); at release time the version bump in `CSXS/manifest.xml`, `modern-ui/package.json` and the version lines in `CHANGELOG.md`, `README.md`, `ARCHITECTURE.md`. Colleagues only ever get `main` | Product code, builds, installer and workflow files |

The updater is split: Installer owns the engine (`agent/update*`); Coding owns its panel UI
(`UpdatesPanel.tsx`, `UpdateBanner.tsx`, `lib/update-check-display.ts`) and the host bridge in
`host/agent.jsx`. A change across both is two briefs, run one after the other. Other roles (design,
research) only when a task needs them.

- **Generated files:** `dist/` comes from `npm --prefix modern-ui run build`. The role making a panel
  change builds to verify it; never two builds at once; the Installer rebuilds last before packaging.
- **Task brief:** goal; owned files; what to read (files or sections, not transcripts); contracts and
  QA level; done-when (acceptance + checks); what needs approval.
- **Parallel work:** only when files do not overlap and at most one session builds. Use this checkout,
  not git worktrees: `../tools/verify-host.cjs` always tests `../mockup-studio`, and Claude Code
  worktrees have no `node_modules` (and start from `main` unless `worktree.baseRef` is `"head"`).
- **Results:** specialists return changed files, checks run with exit codes, and what was not verified.
  The Command Center re-runs the key checks before reporting; QA level 2-3 changes get a Reviewer pass.
  At milestones or before pausing, update `HANDOFF.md` (Claude Code: `/handoff`).

## Workflow and approval

| Intent | Route |
|---|---|
| Small isolated fix | **Fast:** inspect → fix → focused checks → two-line report |
| New feature, shared component/token, installer/agent/host change | **Full:** understand → reuse existing code → implement → one polish pass (UI) → verify → report/handoff |
| Planning, review, comparison, research | **Planning only:** no code edits |
| Resume | Read `AGENTS.md` → `HANDOFF.md` → verify Git state and files → continue |

Always: read the affected code first, assess blast radius (shared styles, host/agent contracts,
installer and updater are high impact even for tiny diffs), preserve behaviour, accessibility, both
locales and dirty work in the tree, and report exactly what was and was not verified. Never skip
verification because a task looks small.

**Ask first:** `git commit`, `push`, `merge` (including `gh pr merge`), `rebase`, `tag`, `stash`,
`restore`, branch switches; `npm install`/`npm ci` or new dependencies; running the real installer,
`install.ps1`, `tools/test-installer.cjs` or anything else that writes the registry; enabling workflows
or creating releases; paid API calls; Notion writes; deleting files. Routine CEP sync of touched files
(`docs/REFERENCE.md`) needs no extra approval.
**Never:** `git clean`, `git reset --hard`, force-push, closing Illustrator with unsaved documents.

## Quality levels

| Level | Typical work | Required checks |
|---|---|---|
| **1 Basic** | Isolated panel copy/style edit | Read code + Git state; `npm --prefix modern-ui run build`; `npm --prefix modern-ui run verify`; `node --check` on any touched agent JS |
| **2 Extended** | Shared components/tokens, new control, batch/queue/history UI | Level 1 + affected states (idle/running/error/signed-out), keyboard/focus, both locales, widths 240/320/460 px, one polish pass |
| **3 Critical** | `host/*.jsx`, `agent/*`, installer/updater, placement or batch semantics | Level 2 + `node tools/verify-all.cjs` (includes the only ES3/host harness) + the focused `tools/test-*.cjs`, contract review, failure/recovery paths, Reviewer pass, real Illustrator test when available |

Report with: **Verified** (required checks passed), **Partially verified** (name the missing checks),
**Blocked/Failed**. A browser preview is not proof the CEP panel works; host changes need a full
Illustrator restart before they count as verified. Not runnable from an agent session: a real
Illustrator run, a signed-in vectorizer.ai run, a paid Magnific call, a GitHub Actions run. Say so
instead of implying they passed. Run commands from the repository root; every `tools/test-*.cjs`
suite, the CEP sync snippet and the reload rules are in `docs/REFERENCE.md`. Run `git` through the
Bash tool, where the RTK hook compresses its output (PowerShell and `node`/`npm` runs are not rewritten).

Git, the files and the checks win over any document, including this one. Notion holds decisions and
background: read-only unless asked, load the `notion-workspace` skill first (links in `docs/REFERENCE.md`).
