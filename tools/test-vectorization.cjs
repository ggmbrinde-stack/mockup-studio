'use strict';
// Isolated host/panel contract simulation. No Illustrator, browser, user files, or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');

const root = path.resolve(__dirname, '..');
const timers = [];
// A test may set onTimer to move its own clock by each timer's delay before it runs.
let onTimer = null;
const later = (fn, ms) => { timers.push([fn, ms || 0]); };
function flush(limit = 500) {
  let count = 0;
  while (timers.length) {
    if (++count > limit) throw Error('timed out draining simulated callbacks');
    const [fn, ms] = timers.shift();
    if (onTimer) onTimer(ms);
    fn();
  }
}
function host(selection) {
  const pngs = new Map();
  const doc = { name: 'art.ai', fullName: 'C:/art.ai', selection, pageItems: selection };
  const stats = { adds: 0, closes: 0, itemsBeforeDuplicate: [], keepCopies: false, userActivations: 0 };
  // Like Illustrator: a new document becomes active, closing the active one activates another.
  let active = doc;
  const app = {
    documents: [doc],
    get activeDocument() { return active; },
    set activeDocument(d) { if (d === doc) stats.userActivations++; active = d; }, // explicit switches to the user doc
  };
  app.documents.add = () => {
    const temp = { pageItems: [], close() { app.documents.splice(app.documents.indexOf(temp), 1); } };
    app.documents.push(temp);
    return temp;
  };
  const VB = {
    toJSON: JSON.stringify, log() {}, debug: false, isDocEditable: () => true,
    itemBox: (it) => it.box,
    unionBounds: (boxes) => boxes[0], fitArtboard: () => true,
    exportResolution: () => ({ resolution: 72, pixels: 100 }),
    exportPng: (doc, file) => { doc.exportFile(file); return file.exists ? '' : 'PNG missing'; },
    MAX_INPUT_BYTES: 1000000, ensureBridgeFolder() {}, getBridgeFolderPath: () => 'C:/test',
  };
  function File(name) {
    this.fsName = name;
    Object.defineProperty(this, 'exists', { get: () => pngs.has(name) });
    Object.defineProperty(this, 'length', { get: () => pngs.get(name) || 0 });
    this.remove = () => pngs.delete(name);
  }
  function Folder() { this.exists = true; }
  function ExportOptionsPNG24() {}
  const ctx = { $, app, File, Folder, ExportOptionsPNG24, ExportType: { PNG24: 1 }, ElementPlacement: { PLACEATBEGINNING: 1 }, SaveOptions: { DONOTSAVECHANGES: 1 }, Date, isFinite };
  function $(/* ExtendScript global */) {}
  $.global = { VB };
  for (const it of selection) {
    it.typename = 'PathItem';
    it.note = it.note || '';
    it.duplicate = (temp) => {
      stats.itemsBeforeDuplicate.push(temp.pageItems.length);
      const copy = { box: it.box, remove() { if (!stats.keepCopies) temp.pageItems.splice(temp.pageItems.indexOf(copy), 1); } };
      temp.pageItems.push(copy);
      return copy;
    };
  }
  app.documents.add = () => {
    stats.adds++;
    const temp = {
      pageItems: [], close() { stats.closes++; app.documents.splice(app.documents.indexOf(temp), 1); if (active === temp) active = app.documents[0] || null; },
      exportFile(file) { pngs.set(file.fsName, 100); },
    };
    app.documents.push(temp);
    active = temp;
    return temp;
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'host/batch.jsx'), 'utf8'), ctx);
  return { VB, doc, app, stats };
}

function panel(h, options = {}) {
  const history = [], events = [], placements = [], launches = [], pendingLaunch = [], pendingPlace = [], reports = [], logs = [];
  let daemonStarts = 0;
  const live = {
    runToken: options.runToken || 0, busy: false, waiting: false, login: false, batch: null,
    update: { channel: 'stable', targets: [], selectedId: '', backups: [], installedCommit: '', selectedBackup: '', available: false, checking: false, downloading: false, staged: false, remoteVersion: '', stagedVersion: '', current: '', statusText: '', notes: '', needsRestart: false, hasBackups: false },
    bridgeFolder: 'C:/test', agentPaths: { run: 'run', profile: 'profile', out: 'out' },
    daemon: options.daemon || { port: 9999, token: 'test' },
    settings: { pngLongSide: 1700, batchWorkers: options.workers || 2, warmDaemon: !!options.warm, hideOriginal: true },
  };
  const actions = {
    live, t: (key) => key, fmtElapsed: (n) => String(n),
    log(m) { logs.push(m); }, setStatus(s) { live.status = s; }, setDetail(s) { live.detail = s; },
    setState(patch) { Object.assign(live, patch); }, updateButtons() {},
    addHistory(type, name, success, detail) { history.push({ type, name, success, detail }); },
    events: { emit(name, data) { events.push({ name, data }); } },
  };
  let resultMode = 'ok';
  const hostCalls = [];
  const evalJsx = (script, cb = () => {}) => {
    hostCalls.push(script);
    if (script.startsWith('VB.prepareBatch(')) return later(() => cb(h.VB.prepareBatch(1700)));
    if (script.startsWith('VB.closeBatchTempDoc')) return later(() => cb(h.VB.closeBatchTempDoc ? h.VB.closeBatchTempDoc() : '{"ok":true,"closed":false}'));
    if (script.startsWith('VB.agentStart(\'run\'')) {
      launches.push(script);
      if (options.onLaunch) options.onLaunch(script);
      if (options.deferLaunch) pendingLaunch.push(() => cb('started'));
      else later(() => cb(resultMode === 'launchError' ? 'launch error' : 'started'));
      return;
    }
    if (script.startsWith('VB.agentStatus') && options.status) return later(() => cb(JSON.stringify(options.status(script))));
    if (script.startsWith('VB.agentStatus')) return later(() => cb(JSON.stringify(resultMode === 'agentError'
      ? { state: 'error', message: 'agent failed', time: Date.now() }
      : { state: 'done', svgPath: 'C:/test/out.svg', time: Date.now() })));
    if (script.startsWith('VB.placeSVG(')) {
      const encoded = JSON.parse(script.slice('VB.placeSVG('.length, -1));
      const payload = JSON.parse(decodeURIComponent(encoded));
      placements.push(payload);
      const reply = () => cb(JSON.stringify(resultMode === 'placeError' ? { ok: false, error: 'docChanged' } : { ok: true, embedded: true }));
      if (options.deferPlace) return void pendingPlace.push(reply);
      return later(reply);
    }
    if (script.startsWith('VB.restoreBatchNotes')) return later(() => cb(h.VB.restoreBatchNotes()));
    if (script.startsWith('VB.daemonStatus')) return later(() => cb(JSON.stringify(options.daemonStatus ? options.daemonStatus() : { state: 'ready', workers: 2, port: 9999, token: 'test' })));
    if (script.startsWith('VB.agentStart(\'daemon-start\'')) { daemonStarts++; return later(() => cb('started')); }
    throw Error('unexpected host call: ' + script);
  };
  class XMLHttpRequest {
    open() {} setRequestHeader() {}
    send() {
      later(() => {
        const r = options.xhr ? options.xhr() : { status: options.daemonFallback ? 500 : 202 };
        this.status = r.status; this.responseText = r.responseText || ''; this.onload();
      });
    }
  }
  // The hook's imports are dropped; batch-workers.ts goes in front (stagger off unless a test asks).
  const workersLib = stripTypeScriptTypes(fs.readFileSync(path.join(root, 'modern-ui/src/lib/batch-workers.ts'), 'utf8'))
    .replace(/^export /gm, '').replace(/STAGGER_MS = \d+/, 'STAGGER_MS = ' + (options.staggerMs || 0));
  const compiled = workersLib + '\n' + stripTypeScriptTypes(fs.readFileSync(path.join(root, 'modern-ui/src/hooks/use-batch.ts'), 'utf8'))
    .replace(/^import .*;\s*$/gm, '').replace('export function useBatch()', 'function useBatch()')
    + '\nmodule.exports = { useBatch };';
  const module = { exports: {} };
  const react = { useEffect: (fn) => fn(), useMemo: (fn) => fn(), useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
  vm.runInNewContext(compiled, {
    module, exports: module.exports, window: {}, XMLHttpRequest,
    setTimeout: later, clearTimeout() {}, Date: options.Date || Date, console, ...react,
    useCore: () => ({ actions }),
    useHost: () => ({ hostOk: true, evalJsx, parseResult: (s) => JSON.parse(s), friendlyError: (s) => s }),
    recordBugReport: (stage, code) => reports.push({ stage, code }),
  });
  const hook = module.exports.useBatch();
  return { hook, live, history, events, placements, launches, pendingLaunch, pendingPlace, reports, logs, hostCalls, setMode: (m) => { resultMode = m; }, daemonStarts: () => daemonStarts };
}

function item(left, top, width, height) { return { box: { left, top, width, height } }; }
function run(p) { p.hook.vectorize(); flush(); }
function summary(p) { return p.history.filter((v) => v.name === 'art.ai').at(-1); }

// Real host prepareBatch implementation supplies the source geometry to the panel.
for (const warm of [false, true]) {
  const selection = [item(10, 200, 40, 25), item(110, 300, 55, 45)];
  const h = host(selection);
  const p = panel(h, { warm, daemonFallback: warm });
  h.doc.selection = [selection[0]];
  run(p);
  assert.deepEqual(JSON.parse(JSON.stringify(p.placements[0].union)), selection[0].box);
  assert.equal(p.placements[0].docFullName, h.doc.fullName);
  assert.equal(p.placements[0].batchIndex, 0);
  assert.equal(p.placements[0].hideOriginal, true);
  assert.equal(summary(p).success, true);
  assert.equal(p.reports.length, 0);
  h.doc.selection = selection;
  run(p);
  assert.equal(p.placements.length, 3);
  assert.deepEqual(p.placements.slice(1).map((v) => v.batchIndex), [0, 1]);
  assert.deepEqual(JSON.parse(JSON.stringify(p.placements[2].union)), selection[1].box);
  assert.equal(summary(p).success, true);
  run(p); // same hook, subsequent batch after two previous completions
  assert.equal(p.placements.length, 5);
  assert.equal(p.events.filter((e) => e.name === 'batch:finished').length, 3);
  assert.equal(p.launches.length, warm ? 5 : 5); // warm fallback or cold launches
  console.log('ok single, multi, consecutive: warm=' + warm + (warm ? ' (daemon fallback)' : ''));
}

{
  // A Warm Chrome on old code whose restart never completes: the items fail once with a clear
  // message, nothing re-arms (flush() throws on an endless timer loop), no per-item run.js.
  let clock = Date.now();
  class FakeDate extends Date { static now() { return clock += 5000; } }
  // 5 items ramp to 2 workers, so two items are held at once.
  const h = host(Array.from({ length: 5 }, (_, i) => item(i * 20, 20, 10, 10)));
  let stale = false, posts = 0;
  const p = panel(h, {
    warm: true, Date: FakeDate,
    daemonStatus: () => stale ? { state: 'stale', codeUpdated: true, pid: 7 } : { state: 'ready', workers: 2, port: 9999, token: 'test' },
    xhr: () => { posts++; if (stale !== null) stale = true; return stale ? { status: 503, responseText: '{"state":"error","stale":true}' } : { status: 202 }; },
  });
  run(p);
  const failed = p.history.filter((v) => v.type === 'batchFailed' && v.name.startsWith('#'));
  assert.deepEqual(failed.map((v) => v.detail), Array(5).fill('statusWarmRestartFailed'));
  assert.equal(summary(p).success, false);
  assert.equal(p.launches.length, 0, 'no per-item run.js while Warm Chrome owns the profile');
  // Items 1 and 2 are each posted once and held; items 3-5 fail without a post.
  assert.equal(posts, 2, 'each item posted once; held items were not re-posted');
  assert(p.daemonStarts() >= 2 && p.daemonStarts() <= 24, 'daemon-start re-sent about every 15 s: ' + p.daemonStarts());
  // The next batch starts clean: a restarted daemon serves it.
  stale = null;
  run(p);
  assert.equal(summary(p).success, true, 'staleFailed is reset at batch start');
  console.log('ok a stale Warm Chrome that never restarts fails the batch once, without re-arming');
}

for (const warm of [false, true]) {
  // Speed idea 4: the panel closes the batch's temp document once the first upload is on its way
  // (one-shot: right after the first agentStart; Warm Chrome: after the first /run post), once.
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const p = panel(h, { workers: 1, warm });
  run(p);
  assert.equal(summary(p).success, true);
  assert.deepEqual([h.app.documents.length, h.app.activeDocument], [1, h.doc], 'the temp document is closed by the end of the batch');
  const closeAt = p.hostCalls.findIndex((c) => c.startsWith('VB.closeBatchTempDoc'));
  assert.equal(p.hostCalls.filter((c) => c.startsWith('VB.closeBatchTempDoc')).length, 1, 'closed once');
  if (!warm) assert(p.hostCalls.findIndex((c) => c.startsWith("VB.agentStart('run'")) < closeAt, 'after the first launch: ' + p.hostCalls.join(' | '));
  assert(closeAt < p.hostCalls.findIndex((c) => c.startsWith('VB.placeSVG')), 'before the first placement');
  assert(p.logs.some((m) => /^PERF batch-tempclose ms=\d+$/.test(m)), p.logs.join('\n'));
  console.log('ok the temp document closes after the first upload starts (' + (warm ? 'Warm Chrome' : 'one-shot') + ')');
}

{
  // Stop pressed while the export runs: prepareBatch still answers, the panel has moved on, and
  // the empty temp document it left open is closed anyway.
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const p = panel(h, { workers: 1 });
  p.hook.vectorize();
  p.live.runToken++; // what Stop does
  flush();
  assert.deepEqual([h.app.documents.length, h.app.activeDocument], [1, h.doc], 'the temp document is closed');
  assert.equal(p.hostCalls.filter((c) => c.startsWith('VB.closeBatchTempDoc')).length, 1);
  assert.equal(p.launches.length, 0, 'nothing is uploaded after the Stop');
  console.log('ok a Stop during the export still closes the temp document');
}

{
  // Dynamic workers: the pure rules in batch-workers.ts.
  const wl = { exports: {} };
  vm.runInNewContext(stripTypeScriptTypes(fs.readFileSync(path.join(root, 'modern-ui/src/lib/batch-workers.ts'), 'utf8')).replace(/^export /gm, '') +
    '\nmodule.exports = { workerCap, rampWorkers, isSiteBusy, staggerWait, STAGGER_MS, SLOW_ITEM_MS, RAMP_MAX };', { module: wl, String, Math, parseInt, isFinite });
  const { workerCap, rampWorkers, isSiteBusy, staggerWait, STAGGER_MS, SLOW_ITEM_MS, RAMP_MAX } = wl.exports;
  assert.deepEqual([STAGGER_MS, SLOW_ITEM_MS, RAMP_MAX], [1500, 20000, 3]);
  assert.deepEqual([1, 4, 5, 7, 8, 30].map((n) => rampWorkers(n, 3).n), [1, 1, 2, 2, 3, 3]);
  assert.deepEqual([rampWorkers(30, 3).reason, rampWorkers(3, 1).reason], ['ramp', 'ramp']);
  assert.deepEqual([rampWorkers(8, 2), rampWorkers(5, 1)].map((r) => r.n + ':' + r.reason), ['2:cap', '1:cap']);
  assert.deepEqual([4, 3, 2, 1, 0, 'x', undefined, '2'].map(workerCap), [3, 3, 2, 1, 1, 1, 1, 2]);
  assert.equal(isSiteBusy('vectorizer.ai is busy (workers overloaded). Try again later.'), true);
  assert.equal(isSiteBusy('vectorizer.ai is not processing your image (stuck at 1%). Try again later.'), true);
  assert.equal(isSiteBusy('stuck: vectorizing (time limit)'), true);
  for (const other of ['login required', 'agent failed', 'no SVG', 'statusWarmRestartFailed', '']) assert.equal(isSiteBusy(other), false, other);
  assert.deepEqual([staggerWait(0, 5), staggerWait(1000, 1500), staggerWait(1000, 3000)], [0, 1000, 0]);
  console.log('ok worker rules: ramp 1/2/3 at 1-4/5-7/8+, capped by the setting (max 3), busy/stall reasons, stagger');
}

/* A Warm Chrome batch on a clock that only timers move. itemStatus(i, msSinceFirstPoll) gives item i's status. */
function rampBatch(n, itemStatus, extra = {}) {
  let clock = 1e12;
  class FakeDate extends Date { static now() { return clock; } }
  const firstPoll = {}, posts = [];
  let p = null;
  onTimer = (ms) => { clock += ms; };
  try {
    p = panel(host(Array.from({ length: n }, (_, i) => item(i * 20, 20, 10, 10))), Object.assign({
      warm: true, workers: 3, Date: FakeDate, staggerMs: 1500,
      daemonStatus: () => ({ state: 'ready', workers: 3, port: 9999, token: 'test' }),
      xhr: () => { posts.push({ t: clock, active: p.live.batch.active, workers: p.live.batch.workers }); return { status: 202 }; },
      status: (script) => {
        const i = +script.match(/-(\d+)\.json/)[1];
        if (firstPoll[i] === undefined) firstPoll[i] = clock;
        return Object.assign({ time: clock, viaDaemon: true, warm: true }, itemStatus(i, clock - firstPoll[i]));
      },
    }, extra));
    run(p);
  } finally { onTimer = null; }
  return { p, posts };
}
const healthy = (ms) => (t) => t < ms ? { state: 'vectorizing' } : { state: 'done', svgPath: 'C:/test/out.svg' };

{
  const { p, posts } = rampBatch(8, (i, t) => healthy(5000)(t));
  assert(p.logs.includes('PERF workers=3 reason=ramp batch=8'), p.logs.join('\n'));
  assert.equal(posts.length, 8);
  assert.equal(Math.max(...posts.map((v) => v.active)), 3, 'three uploads run side by side: ' + JSON.stringify(posts));
  for (let k = 1; k < posts.length; k++) assert(posts[k].t - posts[k - 1].t >= 1500, 'uploads start 1.5 s apart: ' + JSON.stringify(posts));
  assert(!p.logs.some((m) => /reason=backoff/.test(m)));
  assert.equal(summary(p).success, true);
  assert.equal(p.placements.length, 8);
  console.log('ok 8 images ramp to 3 workers, uploads start at least 1.5 s apart');
}

{
  const four = rampBatch(4, (i, t) => healthy(5000)(t));
  assert(four.p.logs.includes('PERF workers=1 reason=ramp batch=4'));
  assert.equal(Math.max(...four.posts.map((v) => v.active)), 1);
  const five = rampBatch(5, (i, t) => healthy(5000)(t));
  assert(five.p.logs.includes('PERF workers=2 reason=ramp batch=5'));
  assert.equal(Math.max(...five.posts.map((v) => v.active)), 2);
  const capped = rampBatch(8, (i, t) => healthy(5000)(t), { workers: 2, daemonStatus: () => ({ state: 'ready', workers: 2, port: 9999, token: 'test' }) });
  assert(capped.p.logs.includes('PERF workers=2 reason=cap batch=8'), capped.p.logs.join('\n'));
  assert.equal(Math.max(...capped.posts.map((v) => v.active)), 2);
  const four4 = rampBatch(8, (i, t) => healthy(5000)(t), { workers: 4 });
  assert(four4.p.logs.includes('PERF workers=3 reason=ramp batch=8'), 'the setting 4 still ramps to 3 at most');
  const oneShot = panel(host(Array.from({ length: 5 }, (_, i) => item(i * 20, 20, 10, 10))), { workers: 3 });
  run(oneShot);
  assert(oneShot.logs.includes('PERF workers=1 reason=cap batch=5'), 'Warm Chrome off: one at a time');
  assert.equal(summary(oneShot).success, true);
  console.log('ok 4 images use 1 worker, 5 use 2, the setting caps it, Warm Chrome off stays at 1');
}

for (const [cause, status] of [
  ['slow', (i, t) => i === 0 ? healthy(25000)(t) : healthy(5000)(t)],
  ['busy', (i, t) => i === 0 ? { state: 'error', message: 'vectorizer.ai is busy (workers overloaded). Try again later.' } : healthy(5000)(t)],
  ['stall', (i, t) => i === 0 ? { state: 'error', message: 'vectorizer.ai is not processing your image (stuck at 1%). Try again later.' } : healthy(5000)(t)],
]) {
  const { p, posts } = rampBatch(8, status);
  assert(p.logs.includes('PERF workers=3 reason=ramp batch=8'));
  assert.deepEqual(p.logs.filter((m) => /reason=backoff/.test(m)), ['PERF workers=1 reason=backoff batch=8 cause=' + cause], p.logs.join('\n'));
  const after = posts.filter((v) => v.workers === 1);
  assert(after.length > 0, 'items were still started after the back-off');
  assert(after.every((v) => v.active === 1), 'one upload at a time after the back-off: ' + JSON.stringify(posts));
  assert.equal(posts.length, 8);
  assert.equal(p.live.batch, null, 'the batch finished');
  console.log('ok back-off to 1 worker for the rest of the batch: ' + cause);
}

{
  // Warm Chrome stays smaller than the cap (ctl kept it when a resize failed): the batch goes on with it.
  const { p, posts } = rampBatch(8, (i, t) => healthy(3000)(t), { daemonStatus: () => ({ state: 'ready', workers: 1, port: 9999, token: 'test' }) });
  assert(p.logs.includes('Warm Chrome kept 1 workers (wanted 3); continuing with them.'), p.logs.join('\n'));
  assert(!p.logs.some((m) => /not ready in 20s/.test(m)), 'no 20 s wait and no per-item fallback');
  assert.equal(p.daemonStarts(), 1, 'one start (resize) request');
  assert.equal(posts.length, 8);
  assert.equal(summary(p).success, true);
  console.log('ok a Warm Chrome that did not grow is used as it is after 5 s');
}


{
  // Warm Chrome keeper (lib/warm-keeper.ts): auto-restart with bounded retries.
  const kl = { exports: {} };
  vm.runInNewContext(stripTypeScriptTypes(fs.readFileSync(path.join(root, 'modern-ui/src/lib/warm-keeper.ts'), 'utf8')).replace(/^export /gm, '') +
    '\nmodule.exports = { newKeeper, keeperShouldStart, keeperStarted, keeperSaw, keeperState, KEEP_WARM_IDLE_MS, RESTART_BACKOFF_MS, MAX_START_ATTEMPTS };', { module: kl, Math, String });
  const { newKeeper, keeperShouldStart, keeperStarted, keeperSaw, keeperState, KEEP_WARM_IDLE_MS, MAX_START_ATTEMPTS } = kl.exports;
  // A hard crash leaves a record that goes stale without codeUpdated: restarted like a stopped one.
  assert.equal(keeperState({ state: 'stale' }), 'stopped');
  assert.equal(keeperState({ state: 'stale', codeUpdated: true }), 'stale', 'after an update the batch path restarts it when idle');
  assert.deepEqual(['running', 'starting', 'stopping', 'stopped'].map((st) => keeperState({ state: st })), ['running', 'starting', 'stopping', 'stopped']);
  assert.equal(keeperState(null), '');
  assert.equal(keeperShouldStart(newKeeper(), keeperState({ state: 'stale' }), 1e12, 1e12), true, 'a crashed Warm Chrome is restarted');
  // Never while a batch, a one-shot run or a sign-in is busy: they may hold the profile.
  assert.equal(keeperShouldStart(newKeeper(), 'stopped', 1e12, 1e12, true), false);
  const t0 = 1e12;
  let k = newKeeper();
  // Stopped (crash, sign-in done, idle exit) while the user is around: start at once.
  assert.equal(keeperShouldStart(k, 'stopped', t0, t0 - 1000), true);
  for (const st of ['running', 'ready', 'starting', 'stopping', 'stale', 'unknown', '']) assert.equal(keeperShouldStart(newKeeper(), st, t0, t0), false, st);
  // Idle exit with the user away for the idle window: no restart until they come back.
  assert.equal(keeperShouldStart(k, 'stopped', t0, t0 - KEEP_WARM_IDLE_MS), false);
  assert.equal(keeperShouldStart(k, 'stopped', t0 + 5, t0 + 5), true, 'activity brings it back');
  // A broken Chrome: attempts back off (15 s, 60 s, 180 s) and stop after MAX_START_ATTEMPTS.
  let now = t0, starts = 0;
  for (let i = 0; i < 100 && !k.gaveUp; i++) {
    keeperSaw(k, 'stopped');
    if (keeperShouldStart(k, 'stopped', now, now)) { starts++; keeperStarted(k, 'started', now); }
    now += 5000;
  }
  assert.equal(MAX_START_ATTEMPTS, 4);
  assert.equal(starts, 4, 'four starts, then it gives up');
  assert.equal(k.gaveUp, true);
  assert(now - t0 >= 15000 + 60000 + 180000, 'the starts were spread out by the backoff: ' + (now - t0));
  assert.equal(keeperShouldStart(k, 'stopped', now + 3600000, now + 3600000), false, 'gave up stays given up');
  // Seen running resets it: the next crash gets a fresh set of attempts.
  keeperSaw(k, 'running');
  assert.deepEqual([k.gaveUp, k.attempts], [false, 0]);
  assert.equal(keeperShouldStart(k, 'stopped', now, now), true);
  // A refused start because a sign-in holds the profile is not a failure.
  k = newKeeper();
  for (let i = 0; i < 10; i++) keeperStarted(k, 'later', t0 + i);
  assert.deepEqual([k.attempts, k.gaveUp], [0, false]);
  // A start that fails outright counts too.
  k = newKeeper();
  for (let i = 0; i < 4; i++) keeperStarted(k, 'failed', t0);
  assert.equal(k.gaveUp, true);
  console.log('ok Warm Chrome keeper: restarts a stopped Chrome while the user is around, backs off, gives up after 4 tries');
}

{
  // A Warm Chrome that is still starting at batch start: the batch waits for it (past 20 s), no one-shot run.
  let calls = 0;
  const { p, posts } = rampBatch(2, (i, t) => healthy(3000)(t), {
    daemon: { state: 'starting' },
    daemonStatus: () => ++calls <= 60 ? { state: 'starting', workers: 3 } : { state: 'ready', workers: 3, port: 9999, token: 'test' },
  });
  assert.equal(p.launches.length, 0, 'no one-shot run.js');
  assert.equal(posts.length, 2);
  assert(!p.logs.some((m) => /not ready in time/.test(m)), p.logs.join('\n'));
  assert(p.logs.includes('Waiting for Warm Chrome to get ready…'));
  assert.equal(summary(p).success, true);
  console.log('ok a starting Warm Chrome is waited for at batch start (30 s), no one-shot run');
}

for (const [label, readyAfterMs, oneShot] of [['comes up at 80 s', 80000, 0], ['never comes up', Infinity, 1]]) {
  // One bound per batch: a Warm Chrome still starting is waited for up to 90 s once; items don't wait again.
  let clock = 1e12;
  const t0 = clock;
  class FakeDate extends Date { static now() { return clock; } }
  const posts = [], launchedAt = [];
  onTimer = (ms) => { clock += ms; };
  let p;
  try {
    p = panel(host([item(1, 20, 10, 10), item(50, 80, 15, 15)]), {
      warm: true, workers: 3, Date: FakeDate, daemon: { state: 'starting' },
      daemonStatus: () => clock - t0 < readyAfterMs ? { state: 'starting', workers: 3 } : { state: 'ready', workers: 3, port: 9999, token: 'test' },
      xhr: () => { posts.push(clock); return { status: 202 }; },
      onLaunch: () => launchedAt.push(clock - t0),
      status: () => ({ state: 'done', svgPath: 'C:/test/out.svg', time: clock, viaDaemon: !oneShot, warm: !oneShot }),
    });
    p.hook.vectorize(); flush(5000);
  } finally { onTimer = null; }
  assert.equal(p.launches.length, oneShot * 2, label + ': one-shot runs ' + p.launches.length);
  assert.equal(posts.length, (1 - oneShot) * 2, label);
  if (oneShot) assert(Math.max(...launchedAt) <= 95000, 'about 90 s per batch, not per item: ' + launchedAt.join(','));
  else assert(posts[0] - t0 <= 81000, 'posted as soon as it came up');
  assert.equal(summary(p).success, true, label);
  console.log('ok a starting Warm Chrome is waited for once per batch (' + label + (oneShot ? ': per-item runs at ~90 s' : '') + ')');
}

{
  // The stagger also holds between two batches.
  let clock = 1e12;
  class FakeDate extends Date { static now() { return clock; } }
  const posts = [];
  onTimer = (ms) => { clock += ms; };
  try {
    const p = panel(host([item(1, 20, 10, 10)]), {
      warm: true, workers: 3, Date: FakeDate, staggerMs: 1500,
      daemonStatus: () => ({ state: 'ready', workers: 3, port: 9999, token: 'test' }),
      xhr: () => { posts.push(clock); return { status: 202 }; },
      status: () => ({ state: 'done', svgPath: 'C:/test/out.svg', time: clock, viaDaemon: true, warm: true }),
    });
    run(p); run(p);
  } finally { onTimer = null; }
  assert.equal(posts.length, 2);
  assert(posts[1] - posts[0] >= 1500, 'the next batch waits for the gap: ' + (posts[1] - posts[0]));
  console.log('ok the 1.5 s upload gap also holds across consecutive batches');
}

for (const [label, stuck, detail] of [
  // A lost "done" (the write never landed): the status file freezes at its last state.
  ['frozen status', (now) => ({ state: 'downloading', time: 1 }), 'stuck: downloading'],
  // A run that keeps writing but never finishes: the per-item watchdog ends it.
  ['endless run', (now) => ({ state: 'vectorizing', time: now }), 'stuck: vectorizing (time limit)'],
  // 'launching' rewritten forever: its s.time age check never fires, the launch limit does.
  ['endless launch', (now) => ({ state: 'launching', time: now }), 'stuck: launching (time limit)'],
]) {
  let clock = Date.now();
  class FakeDate extends Date { static now() { return clock += 5000; } }
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const p = panel(h, {
    workers: 1, Date: FakeDate,
    status: (script) => script.includes('-0.json') ? stuck(clock) : { state: 'done', svgPath: 'C:/test/out.svg', time: clock },
  });
  run(p); // flush() throws if the stuck item kept polling forever
  const failed = p.history.filter((v) => v.type === 'batchFailed' && v.name.startsWith('#'));
  assert.deepEqual(failed.map((v) => v.name + ' ' + v.detail), ['#1 ' + detail]);
  assert.deepEqual(p.placements.map((v) => v.batchIndex), [1], 'the stuck item is never placed, so its original stays visible');
  assert.equal(summary(p).success, false);
  assert.deepEqual(p.reports, [{ stage: 'agent', code: 'timeout' }]);
  assert.equal(p.live.batch, null, 'the batch finished');
  console.log('ok ' + label + ': the stuck item fails and the batch continues');
}

{
  // A slow but healthy run: 120 s waiting for a slot in 'launching', 250 s vectorizing, then done.
  // 370 s in total is past the 360 s watchdog, which must not count the launching phase.
  let clock = Date.now(), first = 0;
  class FakeDate extends Date { static now() { return clock += 5000; } }
  const p = panel(host([item(1, 20, 10, 10)]), {
    Date: FakeDate,
    status: () => {
      const t = clock - (first = first || clock);
      if (t < 120000) return { state: 'launching', time: clock };
      if (t < 370000) return { state: 'vectorizing', time: clock };
      return { state: 'done', svgPath: 'C:/test/out.svg', time: clock };
    },
  });
  run(p);
  assert.equal(p.placements.length, 1, JSON.stringify(p.history.at(-1)));
  assert.equal(summary(p).success, true);
  console.log('ok a slow healthy run (120 s launching + 250 s vectorizing) is placed, not timed out');
}

{
  // S4: a finished Warm Chrome run frees its slot at once, so with one worker item 2 is posted
  // while item 1 is still being placed. Placements still go one at a time, in item order.
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  let posts = 0;
  const p = panel(h, {
    warm: true, workers: 1, deferPlace: true,
    xhr: () => { posts++; return { status: 202 }; },
    status: () => ({ state: 'done', svgPath: 'C:/test/out.svg', time: Date.now(), viaDaemon: true, warm: true }),
  });
  p.hook.vectorize(); flush();
  assert.equal(p.placements.length, 1, 'item 1 is being placed');
  assert.equal(posts, 2, 'item 2 was sent to Warm Chrome before item 1 was placed');
  assert.equal(p.live.busy, true);
  p.pendingPlace.shift()(); flush();
  assert.equal(p.live.batch !== null, true, 'the batch waits for item 2 to be placed');
  assert.equal(p.live.busy, true, 'still busy while a placement is pending');
  assert.deepEqual(p.placements.map((v) => v.batchIndex), [0, 1]);
  assert.equal(p.pendingPlace.length, 1, 'one placement in flight at a time');
  p.pendingPlace.shift()(); flush();
  assert.equal(p.live.batch, null);
  assert.equal(summary(p).success, true);
  console.log('ok a done Warm Chrome run frees its slot before placement; placements stay serial and in order');
}

{
  // A one-shot run writes 'done' before its Chrome closes and frees the profile: the next
  // one-shot launch waits for the place callback (one Chrome per profile).
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const p = panel(h, { workers: 1, deferPlace: true });
  p.hook.vectorize(); flush();
  assert.equal(p.placements.length, 1);
  assert.equal(p.launches.length, 1, 'no second one-shot Chrome while item 1 is placed');
  p.pendingPlace.shift()(); flush();
  assert.equal(p.launches.length, 2, 'item 2 launches after the place callback');
  p.pendingPlace.shift()(); flush();
  assert.equal(summary(p).success, true);
  console.log('ok a one-shot run keeps its slot until placed, so the profile is never shared');
}

{
  // A placeSVG callback lost in one batch must not block the placements of the next batch.
  const h = host([item(1, 20, 10, 10)]);
  const p = panel(h, { workers: 1, deferPlace: true });
  p.hook.vectorize(); flush();
  assert.equal(p.pendingPlace.length, 1);
  p.pendingPlace.length = 0; // the callback never arrives
  p.live.batch.cancelled = true; p.live.runToken++; p.live.batch = null; p.live.busy = false; p.live.waiting = false;
  p.hook.vectorize(); flush();
  assert.equal(p.placements.length, 2, 'the next batch placed its item');
  p.pendingPlace.shift()(); flush();
  assert.equal(summary(p).success, true);
  console.log('ok a lost placement callback does not block the next batch');
}

{
  // PERF lines (S6 + performance tool part 1): the real host prepareBatch reports per-step export
  // timings; with Warm Chrome timings the item line has the whole split, and the batch summary
  // averages it and names the slowest stage.
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const prep = JSON.parse(h.VB.prepareBatch(1700));
  const STEP_KEYS = ['tagMs', 'prepMs', 'duplicateMs', 'activateMs', 'fitMs', 'exportMs', 'clearMs', 'totalMs'];
  for (const it of prep.items) for (const k of STEP_KEYS) assert.equal(typeof it.exportSteps[k], 'number', 'exportSteps.' + k);
  // One reused temp document: created on the first item; its close is deferred (closeBatchTempDoc).
  assert.deepEqual(prep.items.map((it) => [typeof it.exportSteps.addMs, typeof it.exportSteps.closeMs, typeof it.exportSteps.reactivateMs]),
    [['number', 'undefined', 'undefined'], ['undefined', 'undefined', 'number']]);
  assert.deepEqual(Object.keys(prep).sort(), ['count', 'docFullName', 'docName', 'items', 'jobId', 'ok', 'pngPaths'], 'prepareBatch keeps its fields');
  const withT = panel(host([item(1, 20, 10, 10), item(50, 80, 15, 15)]), {
    warm: true,
    status: () => ({ state: 'done', svgPath: 'C:/test/out.svg', time: Date.now(), elapsedMs: 9000, warm: true, viaDaemon: true,
      timings: { loadMs: 1200, uploadMs: 300, dialogMs: 40, vectorizeMs: 6000, downloadMs: 500 }, resultGoto: '/ -> /images/x' }),
  });
  run(withT);
  const start = withT.logs.find((m) => /^PERF batch-start /.test(m));
  assert.match(start, /^PERF batch-start items=2 workers=1 export=\d+ perItem=\d+ avg: export=\d+ export\.tag=\d+ export\.prep=\d+ export\.add=\d+ export\.duplicate=\d+ export\.activate=\d+ export\.fit=\d+ export\.png=\d+ export\.clear=\d+ export\.reactivate=\d+$/);
  assert(withT.logs.some((m) => /^PERF batch-tempclose ms=\d+$/.test(m)), 'the deferred close has its own PERF line');
  const line = withT.logs.find((m) => /^PERF item=1 /.test(m));
  assert.match(line, /^PERF item=1 mode=warm total=\d+ export=\d+ export\.tag=\d+ .* export\.clear=\d+ send=\d+ wait=\d+ agent=9000 agent\.load=1200 agent\.upload=300 agent\.sizecheck=40 agent\.vectorize=6000 agent\.download=500 poll=\d+ place=\d+ resultpage=\/->\/images\/x$/);
  const sum = withT.logs.find((m) => /^PERF batch-summary /.test(m));
  assert.match(sum, /^PERF batch-summary items=2 ok=2 failed=0 skipped=0 workers=1 wall=\d+ avg: .*agent\.vectorize=6000.* slowest=agent\.vectorize:6000$/);
  // Absent fields: an older host (no exportSteps) and an older one-shot agent (no timings).
  const oldHost = host([item(1, 20, 10, 10)]);
  const realPrepare = oldHost.VB.prepareBatch;
  oldHost.VB.prepareBatch = (n) => { const r = JSON.parse(realPrepare(n)); r.items.forEach((it) => delete it.exportSteps); return JSON.stringify(r); };
  const without = panel(oldHost);
  run(without);
  assert.match(without.logs.find((m) => /^PERF batch-start /.test(m)), /^PERF batch-start items=1 workers=1 export=\d+ perItem=\d+$/);
  assert.match(without.logs.find((m) => /^PERF item=1 /.test(m)), /^PERF item=1 mode=oneshot total=\d+ send=\d+ poll=\d+ place=\d+$/);
  assert.match(without.logs.find((m) => /^PERF batch-summary /.test(m)), /^PERF batch-summary items=1 ok=1 failed=0 skipped=0 workers=1 wall=\d+ avg: send=\d+ poll=\d+ place=\d+ slowest=\w+:\d+$/);
  assert.equal(summary(without).success, true);
  console.log('ok PERF lines: export steps, item split and batch summary; absent fields are left out');
}

{
  // Fix 2: one hidden temp document per batch. Created once, emptied before every duplicate.
  // Speed idea 4: after a full export it stays open (not active) until VB.closeBatchTempDoc().
  const sel = [item(1, 20, 10, 10), item(50, 80, 15, 15), item(90, 10, 20, 5)];
  const h = host(sel);
  const r = JSON.parse(h.VB.prepareBatch(1700));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.pngPaths.length, 3);
  assert.deepEqual([h.stats.adds, h.stats.closes], [1, 0], 'one documents.add; the close is deferred');
  assert.deepEqual(h.stats.itemsBeforeDuplicate, [0, 0, 0], 'the temp document is empty before each duplicate');
  assert.deepEqual([h.app.documents.length, h.app.activeDocument], [2, h.doc], 'the user document is active again before the PNGs are handed back');
  assert.equal(h.stats.userActivations, 1, 'the user document is activated once, at the end, not per item');
  const closedNow = JSON.parse(h.VB.closeBatchTempDoc());
  assert.deepEqual([closedNow.ok, closedNow.closed, typeof closedNow.closeMs], [true, true, 'number']);
  assert.deepEqual([h.stats.closes, h.app.documents.length, h.app.activeDocument], [1, 1, h.doc], 'only the temp document closed; the user document untouched');
  assert.deepEqual(JSON.parse(h.VB.closeBatchTempDoc()), { ok: true, closed: false }, 'a second close is a no-op');
  // A leftover (panel reloaded before it closed) is closed by the next prepareBatch, before its own add.
  const hl = host([item(1, 20, 10, 10)]);
  JSON.parse(hl.VB.prepareBatch(1700));
  JSON.parse(hl.VB.prepareBatch(1700));
  assert.deepEqual([hl.stats.adds, hl.stats.closes, hl.app.documents.length], [2, 1, 2], 'one temp document open at most');
  // Something drawn in the temp document after the export: it is left open, never closed unsaved.
  const hd = host([item(1, 20, 10, 10)]);
  JSON.parse(hd.VB.prepareBatch(1700));
  hd.app.documents[1].pageItems.push({ drawnByUser: true });
  assert.deepEqual(JSON.parse(hd.VB.closeBatchTempDoc()), { ok: false, error: 'tempDocNotEmpty' });
  assert.deepEqual([hd.stats.closes, hd.app.documents.length], [0, 2]);
  assert.deepEqual(r.items.map((it) => typeof it.exportSteps.reactivateMs), ['undefined', 'undefined', 'number'], 'reactivate on the last item only');

  // Error path: the export fails on item 2. Same code and index as before, and the temp doc is closed.
  const h2 = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  let calls = 0;
  const realExport = h2.VB.exportPng;
  h2.VB.exportPng = (d, f, fit) => (++calls === 2 ? 'PNG missing' : realExport(d, f, fit));
  const bad = JSON.parse(h2.VB.prepareBatch(1700));
  assert.deepEqual([bad.ok, bad.error, bad.failedIndex], [false, 'exportFailed', 1]);
  assert.deepEqual([h2.stats.adds, h2.stats.closes, h2.app.documents.length, h2.app.activeDocument === h2.doc], [1, 1, 1, true]);
  assert.equal(h2.stats.userActivations, 1);

  // A copy that will not go away: the next item gets a fresh temp document, never a dirty one.
  const h3 = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  h3.stats.keepCopies = true;
  const dirty = JSON.parse(h3.VB.prepareBatch(1700));
  assert.equal(dirty.ok, true);
  assert.deepEqual(h3.stats.itemsBeforeDuplicate, [0, 0]);
  assert.deepEqual([h3.stats.adds, h3.stats.closes, h3.app.documents.length], [2, 2, 1], 'a temp document that is not empty is still closed at once');
  console.log('ok one temp document per batch: emptied before each item; closed later on success, at once on error or when not empty');
}

{
  // The real core.jsx exportPng counts exportFile calls: 1 normally, 2 after the focus retry.
  const src = fs.readFileSync(path.join(root, 'host/core.jsx'), 'utf8');
  const fn = src.slice(src.indexOf('VB.exportPng = function'), src.indexOf('/* List recent SVG files'));
  for (const [failFirst, writes] of [[false, 1], [true, 2]]) {
    let calls = 0;
    const file = { exists: false, length: 0, remove() {} };
    const doc = { exportFile() { calls++; if (!(failFirst && calls === 1)) { file.exists = true; file.length = 100; } } };
    const VB = { PNG_MAX_SCALE: 776, MAX_INPUT_BYTES: 1e9, log() {}, fitPixels() {} };
    const ctx = { VB, app: { activeDocument: doc }, ExportOptionsPNG24: function () {}, ExportType: { PNG24: 1 }, Math, $: { sleep() {} } };
    vm.runInNewContext(fn, ctx);
    const fit = { scale: 100, resolution: 72 };
    assert.equal(VB.exportPng(doc, file, fit), '');
    assert.equal(fit.writes, writes);
  }
  console.log('ok exportPng reports how many exportFile calls a PNG took');
}

{
  // Run tokens are seeded from the clock, so a reopened panel never reuses a status file name.
  const seed = fs.readFileSync(path.join(root, 'modern-ui/src/context/core-context.tsx'), 'utf8');
  assert.match(seed, /runToken: Date\.now\(\),/);
  const paths = [];
  for (const runToken of [Date.now(), Date.now() + 1]) {
    const p = panel(host([item(1, 20, 10, 10)]), { runToken });
    run(p);
    paths.push(JSON.parse(p.launches[0].slice(p.launches[0].lastIndexOf(', ') + 2, -1)));
  }
  assert.notEqual(paths[0], paths[1]);
  for (const sp of paths) {
    assert.match(sp, /^C:\/test\/agent-status-\d{13,}-0\.json$/);
    assert(sp.indexOf('agent-status') >= 0 && /\.json$/i.test(sp), 'host _isSafeStatusPath');
    assert(/agent-status.*\.json$/i.test(sp.split('/').pop()), 'host agentStopAll');
    assert(/^agent-status.*\.json$/.test(sp.split('/').pop()), 'updater status-file filter');
  }
  console.log('ok run tokens from the clock give unique status files that still match the host and updater filters');
}

for (const mode of ['agentError', 'placeError', 'launchError']) {
  const h = host([item(1, 20, 10, 10)]);
  const p = panel(h);
  p.setMode(mode);
  run(p);
  assert.equal(summary(p).success, false);
  assert.equal(summary(p).type, 'batchFailed');
  assert.equal(p.live.status, 'statusBatchPartial');
  assert.equal(p.reports.length, 1);
  assert.equal(p.reports[0].stage, mode === 'placeError' ? 'placement' : 'agent');
  p.setMode('ok');
  run(p);
  assert.equal(summary(p).success, true);
  console.log('ok failure recovery: ' + mode);
}

{
  const h = host([item(1, 20, 10, 10)]);
  const p = panel(h);
  h.VB.prepareBatch = () => JSON.stringify({ ok: true, count: 1, docName: 'art.ai', items: [{ index: 0 }], pngPaths: ['C:/test/in.png'] });
  run(p);
  assert.equal(summary(p).type, 'batchFailed');
  assert.equal(summary(p).success, false);
  assert.equal(p.live.status, 'statusBatchPartial');
  assert.equal(p.placements.length, 0);
  assert.deepEqual(p.reports, [{ stage: 'bounds', code: 'empty_bounds' }]);
  console.log('ok missing bounds skipped, never successful');
}

for (const warm of [false, true]) {
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const p = panel(h, { warm, daemonFallback: warm, deferLaunch: true });
  p.hook.vectorize(); flush();
  assert.equal(p.pendingLaunch.length, 1, 'one fallback launch in flight, next queued');
  p.live.batch.cancelled = true;
  p.live.runToken++;
  p.live.batch = null;
  p.live.busy = false;
  p.live.waiting = false;
  p.pendingLaunch.shift()(); flush(); // stale completion releases queued task
  p.hook.vectorize(); flush();
  assert.equal(p.pendingLaunch.length, 1, 'new run can launch after cancelled queue');
  p.pendingLaunch.shift()(); flush();
  assert.equal(p.pendingLaunch.length, 1);
  p.pendingLaunch.shift()(); flush();
  assert.equal(summary(p).success, true);
  console.log('ok cancellation releases fallback launch slot: warm=' + warm);
}

{
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const p = panel(h, { warm: true });
  run(p);
  assert.equal(p.launches.length, 0, 'healthy daemon submits both items directly');
  assert.equal(p.placements.length, 2);
  assert.equal(summary(p).success, true);
  console.log('ok warm daemon accepted multiple jobs');
}

{
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  const prepare = h.VB.prepareBatch;
  h.VB.prepareBatch = (size) => {
    const r = JSON.parse(prepare(size));
    delete r.items[0].union;
    return JSON.stringify(r);
  };
  const p = panel(h);
  run(p);
  assert.equal(p.placements.length, 1);
  assert.equal(summary(p).type, 'batchFailed');
  assert.equal(summary(p).success, false);
  assert.equal(p.events[0].data.skipped, 1);
  console.log('ok partial placement reports skipped item as issue');
}

{
  const VB = { fromJSON: JSON.parse, toJSON: JSON.stringify, log() {}, isDocEditable: () => true };
  const ctx = { $: { global: { VB } }, app: { documents: [{}], activeDocument: { name: 'other.ai', fullName: 'C:/other.ai' } }, decodeURIComponent, String, parseInt, isFinite };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'host/place.jsx'), 'utf8'), ctx);
  const payload = { svgPath: 'C:/test/out.svg', union: item(1, 20, 10, 10).box, docFullName: 'C:/art.ai', batchIndex: 0, batchJobId: 'one' };
  assert.equal(JSON.parse(VB.placeSVG(encodeURIComponent(JSON.stringify(payload)))).error, 'docChanged');
  console.log('ok real host place rejects changed source document before touching SVG');
}

{
  const hostSource = fs.readFileSync(path.join(root, 'modern-ui/src/hooks/use-host.ts'), 'utf8');
  const order = [...hostSource.matchAll(/ext \+ "\/host\/(import|place)\.jsx"/g)].map(m => m[1] + '.jsx');
  assert.equal(order.length, 2, 'expected both compatibility and active placement scripts');
  const reads = [];
  function FileStub() {
    this.exists = true;
    this.open = () => true;
    this.close = () => true;
    this.read = n => { reads.push(n); return '<svg xmlns="http://www.w3.org/2000/svg"/>'; };
  }
  const doc = { name: 'art.ai', fullName: 'C:/art.ai', layers: [] };
  const VB = { fromJSON: JSON.parse, toJSON: JSON.stringify, log() {}, isDocEditable: () => true };
  const ctx = { $: { global: { VB }, sleep() {} }, app: { documents: [doc], activeDocument: doc }, File: FileStub, decodeURIComponent, String, Number, parseInt, isFinite, Error };
  for (const name of order) vm.runInNewContext(fs.readFileSync(path.join(root, 'host', name), 'utf8'), ctx);
  const payload = { svgPath: 'C:/test/out.svg', union: { left: 1, top: 20, width: 10, height: 10 }, docFullName: doc.fullName };
  VB.placeSVG(encodeURIComponent(JSON.stringify(payload)));
  assert.deepEqual(reads, [256], 'active placement must inspect only the SVG header');
  console.log('ok actual host load order keeps bounded SVG preflight');
}
// Download capture through a fake CDP session: real runJob, no browser or network.
(async () => {
  const os = require('node:os');
  const { EventEmitter } = require('node:events');
  const { runJob, downloadHandler, DOWNLOAD_PATTERN, PROGRESS_PROBE, RESULT_PROBE, LINK_ENABLED_PROBE, BUSY_PROBE, BUSY_MESSAGE, stalledRead, SITE_STALL_MS, PARK_MAX_MS } = require(path.join(root, 'agent/vectorizer/job.js'));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-download-'));
  // A PNG header (signature + IHDR) is all the agent reads before upload.
  const pngHeader = (w, h) => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
    b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
    return b;
  };
  const writePng = (name, bytes) => { const f = path.join(temp, name); fs.writeFileSync(f, bytes); return f; };
  const png = writePng('in.png', pngHeader(1700, 1236)); // a typical batch PNG, 2.1 MP
  const bigPng = writePng('big.png', pngHeader(2000, 2000)); // 4 MP, above the site's limit
  const badPng = writePng('bad.png', 'not a png');
  const DOWNLOAD = 'https://vectorizer.ai/images/abc123/download?format=svg';
  const paused = (code, headers, extra) => Object.assign({ requestId: 'r1', resourceType: 'Document', request: { url: DOWNLOAD }, responseStatusCode: code, responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })) }, extra);

  /* A fake vectorizer.ai DOM with the real ids (REA markup): `#App-Progress-Upload-Bar` /
     `#App-Progress-Process-Bar` (div.progress-bar with an inline width %, inside div.progress) and
     `.App-downloadLink` (href "#" until a result exists). The real probes run against it. */
  function fakeDom(state) {
    const bar = (pct) => pct === null ? null : { style: { width: (pct * 100) + '%' }, getBoundingClientRect: () => ({ width: 2 * pct * 100 }), parentElement: { getBoundingClientRect: () => ({ width: 200 }) } };
    return {
      getElementById: (id) => id === 'App-Progress-Upload-Bar' ? bar(state.upload) : id === 'App-Progress-Process-Bar' ? bar(state.process) : null,
      querySelector: (sel) => sel === '.App-downloadLink' ? { getAttribute: (n) => n === 'href' ? state.href : null } : sel === '#FileInput-Field' ? (state.form ? {} : null) : null,
    };
  }
  function withDom(state, pathname, fn) {
    const saved = [global.document, global.location];
    global.document = fakeDom(state); global.location = { pathname };
    try { return fn(); } finally { [global.document, global.location] = saved; }
  }

  // host: where the site redirects this profile (a pt profile lands on pt.vectorizer.ai).
  function fakeRun(ev, body, host = 'https://vectorizer.ai', opts = {}) {
    const client = new EventEmitter();
    client.calls = [];
    client.send = async (method) => { client.calls.push(method); return method === 'Fetch.getResponseBody' ? body : {}; };
    client.detach = () => {};
    let url = opts.startUrl || 'about:blank';
    const gotos = [];
    // The site's page state: the home page has the form; the upload moves it on.
    const dom = { upload: 0, process: 0, href: '#', form: /^https:\/\/[^/]+\/$/.test(url) };
    const page = {
      target: () => ({ createCDPSession: async () => client }),
      on() {}, removeListener() {}, removeAllListeners() {},
      screenshot: async ({ path: shot }) => { client.calls.push('screenshot'); fs.writeFileSync(shot, 'png'); },
      goto: async (u) => { gotos.push(u); url = u.replace('https://vectorizer.ai', host); dom.form = /^https:\/\/[^/]+\/$/.test(url); }, url: () => url,
      waitForSelector: async () => {},
      /* Like the site: after opts.ackDelay the upload is in. With opts.notReadyFor (ms from start) or
         opts.stall the page first sits on /images/processing with the process bar at opts.progress
         (default the 1 % floor); then the result moves it to /images/<id>/edit with a result href. */
      $: async () => ({ uploadFile: async () => {
        if (opts.ackDelay === null) return;
        setTimeout(() => {
          client.calls.push('ack');
          dom.form = false; dom.upload = 1;
          const result = () => { url = host + '/images/abc123/edit'; dom.process = 1; dom.href = '/images/abc123'; };
          if (!opts.stall && !opts.notReadyFor) return result();
          url = host + '/images/processing'; dom.process = 0.01;
          if (!opts.stall) setTimeout(result, Math.max(0, opts.notReadyFor - (Date.now() - t0)));
        }, opts.ackDelay || 0);
      } }),
      // The login watcher only fires if the page really moved.
      waitForFunction: () => new Promise(() => {}),
      isClosed: () => !!opts.closed,
      evaluate: async (fn) => {
        const src = String(fn);
        const live = () => withDom(dom, new URL(url).pathname, fn);
        if (fn === PROGRESS_PROBE) {
          if (opts.stopAfter && Date.now() - t0 >= opts.stopAfter) fs.writeFileSync(statusPath, JSON.stringify({ state: 'cancelled', time: 1 })); // Stop pressed
          if (opts.progress && url.endsWith('/images/processing')) dom.process = opts.progress(Date.now() - t0);
          return live();
        }
        if (fn === BUSY_PROBE) return !!opts.overloaded && Date.now() - t0 >= opts.overloaded;
        if (src.includes('FileInput-Field')) return live(); // the parked-page check
        if (src.includes("'<' + tag")) return '<div class="Modal"><span>Processamento</span><div class="Bar"><div style="width:1%"></div></div></div>'; // MODAL_HTML_PROBE
        if (fn === RESULT_PROBE || fn === LINK_ENABLED_PROBE) {
          client.calls.push('probe');
          if (opts.closeDuringVectorize) {
            if (opts.cancelOnClose) fs.writeFileSync(statusPath, JSON.stringify({ state: 'cancelled', time: 1 })); // Stop, then Chrome closes
            opts.closed = true; throw new Error('Protocol error (Runtime.callFunctionOn): Target closed');
          }
          const r = live();
          if (r.ready && opts.closeAfterReady) opts.closed = true; // the page goes away right after the result
          return r;
        }
        if (src.includes('progressLightbox')) return { path: new URL(url).pathname, progressDialog: 'visible', dialogs: [] }; // SLOW_STATE_PROBE
        if (src.includes('megapixel')) { client.calls.push('acceptSizeDialog'); return !!opts.dialog; }
        if (src.includes('TASK ERROR')) return false;
        if (src.includes('applyWritesInPage')) {
          if (opts.cancelAtExport) fs.writeFileSync(statusPath, JSON.stringify({ state: 'cancelled', time: 1 })); // Stop pressed
          return { applied: [], missing: [], values: {} };
        }
        if (src.includes('links[0]')) {
          if (opts.cancelAtResult) fs.writeFileSync(statusPath, JSON.stringify({ state: 'cancelled', time: 1 })); // Stop pressed
          return '/images/abc123';
        }
        if (src.includes('btn.click()')) { setImmediate(() => client.emit('Fetch.requestPaused', ev)); return undefined; }
        return { ready: true, href: url };
      },
    };
    const statusPath = path.join(temp, 'agent-status-' + Math.random().toString(36).slice(2) + '.json');
    const outDir = path.join(temp, 'out-' + Math.random().toString(36).slice(2));
    if (opts.cancelledBefore) fs.writeFileSync(statusPath, JSON.stringify({ state: 'cancelled', time: 1 }));
    const t0 = Date.now();
    return runJob({ png: opts.png || png, out: outDir, profile: temp, statusPath, work: path.join(temp, 'none'), browser: {}, page,
      exportOptions: opts.exportOptions, debug: opts.debug, slowDiagMs: opts.slowDiagMs, stallMs: opts.stallMs, reuse: opts.reuse, parkedAt: opts.parkedAt })
      .then(result => ({ result, calls: client.calls, gotos, status: JSON.parse(fs.readFileSync(statusPath, 'utf8')), svgs: fs.readdirSync(outDir).filter((n) => n.endsWith('.svg')) }));
  }

  try {
    const login = await fakeRun(paused(303, { Location: '/pricing', 'Content-Type': 'text/html' }));
    assert.equal(login.result.state, 'loginRequired', JSON.stringify(login.result));
    assert.equal(login.status.state, 'loginRequired');
    assert(login.calls.includes('Fetch.continueRequest'), 'the original 303 must be passed on');
    assert(!login.calls.includes('Fetch.fulfillRequest'), 'a signed-out bounce must never be faked as a 200');
    console.log('ok download 303 to /pricing ends as loginRequired and is never fulfilled');

    const html = await fakeRun(paused(200, { 'Content-Type': 'text/html; charset=utf-8' }), { body: '<!doctype html><html></html>', base64Encoded: false });
    assert.equal(html.result.state, 'error');
    assert.equal(html.result.message, 'The site returned no SVG (HTTP 200, text/html; charset=utf-8).');
    assert(html.calls.includes('Fetch.continueRequest') && !html.calls.includes('Fetch.fulfillRequest'));
    const empty = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: '', base64Encoded: false });
    assert.match(empty.result.message, /no SVG \(HTTP 200, image\/svg\+xml\)/);
    console.log('ok download 200 HTML or empty body reports "no SVG" and passes the response on');

    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1z"/></svg>';
    const good = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: Buffer.from(svg).toString('base64'), base64Encoded: true });
    assert.equal(good.result.state, 'done', JSON.stringify(good.result));
    assert.equal(fs.readFileSync(good.result.svgPath, 'utf8'), svg);
    assert(good.calls.includes('Fetch.fulfillRequest'));
    console.log('ok download 200 SVG is written and the run is done');

    // T7 / fix 1: a PNG at or below the site's 3 MP limit gets no size dialog, so no wait at all.
    const quick = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false });
    assert.equal(quick.result.state, 'done', JSON.stringify(quick.result));
    assert(!quick.calls.includes('acceptSizeDialog'), 'no dialog lookups for a 2.1 MP PNG');
    assert(quick.status.timings.dialogMs < 50, 'sizecheck ' + quick.status.timings.dialogMs + ' ms');
    assert.equal(quick.status.timings.dialogSkipped, true);
    assert.equal(quick.status.oneShot, true, 'a run without Warm Chrome marks its status oneShot');
    assert.equal(quick.status.viaDaemon, false);
    for (const k of ['launchMs', 'loadMs', 'uploadMs', 'dialogMs', 'vectorizeMs', 'resultMs', 'downloadPageMs', 'exportOptionsMs', 'downloadMs']) {
      assert.equal(typeof quick.status.timings[k], 'number', 'timings.' + k);
    }
    assert.equal(quick.status.resultGoto, '/images/abc123/edit -> /images/abc123', 'paths only, no host, query or token');
    // Above 3 MP, and for a header that cannot be read, the dialog path still runs and accepts it.
    for (const [label, file] of [['4 MP PNG', bigPng], ['unreadable header', badPng]]) {
      const shown = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { dialog: true, png: file });
      assert.equal(shown.result.state, 'done', label);
      assert.deepEqual(shown.calls.filter((c) => c === 'acceptSizeDialog'), ['acceptSizeDialog'], label + ': the dialog is accepted once');
      assert.equal(shown.status.timings.dialogSkipped, undefined, label);
    }
    const { pngPixels } = require(path.join(root, 'agent/vectorizer/job.js'));
    assert.deepEqual([pngPixels(png), pngPixels(bigPng), pngPixels(badPng), pngPixels(path.join(temp, 'missing.png'))], [1700 * 1236, 4000000, 0, 0]);
    // R4b: Stop marks the status 'cancelled' mid-run: the job stops there and never overwrites it.
    const stopped = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { cancelAtResult: true });
    assert.equal(stopped.result.state, 'cancelled');
    assert.equal(stopped.status.state, 'cancelled', 'the Stop marker survives');
    assert.equal(stopped.status.time, 1, 'not rewritten');
    assert(!stopped.calls.includes('Fetch.enable'), 'no download after the Stop');
    // A Stop during the export options must not be swallowed there: no click, no orphan SVG.
    const vxFile = path.join(temp, 'export-options.json');
    fs.writeFileSync(vxFile, '{}');
    const lateStop = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { cancelAtExport: true, exportOptions: vxFile });
    assert.equal(lateStop.result.state, 'cancelled', JSON.stringify(lateStop.result));
    assert.equal(lateStop.status.time, 1, 'the Stop marker is not rewritten');
    assert.deepEqual(lateStop.svgs, [], 'no SVG written after the Stop');
    assert(!lateStop.calls.includes('Fetch.fulfillRequest'), 'the download was never captured');
    console.log('ok R4b: a job that sees cancelled stops writing and never overwrites it, even during export options');
    // Hang fix: the result is watched only after the site took the upload (URL -> /images/<id>/edit).
    const late = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { ackDelay: 400 });
    assert.equal(late.result.state, 'done');
    assert(late.calls.indexOf('ack') >= 0 && late.calls.indexOf('ack') < late.calls.indexOf('probe'), 'no result probe before the upload ack: ' + late.calls.join(','));
    assert.equal(late.status.timings.uploadAck, true);
    const noAck = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { ackDelay: 3500 });
    assert.equal(noAck.result.state, 'done', 'no ack within 3 s: the run still goes on');
    assert.equal(noAck.status.timings.uploadAck, true, 'acknowledged once the result page is reached');
    console.log('ok the vectorize wait starts after the upload ack (capped at 3 s)');

    // A closed page or browser never reports 'result': error, or quiet when Stop wrote 'cancelled'.
    const closed = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { closeDuringVectorize: true });
    assert.equal(closed.result.state, 'error');
    assert.equal(closed.status.state, 'error');
    assert.match(closed.status.message, /page closed before the result/);
    assert(!closed.calls.includes('Fetch.enable'));
    const stoppedClosed = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { closeDuringVectorize: true, cancelOnClose: true });
    assert.equal(stoppedClosed.result.state, 'cancelled');
    assert.deepEqual([stoppedClosed.status.state, stoppedClosed.status.time], ['cancelled', 1], 'the Stop marker is not overwritten');
    console.log('ok a closed page ends as error (or quiet after Stop), never as result');

    // A slow vectorize saves one screenshot and one page-state file (paths only) per job.
    const dbg = path.join(temp, 'dbg');
    const slow = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { debug: dbg, slowDiagMs: 100, notReadyFor: 900 });
    assert.equal(slow.result.state, 'done');
    assert.equal(slow.calls.filter((c) => c === 'screenshot').length, 1, 'one screenshot per job');
    const saved = fs.readdirSync(dbg).filter((n) => n.startsWith('slow-vectorize-')).sort();
    assert.deepEqual(saved.map((n) => n.split('.').pop()), ['html', 'png', 'txt'], saved.join(','));
    assert.match(fs.readFileSync(path.join(dbg, saved[0]), 'utf8'), /^<div class="Modal">/);
    const state = JSON.parse(fs.readFileSync(path.join(dbg, saved[2]), 'utf8'));
    assert.equal(state.url, '/images/processing'); assert.equal(state.progressDialog, 'visible'); assert(state.elapsedMs >= 100);
    assert.deepEqual(state.siteProgress, { path: '/images/processing', upload: 1, process: 0.01 }, 'the snapshot reads the real bars');
    // /images/processing only means the page moved: the upload counts as acknowledged at /images/<id>/edit.
    assert.equal(slow.status.timings.uploadAck, true, 'still processing after the 3 s wait, acknowledged at the result');
    console.log('ok a slow vectorize saves one screenshot, the page state and the modal structure to agent-debug');

    // Stall detection: the site's own progress stuck at 1% ends the item with a clear error.
    const stuck = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined,
      { stall: true, stallMs: 2500, slowDiagMs: 60000, debug: path.join(temp, 'dbg-stall') });
    assert.equal(stuck.result.state, 'error');
    assert.equal(stuck.status.message, 'vectorizer.ai is not processing your image (stuck at 1%). Try again later.');
    assert.equal(stuck.calls.filter((c) => c === 'screenshot').length, 1, 'the stall is captured once');
    assert(!stuck.calls.includes('Fetch.enable'));
    // Slow but moving progress, and progress that cannot be read, are never called a stall.
    const moving = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined,
      { notReadyFor: 6000, stallMs: 2500, slowDiagMs: 60000, progress: (ms) => Math.min(1, ms / 7000) });
    assert.equal(moving.result.state, 'done', JSON.stringify(moving.result));
    const unreadable = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined,
      { notReadyFor: 5000, stallMs: 2500, slowDiagMs: 60000, progress: () => null });
    assert.equal(unreadable.result.state, 'done', JSON.stringify(unreadable.result));
    assert.equal(SITE_STALL_MS, 90000, 'one named stall limit');
    console.log('ok a stalled site progress ends as a clear error; moving or unreadable progress never does');

    // "Workers overloaded" on the page ends the item at once as busy, long before the stall limit.
    const busyT0 = Date.now();
    const busy = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined,
      { stall: true, overloaded: 1500, slowDiagMs: 60000, debug: path.join(temp, 'dbg-busy') });
    assert.equal(busy.result.state, 'error');
    assert.equal(busy.status.message, BUSY_MESSAGE);
    assert(Date.now() - busyT0 < 10000, 'reported within seconds, not after the 90 s stall');
    assert(!busy.calls.includes('Fetch.enable'));
    const realProbe = (text) => { const before = global.document; global.document = { body: { innerText: text } }; try { return BUSY_PROBE(); } finally { global.document = before; } };
    assert.deepEqual([realProbe('Error: Workers overloaded, retrying'), realProbe('Processamento 1%'), realProbe('')], [true, false, false]);
    console.log('ok "workers overloaded" on the page ends the item early as busy (wording inferred, not captured)');

    // Stop during the vectorize wait (Warm Chrome stays up): the job sees 'cancelled' within ~1 s and ends quietly.
    const stopT0 = Date.now();
    const vecStop = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined,
      { stall: true, stopAfter: 1500, slowDiagMs: 60000, reuse: true });
    assert.equal(vecStop.result.state, 'cancelled', JSON.stringify(vecStop.result));
    assert.equal(vecStop.status.state, 'cancelled', 'the cancelled status is never overwritten');
    assert(Date.now() - stopT0 < 8000, 'ended within seconds, not at the stall limit');
    assert(!vecStop.calls.includes('Fetch.enable'));
    console.log('ok a Stop during the vectorize wait ends the Warm Chrome job within about a second');

    // The probes against the fake DOM with the real ids.
    const probe = (state, pathname, fn) => withDom(Object.assign({ upload: 0, process: 0, href: '#', form: false }, state), pathname, fn);
    assert.deepEqual(probe({ upload: 1, process: 0.01 }, '/images/processing', PROGRESS_PROBE), { path: '/images/processing', upload: 1, process: 0.01 });
    assert.deepEqual(probe({ upload: null, process: null }, '/', PROGRESS_PROBE), { path: '/', upload: null, process: null }, 'missing bars are unreadable, never guessed');
    const rectOnly = { getElementById: (id) => id === 'App-Progress-Process-Bar' ? { style: { width: '' }, getBoundingClientRect: () => ({ width: 50 }), parentElement: { getBoundingClientRect: () => ({ width: 200 }) } } : null };
    const domBefore = [global.document, global.location];
    global.document = rectOnly; global.location = { pathname: '/images/processing' };
    try { assert.equal(PROGRESS_PROBE().process, 0.25, 'no inline width: measured against the .progress track'); } finally { [global.document, global.location] = domBefore; }
    assert.equal(stalledRead({ path: '/images/processing', upload: 1, process: 0.01 }), true);
    for (const [label, r] of [['upload still running', { path: '/images/processing', upload: 0.6, process: 0 }], ['processing moved', { path: '/images/processing', upload: 1, process: 0.4 }],
      ['result page', { path: '/images/abc/edit', upload: 1, process: 0.01 }], ['unreadable', { path: '/images/processing', upload: null, process: null }], ['no read', null]]) {
      assert.equal(stalledRead(r), false, label);
    }
    for (const [label, state, pathname, want] of [
      ['idle href #', { href: '#' }, '/images/abc123/edit', false], ['empty href', { href: '' }, '/images/abc123/edit', false],
      ['stalled: link visible, href #', { href: '#' }, '/images/processing', false], ['result href but still processing', { href: '/images/abc123' }, '/images/processing', false],
      ['done', { href: '/images/abc123' }, '/images/abc123/edit', true], ['done, href with #fragment', { href: '/images/abc123#x' }, '/images/abc123/edit', true],
      ['done, href with a query', { href: '/images/abc123?x=1' }, '/images/abc123/edit', true], ['query with no token', { href: '/images/?x=1' }, '/images/abc123/edit', false]]) {
      assert.equal(probe(state, pathname, RESULT_PROBE).ready, want, 'RESULT_PROBE ' + label);
    }
    for (const [href, want] of [['#', false], ['', false], ['/images/abc123', true], ['/images/abc123?x=1', true]]) assert.equal(probe({ href }, '/images/abc123/edit', LINK_ENABLED_PROBE).ready, want, 'LINK_ENABLED_PROBE href ' + JSON.stringify(href));
    console.log('ok the probes read the real ids: stall = processing floor after a full upload; done needs /edit and a result href; # is never a result');

    // A Warm Chrome page parked on the home page skips the load; old, foreign or form-less pages load as before.
    const parked = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { reuse: true, parkedAt: Date.now() - 1000, startUrl: 'https://vectorizer.ai/' });
    assert.equal(parked.result.state, 'done', JSON.stringify(parked.result));
    assert(!parked.gotos.includes('https://vectorizer.ai/'), 'no home-page load: ' + parked.gotos.join(' '));
    assert.equal(parked.status.timings.parked, true);
    for (const [label, o] of [['parked too long ago', { parkedAt: Date.now() - PARK_MAX_MS - 1000, startUrl: 'https://vectorizer.ai/' }], ['never parked', { parkedAt: 0, startUrl: 'https://vectorizer.ai/' }],
      ['left on a result page', { parkedAt: Date.now(), startUrl: 'https://vectorizer.ai/images/old/edit' }], ['not a reused page', { reuse: false, parkedAt: Date.now(), startUrl: 'https://vectorizer.ai/' }]]) {
      const r = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, Object.assign({ reuse: true }, o));
      assert.equal(r.result.state, 'done', label);
      assert.equal(r.gotos[0], 'https://vectorizer.ai/', label + ': loads the home page as before');
      assert.equal(r.status.timings.parked, undefined, label);
    }
    console.log('ok a page parked < 30 min on the home page with the form skips its load; anything else loads as before');

    // A page that closes right after the result is ready never reports 'result'.
    const lateClose = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }), { body: svg, base64Encoded: false }, undefined, { closeAfterReady: true });
    assert.equal(lateClose.result.state, 'error');
    assert.match(lateClose.status.message, /page closed before the result/);
    console.log('ok a page closed just before the result step ends as error, not result');

    console.log('ok T7: a PNG within 3 MP skips the size dialog; above it or unreadable, the dialog is still accepted');

    // CDP urlPattern: * matches any run of characters, ? one character.
    const glob = (pattern, url) => new RegExp('^' + pattern.split('*').map(part => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\?/g, '.')).join('.*') + '$').test(url);
    assert(glob(DOWNLOAD_PATTERN, DOWNLOAD));
    assert(glob(DOWNLOAD_PATTERN, 'https://pt.vectorizer.ai/images/1796317353129-abc/download?format=svg'), 'locale subdomain download must match');
    for (const icon of ['https://vectorizer.ai/cf/vai/images/download-white_f8ca4e128f300e1b71d929e94aed67cb.svg', 'https://pt.vectorizer.ai/cf/vai/images/download-white_f8ca4e128f300e1b71d929e94aed67cb.svg', 'https://vectorizer.ai/static/images/download.svg', 'https://vectorizer.ai/assets/icons/download-icon.png', 'https://example.com/images/x/download']) {
      assert(!glob(DOWNLOAD_PATTERN, icon), 'icon or foreign URL matched the download pattern: ' + icon);
    }
    const settled = [];
    const calls = [];
    const handler = downloadHandler({ send: async (m) => { calls.push(m); return {}; } }, path.join(temp, 'x.svg'), r => settled.push(r));
    await handler(paused(200, { 'Content-Type': 'image/svg+xml' }, { resourceType: 'Image', request: { url: 'https://vectorizer.ai/images/icons/download.svg' } }));
    await handler(paused(302, { Location: 'https://vectorizer.ai/images/abc123/download?signed=1' }));
    // Matches the glob, but it is not vectorizer.ai: passed on untouched, never captured.
    await handler(paused(200, { 'Content-Type': 'image/svg+xml' }, { request: { url: 'https://evilvectorizer.ai/images/abc/download' } }));
    assert.deepEqual(settled, [], 'an image, a non-login redirect or a foreign host must not end the wait');
    assert.deepEqual(calls, ['Fetch.continueRequest', 'Fetch.continueRequest', 'Fetch.continueRequest']);
    console.log('ok download pattern skips the site icon and foreign hosts, and other redirects keep waiting');

    const PT = 'https://pt.vectorizer.ai/images/1796317353129-abc/download?format=svg';
    const ptGood = await fakeRun(paused(200, { 'Content-Type': 'image/svg+xml' }, { request: { url: PT } }), { body: svg, base64Encoded: false }, 'https://pt.vectorizer.ai');
    assert.equal(ptGood.result.state, 'done', JSON.stringify(ptGood.result));
    assert.equal(fs.readFileSync(ptGood.result.svgPath, 'utf8'), svg);
    assert(ptGood.gotos.includes('https://pt.vectorizer.ai/images/abc123'), 'the result page stays on the locale host: ' + ptGood.gotos.join(' '));
    const ptLogin = await fakeRun(paused(303, { Location: '/pricing' }, { request: { url: PT } }), undefined, 'https://pt.vectorizer.ai');
    assert.equal(ptLogin.result.state, 'loginRequired', JSON.stringify(ptLogin.result));
    assert(!ptLogin.calls.includes('Fetch.fulfillRequest'));
    console.log('ok pt.vectorizer.ai download is captured and its 303 to /pricing ends as loginRequired');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
