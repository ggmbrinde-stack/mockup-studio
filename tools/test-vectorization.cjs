'use strict';
// Isolated host/panel contract simulation. No Illustrator, browser, user files, or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');

const root = path.resolve(__dirname, '..');
const timers = [];
const later = (fn) => { timers.push(fn); };
function flush() {
  let count = 0;
  while (timers.length) {
    if (++count > 500) throw Error('timed out draining simulated callbacks');
    timers.shift()();
  }
}
function host(selection) {
  const pngs = new Map();
  const doc = { name: 'art.ai', fullName: 'C:/art.ai', selection, pageItems: selection };
  const app = { activeDocument: doc, documents: [doc] };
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
    it.duplicate = (temp) => { temp.pageItems.push({ box: it.box }); };
  }
  app.documents.add = () => {
    const temp = {
      pageItems: [], close() { app.documents.splice(app.documents.indexOf(temp), 1); },
      exportFile(file) { pngs.set(file.fsName, 100); },
    };
    app.documents.push(temp);
    return temp;
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'host/batch.jsx'), 'utf8'), ctx);
  return { VB, doc, app };
}

function panel(h, options = {}) {
  const history = [], events = [], placements = [], launches = [], pendingLaunch = [], reports = [];
  const live = {
    runToken: 0, busy: false, waiting: false, login: false, batch: null,
    bridgeFolder: 'C:/test', agentPaths: { run: 'run', profile: 'profile', out: 'out' },
    daemon: { port: 9999, token: 'test' },
    settings: { pngLongSide: 1700, batchWorkers: options.workers || 2, warmDaemon: !!options.warm, hideOriginal: true },
  };
  const actions = {
    live, t: (key) => key, fmtElapsed: (n) => String(n),
    log() {}, setStatus(s) { live.status = s; }, setDetail(s) { live.detail = s; },
    setState(patch) { Object.assign(live, patch); }, updateButtons() {},
    addHistory(type, name, success, detail) { history.push({ type, name, success, detail }); },
    events: { emit(name, data) { events.push({ name, data }); } },
  };
  let resultMode = 'ok';
  const evalJsx = (script, cb = () => {}) => {
    if (script.startsWith('VB.prepareBatch(')) return later(() => cb(h.VB.prepareBatch(1700)));
    if (script.startsWith('VB.agentStart(\'run\'')) {
      launches.push(script);
      if (options.deferLaunch) pendingLaunch.push(() => cb('started'));
      else later(() => cb(resultMode === 'launchError' ? 'launch error' : 'started'));
      return;
    }
    if (script.startsWith('VB.agentStatus')) return later(() => cb(JSON.stringify(resultMode === 'agentError'
      ? { state: 'error', message: 'agent failed', time: Date.now() }
      : { state: 'done', svgPath: 'C:/test/out.svg', time: Date.now() })));
    if (script.startsWith('VB.placeSVG(')) {
      const encoded = JSON.parse(script.slice('VB.placeSVG('.length, -1));
      const payload = JSON.parse(decodeURIComponent(encoded));
      placements.push(payload);
      return later(() => cb(JSON.stringify(resultMode === 'placeError' ? { ok: false, error: 'docChanged' } : { ok: true, embedded: true })));
    }
    if (script.startsWith('VB.restoreBatchNotes')) return later(() => cb(h.VB.restoreBatchNotes()));
    if (script.startsWith('VB.daemonStatus')) return later(() => cb(JSON.stringify({ state: 'ready', workers: 2, port: 9999, token: 'test' })));
    if (script.startsWith('VB.agentStart(\'daemon-start\'')) return later(() => cb('started'));
    throw Error('unexpected host call: ' + script);
  };
  class XMLHttpRequest {
    open() {} setRequestHeader() {}
    send() {
      later(() => { this.status = options.daemonFallback ? 500 : 202; this.onload(); });
    }
  }
  const compiled = stripTypeScriptTypes(fs.readFileSync(path.join(root, 'modern-ui/src/hooks/use-batch.ts'), 'utf8'))
    .replace(/^import .*;\s*$/gm, '').replace('export function useBatch()', 'function useBatch()')
    + '\nmodule.exports = { useBatch };';
  const module = { exports: {} };
  const react = { useEffect: (fn) => fn(), useMemo: (fn) => fn(), useRef: (v) => ({ current: v }), useCallback: (fn) => fn };
  vm.runInNewContext(compiled, {
    module, exports: module.exports, window: {}, XMLHttpRequest,
    setTimeout: later, clearTimeout() {}, Date, console, ...react,
    useCore: () => ({ actions }),
    useHost: () => ({ hostOk: true, evalJsx, parseResult: (s) => JSON.parse(s), friendlyError: (s) => s }),
    recordBugReport: (stage, code) => reports.push({ stage, code }),
  });
  const hook = module.exports.useBatch();
  return { hook, live, history, events, placements, launches, pendingLaunch, reports, setMode: (m) => { resultMode = m; } };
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