# Mockup Studio: AI Agent Context

> **Scope: no unrequested behaviour changes.** Do not change host/agent contracts, batch/placement
> semantics or the runtime flow unless the user asked for exactly that. UI/UX, installer, updater and
> release work proceed when explicitly requested. Keep source and the installed CEP copy in sync: after
> a change is complete, the Installer copies the touched runtime files and checks parity.

Shared entry point for every coding agent (Claude Code, Codex, OpenCode). Claude Code loads it through
`CLAUDE.md`, which only imports `@AGENTS.md`; keep project rules here. Read only what the task needs:
`HANDOFF.md` (current state, open decisions), `docs/REFERENCE.md` (all test commands, CEP sync, file map,
Notion links, known risks), `ARCHITECTURE.md` (layer detail), `SKILLS.md` (the map: which role uses
which tools), `DESIGN.md` (UI). Role handoffs live in `coordination/handoffs/` (ignored by Git).

**Language:** English for docs, handoffs, reports, commits and comments; panel UI strings stay EN + PT.

## Purpose

CEP panel for **Adobe Illustrator 2025/2026+ on Windows** (`com.bestofgifts.vectorizerbridge`, panel
name "Mockup Studio"). Exports selected items to PNG, vectorizes them on **vectorizer.ai** with a hidden
Node/Puppeteer agent, and places editable SVGs on the `Vectorizer` layer fitted to the original bounds.
Also: SVG history/re-place, optional Warm Chrome daemon, a user-triggered updater, Magnific image tools
(in development), local bug reports, and a vectorize shortcut (default `Ctrl+Shift+Ç`, panel focus only).

Current release: **3.0.8**. `CSXS/manifest.xml` (bundle and both extensions), `modern-ui/package.json`,
`CHANGELOG.md`, `README.md` and `ARCHITECTURE.md` carry the version; keep them in agreement on release.

## Paths

- **Repository:** `C:\Users\User\Videos\GGM\repos\mockup-studio\`, remote `ggmbrinde-stack/mockup-studio`.
- **Branches:** `experimental` is the everyday branch. `main` holds tested releases only (tags like
  `3.0.7`, no `v`) and is all colleagues get; merges, tags and releases belong to the Release session.
  The commit-build workflows run on pushes to `experimental` (build only; publishing stays off).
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
  `window.VBPanel.{core,bridge,queue,vectorizer}` are re-implemented in TypeScript (`context/core-context.tsx`,
  `hooks/use-host.ts`, `hooks/use-batch.ts`, `hooks/use-vectorizer.ts`) and must keep those global names.
- **Legacy native panel (pre-3.0.0, not loaded):** `index.html`, `js/`, `modules/`, `css/`. Keep them:
  `agent/update.js` still requires `index.html`, `js/bridge/host.js`, `js/admin-config.js`, `js/whats-new.js`.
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
  `update-applier.ps1`, `update-request-lock.ps1`. `hidden-launcher.exe` (from `tools/HiddenLauncher.cs`)
  starts the sibling PowerShell launcher without a console; `host/agent.jsx` and the updater require it.

## Key contracts and invariants (do not break)

- **Per-item batch:** each selected item is exported, vectorized and placed as its own SVG; preserve
  `VB_BATCH=<jobId>:<index>` tagging/resolve, per-item original `union` bounds and per-item
  hide-original. One selected item is a one-item batch. "Whole selection as one image" is deferred.
- **Document safety:** auto/batch placement enforces the source-document check (`docChanged`).
  History/manual Place passes `allowAnyDoc:true`, `hideOriginal:false`, fits to the active artboard when
  the union is missing and must work on any open document. Never save, close or overwrite the user's document.
- **SVG import (AI 2026):** `vector-effect="non-scaling-stroke"` breaks `placedItems.add()+embed()`
  (error 129); `place.jsx` uses `groupItems.createFromFile` first, with fallbacks.
- **Agent/daemon:** the Warm Chrome daemon is one browser on `vectorizer-profile` (exclusive lock) with
  reusable pages; pool clamped 1-4; a batch ramps 1-3 workers (`lib/batch-workers.ts`). `/run` acks `202 {accepted,viaDaemon}` when a slot is
  free, `503` when saturated; `run.js` polls its per-job status file and falls back to one-shot only when
  the daemon is unreachable or fails to start. Stop cancels jobs only; only the switch or sign-in stop Warm
  Chrome (`daemon-ctl stop`); `lib/warm-keeper.ts` restarts it (15/60/180 s, max 4); idle exit 60 min.
  Never `taskkill` daemon PIDs or delete `agent-daemon.json` after one unanswered `/health` probe.
- **Panel event bus:** `VB.core.events` / `actions.events` `{on,off,emit}` with `poll:tick`,
  `batch:finished` and `shortcut:changed`; the panel hooks and `App.tsx` depend on these names.
- **Status/launch:** per-job status files `agent-status-<runToken>-<index>.json`; pre-launch `starting`;
  bounded stale-launch takeover; one stale relaunch; stuck bounds for `launching`/`starting`.
- **Parallel safety:** never use `Browser.setDownloadBehavior` (browser-global); `vectorizer/job.js`
  captures SVGs through per-page CDP `Fetch` only. Prefer 1-2 workers on Windows.
- **Keyboard shortcut:** `state.settings.vectorizeShortcut` `{ctrl,shift,alt,key,code,label}`, default
  `{ctrl:true, shift:true, alt:false, key:186, code:"Semicolon", label:"Ctrl+Shift+Ç"}` (`SettingsAccordion.tsx`),
  persisted in `localStorage` `vb_settings`; Set/Reset emit `shortcut:changed` and `App.tsx` re-registers
  it with `CSInterface.registerKeyEventsInterest`. Panel focus only (a CEP limitation, not a global hotkey).
- **Installer/updater safety:** updates are user-triggered only, HTTPS with a host allowlist, SHA-256
  digest required, staged validation before the install is touched, backup + rollback, one update
  request at a time, never applied at startup. `ExtensionBundleVersion` must match `n[.n[.n[.n]]]`; a
  `-test` suffix makes CEP drop the manifest and the panel disappears.
- **Packaging:** never ship `agent/node_modules/`, `agent-downloads/`, status/daemon/log/debug/profile/
  backup files or temp ZIPs (`.gitignore` enforces this). Consumers get agent dependencies through
  `npm install --omit=dev`, which `install.ps1` runs for them.
- **Publishing:** `commit-build-publish.yml` stays disabled until `COMMIT_BUILD_PUBLISH_ENABLED=true` is
  set on purpose (`docs/PUBLISHING_SECURITY.md`). Never tag or release without explicit approval.
- **Paid services:** Magnific runs and any vectorizer.ai API use cost money; offline/fake checks only
  unless the user approves a paid run.
- **Locale keys:** every `t()` key exists in both `modern-ui/src/locales/en.ts` and `pt.ts` (`verify` checks).

## ExtendScript constraints

ES3 only in `host/*.jsx`: no `JSON` (use `host/json.jsx` / `VB.toJSON` / `VB.fromJSON`), no `let`/`const`,
no arrow functions, no modern array/object helpers, no `trim()`. Always return safe JSON strings to the
panel. Panel code (TypeScript, CEP Chromium) and agent code (Node) are not ES3-limited.

## Roles and sessions

The **Command Center** talks to the user, handles small tasks, briefs specialists, checks their results
and reports once. Specialists are sessions in this checkout (sidebar section `Mockup_Studio`) named
`Mockup Studio · <Role>`; a fresh one learns its role only from its first message, which names it.
Briefs go by `SendMessage` (`notify_when_idle` may expire silently; the report is the signal); the user
can chat with any session. Never use the Agent tool for project work; only a quick read-only lookup
whose result goes into your own report. Nobody messages the Global Boss or a Boss unless the user says so.

| Session (`Mockup Studio · …`) | Area | Role file | Model | Effort | Job |
|---|---|---|---|---|---|
| Boss | Global | (none) | Opus 5.5 | high | On demand: a deep decision inside this project. The Global Boss, outside this repo, oversees all projects |
| Command Center | Global | (this file) | Opus 5.5 | medium | Talks to the user, plans, briefs, verifies, reports; small fixes |
| Coding | Coding | `coder.md` | Sonnet 5.5 | medium | Tests, scripts, small fixes (QA 1-2) |
| Complex Coding | Coding | `coder.md` | Opus 5.5 | high | `host/`, `agent/`, placement, batch (QA 3) |
| Installer | Coding | `installer.md` | Opus 5.5 | high | Installer, updater engine, packaging; on demand |
| REA | Coding | `rea.md` | Opus 5.5 | medium | Read-only runtime evidence on vectorizer.ai and the panel (REA MCP); on demand |
| Reviewer | Maintenance | `reviewer.md` | Opus 5.5 | medium | Read-only review after QA 2-3 changes; a fresh session for each review |
| Release | Maintenance | `release.md` | Opus 5.5 | medium | `main`, tags, GitHub releases; release days only |
| Tickets | Tickets and Docs | `tickets.md` | Sonnet 5.5 | low | Notion tasks and bugs into briefs; on demand; Notion writes only with the user's yes |
| Documentation | Tickets and Docs | `docs.md` | Sonnet 5.5 | high | `docs/**` and milestone records from Git evidence; at milestones |

`.claude/team.json` holds the same list for the team board; keep both in step. Every role reads its
own block in `SKILLS.md` (the map) before its first task and loads nothing from its "Do not load" list.
At most the Command Center and one specialist are live (the Global Boss lives outside this project); archive on-demand roles once accepted.

**Token budget:** small fixes stay in the Command Center; one specialist works at a time; briefs give
file paths and done-when, never pasted code or transcripts. **Renew, do not keep compacting:** renew
a session after 3 compactions, or when its feature is merged and stable; never mid-edit. Steps:
`/handoff role`, the user reads `coordination/handoffs/<role>.md`, archive, start a fresh one with the
same name, model and effort, which reads that file first. Only checked facts go under "Verified". The
Reviewer always starts fresh. **Milestone clean-up:** after a merge, Documentation writes the record in
`docs/`, then every session that worked on it is renewed.

| Role | Owns (may edit) | Does not |
|---|---|---|
| **Command Center** | `AGENTS.md`, `HANDOFF.md`, `SKILLS.md` and other root `*.md`; `docs/**` when Documentation is not working; `.claude/`, `.gitignore`; commits and pushes on `experimental`, with user approval | Large code changes when a specialist fits; `main`, tags, releases |
| **Coding** (`coder`) | `modern-ui/**` except `dist/` output (includes `src/`, `scripts/`, `public/`, configs), `host/**`, `agent/**` except the Installer files below, legacy `index.html`, `js/`, `css/`, `modules/`; tests `tools/verify-*.cjs`, `test-vectorization`, `test-daemon-cancel`, `test-magnific`, `test-bug-reports`, `test-sign-in-launcher`, `test-update-display` | Installer files, Git, publishing |
| **Installer** (`installer`) | `install.ps1`, `uninstall.ps1`, `Install-Mockup-Studio.cmd`, `tools/build-installer-cmd.ps1`, `tools/installer-*`, `tools/setup-menu.ps1`, `tools/backup-manifest.cjs`, `tools/make-release-zip.cjs`, `tools/publish-commit-builds.cjs`, `tools/HiddenLauncher.cs`, `agent/hidden-launcher.exe`, the updater engine `agent/update*.js` and `agent/update*.ps1`, `.github/workflows/*`; tests `test-installer`, `test-installer-menu`, `test-maintenance`, `test-updater`, `test-commit-publish`; syncing the installed CEP copy | Product code, Git, publishing |
| **Reviewer** (`reviewer`) | Nothing (read-only by instruction; it still has a shell) | Edits, Git writes |
| **Release** (`release`) | Merging into `main`, tags, GitHub releases, repo settings (each with the user's yes); at release time the version bump in `CSXS/manifest.xml`, `modern-ui/package.json` and the version lines in `CHANGELOG.md`, `README.md`, `ARCHITECTURE.md`. Colleagues only ever get `main` | Product code, builds, installer and workflow files |
| **Documentation** (`docs`) | `docs/**`, the text of release notes | Root rule files, `.claude/**`, product code, Git writes, Notion writes without the user's yes |
| **Tickets** (`tickets`) | Nothing in the repo; Notion task and bug entries, each change with the user's yes | Edits, Git writes, priorities and scope |
| **REA** (`rea`) | Nothing in the repo; evidence in a folder outside it | Edits, Git writes, uploads or sign-ins without the user's OK |

The updater is split: Installer owns the engine (`agent/update*`); Coding owns its panel UI
(`UpdatesPanel.tsx`, `UpdateBanner.tsx`, `lib/update-check-display.ts`) and the host bridge in
`host/agent.jsx`. A change across both is two briefs, run one after the other.

- **Generated files:** `dist/` comes from `npm --prefix modern-ui run build`. The role making a panel
  change builds to verify it; never two builds at once; the Installer rebuilds last before packaging.
- **Task brief:** goal; owned files; what to read (files or sections, not transcripts); contracts and
  QA level; done-when (acceptance + checks); what needs approval.
- **Parallel work:** only when files do not overlap and at most one session builds. Use this checkout, not
  worktrees: `../tools/verify-host.cjs` always tests `../mockup-studio`; worktrees lack `node_modules`.
- **Results:** specialists return changed files, checks with exit codes, and what was not verified. The
  Command Center re-runs key checks; QA 2-3 changes get a Reviewer pass; `/handoff` at milestones.

## Workflow and approval

| Intent | Route |
|---|---|
| Small isolated fix | **Fast:** inspect → fix → focused checks → two-line report |
| New feature, shared component/token, installer/agent/host change | **Full:** understand → reuse existing code → implement → one polish pass (UI) → verify → report/handoff |
| Planning, review, comparison, research | **Planning only:** no code edits |
| Resume | Read `AGENTS.md` → `HANDOFF.md` → verify Git state and files → continue |

Always: read the affected code first, assess blast radius (shared styles, host/agent contracts and the
installer/updater are high impact even for tiny diffs), preserve behaviour, accessibility, both locales
and dirty work in the tree; verify even small tasks and report exactly what was and was not verified.

**Ask first:** `git commit`, `push`, `merge` (including `gh pr merge`), `rebase`, `tag`, `stash`, `restore`,
branch switches; `npm install`/`npm ci` or new dependencies; running the real installer, `install.ps1`,
`tools/test-installer.cjs` or anything else that writes the registry; enabling workflows or creating
releases; paid API calls; Notion writes; deleting files. Routine CEP sync of touched files needs no approval.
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
instead of implying they passed. Run commands from the repository root (suites, CEP sync and reload
rules: `docs/REFERENCE.md`); run `git` through the Bash tool, where the RTK hook compresses its output.

Git, the files and the checks win over any document, including this one. Notion holds decisions and
background: read-only unless asked, load the `notion-workspace` skill first (links in `docs/REFERENCE.md`).
