# Mockup Studio: vectorize speed plan (discussion 2026-12-05)

Planning notes from the user and the Command Center. Nothing here is built yet unless marked done.
Direction: `docs/ROADMAP.md`. Measured data: the session notes `speed-and-bugs-analysis-2026-12-04.md`
and `stability-audit-2026-12-05.md`.

## Principle

Measure first, then change. Build small timing tools and reports, read one real run, fix the slowest
real part first. Every new fast path keeps today's path as a silent fallback.

## One image today (Warm Chrome on)

About **10.7 s** from click to placed SVG (was about 13.7 s before stability step 4 removed a blind 3 s
size-dialog wait). Two big blocks:

| Block | Time | Measured? | Where |
|---|---|---|---|
| Export the artwork to PNG | ~3.2 s | Measured (12-04 logs) | Illustrator, `host/batch.jsx` / `host/core.jsx` |
| Send the job to Warm Chrome | ~0.5 s | Measured | Panel → daemon `/run` |
| vectorizer.ai run (load, upload, vectorize, download) | ~6 s total | Total measured; split estimated | `agent/vectorizer/job.js` |
| ...load the home page | ~1.5 s | Estimate | Reused tab reloads the site |
| ...upload the PNG (~170 KB) | ~1 s | Estimate | |
| ...vectorize | ~2.5 s | Estimate | vectorizer.ai's server |
| ...result page + download | ~1 s | Estimate | Result reload, export options, capture |
| Notice "done" and place | ~1 s | Measured (0.5-1 s place) | Panel poll 350 ms + `placeSVG` |

Step 4 added per-stage `timings` for the agent part ("Item N timings" lines in
`Documents\VectorizerBridge\log.txt`). One real run replaces the estimates.

## Block 1: export (focus now, fully under our control)

**Why a hidden document today:** Illustrator's `exportFile` exports a whole document, not one object.
To get a PNG of only the selected artwork, the host copies it into a new temp document, activates it,
fits the artboard, exports, closes it and reactivates the user's document. Creating, switching and
closing documents is the slow part (to be confirmed by timers). The method is reliable: it always
isolates the artwork.

Options, all behind a fallback to today's method:

1. **Linked-image shortcut (no export).** If the selected item is a linked placed image, read its file
   path (`PlacedItem.file`) and upload the original file. Use it only when all hold:
   - linked, not embedded; the file exists;
   - not clipped or masked;
   - not rotated, skewed or recoloured, no effects (plain scaling is fine, placement fits the SVG to
     the item's bounds);
   - a format vectorizer.ai accepts (JPG, PNG and similar; not PSD, TIFF, PDF, AI);
   - not too large (a huge file uploads slower and triggers the site's size dialog).
   Any failed check uses today's export.
2. **Direct capture** with `Document.imageCapture(file, bounds, options)`: a PNG of a rectangle of the
   user's document, no temp document and no document switch. Catch: it captures everything visible in
   the rectangle, so other objects must be hidden briefly and always restored. The user is cautious:
   today's method works, so this needs proof on real files first.
3. **Reuse one temp document** across a batch instead of creating and closing one per item (S3).
4. **Overlap export with vectorizing** in a batch (S2): item 2 exports while item 1 is on vectorizer.ai.
   About 13-16 s saved on 6 items.

Open points to cover before changing export:
- **Reliability bonus:** no document switch removes the focus-loss risk behind the earlier
  `exportFailed` bug.
- **Document safety:** direct capture touches the user's file (hide/show). A crash must not leave items
  hidden; check undo history and the "modified" flag. Never save or close the user's document.
- **Quality proof:** compare old and new PNGs on test documents (logo on a background, overlapping
  objects, text, a clipped image, a linked photo).
- **Transparency:** the new PNG must keep transparency like today's.
- **Large documents:** hiding other objects in a file with thousands of items may itself be slow.
- **Test switch:** a hidden "fast export (beta)" setting so the user can compare old and new on own
  files; colleagues keep the stable path.
- **Proof needs real Illustrator:** the fake-Illustrator tests cannot show what a capture looks like.
- **Image size:** we export about 2 MP. Simple logos may vectorize as well from fewer pixels (faster
  upload and vectorize). Test quality before changing.

## Block 2: vectorizer.ai (paused)

Paused by the user for now (risk of being blocked). Ideas kept for later:
- **Reverse-engineering study** of the page: what it loads, how upload and progress work, where the
  result comes from, what is heavy. Read-only; seeing the upload flow needs one real image on the user's
  account (ask first). Possibly in the user's own Chrome.
- **"Lite mode" ourselves:** sites only serve a light version if built for it (vectorizer.ai probably is
  not). We can block what we do not need (images, video, fonts, analytics), emulate reduced motion and
  disable transitions, maybe skip drawing the large result preview. This speeds the page, not the
  server's vectorizing.
- **Not recommended:** calling the site's internal endpoints directly (fast but breaks without warning).
  vectorizer.ai's official API is robust but paid per image: the user's decision, later.

## Warm Chrome

- Keep a tab ready on the upload form between items (S5, ~1.5 s per item).
- Skip the result-page reload when it is already open (S12, ~1 s; step 4 logs `resultGoto` to check).
- Find out why 2 workers give only about 1.3x throughput.
- Keep Warm Chrome running on Stop (stability step 6, needs the user's OK).

## Performance tool (proposed 2026-12-05)

The user wants a built-in way to see how fast images are processed: in the log files and in the panel.
Proposed in two parts:
1. **Timers everywhere, written to the log:** export split per step (create, copy, fit, export, close),
   send, the agent stages (done in step 4), place; one summary line per item and per batch.
2. **A simple Performance view** behind the gear menu (barebones UI): the last batches with per-stage
   times per item, averages, and the slowest stage highlighted; a "copy report" button for comparing
   before/after.

## First real PERF run (2026-12-05, 2 items, workers=2)

Wall 19.4 s. Per item: export 3.4 s (add 0.86, duplicate 0.22, png 1.54, close 0.81), load 0.8,
upload <0.1, **size check 3.0 s (step 4's S1 did not detect the live progress overlay)**, vectorize
6.3-7.3 (two at once), result page + download 0.7, place 0.5-0.8.

## Decisions (user, 2026-12-05)

- **Never lower image quality or size to save time.** Option "fewer pixels" is dropped; the PNG size
  setting stays as the user sets it.
- **No document kept open between batches** (a visible extra tab a colleague could close by mistake).
- Do now: (1) fix the size check by reading the PNG's own size (skip the dialog wait at or below the
  site's 3 MP limit, keep it above); (2) reuse one hidden document within a batch; then (3) export the
  next item while the previous one vectorizes. Later: linked-image shortcut (original quality), direct
  capture (needs proof).

## Order

1. Export step timers + the Performance log lines (small).
2. The user runs one image and one small batch; read the real split.
3. Export study (Complex Coding, read-only): linked-image rules, direct capture vs reused temp document
   vs today, test plan with sample documents. User approves the plan.
4. Build the chosen export path behind the beta switch; compare on real files.
5. Performance view in the panel.
6. Later: Warm Chrome items, then the vectorizer.ai study when the user un-pauses it.
