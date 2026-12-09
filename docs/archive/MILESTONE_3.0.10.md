# Milestone 3.0.10 (released 2026-12-09)

Written 2026-12-09 by Documentation from `git log 3.0.9..3.0.10` and the files at the tag. Tag `3.0.10`
(annotated, tag object `842e491b`) points to `4fc7754` on `main`; `experimental` and `origin/main` are the
same commit (checked in Git). Items marked "reported" come from the Command Center brief or the review notes
dated 2026-12-09, not from a re-run. User-facing wording: `CHANGELOG.md` 3.0.10.

## What shipped
Commits since 3.0.9 (besides the 3.0.9 docs commit `a9e5114`): `e663dbd` and `4fc7754`.
- **Error reports work again** (`4fc7754`): `host/reports.jsx` had an unquoted `export` key, a reserved word
  in ES3, so the script failed to load. It is now `"export"`. Settings > Error reports shows one status line
  with a colour dot (host problem, off, locked, on/local) in `BugReports.tsx`; a plain I/O failure no longer
  shows "Not ready". 10 new locale keys in EN and PT; `reportsState/On/Off` removed.
- **"Warm Chrome record is unreadable"** (`4fc7754`; `agent/core/lib.js`, `agent/run.js`,
  `agent/daemon/ctl.js`, `agent/signin-check.js`):
  - one shared reader, `lib.readJsonFile`, strips a UTF-8 BOM; `run.js`, `ctl.js` and `signin-check.js` use it;
  - the atomic write retries the rename for about 1.2 s;
  - `ctl start` writes its pid record through tmp + rename, and retries a failed pid write while the record
    still holds ctl's own pid;
  - self-heal: an unreadable record is renamed to `agent-daemon.json.bad-<ms>` (never deleted) only when it
    has been unreadable and unchanged for 3 minutes and no Chrome holds the profile `lockfile`; any doubt
    counts as "in use".
- **Wait while Illustrator saves** (`4fc7754`; `modern-ui/src/lib/host-ready.ts`, `hooks/use-batch.ts`): before
  a batch, the panel sends `VB.ping()` once a second (one probe in flight) for up to 2 minutes and exports
  only after it answers `"ok"`. Stop or a newer run ends the wait; giving up creates no batch and no export.
- **Test only** (`e663dbd`): the updater installer-lock check in `tools/test-updater.cjs` waits up to 30 s for
  the PowerShell fixture (CI runners failed at 4 s).
- 30 files changed against 3.0.9 (Git `--stat`), including the rebuilt `Install-Mockup-Studio.cmd` and `dist/`.

## Release assets (reported by the Command Center, 2026-12-09)
- GitHub release 3.0.10 is latest. `mockup-studio-3.0.10.zip`: 58 files, 386,724 B, sha256
  `eba2a11e69c4c7759fcf31e27aeab6bd202a4b4e5c63632c306fe70b7f838ab2`. `Install-Mockup-Studio.cmd`: sha256
  `a57ff41df60e812b381c2d5fefd1811a0bde8a66afdde5c59d7c145af8401e43`. Not re-hashed here.

## Verified
- Git (this session): tag, `main`, `origin/main` and `experimental` all at `4fc7754`.
- Reported by the Command Center: `verify-all` 9 of 9, `npm verify`, `test-bug-reports`.
- Reviewer QA 3, round 2 (reported, `review-3.0.10-round2.md`): no blockers, OK to commit. Round-1 items S1
  (BOM never cleared), N1 ("Not ready" on I/O failure) and N4 (dead ctl reservation) fixed. The round-2 findings R1 and R4 were fixed
  before the commit (reported); the code is present at the tag (`run.js:232`, `ctl.js:129-133`, `host-ready.ts` error limit). The reviewer ran `verify-all` (9 checks, exit 0), `test-daemon-cancel`,
  `test-vectorization`, `verify-agent-lib`, `test-bug-reports`, `test-sign-in-launcher`, `npm verify`.
- User runs in real Illustrator (reported): Error reports On/Off toggle works; batches of 9 of 9 and 1 of 1
  placed through Warm Chrome; Stop produced a local cancellation report.
- A real 3.0.9 updater check against GitHub returned "available 3.0.9 to 3.0.10" (reported).

## Not verified
- Ctrl+S during Vectorize in real Illustrator (deferred by the user). Unknown whether CEP queues
  `evalScript` during a save or returns errors at once; the code handles both.
- A colleague's real update to 3.0.10, and the colleague's actual broken `agent-daemon.json`.
- Real ExtendScript BOM behaviour; OneDrive locking of the Documents folder.
- That Chrome holds `lockfile` without write sharing (author tested Chrome 158; the reviewer did not re-check).
- Byte-identity of `dist/` with the source (the reviewer did not rebuild).

## Known limits and open Reviewer items (reported, open; R1 and R4 are fixed)
- **M1:** the synchronous rename retry can block the daemon for up to about 1.2 s per write (`core/lib.js`).
- **R2:** the ctl pid-write retry could overwrite the server's "ready" record in a very narrow window (slow
  start, still safe).
- **R3:** Stop during the save wait still sends `VB.agentStopAll` and `VB.agentStatus` to the busy
  Illustrator and records a cancellation report for a batch that never started.
- **R5:** the lockfile probe holds a write handle for microseconds. Negligible.
- `ctl stop` with an unreadable record still returns `profile-unknown`.
- Open nits from the 3.0.9 record that were not touched in 3.0.10 still apply (see `MILESTONE_3.0.9.md`).

## Housekeeping on 2026-12-09 (reported, Command Center)
- Deleted the repo's plain `agent/notion-report.local.json` (it closes the 3.0.9 "known limit" about it).
- Removed old installed bundles and the installer temp folders.

## Where the details live
- Changes in words: `CHANGELOG.md` 3.0.10. Reviews: `review-3.0.10-reports-daemon.md` and
  `review-3.0.10-round2.md` in the session notes folder (outside Git).
- Warm Chrome rules: `AGENTS.md` (Agent/daemon); commands and sync: `docs/REFERENCE.md`.
