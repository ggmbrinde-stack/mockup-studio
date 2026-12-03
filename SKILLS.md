# Mockup Studio: Tools and Skills

What is actually available to agents on this PC, checked on **2026-12-03**. A tool listed here is not
permission to install, publish, spend money or widen scope; `AGENTS.md` rules and QA levels always
apply. Re-check before relying on an entry. The Codex-era inventory is in
`docs/archive/SKILLS_2026-12-02.md`.

## Status words

- **Verified:** present and exercised here on the date above.
- **Present, untested:** installed or configured, not exercised for this project.
- **Selected, not installed:** approved in Notion, absent here.

## Claude Code (primary client)

| Entry | Status | Notes |
|---|---|---|
| Claude Code, desktop app (Code tab) | Verified | Loads `AGENTS.md` automatically (no `CLAUDE.md`). `claude` CLI is not on the Git Bash `PATH`. |
| Project agents `coder`, `reviewer`, `installer` | Present, untested | `.claude/agents/`. Role files for the specialist sessions (also usable as subagents for quick jobs). Roles and file ownership in `AGENTS.md`. |
| Built-in agents Explore, Plan | Present | Read-only search and planning helpers. |
| Project skill `/handoff` | Present, untested | `.claude/skills/handoff/`: writes the `HANDOFF.md` checkpoint. |
| Built-in `/code-review`, `/security-review`, `/simplify` | Present | Use on demand; `/code-review` complements the `reviewer` agent. |
| Permission rules | Verified (Bash) | `.claude/settings.json`, same rules for Bash and PowerShell: asks before commit, push, merge, rebase, tag, stash, checkout, switch, restore, npm install/ci, winget, releases, PRs, workflows, `test-installer.cjs` and the installer scripts; denies `git clean`, `git reset --hard`, force-push. The Bash deny was tested; the PowerShell rules load but were not exercised. Prefix rules are guardrails, not a security boundary (e.g. `git -C . push` is not matched). |
| Notion | Verified | claude.ai Notion connector; read-only use. Load the `notion-workspace` skill first. |
| Built-in browser pane | Present | Can preview the React panel with the mock host (`npm --prefix modern-ui run dev`). A browser preview is not proof the CEP panel works. |
| MCP servers (project or user) | None configured | Pen MCP, shadcn MCP and others are not set up in Claude Code. |

## Command-line tools

| Tool | Version | Status |
|---|---|---|
| Node.js / npm | 26.14.0 / 11.21.3 | Verified (tests ran) |
| Git | 2.56.1 | Verified |
| GitHub CLI `gh` | 2.106.0 | Verified: logged in as `ggmbrinde-stack`; Git uses it for GitHub logins (`gh auth setup-git`). Use it for branches, tags, releases, PRs and workflow runs. The repository is **public**. |
| RTK | 1.3.0 (WinGet) | Verified 2026-12-03: project hook `rtk hook claude` (PreToolUse, matcher `Bash`) in `.claude/settings.local.json` (this PC only, ignored by Git). It rewrites Bash tool commands (e.g. `git status` → `rtk git status`), not PowerShell ones. Savings: `rtk gain`. |
| Ponytail | 5.3.3 (plugin `ponytail@ponytail`, MIT) | Installed by the user 2026-12-03 for this folder only (`enabledPlugins` in `.claude/settings.local.json`); not yet seen running in a session. Default level `full` (recommended here; `ultra` also pushes back on the request itself, which fights Command Center briefs). Hooks are local Node scripts (session start, subagent start, prompt submit); no network unless a webhook is configured. Modes: `/ponytail lite|full|ultra|off`. |
| Windows `tar` | `C:\Windows\System32\tar.exe` | Needed by `test-updater.cjs` and `test-commit-publish.cjs`; run them from PowerShell. Git Bash's GNU `tar` fails on `C:` paths. |
| Adobe Illustrator | 2026 30.8.2, 2027 31.0.0 (reported 2026-12-02) | Not exercised by agents |

## Approved tool belt (Notion, November 2026)

All **selected, not installed**: shadcn-first-ui (custom skill), Impeccable, Grill Me, Focused Design
Skills (category), Jakub's Design Skills, Pick UI Library, Astryx, ScrollCraft, Humanizer. Install one
only for a concrete task and with approval; record it here when it is verified. Source and policy:
[AI UI research and decisions](https://app.notion.com/p/414b6705ae1f81cb8188f72828318549).

## When a tool is missing

Do the equivalent check directly, say the tool was not available, and keep the mandatory QA level.
Never claim a skill ran because it is listed.
