# Handoff: Mockup Studio · Complex Coding (2026-12-07)

Work stopped on the user's request. Nothing committed since `800ab30`; nothing synced to the CEP copy.
The identity fix ("Go" brief) was **not started**: no product edits for it exist.

## Task in hand (cancelled, ready to resume)
Live symptom: items stall at the site's "Processamento 1%". Rollback test pointed to the site side; Test A
(manual vectorize in the visible Sign-in Chrome, same `vectorizer-profile`) works, so the likely cause is
the headless client's fingerprint. Planned items:
1. Visibility: `offsetParent` is always null for `position:fixed` Bootstrap modals, so every probe reads
   the real dialogs as hidden. Replace with computed style (display/visibility) + non-zero rect in
   `RESULT_PROBE`, `SLOW_STATE_PROBE`, `MODAL_HTML_PROBE`, `acceptSizeDialog`, the result-link filter
   (`agent/vectorizer/job.js`), and `shown` in `agent/signin-check.js:38`.
2. Real signals: progress from `#App-Progress-Upload-Bar` / `#App-Progress-Process-Bar` style width;
   stall = path `/images/processing`, upload 100 %, process 0 for ~30 s (keep the current error text);
   fail fast on `#App-Error-Dialog` (`#App-Error-Message`), `#FatalError-Dialog`, `#RetryDialog-Dialog`;
   `#Signon-Dialog` → existing loginRequired flow and wording; done = path `/images/<token>/edit` +
   Download href `/images/<token>`. Keep the 240 s cap and the slow snapshot html/txt.
3. Size dialog: `#PreCrop-App`, OK `.PreCrop-Sidebar-crop_button`; `SITE_MAX_PIXELS` 3000000 → 3145828;
   keep "unreadable PNG header → dialog path".
4. Identity helper in `agent/core/lib.js`: UA = `browser.userAgent()` with HeadlessChrome → Chrome (today
   a hard-coded Chrome/156 vs real 158); `userAgentMetadata` read once from a blank page via
   `navigator.userAgentData.getHighEntropyValues`; `page.setUserAgent({ userAgent, userAgentMetadata })`
   (the bare-string form wipes Sec-CH-UA). Callers: `agent/daemon/server.js:155`, `job.js` own-browser
   path (~347), `signin-check.js:91`. Add a headful off-screen constant, default **off**. Report the
   Accept-Language choice (`--lang` or setExtraHTTPHeaders). Tests: helper output from a fake browser;
   no bare-string `setUserAgent` left.
5. S5: reused daemon page parks on SITE instead of about:blank; per-job goto only when the page is not
   already on a fresh SITE with `#FileInput-Field`. Expected ~0.8 s/item. Only if safe.
Next step: start at item 4, then 1-3, 5, tests. Source of truth for ids/signals:
`side-session-notes/local_d8f60ab2-cb43-4d7d-b5d8-3a2d2ad1bf0e/vectorizer-ai-study-2026-12-05.md`
(sections 1-4). Pacing note there: 1 worker, small gap between items; do not change the default.

## Done, uncommitted (working tree)
| Change | Files | Reviewer |
|---|---|---|
| PERF timers (`PERF batch-start/item/batch-summary`, job `timings` laps) | `modern-ui/src/hooks/use-batch.ts`, `agent/vectorizer/job.js`, `host/batch.jsx`, `host/core.jsx` | approved (part 1) |
| Fix 1: PNG IHDR size check skips the size dialog when under the limit | `agent/vectorizer/job.js` (`pngPixels`) | approved |
| Fix 2: one reused temp doc per batch, no per-item reactivation (follow-up) | `host/batch.jsx`, `host/core.jsx` | approved |
| Hang fix: Node-side `pollPage`, 3 s upload ack, slow snapshot (txt/html/png, 3 s cap), `PAGE_CLOSED` | `agent/vectorizer/job.js`, `tools/test-vectorization.cjs` | approved |
| Stop scope fix A/B/C: owner marker `viaDaemon`/`oneShot`, `VB._agentStopPath`, `agentStopAll(pathList)`, skip `agent-status-signin-*` | `host/agent.jsx`, `agent/run.js`, `agent/vectorizer/job.js`, `modern-ui/src/hooks/use-vectorizer.ts`, `tools/test-daemon-cancel.cjs` | **not reviewed (final)** |
| Stall detection with heuristic `PROGRESS_PROBE` ("Processamento" label, track/fill widths), `SiteStalled` | `agent/vectorizer/job.js`, `tools/test-vectorization.cjs` | **not reviewed** |
Also dirty: `dist/` (rebuilt bundle), `docs/ROADMAP.md`, `docs/PERFORMANCE_PLAN.md`, `tmp/` (not mine to judge).

## Verified (last full run, after stall detection + sign-in skip; not re-run since)
`node tools/verify-all.cjs` 0 · `node ../tools/verify-host.cjs` 0 · `node tools/test-vectorization.cjs` 0 ·
`node tools/test-daemon-cancel.cjs` 0 · `node tools/test-sign-in-launcher.cjs` 0 · `node --check` on touched agent JS 0.
Real Illustrator: fix 2 gave identical PNGs, 4 items 11 s → 6.2 s.

## Not verified
Real vectorize runs after the hang/stall/Stop changes; the heuristic probe against the real DOM (it
likely never matches, see item 1); a real Stop in Illustrator; a signed-in daemon run.

## Wrong turns (do not repeat)
- `uploadOutcome` / guessing the `#App-Progress-*` ids were stale: they are real; the probes failed on `offsetParent`.
- "Navigation stranding" from the 3 s ack timeout: the site's own processing stalls, not our wait.
