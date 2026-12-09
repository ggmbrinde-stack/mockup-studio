# Vectorize speed ideas

Brainstorm of 2026-12-07 by the Command Center, Complex Coding (code side) and REA (site side), checked
against the flow map and the Reviewer's corrections. All savings are **estimates** from the 12-05 PERF log
(2 items, 2 workers, older code); one warm single-item PERF run on today's code would confirm the base.

**Base today:** ~12 s per item = export 3.2 s (in a batch 1.9-2.1 s) + Chrome 1.7 s (load 0.8, result and
download 0.7, poll 0.2) + vectorizer.ai ~7 s + place 0.6 s. A batch exports every PNG before the first upload.

**Rules that stand:** never lower image quality or size; no document kept open between batches; no extra
vectorizer.ai uploads without the user's OK; nothing that makes the hidden Chrome look more bot-like; the
contracts in `AGENTS.md`.

## Order of work

1. **Quick wins: done 2026-12-07** (ideas 1-4; idea 2 already existed). User test: 9/9 placed; our own
   time per item ~8.5 s → 5.3 s (1 item) and 3.4 s (in a batch). Stall limit set to **90 s**: healthy
   jobs took up to 45 s on the site.
2. **Done in 3.0.9:** idea 5 (export overlap) and 2 workers. **Next:** idea 6.
3. **After the stall is solved** (identity fix and an approved test upload): idea 7.

| # | Idea | Where | Saves (estimate) | Effort | Risk |
|---|---|---|---|---|---|
| 1 | **Fail fast on a real stall.** Stall = path `/images/processing`, `#App-Progress-Upload-Bar` 100 %, `#App-Progress-Process-Bar` at the floor for ~30-60 s → clear error, no retry. Keep "done" = path `/images/<id>/edit` + link href `/images/<token>` (gating on the dialog closing would add 0.5-2 s) | `agent/vectorizer/job.js` | ~3-4 min per stalled item (failure path only) | S | Medium: a healthy job silent for 30 s would fail; measured jobs take ~7 s |
| 2 | **Start Warm Chrome when the panel opens** (with today's 10 min idle exit) | `modern-ui/src/App.tsx`, `hooks/use-vectorizer.ts` | First run of a session: up to 20-45 s (upper bound, not measured) | S | Low-medium: must not collide with the Sign-in window (profile lock) |
| 3 | **Park the Warm Chrome page on the vectorizer.ai home page**, not `about:blank`; the next job skips the page load when the page is on `/` with `#FileInput-Field` and parked < ~10 min, else today's load | `agent/daemon/server.js` `releasePage`, `job.js` | ~0.8 s per item after the first | S | Low: an idle home page opens no socket and sends nothing (REA, observed) |
| 4 | **Close the temp document after the PNGs are handed back**, off the critical path; also on finish, cancel and the next batch | `host/batch.jsx`, `hooks/use-batch.ts` | ~0.8 s per batch | S | Low-medium: user document must be reactivated first, as today |
| 5 | **Overlap export with vectorizing:** upload item 1 while item 2 exports (`VB.exportBatchItem` exists) | `host/batch.jsx`, `hooks/use-batch.ts` | (N-1) × ~2 s per batch; ~14 s on 8 items | M | Medium: ExtendScript queues calls; `docChanged` guard and per-item failure must hold |
| 6 | **Reuse the SVG for repeated artwork:** same PNG hash as a history entry → place that SVG, no upload | panel history, `hooks/use-batch.ts` | ~12 s per repeat; also fewer uploads (less block risk) | M | Medium: hash must be exact; export options must match |
| 7 | **Two workers** (only after the stall fix and one approved test on 2 different images) | setting | up to ~45 % of a batch | S | Medium-high block risk: the stalls began after 2-worker batches |

Smaller ideas kept for later: faster panel polling (~0.2 s), result-probe polling 100 ms instead of 250 ms
(~0.1 s), linked-image shortcut (upload a plain linked PNG/JPG directly, ~2-3 s per qualifying item, M-L).

## Dropped

| Idea | Why |
|---|---|
| Paid vectorizer.ai API | The user discarded it (2026-12-07) |
| Direct SVG download, skipping the result page | < 0.35 s; looks unlike a browser and breaks when the form changes (REA) |
| Lighter site page (block fonts, assets) | < 0.5 s; changes the network fingerprint while identity is the suspected stall cause |
| Smaller PNGs | Lowers quality: against the user's rule |

Sources (outside Git): `vectorize-flow-code.md`, `vectorize-flow-rea.md`, `vectorize-flow-review.md`,
`vectorize-speed-ideas-code.md`, `vectorize-speed-ideas-rea.md` in the shared notes folder
`%APPDATA%\Claude\side-session-notes\local_1215c3e4-aa59-4e05-850b-fc3ec88a6227\`.
