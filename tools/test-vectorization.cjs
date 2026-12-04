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
  let daemonStarts = 0;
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
  const compiled = stripTypeScriptTypes(fs.readFileSync(path.join(root, 'modern-ui/src/hooks/use-batch.ts'), 'utf8'))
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
  return { hook, live, history, events, placements, launches, pendingLaunch, reports, setMode: (m) => { resultMode = m; }, daemonStarts: () => daemonStarts };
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
  const h = host([item(1, 20, 10, 10), item(50, 80, 15, 15)]);
  let stale = false, posts = 0;
  const p = panel(h, {
    warm: true, Date: FakeDate,
    daemonStatus: () => stale ? { state: 'stale', codeUpdated: true, pid: 7 } : { state: 'ready', workers: 2, port: 9999, token: 'test' },
    xhr: () => { posts++; if (stale !== null) stale = true; return stale ? { status: 503, responseText: '{"state":"error","stale":true}' } : { status: 202 }; },
  });
  run(p);
  const failed = p.history.filter((v) => v.type === 'batchFailed' && v.name.startsWith('#'));
  assert.deepEqual(failed.map((v) => v.detail), ['statusWarmRestartFailed', 'statusWarmRestartFailed']);
  assert.equal(summary(p).success, false);
  assert.equal(p.launches.length, 0, 'no per-item run.js while Warm Chrome owns the profile');
  assert.equal(posts, 2, 'each item posted once; held items were not re-posted');
  assert(p.daemonStarts() >= 2 && p.daemonStarts() <= 24, 'daemon-start re-sent about every 15 s: ' + p.daemonStarts());
  // The next batch starts clean: a restarted daemon serves it.
  stale = null;
  run(p);
  assert.equal(summary(p).success, true, 'staleFailed is reset at batch start');
  console.log('ok a stale Warm Chrome that never restarts fails the batch once, without re-arming');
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
  const { runJob, downloadHandler, DOWNLOAD_PATTERN } = require(path.join(root, 'agent/vectorizer/job.js'));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-download-'));
  const png = path.join(temp, 'in.png');
  fs.writeFileSync(png, 'png');
  const DOWNLOAD = 'https://vectorizer.ai/images/abc123/download?format=svg';
  const paused = (code, headers, extra) => Object.assign({ requestId: 'r1', resourceType: 'Document', request: { url: DOWNLOAD }, responseStatusCode: code, responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })) }, extra);

  // host: where the site redirects this profile (a pt profile lands on pt.vectorizer.ai).
  function fakeRun(ev, body, host = 'https://vectorizer.ai') {
    const client = new EventEmitter();
    client.calls = [];
    client.send = async (method) => { client.calls.push(method); return method === 'Fetch.getResponseBody' ? body : {}; };
    client.detach = () => {};
    let url = 'about:blank';
    const gotos = [];
    const page = {
      target: () => ({ createCDPSession: async () => client }),
      on() {}, removeListener() {}, removeAllListeners() {}, screenshot: async () => {},
      goto: async (u) => { gotos.push(u); url = u.replace('https://vectorizer.ai', host); }, url: () => url,
      waitForSelector: async () => {}, $: async () => ({ uploadFile: async () => {} }),
      // The progress wait resolves; the login watcher only fires if the page really moved.
      waitForFunction: (fn) => String(fn).includes('App-Progress-Dialog') ? Promise.resolve() : new Promise(() => {}),
      evaluate: async (fn) => {
        const src = String(fn);
        if (src.includes('megapixel')) return true;
        if (src.includes('TASK ERROR')) return false;
        if (src.includes('links[0]')) return '/images/abc123';
        if (src.includes('btn.click()')) { setImmediate(() => client.emit('Fetch.requestPaused', ev)); return undefined; }
        return { ready: true, href: url };
      },
    };
    const statusPath = path.join(temp, 'agent-status-' + Math.random().toString(36).slice(2) + '.json');
    return runJob({ png, out: path.join(temp, 'out'), profile: temp, statusPath, work: path.join(temp, 'none'), browser: {}, page })
      .then(result => ({ result, calls: client.calls, gotos, status: JSON.parse(fs.readFileSync(statusPath, 'utf8')) }));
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
