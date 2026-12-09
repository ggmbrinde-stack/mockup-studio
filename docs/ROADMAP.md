# Mockup Studio: Roadmap (draft)

Draft written 2026-12-04, after release 3.0.8; updated 2026-12-09 after 3.0.10 (records: `docs/archive/MILESTONE_3.0.9.md`, `MILESTONE_3.0.10.md`). `HANDOFF.md` holds the current state; this file holds
direction.

## Goal (set by the user 2026-12-05)

**Make the core vectorize pipeline reliable, fast and a solid base before any new feature.** In order:
fix every known bug, stabilise and polish the export → agent/Warm Chrome → vectorizer.ai → placement
path, then speed it up, then freeze its contracts so later features build on it without touching it.
Until that is done, section 3 (features) waits.

### Stability plan (audit 2026-12-05, `stability-audit-2026-12-05.md` in the session notes)

Each step ships on its own; the Installer syncs after each, the Reviewer checks QA 3 steps.

**Steps 1-5 done 2026-12-05** (Reviewer-approved, synced to the installed copy, offline checks green;
not yet tested in Illustrator). Deferred to step 6: a stuck item freeing its Warm Chrome slot early
(needs the daemon `/cancel`). Step 4 frees the slot early only for Warm Chrome runs (one-shot keeps the
old timing, exclusive profile).

1. Fix the batch test harness (`test-vectorization` fails since `e37aec3`) and add the pipeline suites
   (test-vectorization, test-sign-in-launcher, test-daemon-cancel) to `verify-all`. Coding.
2. R1 one atomic status-write helper with retries (fixes B1 and the ctl stop timeout). Complex Coding.
3. R2 time limit for stalled items + R3 unique run tokens per panel load. Complex Coding.
4. S6 per-stage timings, S1 skip the dialog poll, S4 free the worker early; then one real batch.
5. R4a one daemon-stop per Stop, R4b jobs stop writing after "cancelled".
6. R4c Stop keeps Warm Chrome running (daemon /cancel). **Needs the user's OK.**
7. R5 one export helper (remove the dead `placeSVG` copy in `import.jsx`), then S2/S11 vectorize
   while exporting. Real Illustrator test.
8. R8 one vectorizer.ai selector table + fast "site changed" error; R9 Portuguese autologin.
9. Dead code, launcher-file pruning (**user's OK: deletes files**), S13 faster hide-original lookup,
   S14 drop a 300 ms launch pause.
10. Freeze: `docs/CONTRACTS.md` + contract tests for the daemon HTTP API, `agent-daemon.json`, ctl
    results, pipeline `VB.*` calls, `VB_BATCH` tags, placement rules, events/globals, `runJob`; the
    status schema after steps 2-3. **Needs the user's OK.**

### Speed plan (discussion 2026-12-05)

`docs/PERFORMANCE_PLAN.md`: one-image timeline, export redesign options (linked-image shortcut, direct
capture, reused temp document, overlap), the paused vectorizer.ai study, Warm Chrome items and the
proposed Performance tool. Focus now: the export block, measured first.

## 1. Reliability (next, before new features)

- **Speed and bugs** (analysis 2026-12-04, `speed-and-bugs-analysis-2026-12-04.md` in the session notes;
  6 items, 2 workers today about 60 s, target about 35 s). Suggested order:
  1. B1 lost "done" status hangs a batch (`agent/core/lib.js` writeStatus rename fails with EPERM while
     the file is being read; a leftover `.tmp` with "done" was found). B2 no time limit for a stalled
     daemon run in `pollBatchJob`.
  2. S6 per-stage timings; S1 skip the "image too large" dialog poll (~3 s per item); S4 free the
     worker slot when the run ends, not after placement.
  3. One real batch to read the timings, then S2 vectorize each item as soon as it is exported
     (~13-16 s), and S3 reuse one temp document / S5 keep idle pages on the upload form if measured.
  Also: B3 Stop always kills Warm Chrome (changing it alters the daemon contract), B4 status writes
  after cancel, B5 launcher files never deleted (229), B6 update checks around a batch.
- **vectorizer.ai changes are the biggest risk.** The DOM flow (`#FileInput-Field`, `.App-downloadLink`,
  `button.export_download_button`) breaks for everyone on a site redesign. Add a pre-batch self-check
  that fails fast with "vectorizer.ai changed", plus a short fix-it procedure.
- **Sign-in:** autologin matches English labels only; make it work on the Portuguese site too.
- **Small fixes:** "Commit: unknown" in Updates; Reviewer lows L1 (half-deleted backup orphan),
  L2 (stale restore list after an update), L3 ("Update to v" during a restore download); gate the Warm
  Chrome toggle and sign-in check during an update; clean up leftover `agent-*.cmd/.ps1/.exe/.log`
  launcher files; make `test-daemon-cancel` wait for a signal instead of a fixed delay; invalid-size
  `fitPixels` nit in `VB.exportResolution`.
- **Unbacked folders:** `..\design\` and `..\tools\` are outside Git with no backup.

## 2. Releasing and colleagues

- **Release rhythm:** a stable release every 2-4 weeks or after each tested batch; each with a What's new
  card (none since 3.0.2; re-point the whats-new suite to `modern-ui/src/locales`) and the Drime CMD.
- **Colleague bug reports:** automatic redacted reports go to the Notion bug list since 3.0.9 (encrypted
  team key, CMD menu Error reports); the 3.0.10 fix made the host reports script load again (user-checked On/Off toggle). Still to verify: one real send to Notion. See `docs/BUG_REPORT_PLAN.md`.
- **Commit-build CI:** retargeted to `experimental` (2026-12-07, build only; publishing stays off). See
  `docs/PUBLISHING_SECURITY.md`.
- Plan item 9 (remember the owner's update channel) was skipped; revisit only if wanted.

## 3. Features

- **Magnific upscale/restore:** offline-tested only; needs one approved paid run, then UI polish.
- **Google Flow / AI images:** prototype in `flow-poc/`, Gemini disabled; decide whether it stays.
- **"Whole selection as one image":** deferred alternative to per-item vectorizing.
- **UI/UX pass:** its own session; refresh `DESIGN.md`, polish the panel now that settings has its own view.

## 4. Docs

- README "development frozen" wording; `INSTALL.md` is Portuguese; `DESIGN.md` describes the pre-3.0.0 panel.

## Open questions (user)

1. ~~Goal for the next 1-3 months~~: decided 2026-12-05, reliability and speed first (see Goal).
2. Features missing from this list?
3. Release rhythm: fixed, or when ready?
