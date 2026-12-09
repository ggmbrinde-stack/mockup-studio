# Milestone 3.0.9 (released 2026-12-08/09)

Written 2026-12-09 by Documentation from `git log 3.0.8..3.0.9` (tag `3.0.9` = `68da0b3`, on `main`) and the
session notes (briefs and reviews, dated 2026-12-07 to 12-09). Items marked "reported" come from those notes,
not from a re-run. User-facing wording: `CHANGELOG.md` 3.0.9.

## What shipped
- **Speed:** quick wins (`47bb81d`); dynamic batch workers, 1 for 1-4 images, 2 from 5, staggered uploads
  1.5 s apart, back-off when the site is slow (`bbb6b24`, `lib/batch-workers.ts`); export overlaps upload with
  one hidden temp document per batch (`ac2df0a`; reported 8.5 s to 3.4 s per item in a batch).
- **Warm Chrome:** always warm, auto-restart never during a batch or sign-in, Stop cancels jobs only,
  parked page reused (`c662cf4`).
- **Reliability:** stall stop (item stuck after 90 s; a stalled batch skips unsent items), atomic status
  files, no wait for the size dialog, hang detection (`095622a`, `800ab30`, `ac2df0a`).
- **"No download started":** export form fitted, General fallback, one re-click, evidence kept, EN/PT
  panel log line (`ac2df0a`, `lib/export-note.ts`).
- **Bug reports to Notion:** redacted, rate limited, background only, on/off switch (`agent/bug-reports.js`,
  `docs/BUG_REPORT_PLAN.md`). Key ships encrypted in `agent/notion-report.enc.json`.
- **Installer:** CMD menu "Error reports" (Status, Unlock, Admin setup, Forget); `*.local.json` kept by
  update, repair and restore and never packed; CI on `experimental` (`8091bf5`); restore accepts 3.0.8
  backups (`68da0b3`).
- **Panel:** settings behind a gear button, update dialog, one-click installer (`9b48ff8`, `a82c55c`).

## Decisions
- 2026-12-07: max 2 workers (`RAMP_MAX = 2`); a stalled batch stops; identity fix stopped by the user.
- 2026-12-07/08: reports go to a Notion database through an insert-only integration; the repo is public, so
  the key ships only AES-256-GCM encrypted (scrypt) and a 6-word team password unlocks it per PC. The
  password never goes in Git, chat or tickets. A new setup means a new password and a CMD rebuild.
- 2026-12-08: all key work runs from the CMD menu; `bug-reports.js` takes `--status`, `--unlock`,
  `--forget`, `--setup [--export <dir>]`.
- 2026-12-08: release 3.0.9 to `main` (Release session, each step with the user's yes).

## Verified (reported by the sessions, 2026-12-07 to 12-09; exit 0 unless noted)
- `verify-all`, `verify-host`, `test-bug-reports` (Command Center, Complex Coding).
- `test-vectorization`, `test-daemon-cancel`, `test-sign-in-launcher`, `test-update-display`, `npm verify`
  (2026-12-07).
- `test-installer-menu` (rebuilt CMD), `test-maintenance`, `test-updater` incl. the legacy-backup case, in
  the Installer and again in the 3.0.9 updater review. `test-commit-publish` 0 in PowerShell, fails in Git Bash.
- CMD payload 64 files, 0 hash mismatches, 0 `*.local.json`, `.enc.json` present (reported).
- Reviewer QA 3 passes with no blocker: briefs A-G, G+H, scoped Stop, updater fix.
- User runs: 9 of 9 placed with 2 workers (65 s); real console setup wrote `.enc.json`, `--status` = `active`.
- Command Center, 2026-12-09: GitHub release 3.0.9 is latest, not draft or pre-release; ZIP digest `sha256:12eaa5c7…` (the only .zip), CMD `sha256:58f285c6…`; the real 3.0.8 updater run against GitHub reports 3.0.9 available.

## Not verified
- A real colleague update 3.0.8 to 3.0.9 and a real "Restore previous" in the panel.
- One real report sent to Notion; unlock with the team password on a second PC.
- A real Custom-preset export (the colleague's "No download started" case).
- The cause of the 2026-12-05 stall (the stall stop contains it, does not explain it).
- Reviewer M1: ExtendScript read share mode. Illustrator reload after a restore.

## Known limits
- Updating a 3.0.8 PC removes a hand-placed `notion-report.local.json` (one unlock needed); the plain key
  stays in that PC's 3.0.8 backup folder until retention prunes it (newest 5).
- `agent/notion-report.local.json` (plain key) still sits in the repo folder, gitignored; delete it when agreed.

## Open Reviewer nits (reported, open unless noted)
- Re-click can cause a double download; evidence clean-up; Stop during the 120 s wait; closed-document
  names; consent for old opt-ins; no `HTTPS_PROXY` support; 2 rare Stop cases (`stop-fix-review.md`).
- A one-shot tree kill can end a restarting daemon (Stop during a stale restart).
- Menu (Ctrl+C and the writeFailed wording were fixed in H2): password in Windows Terminal scrollback,
  redirected-stdin unlock, hard-coded export default path.
- Updater: case-insensitive `.local.json` filter vs case-sensitive walk (fails safe).
- The G+H should-fixes (REPLACE warning, `--forget` for key rotation) shipped in 3.0.9 (Complex Coding, re-run by
  the Command Center: `test-bug-reports` 0).
