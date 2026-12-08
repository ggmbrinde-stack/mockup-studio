# Mockup Studio: the map and the tools

Each role reads **only its own block** below before its first task, then the files that block names.
The goal is a small, relevant set of tools per session. A tool listed here is not permission to
install, publish, spend money, write to Notion or widen scope; `AGENTS.md` rules and QA levels
always apply.

Three lists per role:

- **Use:** load and use without asking.
- **Only when asked:** use when the brief or the user names it.
- **Do not load:** leave it alone, even if it is available in the session.

## Boss (on demand)

- **Use:** `AGENTS.md`, `.claude/team.json`, the session list. Talks to the user only.
- **Only when asked:** `claude-md-management`, `claude-code-setup` (setup and audits of this system).
- **Do not load:** everything for project work: builds, installer tests, Notion writes, Claude in
  Chrome, office file skills.

## Command Center

- **Use:** `AGENTS.md`, `HANDOFF.md`, `/handoff`, `SendMessage`, `git` through the Bash tool, the
  focused checks to re-run key results.
- **Only when asked:** Notion (read-only, load `notion-workspace` first), `/git-graph`,
  `/code-review` for a quick look (a QA 2-3 change still goes to the Reviewer).
- **Do not load:** the real installer and anything that writes the registry, Claude in Chrome,
  office file skills (docx, pptx, xlsx, pdf), `plugin-authoring`, `deep-research`, `dataviz`, REA MCP.

## Coding and Complex Coding

- **Use:** the files your brief names, `AGENTS.md` (contracts, ExtendScript constraints, QA levels),
  the checks for your QA level, Ponytail at level `full`.
- **Only when asked:** `/simplify`, the built-in browser pane with the mock host (a preview is not
  proof the CEP panel works), `docs/REFERENCE.md` sections, Claude in Chrome.
- **Do not load:** Notion, the Installer's files and installer tests, release tools (`gh release`,
  `gh pr`), office file skills, `HANDOFF.md` beyond the lines your brief points to, REA MCP.

## Installer

- **Use:** the files your brief names, `AGENTS.md`, the installer and updater suites as
  `docs/REFERENCE.md` lists them, Windows `tar` from PowerShell.
- **Only when asked (each with the user's yes):** the real installer, `install.ps1`,
  `tools/test-installer.cjs`, anything else that writes the registry; `gh` for workflow runs.
- **Do not load:** Notion, Claude in Chrome, office file skills, the panel UI files that Coding owns, REA MCP.

## REA

- **Use:** the `reverse-engineer-anything` skill, then REA MCP as that skill routes you; the saved
  snapshots in `DocumentsVectorizerBridgeagent-debug`; the earlier study notes; the evidence
  folder outside the repository.
- **Only when asked:** a live vectorizer.ai page; any upload, each with the user's OK for that exact
  upload; Claude in Chrome; the built-in browser pane.
- **Do not load:** Notion, editing tools, builds, installer tests, release tools.

## Reviewer

- **Use:** `git diff` or `git show` on what the brief names, the surrounding code, the offline
  checks listed in `reviewer.md`.
- **Only when asked:** `/code-review` and `/security-review` as a second pass at QA 3.
- **Do not load:** Notion, Claude in Chrome, REA MCP, anything that edits. A Reviewer session starts fresh
  for each review and reads the brief and the diff, not a handoff.

## Release

- **Use:** the release steps your role file names, `gh`, `git` through the Bash tool, `/git-graph`.
- **Only when asked:** `docs/REFERENCE.md` (build and ZIP commands).
- **Do not load:** Notion, Claude in Chrome, office file skills, product code, REA MCP.

## Tickets

- **Use:** the `notion-workspace` skill, then the Notion connector, read-only; `HANDOFF.md`.
- **Only when asked:** a Notion write, after the user's yes for that exact change.
- **Do not load:** builds and code checks, Claude in Chrome, Git writes, office file skills, REA MCP.

## Documentation

- **Use:** `docs/**`, `git log` and `git diff` as sources, the role handoffs in
  `coordination/handoffs/`.
- **Only when asked:** Notion documentation pages (load `notion-workspace` first; writes need the
  user's yes), the `docs` and `docx` skills when a file for people outside the team is requested.
- **Do not load:** Claude in Chrome, release tools, installer tests, product code edits, REA MCP.

## What is installed on this PC

Inventory checked on **2026-12-03** unless a row says otherwise; re-check before relying on an entry.
The Codex-era inventory is in `docs/archive/SKILLS_2026-12-02.md`.

### Status words

- **Verified:** present and exercised here on the date above.
- **Present, untested:** installed or configured, not exercised for this project.
- **Selected, not installed:** approved in Notion, absent here.

### Claude Code (primary client)

| Entry | Status | Notes |
|---|---|---|
| Claude Code, desktop app (Code tab) | Verified | Loads `AGENTS.md` automatically (no `CLAUDE.md`). `claude` CLI is not on the Git Bash `PATH`. |
| Role files `coder`, `installer`, `reviewer`, `release`, `tickets`, `docs` | Present | `.claude/agents/`. Role files for the `Mockup Studio · <Role>` sessions; the list is in `.claude/team.json`. Roles and file ownership in `AGENTS.md`. |
| Built-in agents Explore, Plan | Present | Read-only search and planning helpers. |
| Project skill `/handoff` | Present | `.claude/skills/handoff/`: `/handoff` rewrites `HANDOFF.md`; `/handoff role` writes `coordination/handoffs/<role>.md` before a renewal. |
| Built-in `/code-review`, `/security-review`, `/simplify` | Present | Use on demand; `/code-review` complements the `reviewer` agent. |
| Permission rules | Verified (Bash) | `.claude/settings.json`, same rules for Bash and PowerShell: asks before commit, push, merge, rebase, tag, stash, checkout, switch, restore, npm install/ci, winget, releases, PRs, workflows, `test-installer.cjs` and the installer scripts; denies `git clean`, `git reset --hard`, force-push. The Bash deny was tested; the PowerShell rules load but were not exercised. Prefix rules are guardrails, not a security boundary (e.g. `git -C . push` is not matched). |
| Notion | Verified | claude.ai Notion connector; read-only use. Load the `notion-workspace` skill first. |
| Built-in browser pane | Present | Can preview the React panel with the mock host (`npm --prefix modern-ui run dev`). A browser preview is not proof the CEP panel works. |
| Mods and plugins for this folder | Present, untested here | Enabled in `.claude/settings.local.json` (2026-12-07): `ponytail`, `git-graph`, `usage-meter`, `secret-guard`, `collision-guard`, `filetree`, `prismantis`; `token-weather` is off. The team board mod (Org Manager) is not installed here. |
| MCP servers (project or user) | None configured | Pen MCP, shadcn MCP and others are not set up in Claude Code. |

### Command-line tools

| Tool | Version | Status |
|---|---|---|
| Node.js / npm | 26.14.0 / 11.21.3 | Verified (tests ran) |
| Git | 2.56.1 | Verified |
| GitHub CLI `gh` | 2.106.0 | Verified: logged in as `ggmbrinde-stack`; Git uses it for GitHub logins (`gh auth setup-git`). Use it for branches, tags, releases, PRs and workflow runs. The repository is **public**. |
| RTK | 1.3.0 (WinGet) | Verified 2026-12-03: project hook `rtk hook claude` (PreToolUse, matcher `Bash`) in `.claude/settings.local.json` (this PC only, ignored by Git). It rewrites Bash tool commands (e.g. `git status` → `rtk git status`), not PowerShell ones. Savings: `rtk gain`. |
| Ponytail | 5.3.3 (plugin `ponytail@ponytail`, MIT) | Installed by the user 2026-12-03 for this folder only (`enabledPlugins` in `.claude/settings.local.json`); seen running 2026-12-07 (its session-start hook fired in the Command Center). Default level `full` (recommended here; `ultra` also pushes back on the request itself, which fights Command Center briefs). Hooks are local Node scripts (session start, subagent start, prompt submit); no network unless a webhook is configured. Modes: `/ponytail lite|full|ultra|off`. |
| Windows `tar` | `C:\Windows\System32\tar.exe` | Needed by `test-updater.cjs` and `test-commit-publish.cjs`; run them from PowerShell. Git Bash's GNU `tar` fails on `C:` paths. |
| Adobe Illustrator | 2026 30.8.2, 2027 31.0.0 (reported 2026-12-02) | Not exercised by agents |

### Approved tool belt (Notion, November 2026)

All **selected, not installed**: shadcn-first-ui (custom skill), Impeccable, Grill Me, Focused Design
Skills (category), Jakub's Design Skills, Pick UI Library, Astryx, ScrollCraft, Humanizer. Install one
only for a concrete task and with approval; record it here when it is verified. Source and policy:
[AI UI research and decisions](https://app.notion.com/p/414b6705ae1f81cb8188f72828318549).

## When a tool is missing

Do the equivalent check directly, say the tool was not available, and keep the mandatory QA level.
Never claim a skill ran because it is listed.
