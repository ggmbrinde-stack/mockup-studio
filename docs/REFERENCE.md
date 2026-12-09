# Mockup Studio: Reference

Details moved out of `AGENTS.md` on 2026-12-03 so the file every session loads stays short. Read only
the section you need; the rules in `AGENTS.md` still apply.

## Test commands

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
node tools/test-installer-menu.cjs     # CMD menu incl. Error reports (disposable profile)
node tools/test-maintenance.cjs        # repair/restore, keeps *.local.json (disposable profile)
node --check agent/<file>.js           # syntax check for touched agent JS
```

`test-updater.cjs` and `test-commit-publish.cjs` need Windows `tar` (run them from PowerShell; Git
Bash's GNU `tar` fails on `C:` paths). Installer tests: `test-installer-menu.cjs` and
`test-maintenance.cjs` use disposable profiles without real registry writes and can run freely;
`test-installer.cjs` runs the real `install.ps1`, which writes `PlayerDebugMode` to the real
`HKCU\Software\Adobe\CSXS.*`, so ask first.

## Error reports key (Notion)

`agent/bug-reports.js` options: `--status` (prints active/locked/...), `--unlock` (team password; on a
console or via stdin), `--forget` (remove the unlocked key on this PC), `--setup [--export <dir>]` (admin:
new key, new password, writes `agent/notion-report.enc.json`; asks before replacing). Normally run from the
CMD menu **Error reports**. Never read, print or commit `agent/*.local.json`; see `docs/BUG_REPORT_PLAN.md`.

## Sync to the installed panel

Installer role, after a completed change. Routine sync of touched files needs no extra approval.

```powershell
$src = "C:\Users\User\Videos\GGM\repos\mockup-studio"
$dst = "$env:APPDATA\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge"
Copy-Item "$src\dist\*" "$dst\dist\" -Recurse -Force
Copy-Item "$src\host\*.jsx" "$dst\host\" -Force
```

Agent changes: **stop Warm Chrome first**, because it survives an Illustrator restart and keeps old code in
memory: `node "$dst\agent\daemon\ctl.js" stop --work "$env:USERPROFILE\Documents\VectorizerBridge"`
(never taskkill, never delete `agent-daemon.json`; since 3.0.10 the agent itself sets an unreadable record
aside as `agent-daemon.json.bad-<ms>` after 3 quiet minutes with no Chrome on the profile, never delete it by hand). Then copy the touched files under `agent\` (never
`node_modules`); dependency changes need the installer. Verify parity with `Get-FileHash` afterwards. Reload rules: panel files on panel reopen;
`host/*.jsx` after a full Illustrator quit/reopen; `agent/*` after stopping the Warm Chrome daemon.

## Knowledge sources

- **Notion** holds decisions and background, not code. Claude Code reads it through the claude.ai Notion
  connector (verified 2026-12-03); load the `notion-workspace` skill first. Never write to Notion unless
  asked. Key pages:
  [Mockup Studio brief](https://app.notion.com/p/408b6705ae1f816faee7f698ca103873),
  [Claude Migration & Setup](https://app.notion.com/p/42bb6705ae1f81039e4dc0831d5976b3),
  [AI UI research & decisions](https://app.notion.com/p/414b6705ae1f81cb8188f72828318549),
  [Smart Command Center](https://app.notion.com/p/422b6705ae1f8115ab85e83f90a097d5).
- **pen.dev** holds visual design intent in `..\design\VectorizerBridge-3.0.0.pen` (current) and
  `VectorizerBridge-UI.pen` (pre-3.0.0). A `.pen` frame is not implemented code. Reuse the panel's
  existing primitives in `modern-ui/src/components/ui/` before adding components; no new UI libraries
  without approval. Pen MCP is not configured in Claude Code on this PC.

## Known risks and deferred work

- The vectorizer.ai DOM flow (`#FileInput-Field`, `.App-downloadLink`, `button.export_download_button`)
  is the most fragile part; a site redesign breaks it.
- `stuck: starting` under parallel load on Windows; use `workers=1` when diagnosing.
- `VB._batch` job state is module-global in `host/batch.jsx`; overlapping batches remain a risk.
- `..\design\` and `..\tools\` are outside Git with no backup there.
- `DESIGN.md` still describes the pre-3.0.0 native panel in places; refresh pending.

Open decisions are tracked in `HANDOFF.md`.

## File map

- Panel: `modern-ui/src/{App.tsx,main.tsx,components/,components/ui/,context/,hooks/,lib/,locales/,mock/}`,
  build output `dist/`
- Host: `host/{json,core,batch,export,import,place,agent,magnific,reports,watch,ai,common}.jsx`
- Agent: see Architecture in `AGENTS.md`; `agent/package.json`, `agent/package-lock.json`
- Install/update: `Install-Mockup-Studio.cmd` (single file, rebuilt by `tools/build-installer-cmd.ps1`),
  `install.ps1`, `uninstall.ps1`, `agent/update.js`, `agent/update-applier.ps1`
- CI: `.github/workflows/commit-build.yml`, `commit-build-pr.yml`, `commit-build-publish.yml`
- Docs: `AGENTS.md`, `CLAUDE.md` (imports `AGENTS.md`), `HANDOFF.md`, `DESIGN.md`, `SKILLS.md`,
  `ARCHITECTURE.md`, `README.md`, `CHANGELOG.md`, `INSTALL.md`, `UPDATE.md`,
  `docs/{REFERENCE,MAGNIFIC,BUG_REPORT_PLAN,PUBLISHING_SECURITY}.md`, `docs/archive/` (history only,
  never a task)
