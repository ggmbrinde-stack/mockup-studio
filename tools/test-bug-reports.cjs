'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { sendPending, endpoint, request, validateReport, MAX_ATTEMPTS, MAX_REQUEST, sendNotion, scrub, NOTION_HOST, NOTION_VERSION, DATA_SOURCE_ID, NOTION_MAX_ATTEMPTS, RETRY_GAP_MS, RATE_MS, STEPS } = require('../agent/bug-reports');
const http = require('node:http');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup-report-check-'));
function File(file) { this.fsName = file; this.name = path.basename(file); this.encoding = 'UTF-8'; this.data = ''; }
Object.defineProperties(File.prototype, { exists: { get() { return fs.existsSync(this.fsName); } }, length: { get() { return fs.existsSync(this.fsName) ? fs.statSync(this.fsName).size : 0; } } });
File.prototype.open = function (mode) { this.mode = mode; this.pos = 0; this.data = mode === 'r' ? (this.exists ? fs.readFileSync(this.fsName, 'utf8') : '') : ''; return mode !== 'r' || this.exists; };
File.prototype.seek = function (n) { this.pos = n; return true; };
File.prototype.read = function () { return this.data.slice(this.pos); };
File.prototype.write = function (data) { this.data += data; };
File.prototype.close = function () { if (this.mode === 'w') fs.writeFileSync(this.fsName, this.data); };
File.prototype.rename = function (name) { const next = path.join(path.dirname(this.fsName), name); if (fs.existsSync(next)) return false; fs.renameSync(this.fsName, next); this.fsName = next; this.name = name; return true; };
File.prototype.remove = function () { if (this.exists) fs.rmSync(this.fsName); return true; };
function Folder(folder) { this.fsName = folder; }
Object.defineProperty(Folder.prototype, 'exists', { get() { return fs.existsSync(this.fsName); } });
Folder.prototype.create = function () { fs.mkdirSync(this.fsName, { recursive: true }); return true; };
Folder.prototype.getFiles = function (filter) { return fs.readdirSync(this.fsName).map(n => new File(path.join(this.fsName, n))).filter(filter); };
const VB = { extensionPath: root, getBridgeFolderPath: () => root, ensureBridgeFolder: () => new Folder(root), agentPaths: () => ({ log: path.join(root, 'agent-log.txt') }),
  toJSON: JSON.stringify, fromJSON: JSON.parse, readTextFile: f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '' };
fs.mkdirSync(path.join(root, 'CSXS'));
fs.writeFileSync(path.join(root, 'CSXS', 'manifest.xml'), '<ExtensionManifest ExtensionBundleVersion="3.0.7"/>');
const context = vm.createContext({ VB, $: { global: { VB }, os: 'Windows 10.0' }, app: { version: '30.1.4', documents: [{ name: 'Cliente Secreto.ai' }] }, File, Folder, Date, Math, JSON, Number, String, decodeURIComponent });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../host/reports.jsx'), 'utf8'), context);
const folder = path.join(root, 'bug-reports');
const adversarial = 'C:\\Users\\private\\secret.svg cookie=ABC token=XYZ Exception: stack https://a/?key=123';
function record(overrides = {}) { return JSON.parse(VB.reportEvent(encodeURIComponent(JSON.stringify({ feature: 'vectorize', stage: 'agent', code: 'failed', warmChrome: true, workers: 2, elapsedMs: 100, message: adversarial, path: adversarial, ...overrides })))); }
function list() { return JSON.parse(VB.reportList()); }
function choice(value) { return JSON.parse(VB.reportConsent(value)); }
function approveFixture() {
  const latest = fs.readdirSync(folder).filter(n => n.startsWith('consent-')).sort().at(-1);
  const file = path.join(folder, latest);
  const choice = JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file, JSON.stringify({ ...choice, destination: 'https://reports.example.invalid', noticeVersion: 1 }));
}
function mock(status, capture) {
  return (_url, options, callback) => {
    const req = new EventEmitter();
    req.end = body => {
      capture?.(body, options);
      if (status === 'offline') { process.nextTick(() => req.emit('error', new Error(adversarial))); return; }
      if (status === 'timeout') { process.nextTick(() => req.emit('timeout')); return; }
      const res = new EventEmitter(); res.statusCode = status;
      process.nextTick(() => { callback(res); res.emit('data', Buffer.from('{}')); res.emit('end'); });
    };
    req.destroy = () => {};
    return req;
  };
}
const config = { url: 'https://reports.example.invalid/intake', allowedHosts: ['reports.example.invalid'] };
async function main() {
  try {
    assert.equal(list().reports.length, 0);
    const before = record({ stage: adversarial, code: adversarial, daemonStop: adversarial });
    assert.equal(before.ok, true);
    let raw = fs.readFileSync(path.join(folder, `report-${before.reportId}.json`), 'utf8');
    assert(!raw.includes('private') && !raw.includes('cookie') && !raw.includes('token') && !raw.includes('Exception') && !raw.includes('secret.svg'));
    assert.equal(JSON.parse(raw).code, 'failed');
    assert.equal(JSON.parse(raw).stage, 'agent');
    assert.equal(fs.readdirSync(folder).filter(n => n.endsWith('.tmp')).length, 0);
    assert.equal((await sendPending(folder, config, mock(200))).disabled, true); // off
    assert.equal(choice(true).enabled, true);
    assert.equal((await sendPending(folder, config, mock(200))).disabled, true); // choice without known destination never sends
    approveFixture(); // simulate a separate approved destination-specific consent, only in the fixture
    assert.equal((await sendPending(folder, config, mock(200))).sent, 0); // before consent
    await new Promise(resolve => setTimeout(resolve, 8));
    const after = record({ stage: 'cancellation', code: adversarial, daemonStop: 'failed' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, `report-${after.reportId}.json`))).code, 'cancelled');
    let captured = '';
    const first = await sendPending(folder, config, mock(201, (body, options) => { captured = body; assert.equal(JSON.parse(body).reportId, options.headers['Idempotency-Key']); }));
    assert.equal(first.sent, 1);
    assert(!captured.includes(adversarial));
    assert.equal((await sendPending(folder, config, mock(200))).sent, 0); // receipt dedupe
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'delivery', `${after.reportId}.json`))).delivered, true);
    choice(false);
    const revoked = record();
    assert.equal((await sendPending(folder, config, mock(200))).disabled, true);
    choice(true);
    assert.equal((await sendPending(folder, config, mock(200))).disabled, true);
    approveFixture();
    assert.equal((await sendPending(folder, config, mock(200))).sent, 0); // revoked report remains local
    await new Promise(resolve => setTimeout(resolve, 8));
    const retry = record();
    assert.equal((await sendPending(folder, config, mock('offline'))).pending > 0, true);
    assert.equal((await sendPending(folder, config, mock('timeout'))).pending > 0, true);
    assert.equal((await sendPending(folder, config, mock(403))).pending > 0, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'delivery', `${retry.reportId}.json`))).attempts, MAX_ATTEMPTS);
    assert.equal((await sendPending(folder, config, mock(200))).sent, 0); // bounded
    assert.equal(endpoint({ ...config, url: 'http://reports.example.invalid/intake' }), null);
    assert.equal(endpoint({ ...config, url: 'https://evil.example.invalid/intake' }), null);
    assert.equal(endpoint({ ...config, url: 'https://reports.example.invalid/intake?token=x' }), null);
    assert.equal(endpoint({ ...config, url: 'https://user:pass@reports.example.invalid/intake' }), null);
    assert.equal(endpoint({ ...config, url: 'https://reports.example.invalid:444/intake' }), null);
    assert.equal((await sendPending(folder, null, mock(200))).disabled, true);
    assert.equal(await request(endpoint(config), JSON.stringify({ reportId: retry.reportId }), (_url, options, cb) => {
      assert.equal(options.rejectUnauthorized, undefined); // native HTTPS certificate verification remains enabled
      const req = new EventEmitter(); req.destroy = () => {}; req.end = () => { const res = new EventEmitter(); res.statusCode = 200;
        process.nextTick(() => { cb(res); res.emit('data', Buffer.alloc(2049)); }); }; return req;
    }), false); // oversized response is rejected
    await new Promise(resolve => setTimeout(resolve, 8));
    const large = record();
    const largeFile = path.join(folder, `report-${large.reportId}.json`);
    const largeData = JSON.parse(fs.readFileSync(largeFile)); largeData.addonVersion = '1'.repeat(MAX_REQUEST);
    fs.writeFileSync(largeFile, JSON.stringify(largeData));
    let requests = 0;
    await sendPending(folder, config, mock(200, () => { requests++; }));
    assert.equal(requests, 0); // request-size limit
    await new Promise(resolve => setTimeout(resolve, 8));
    const concurrent = record();
    const concurrentFile = path.join(folder, `report-${concurrent.reportId}.json`);
    fs.writeFileSync(concurrentFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(concurrentFile)), path: adversarial, stack: adversarial, cookie: adversarial }));
    assert(!JSON.stringify(list().reports.find(r => r.reportId === concurrent.reportId)).includes('private'));
    let duplicateCalls = 0;
    const held = (_url, _options, cb) => { const req = new EventEmitter(); req.destroy = () => {};
      req.end = body => { assert(!body.includes('private') && !body.includes('cookie') && !body.includes('stack')); duplicateCalls++; setTimeout(() => { const res = new EventEmitter(); res.statusCode = 200; cb(res); res.emit('end'); }, 10); }; return req; };
    await Promise.all([sendPending(folder, config, held), sendPending(folder, config, held)]);
    assert.equal(duplicateCalls, 1); // concurrent callers share the atomic report lock
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'delivery', `${concurrent.reportId}.json`))).delivered, true);
    assert.equal(validateReport({ ...JSON.parse(raw), code: adversarial }, before.reportId), null);
    assert(MAX_REQUEST < 8192);
    for (let i = 0; i < 23; i++) record();
    assert.equal(list().reports.length, 20);
    const oldest = list().reports.at(-1).reportId;
    const oldFile = path.join(folder, `report-${oldest}.json`);
    const old = JSON.parse(fs.readFileSync(oldFile)); old.utc = new Date(Date.now() - 31 * 86400000).toISOString(); fs.writeFileSync(oldFile, JSON.stringify(old));
    assert.equal(list().reports.length, 19);
    const id = list().reports[0].reportId; assert.equal(JSON.parse(VB.reportDelete(id)).ok, true);
    assert.equal(list().reports.some(r => r.reportId === id), false);
    assert.equal(JSON.parse(VB.reportDelete('../escape')).ok, false);

    await notionChecks();
    await keyChecks();
    console.log('Bug reports: host atomic writes, retention, consent/revocation, redaction, cancellation, delivery/receipts/retries, endpoint controls passed (disposable fixture).');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

/* Brief F: the automatic Notion report, against a fake Notion server with a fake token. The real credential file
   (agent/notion-report.local.json) is never read here: every sendNotion call names a fake credential and a fake
   transport, and the host's reportSend runs in a temp extension folder without one. */
async function notionChecks() {
  fs.rmSync(folder, { recursive: true, force: true });
  const FAKE = 'ntn_FAKEtokenFORtestsONLY0123456789';
  const cred = path.join(root, 'fake-notion.json');
  const received = [];
  let reply = () => 200;
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', () => { received.push({ path: req.url, method: req.method, headers: req.headers, body }); const code = reply(); res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(code === 200 ? { object: 'page', id: 'x' } : { object: 'error', status: code })); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  let offline = false;
  // The sender always addresses api.notion.com over HTTPS; this transport checks that, then talks to the fake server.
  const transport = (options, cb) => {
    assert.equal(options.hostname, NOTION_HOST); assert.equal(options.protocol, 'https:'); assert.equal(options.port, 443);
    assert.equal(options.rejectUnauthorized, undefined, 'certificate checks stay on');
    if (offline) { const req = new EventEmitter(); req.end = () => process.nextTick(() => req.emit('error', new Error('ENOTFOUND api.notion.com'))); req.destroy = () => {}; return req; }
    return http.request({ host: '127.0.0.1', port, path: options.path, method: options.method, headers: options.headers }, cb);
  };
  let clock = Date.now();
  const opts = (o) => Object.assign({ credential: cred, requestImpl: transport, now: () => clock, userName: 'jdoe' }, o);
  const secretLog = ['Batch item 1 failed: No download started. The site layout may have changed.',
    'export C:\\Users\\jdoe\\Desktop\\Cliente Secreto\\logo final.ai -> C:/Users/jdoe/Documents/VectorizerBridge/agent-downloads/x.png',
    'goto https://pt.vectorizer.ai/images/1796660357354-cfa4281be8831e49-86a2cf86f289baf802792a7dc082f340bded6b7937a428011e3acd8a46bafa05?sig=abc',
    'cookie=SESSIONCOOKIE123; token: TOKENVALUE999 Authorization: Bearer ntn_REALLOOKINGtoken123456 api_key=KEY777 jdoe@brinde.pt \\\\server\\share\\job.ai',
    'x'.repeat(5000)];
  const failure = (o = {}) => record(Object.assign({ stage: 'agent', code: 'failed', workers: 2, warmChrome: true, elapsedMs: 4200,
    details: { message: 'No download started. The site layout may have changed. (C:\\Users\\jdoe\\a.svg)', agentState: 'downloading',
      exportSettings: 'PNG 2400 px · preset custom · draw stroke_shapes · stroke 2.5 fixed', panelLog: secretLog } }, o));
  try {
    fs.writeFileSync(path.join(root, 'agent-log.txt'), 'old line\n'.repeat(3000) + 'No download: clicks=click,click requests=0 C:\\Users\\jdoe\\AppData\\x.log\n');
    // A failure report keeps its details beside it; a cancellation does not.
    const first = failure();
    assert.equal(first.ok, true);
    const det = JSON.parse(fs.readFileSync(path.join(folder, 'details-' + first.reportId + '.json'), 'utf8'));
    assert.equal(det.agentState, 'downloading');
    assert(det.agentLog.length <= 8000 && det.agentLog.endsWith('x.log\n'), 'the end of agent-log.txt');
    assert(det.scrubNames.includes('Cliente Secreto.ai') && det.scrubNames.includes('Cliente Secreto'));
    assert(!fs.readFileSync(path.join(folder, 'report-' + first.reportId + '.json'), 'utf8').includes('jdoe'), 'the report itself stays allowlisted');
    const cancel = record({ stage: 'cancellation', code: 'cancelled', details: { message: 'x' } });
    assert(!fs.existsSync(path.join(folder, 'details-' + cancel.reportId + '.json')));
    assert.equal(list().enabled, true, 'sending is on by default');
    assert.equal(list().reports.find(r => r.reportId === first.reportId).delivery, 'pending');
    assert.equal(list().reports.find(r => r.reportId === cancel.reportId).delivery, 'local');
    assert.equal(JSON.parse(VB.reportSend()).skipped, 'noCredential', 'no credential file: nothing starts, no error');

    // No credential (missing, empty or malformed): nothing is sent and nothing fails.
    for (const content of [null, '', '{}', '{"token":""}', '{"token":"has spaces in it and more"}', 'not json']) {
      if (content === null) fs.rmSync(cred, { force: true }); else fs.writeFileSync(cred, content);
      const r = await sendNotion(folder, opts());
      assert.equal(r.disabled, true, String(content));
    }
    assert.equal(received.length, 0);
    fs.writeFileSync(cred, JSON.stringify({ token: FAKE }));

    // The switch off: nothing is sent.
    assert.equal(choice(false).enabled, false);
    assert.equal((await sendNotion(folder, opts())).disabled, true);
    assert.equal(received.length, 0);
    assert.equal(JSON.parse(VB.reportSend()).skipped, 'off');
    assert.equal(choice(true).enabled, true);

    // On: one row per report, exact properties, data source parent, chunked and scrubbed logs.
    const r1 = await sendNotion(folder, opts());
    assert.deepEqual([r1.sent, r1.pending], [1, 0], JSON.stringify(r1));
    assert.equal(received.length, 1, 'the cancellation is never sent');
    const req = received[0];
    assert.equal(req.path, '/v1/pages'); assert.equal(req.method, 'POST');
    assert.equal(req.headers['notion-version'], NOTION_VERSION); assert.equal(NOTION_VERSION, '2025-09-03');
    assert.equal(req.headers.authorization, 'Bearer ' + FAKE);
    const page = JSON.parse(req.body);
    assert.deepEqual(page.parent, { type: 'data_source_id', data_source_id: DATA_SOURCE_ID });
    assert.equal(DATA_SOURCE_ID, '42fb6705-ae1f-8105-855a-000b149a87b2');
    assert.deepEqual(Object.keys(page.properties).sort(), ['Build', 'Date', 'Error', 'Export settings', 'Install ID', 'Report', 'Status', 'Step', 'Version', 'Warm Chrome', 'Workers'].sort(), 'Linked task stays empty');
    const P = page.properties;
    assert.equal(P.Report.title[0].text.content, 'Download: no_download (v3.0.7)');
    assert.match(P.Date.date.start, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(P.Version.rich_text[0].text.content, '3.0.7');
    assert.equal(P.Build.rich_text[0].text.content, 'release');
    assert.match(P['Install ID'].rich_text[0].text.content, /^ms-[0-9a-f]{16}$/);
    assert.deepEqual(P.Step, { select: { name: 'Download' } });
    assert.deepEqual(P.Status, { select: { name: 'New' } });
    assert.deepEqual(STEPS, ['Export', 'Upload', 'Vectorize', 'Download', 'Place', 'Daemon', 'Sign-in', 'Other']);
    assert.deepEqual(P.Workers, { number: 2 }); assert.deepEqual(P['Warm Chrome'], { checkbox: true });
    assert.match(P.Error.rich_text[0].text.content, /^No download started\. .*\(<path>\)$/);
    assert.equal(P['Export settings'].rich_text[0].text.content, 'PNG 2400 px · preset custom · draw stroke_shapes · stroke 2.5 fixed');
    const blocks = page.children;
    assert(blocks.length <= 100);
    const codes = blocks.filter(b => b.type === 'code');
    assert(codes.length >= 4, 'the long panel log is split into several code blocks');
    for (const b of blocks) for (const t of (b[b.type].rich_text || [])) assert(t.text.content.length <= 2000);
    assert(codes.every(b => b.code.language === 'plain text'));
    assert(req.body.includes('No download: clicks=click,click'), 'the agent log tail is in');
    for (const leak of ['jdoe', 'Cliente Secreto', 'logo final', 'SESSIONCOOKIE123', 'TOKENVALUE999', 'REALLOOKING', 'KEY777', 'brinde.pt', 'sig=abc', 'cfa4281be8831e49',
      'C:\\\\Users', 'C:/Users', 'server\\\\share', FAKE]) {
      assert(!req.body.includes(leak), 'leaked into the request: ' + leak);
    }
    // No duplicate: the receipt keeps it from going twice.
    assert.equal((await sendNotion(folder, opts())).sent, 0);
    assert.equal(received.length, 1);
    assert.equal(list().reports.find(r => r.reportId === first.reportId).delivery, 'sent');
    const id1 = P['Install ID'].rich_text[0].text.content;

    // Rate limit: the same error code + version again within the hour stays local; after the hour it goes.
    const again = failure();
    assert.equal((await sendNotion(folder, opts())).limited, 1);
    assert.equal(received.length, 1);
    assert.equal(list().reports.find(r => r.reportId === again.reportId).delivery, 'local');
    failure({ details: { message: 'vectorizer.ai is not processing your image (stuck at 1%). Try again later.', panelLog: [] } });
    assert.equal((await sendNotion(folder, opts())).sent, 1, 'another error code is not limited');
    assert.equal(JSON.parse(received[1].body).properties.Report.title[0].text.content, 'Vectorize: site_stalled (v3.0.7)');
    assert.equal(JSON.parse(received[1].body).properties['Install ID'].rich_text[0].text.content, id1, 'one install ID per install');
    clock += RATE_MS + 1000;
    failure();
    assert.equal((await sendNotion(folder, opts())).sent, 1, 'after the hour the same code goes again');

    // Offline: kept, retried later (not at once), at most NOTION_MAX_ATTEMPTS times.
    const off = failure({ stage: 'placement', code: 'doc_changed', details: { message: 'docChanged', panelLog: [] } });
    offline = true;
    const before = received.length;
    assert.equal((await sendNotion(folder, opts())).pending, 1);
    assert.equal((await sendNotion(folder, opts())).pending, 1, 'too soon: not retried yet');
    const receipt = () => JSON.parse(fs.readFileSync(path.join(folder, 'delivery', off.reportId + '.json'), 'utf8'));
    assert.equal(receipt().attempts, 1);
    clock += RETRY_GAP_MS + 1000;
    await sendNotion(folder, opts());
    assert.equal(receipt().attempts, 2);
    offline = false;
    clock += 2 * RETRY_GAP_MS + 1000;
    assert.equal((await sendNotion(folder, opts())).sent, 1, 'back online: sent');
    assert.equal(received.length, before + 1);
    assert.equal(JSON.parse(received.at(-1).body).properties.Step.select.name, 'Place');
    const bounded = failure({ stage: 'export', code: 'failed', details: { message: 'exportFailed', panelLog: [] } });
    offline = true;
    for (let i = 0; i < NOTION_MAX_ATTEMPTS + 3; i++) { clock += RETRY_GAP_MS * (i + 2); await sendNotion(folder, opts()); }
    assert.equal(JSON.parse(fs.readFileSync(path.join(folder, 'delivery', bounded.reportId + '.json'), 'utf8')).attempts, NOTION_MAX_ATTEMPTS);
    assert.equal(list().reports.find(r => r.reportId === bounded.reportId).delivery, 'local');
    offline = false;

    // Notion refuses the row (400): not retried. The key refused (401): stop, others keep their attempts.
    reply = () => 400;
    const bad = failure({ stage: 'daemon_start', code: 'failed', details: { message: 'warm start failed', panelLog: [] } });
    clock += RATE_MS;
    assert.equal((await sendNotion(folder, opts())).failed, 1);
    clock += RATE_MS;
    const n400 = received.length;
    await sendNotion(folder, opts());
    assert.equal(received.length, n400, 'a refused row is not sent again');
    reply = () => 401;
    const k1 = failure({ stage: 'launch', code: 'timeout', details: { message: 'launch timeout', panelLog: [] } });
    const k2 = failure({ stage: 'launch', code: 'no_status', details: { message: 'no status', panelLog: [] } });
    const r401 = await sendNotion(folder, opts());
    assert.equal(r401.pending, 1, 'stopped after the refused key');
    assert(!fs.existsSync(path.join(folder, 'delivery', [k1.reportId, k2.reportId].sort()[1] + '.json')), 'the next report was not tried');
    reply = () => 200;

    // Two senders at once: one run, no duplicate row.
    clock += 10 * RETRY_GAP_MS;
    const n2 = received.length;
    await Promise.all([sendNotion(folder, opts()), sendNotion(folder, opts())]);
    assert.equal(received.length, n2 + 2, 'each pending report exactly once');

    // A report from before automatic sending (no details) stays local.
    const legacy = record({ stage: 'agent', code: 'no_svg' });
    fs.rmSync(path.join(folder, 'details-' + legacy.reportId + '.json'), { force: true });
    clock += RATE_MS;
    const n3 = received.length;
    await sendNotion(folder, opts());
    assert.equal(received.length, n3);

    // The scrubber on its own: what it keeps and what it removes.
    assert.equal(scrub('vectorizer.ai stopped processing images', []), 'vectorizer.ai stopped processing images');
    assert.equal(scrub('see https://pt.vectorizer.ai/images/abc123/download?x=1', []), 'see https://pt.vectorizer.ai/images/<id>/download?<query>');
    assert.equal(scrub('C:\\Program Files\\Adobe\\x.dll failed', []), '<path> failed');
    assert.equal(scrub('switch back to Mockup 12 now', ['Mockup 12']), 'switch back to <name> now');
    // The CLI only accepts the bug-reports folder itself (it exits before reading anything else).
    const cli = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '../agent/bug-reports.js'), '--send', '--folder', root]);
    assert.equal(cli.status, 2);
    console.log('Bug reports to Notion: properties/parent/chunks, scrubbing, switch, missing credential, rate limit, offline retry, no duplicate, cancellation (fake server, fake token).');
  } finally { await new Promise(r => server.close(r)); }
}
/* Brief G: the shipped encrypted key and the panel's unlock. Everything uses a fake token, a test password and
   temp files: the real agent/notion-report.local.json is never read or written (every run names --in/--out/--enc). */
async function keyChecks() {
  const { spawnSync } = require('node:child_process');
  const reports = require('../agent/bug-reports');
  const { encryptToken, decryptToken, unlock, readToken, KDF, PASSWORD_MIN } = reports;
  const FAKE = 'ntn_FAKEtokenFORtestsONLY0123456789';
  const PW = 'test only purple lantern meadow 42';
  const FAST = { N: 1 << 14, r: 8, p: 1 };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup-key-check-'));
  const agentJs = path.join(__dirname, '../agent/bug-reports.js');
  const plainIn = path.join(dir, 'plain.local.json'), encOut = path.join(dir, 'key.enc.json'), unlocked = path.join(dir, 'unlocked.local.json');
  const runs = [];
  const run = (file, args, input) => { const argv = [file, ...args]; runs.push(argv); return spawnSync(process.execPath, argv, { input, encoding: 'utf8', timeout: 60000 }); };
  const { PassThrough } = require('node:stream');
  /* A fake console for --setup and --unlock: each line is typed after the previous prompt (a line may be a function of
     what the screen shows so far). tty false: neither stdin nor the screen is a console. */
  const consoleRun = async (fn, argv, lines, { tty = true } = {}) => {
    const input = new PassThrough();
    if (tty) { input.isTTY = true; input.setRawMode = () => input; }
    const screen = () => { const o = { isTTY: tty, text: '', write(x) { o.text += x; return true; } }; return o; };
    const output = screen(), errors = screen();
    const done = fn({ argv, input, output, errors, delayMs: 0 });
    for (const line of lines) { await new Promise(ok => setTimeout(ok, 15)); input.write((typeof line === 'function' ? line(output.text) : line) + '\n'); }
    await new Promise(ok => setTimeout(ok, 15)); input.end();
    return { code: await done, output: output.text, errors: errors.text };
  };
  const allFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? allFiles(path.join(d, e.name)) : [path.join(d, e.name)]);
  try {
    assert(KDF.N >= 1 << 17 && KDF.r >= 8 && KDF.p >= 1, 'strong scrypt params for the shipped file');
    assert(PASSWORD_MIN >= 20);

    // Round trip in-process; a wrong password and every kind of change fail.
    const enc = encryptToken(FAKE, PW, FAST);
    assert.deepEqual(decryptToken(enc, PW), { ok: true, token: FAKE });
    assert.deepEqual(decryptToken(enc, PW + 'x'), { ok: false, error: 'wrong' });
    const flip = (field) => { const b = Buffer.from(enc[field], 'base64'); b[0] ^= 1; return { ...enc, [field]: b.toString('base64') }; };
    for (const f of ['ct', 'tag', 'iv', 'salt']) assert.deepEqual(decryptToken(flip(f), PW), { ok: false, error: 'wrong' }, 'changed ' + f);
    assert.deepEqual(decryptToken({ ...enc, r: 9 }, PW), { ok: false, error: 'wrong' }, 'changed params fail the GCM check');
    for (const bad of [null, {}, { ...enc, v: 2 }, { ...enc, kdf: 'pbkdf2' }, { ...enc, N: 1 << 30 }, { ...enc, N: 3000 }, { ...enc, p: 99 }, { ...enc, ct: 'not base64!' }, { ...enc, tag: '' }])
      assert.deepEqual(decryptToken(bad, PW), { ok: false, error: 'badFile' });
    assert.throws(() => encryptToken('short', PW, FAST));

    // --setup (the installer menu's admin option) runs on a console only; here a fake console types the lines.
    // The key is pasted hidden; --choose takes a typed password. No plain key file is ever written.
    const credStat = () => { try { return fs.statSync(reports.CREDENTIAL_FILE).mtimeMs; } catch { return null; } };
    const credBefore = credStat();
    const shipped = fs.existsSync(reports.ENC_FILE) ? fs.readFileSync(reports.ENC_FILE, 'utf8') : null;
    fs.writeFileSync(plainIn, JSON.stringify({ token: FAKE }));
    let c = await consoleRun(reports.setup, ['--setup', '--out', encOut, '--fast', '--choose'], ['', '   ' + FAKE + '  \t', PW, PW]);
    assert.equal(c.code, 0, c.errors);
    const encText = fs.readFileSync(encOut, 'utf8'), encJson = JSON.parse(encText);
    assert.deepEqual(Object.keys(encJson).sort(), ['N', 'ct', 'iv', 'kdf', 'p', 'r', 'salt', 'tag', 'v']);
    for (const secret of [FAKE, FAKE.slice(4, 20), '"token"', PW]) assert(!encText.includes(secret), 'no plaintext in the .enc.json');
    assert(!(c.output + c.errors).includes(FAKE) && !(c.output + c.errors).includes(PW), 'setup prints neither');
    assert(/nothing is shown/.test(c.output) && /No plain key file was written/.test(c.output));
    assert.deepEqual(decryptToken(encJson, PW), { ok: true, token: FAKE }, 'a pasted key with a blank line and spaces around it');
    const other = path.join(dir, 'other.enc.json');
    const refused = async (argv, lines, why, opts) => {
      const res = await consoleRun(reports.setup, ['--setup', ...argv], lines, opts);
      assert.equal(res.code, 1, why + ': ' + res.errors); assert(!fs.existsSync(other), why + ': nothing written');
      assert(!(res.output + res.errors).includes(FAKE) && !(res.output + res.errors).includes(PW), why + ': nothing secret printed');
      assert(/Nothing was written/.test(res.errors), why);
      return res;
    };
    const ch = ['--out', other, '--fast', '--choose'];
    await refused(ch, [FAKE, PW, PW + 'x'], 'two different passwords');
    await refused(ch, [FAKE, 'short words only', 'short words only'], 'a short password');
    c = await refused(ch, [FAKE, 'mockupstudio2026team', 'mockupstudio2026team'], 'a project-word password');
    assert(/common or project word/.test(c.errors) && !(c.output + c.errors).includes('mockupstudio2026team'));
    for (const bad of ['not-a-notion-key-1234567890abcdef', 'ntn_short', 'ntn_has spaces inside the key 1234567', 'ntn_' + 'x'.repeat(300), 'secret_abc"def123456789012345'])
      c = await refused(ch, [bad, PW, PW], 'a bad-shape key ' + JSON.stringify(bad.slice(0, 12)));
    assert(!(c.output + c.errors).includes('secret_abc'), 'a refused key is not echoed');
    c = await refused(ch, [], 'no key (Ctrl+C or end)');
    // --from-file: what PowerShell 5.1 writes (BOM, CRLF, pretty-printed) works; a missing or odd file is refused.
    const psFile = path.join(dir, 'ps51.local.json');
    fs.writeFileSync(psFile, '\uFEFF{\r\n    "token":  "' + FAKE + '"\r\n}\r\n');
    const fromFileOut = path.join(dir, 'from-file.enc.json');
    c = await consoleRun(reports.setup, ['--setup', '--from-file', psFile, '--out', fromFileOut, '--fast', '--choose'], [PW, PW]);
    assert.equal(c.code, 0, c.errors); assert(!(c.output + c.errors).includes(FAKE));
    assert.deepEqual(decryptToken(JSON.parse(fs.readFileSync(fromFileOut, 'utf8')), PW), { ok: true, token: FAKE });
    await refused(['--from-file', path.join(dir, 'missing.json'), ...ch], [PW, PW], 'a missing file');
    const oddFile = path.join(dir, 'odd.local.json'); fs.writeFileSync(oddFile, JSON.stringify({ token: 'abcdefghijklmnopqrstuvwxyz012345' }));
    await refused(['--from-file', oddFile, ...ch], [PW, PW], 'a file whose key is not ntn_/secret_');
    // The same tolerance in the sender's read and the unlock's existing-file check.
    assert.equal(readToken(psFile), FAKE);
    assert.equal(readToken(oddFile), 'abcdefghijklmnopqrstuvwxyz012345', 'the sender itself only needs safe characters');
    assert.deepEqual(unlock('anything at all here', { enc: encOut, out: psFile }), { ok: true, state: 'active', already: true });
    // --export: the same file next to the panel and in the release folder; a bad folder stops before anything.
    const exportDir = path.join(dir, 'release'); fs.mkdirSync(exportDir);
    const besideOut = path.join(dir, 'beside.enc.json');
    c = await consoleRun(reports.setup, ['--setup', '--out', besideOut, '--export', exportDir, '--fast', '--choose'], [FAKE, PW, PW]);
    assert.equal(c.code, 0, c.errors);
    assert.equal(fs.readFileSync(path.join(exportDir, 'notion-report.enc.json'), 'utf8'), fs.readFileSync(besideOut, 'utf8'), 'the export is the same file');
    assert.equal(c.output.match(/^Wrote /gm).length, 2);
    await refused(['--export', path.join(dir, 'no-such-folder'), ...ch], [FAKE, PW, PW], 'a missing --export folder');
    await refused([...ch, '--export'], [FAKE, PW, PW], '--export without a folder');
    // An existing team key: a warning before the key prompt, and only a typed REPLACE continues.
    const existing = path.join(dir, 'existing.enc.json'); fs.copyFileSync(encOut, existing);
    const existingBytes = fs.readFileSync(existing, 'utf8');
    for (const lines of [['no'], ['replace'], ['REPLACE please'], [''], []]) {
      c = await consoleRun(reports.setup, ['--setup', '--out', existing, '--fast', '--choose'], lines);
      assert.equal(c.code, 1, JSON.stringify(lines)); assert.equal(fs.readFileSync(existing, 'utf8'), existingBytes, 'the existing key is kept');
      assert(/A team key already exists\. A new setup makes a new team password; every colleague must unlock again with it\./.test(c.output));
      assert(!/Notion integration key/.test(c.output), 'refused before the key prompt');
      assert(/Cancelled: the existing team key was kept\. Nothing was written\./.test(c.errors));
    }
    c = await consoleRun(reports.setup, ['--setup', '--out', existing, '--fast', '--choose'], ['REPLACE', FAKE, PW, PW]);
    assert.equal(c.code, 0, c.errors);
    assert(c.output.indexOf('A team key already exists') < c.output.indexOf('Notion integration key'), 'the warning comes first');
    assert(/Type REPLACE to continue: REPLACE/.test(c.output), 'the answer is shown as it is typed');
    assert.notEqual(fs.readFileSync(existing, 'utf8'), existingBytes, 'replaced');
    assert.deepEqual(decryptToken(JSON.parse(fs.readFileSync(existing, 'utf8')), PW), { ok: true, token: FAKE });
    assert(!(c.output + c.errors).includes(FAKE) && !(c.output + c.errors).includes(PW));
    // An existing --export copy counts too.
    await refused(['--out', other, '--export', exportDir, '--fast', '--choose'], ['no'], 'an existing export copy');
    // Not a console: refused before any prompt, nothing printed on stdout (also through the real CLI).
    c = await refused(['--out', other, '--fast'], [FAKE], 'setup on a pipe', { tty: false });
    assert.equal(c.output, '');
    let r = run(agentJs, ['--setup', '--out', other, '--fast'], FAKE + '\n' + PW + '\n');
    assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert(/console window/.test(r.stderr)); assert(!fs.existsSync(other));
    // --fast never writes the shipped file.
    r = run(agentJs, ['--setup', '--fast', '--choose'], FAKE + '\n' + PW + '\n' + PW + '\n');
    assert.equal(r.status, 1); assert(/needs --out/.test(r.stderr));
    assert.equal(fs.existsSync(reports.ENC_FILE) ? fs.readFileSync(reports.ENC_FILE, 'utf8') : null, shipped, 'the shipped .enc.json is untouched');
    await generatedChecks(reports, dir, FAKE, consoleRun);
    assert.equal(credStat(), credBefore, 'the real agent/notion-report.local.json was not touched');
    assert(!allFiles(dir).some(n => /\.local\.json$/.test(n) && !['plain.local.json', 'ps51.local.json', 'odd.local.json'].includes(path.basename(n))), 'setup writes no plain key file');

    // --status for the installer menu: one word, never the key.
    const status = (out, enc) => { const res = run(agentJs, ['--status', '--out', out, '--enc', enc], ''); assert.equal(res.status, 0); assert(!res.stdout.includes(FAKE)); return res.stdout; };
    assert.equal(status(path.join(dir, 'none.local.json'), path.join(dir, 'none.enc.json')), 'none\n');
    assert.equal(status(path.join(dir, 'none.local.json'), encOut), 'locked\n');
    fs.writeFileSync(path.join(dir, 'broken.local.json'), '{"token":');
    assert.equal(status(path.join(dir, 'broken.local.json'), encOut), 'locked\n', 'a broken unlocked file is not active');
    assert.equal(status(psFile, encOut), 'active\n');

    // --unlock on a console: hidden prompt, up to 3 tries, the same JSON line plus a human line; exit codes.
    const unlockedC = path.join(dir, 'console.local.json');
    const uc = (lines, extra = {}) => consoleRun(reports.unlockConsole, ['--unlock', '--enc', extra.enc || encOut, '--out', extra.out || unlockedC], lines);
    c = await uc(['wrong password number one', 'wrong password number two', 'wrong password number three']);
    assert.equal(c.code, 2); assert.deepEqual(JSON.parse(c.output), { ok: false, error: 'wrong' }); assert(!fs.existsSync(unlockedC));
    assert.equal(c.errors.match(/Team password \(hidden\)/g).length, 3, 'three tries'); assert(/Wrong password/.test(c.errors));
    c = await uc(['a wrong one to begin with', PW]);
    assert.equal(c.code, 0, c.errors); assert.deepEqual(JSON.parse(c.output), { ok: true, state: 'active' });
    assert.deepEqual(JSON.parse(fs.readFileSync(unlockedC, 'utf8')), { token: FAKE }); assert(/active on this PC/.test(c.errors));
    assert(!(c.output + c.errors).includes(PW) && !(c.output + c.errors).includes(FAKE));
    c = await uc([]);
    assert.equal(c.code, 0); assert.deepEqual(JSON.parse(c.output), { ok: true, state: 'active', already: true }); assert(!/Team password/.test(c.errors), 'no prompt when already active');
    c = await uc([PW], { enc: path.join(dir, 'none.enc.json'), out: path.join(dir, 'x.local.json') });
    assert.equal(c.code, 3); assert.deepEqual(JSON.parse(c.output), { ok: false, error: 'noFile' });
    c = await uc([], { out: path.join(dir, 'y.local.json') });
    assert.equal(c.code, 1); assert.deepEqual(JSON.parse(c.output), { ok: false, error: 'badInput' });

    // --forget: console only, y/N; removes only this PC's unlocked file, never prints the key, never touches the .enc.json.
    // Every run names --out: the real agent/notion-report.local.json is never a target.
    const encBytes = fs.readFileSync(encOut, 'utf8');
    const forgetMe = path.join(dir, 'forget.local.json');
    const plant = () => fs.writeFileSync(forgetMe, JSON.stringify({ token: FAKE }));
    const fg = (lines, opts) => consoleRun(reports.forget, ['--forget', '--out', forgetMe], lines, opts);
    plant();
    for (const lines of [['n'], [''], ['yess'], ['no'], []]) {
      c = await fg(lines);
      assert.equal(c.code, 1, JSON.stringify(lines)); assert(fs.existsSync(forgetMe), 'kept'); assert(/Cancelled\. Nothing was removed\./.test(c.errors));
    }
    c = await fg(['y'], { tty: false });
    assert.equal(c.code, 1); assert(fs.existsSync(forgetMe), 'not on a pipe'); assert.equal(c.output, '');
    r = run(agentJs, ['--forget', '--out', forgetMe], 'y\n');
    assert.equal(r.status, 1); assert(fs.existsSync(forgetMe), 'the real CLI refuses a pipe'); assert(/console window/.test(r.stderr));
    c = await fg(['Y']);
    assert.equal(c.code, 0, c.errors); assert(!fs.existsSync(forgetMe), 'removed'); assert(/Removed\. Run --unlock/.test(c.output));
    assert(/Remove it\? \(y\/N\): Y/.test(c.output), 'the answer is shown as it is typed');
    assert(!(c.output + c.errors).includes(FAKE), 'never the key');
    c = await fg([]);
    assert.equal(c.code, 0); assert(/Nothing to forget/.test(c.output));
    assert.equal(fs.readFileSync(encOut, 'utf8'), encBytes, 'never touches the .enc.json');
    // After a forget, --status is locked and --unlock asks again; "already" points to --forget.
    plant(); c = await fg(['yes']); assert.equal(c.code, 0);
    assert.equal(status(forgetMe, encOut), 'locked\n');
    c = await uc([PW], { out: forgetMe }); assert.equal(c.code, 0, c.errors); assert.equal(readToken(forgetMe), FAKE);
    c = await uc([], { out: forgetMe });
    assert.equal(c.code, 0); assert(/already active.*run --forget, then --unlock again/.test(c.errors));
    assert.equal(credStat(), credBefore, 'the real agent/notion-report.local.json is still untouched');

    // The unlock the panel starts: password on stdin only; the result is the { token } file the sender reads.
    r = run(agentJs, ['--unlock', '--enc', encOut, '--out', unlocked], 'wrong password but long enough\n');
    assert.equal(r.status, 2); assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'wrong' });
    assert(!fs.existsSync(unlocked), 'a wrong password writes nothing');
    const tampered = path.join(dir, 'tampered.enc.json');
    fs.writeFileSync(tampered, JSON.stringify(flip('ct')));
    r = run(agentJs, ['--unlock', '--enc', tampered, '--out', unlocked], PW + '\n');
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'wrong' }); assert(!fs.existsSync(unlocked));
    fs.writeFileSync(tampered, '{"v":1,"kdf":"scrypt","N":1073741824}');
    r = run(agentJs, ['--unlock', '--enc', tampered, '--out', unlocked], PW + '\n');
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'badFile' }); assert.equal(r.status, 4);
    r = run(agentJs, ['--unlock', '--enc', path.join(dir, 'none.enc.json'), '--out', unlocked], PW + '\n');
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'noFile' }); assert.equal(r.status, 3);
    r = run(agentJs, ['--unlock', '--enc', encOut, '--out', unlocked], '');
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'badInput' }); assert.equal(r.status, 1);
    r = run(agentJs, ['--unlock', '--enc', encOut, '--out', unlocked], PW + '\r\n');
    assert.equal(r.status, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), { ok: true, state: 'active' });
    assert.deepEqual(JSON.parse(fs.readFileSync(unlocked, 'utf8')), { token: FAKE }, 'the exact shape the sender reads');
    assert.equal(readToken(unlocked), FAKE);
    // An existing credential is kept as it is (no second decrypt, no overwrite).
    const before = fs.readFileSync(unlocked, 'utf8');
    assert.deepEqual(unlock('anything at all here', { enc: encOut, out: unlocked }), { ok: true, state: 'active', already: true });
    assert.equal(fs.readFileSync(unlocked, 'utf8'), before);

    // The password never in argv, output or any file.
    for (const argv of runs) assert(!argv.some(a => String(a).includes(PW)), 'never on a command line');
    for (const f of allFiles(dir)) assert(!fs.readFileSync(f, 'utf8').includes(PW), 'never in a file: ' + path.basename(f));
    assert(!fs.readFileSync(agentJs, 'utf8').match(/console\.(log|error)\([^)]*password/i), 'the agent never logs the password');

    // sendNotion accepts the unlocked file (fake server).
    const got = [];
    const server = http.createServer((req, res) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { got.push(req.headers.authorization); res.writeHead(200); res.end('{"object":"page"}'); }); });
    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    try {
      const port = server.address().port;
      const transport = (o, cb) => http.request({ host: '127.0.0.1', port, path: o.path, method: o.method, headers: o.headers }, cb);
      record({ stage: 'agent', code: 'timeout', details: { message: 'timed out', agentState: 'vectorizing', panelLog: ['x'] } });
      const sent = await sendNotion(folder, { credential: unlocked, requestImpl: transport, now: () => Date.now() + 1000 * RATE_MS, userName: 'jdoe' });
      assert(sent.sent >= 1 && got.length >= 1 && got.every(a => a === 'Bearer ' + FAKE), JSON.stringify(sent));
    } finally { await new Promise(ok => server.close(ok)); }

    // The host's key state: existence checks only, in the temp extension folder.
    VB.getNodeExe = () => process.execPath;
    const agentDir = path.join(root, 'agent'); fs.mkdirSync(agentDir, { recursive: true });
    assert.deepEqual(JSON.parse(VB.reportKeyState()), { ok: true, state: 'none' });
    fs.copyFileSync(encOut, path.join(agentDir, 'notion-report.enc.json'));
    fs.writeFileSync(path.join(agentDir, 'bug-reports.js'), '// stand-in');
    const locked = JSON.parse(VB.reportKeyState());
    assert.equal(locked.state, 'locked'); assert.equal(locked.node, process.execPath); assert.equal(path.resolve(locked.script), path.join(agentDir, 'bug-reports.js'));
    VB.getNodeExe = () => 'node';
    assert.equal(JSON.parse(VB.reportKeyState()).node, '', 'no bare "node": CEP needs a full path');
    // An unusable unlocked file (empty, broken, a bad token) still reads "locked", and the value is never returned.
    const localFile = path.join(agentDir, 'notion-report.local.json');
    choice(true);
    for (const bad of ['', '{}', 'not json at all, but long enough', '{"token":"short"}', '{"token":"has spaces in it which is bad"}', '{"other":"' + FAKE + '"}']) {
      fs.writeFileSync(localFile, bad);
      const s = VB.reportKeyState();
      assert.equal(JSON.parse(s).state, 'locked', JSON.stringify(bad)); assert(!s.includes(FAKE));
      assert.equal(JSON.parse(VB.reportSend()).skipped, 'noCredential', 'nothing is sent with an unusable file');
    }
    fs.writeFileSync(localFile, '\uFEFF{\n  "token": "' + FAKE + '"\n}\n');
    const pretty = VB.reportKeyState();
    assert.deepEqual(JSON.parse(pretty), { ok: true, state: 'active' }, 'a pretty-printed valid file counts'); assert(!pretty.includes(FAKE));
    fs.copyFileSync(unlocked, path.join(agentDir, 'notion-report.local.json'));
    assert.deepEqual(JSON.parse(VB.reportKeyState()), { ok: true, state: 'active' });

    await panelUnlockChecks(FAKE, PW);
    console.log('Team key (Brief G): round trip, wrong password, changed file, no plaintext, stdin only, exact { token } file, host and panel states (fake token, temp files).');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* --setup's default: a generated password, shown once on the console (a fake one here), typed back, never printed
   elsewhere; and the strength check behind --choose. */
async function generatedChecks(reports, dir, FAKE, consoleRun) {
  const { decryptToken } = reports;
  // The list and the password's shape and entropy.
  assert.equal(reports.WORDS.length, 8100); assert.equal(new Set(reports.WORDS).size, 8100);
  assert(reports.WORDS.every(w => /^[bdfghjklmnprstvwyz][aeiou][bdfghjklmnprstvwyz][aeiou]$/.test(w)));
  assert(reports.GENERATED_BITS >= 77, 'about 77.9 bits: ' + reports.GENERATED_BITS);
  const shape = /^[a-z]{4}(-[a-z]{4}){5}$/;
  const seen = new Set();
  for (let i = 0; i < 200; i++) { const p = reports.generatePassword(); assert(shape.test(p), p); seen.add(p); }
  assert.equal(seen.size, 200, 'no repeats in 200 draws');
  const bounds = []; reports.generatePassword((n) => { bounds.push(n); return n - 1; });
  assert.deepEqual(bounds, [8100, 8100, 8100, 8100, 8100, 8100], 'crypto.randomInt over the whole list, six times');
  // The strength check behind --choose: weak, common, project, repeated and run-like passwords fail.
  for (const weak of ['mockupstudio2026team', 'brindecompanhia2026!', 'Mockup-Studio-Team-Password', 'bog notion reports key 2026',
    'aaaaaaaaaaaaaaaaaaaaaaaa', 'abcdefghijklmnopqrstuvw', 'xyzzyplugh-xyzzyplugh', 'correct horse battery staple', 'sunshine rainbow kitten',
    'summer holiday beach 99', 'qwertyuiopasdfghjklzxcv', 'Ab1!Ab1!Ab1!Ab1!Ab1!Ab'])
    assert(reports.passwordStrength(weak).reason, 'should fail: ' + weak);
  for (const strong of ['qz7#Vm2!kP9$wL4@rT8&nB', 'velvet quartz orbit mosaic falcon ember', 'Xk2v9QpL7mW4zR8tB3nH'])
    assert.equal(reports.passwordStrength(strong).reason, '', 'should pass: ' + strong);

  // The default flow: the key pasted (a leading line break, spaces), the password shown once with the note, typed back.
  const shownIn = (text) => (text.match(/\n {4}([a-z-]+)\n/) || [])[1] || '';
  const once = async (typeBack) => {
    const out = path.join(dir, 'gen-' + Math.random().toString(36).slice(2) + '.enc.json');
    const res = await consoleRun(reports.setup, ['--setup', '--out', out, '--fast'], ['', '  ' + FAKE + ' ', (screen) => typeBack(shownIn(screen))]);
    return { ...res, shown: shownIn(res.output), out };
  };
  let g = await once(p => p);
  assert.equal(g.code, 0, g.errors);
  assert(shape.test(g.shown), 'the generated password is shown: ' + JSON.stringify(g.output));
  assert(/NOT saved anywhere/.test(g.output) && /not be shown again/.test(g.output), 'the write-it-down note');
  assert.equal(g.output.split(g.shown).length, 2, 'shown exactly once');
  assert(!g.errors.includes(g.shown), 'never in the messages');
  assert(!g.output.includes(FAKE) && !g.errors.includes(FAKE), 'the key is never printed');
  assert(/nothing is shown/.test(g.output), 'the key prompt says it is hidden');
  assert.deepEqual(decryptToken(JSON.parse(fs.readFileSync(g.out, 'utf8')), g.shown), { ok: true, token: FAKE });
  assert(!fs.readFileSync(g.out, 'utf8').includes(g.shown) && !fs.readFileSync(g.out, 'utf8').includes(FAKE));
  g = await once(p => p.replace(/^.../, 'zzz'));
  assert.equal(g.code, 1); assert(!fs.existsSync(g.out), 'a wrong confirmation writes nothing'); assert(!g.errors.includes(g.shown));
}

/* The panel side: lib/report-unlock.ts against a fake cep.process, and BugReports.tsx rendered for each key state. */
async function panelUnlockChecks(FAKE, PW) {
  const { createRequire } = require('node:module');
  const ui = path.join(__dirname, '../modern-ui');
  const uiRequire = createRequire(path.join(ui, 'package.json'));
  const { transform } = uiRequire('sucrase'); // TypeScript 7 has no transpile API
  const compile = (file) => transform(fs.readFileSync(file, 'utf8'), { transforms: ['typescript', 'jsx', 'imports'], jsxRuntime: 'automatic', production: true, filePath: file }).code;
  const load = (file, modules, globals = {}) => {
    const m = { exports: {} };
    vm.runInNewContext(compile(file), { module: m, exports: m.exports, require: (id) => { if (id in modules) return modules[id]; throw new Error('unexpected import ' + id); }, ...globals });
    return m.exports;
  };
  const timers = { setTimeout, clearTimeout };
  const lib = load(path.join(ui, 'src/lib/report-unlock.ts'), {}, { window: timers, JSON, String });
  /* Exactly the nine functions CEP 9-12 put on cep.process (CEP-Resources CEPEngine_extensions.js and the
     Illustrator 2026 CEPHtmlEngine.exe); the stdin writer is `stdin`, there is no `writeStdin`. */
  const CEP_PROCESS_NAMES = ['createProcess', 'stdout', 'stderr', 'stdin', 'getWorkingDirectory', 'waitfor', 'onquit', 'isRunning', 'terminate'];
  const fakeProc = (answer) => {
    const p = {};
    const seen = { calls: [], sent: [], out: null, quit: null, killed: false };
    p.createProcess = (...a) => { seen.calls.push(a); return { err: 0, data: 11 }; };
    p.stdout = (pid, cb) => { seen.out = cb; return { err: 0 }; };
    p.stderr = () => ({ err: 0 });
    p.stdin = (pid, data) => { seen.sent.push(data); if (answer) setTimeout(() => answer(seen, data), 5); return { err: 0 }; };
    p.getWorkingDirectory = () => ({ data: '', err: 0 });
    p.waitfor = () => ({ err: 0 });
    p.onquit = (pid, cb) => { seen.quit = cb; return { err: 0 }; };
    p.isRunning = () => ({ data: true, err: 0 });
    p.terminate = () => { seen.killed = true; return { err: 0 }; };
    return { p, seen };
  };
  // cepProcess(): CEP's real shape is accepted; without `stdin` it is not; a `writeStdin` alone is not enough.
  const withCep = (procObj) => { timers.cep = procObj === undefined ? undefined : { process: procObj }; try { return lib.cepProcess(); } finally { delete timers.cep; } };
  const real = fakeProc(null).p;
  assert.deepEqual(Object.keys(real).sort(), CEP_PROCESS_NAMES.slice().sort(), 'the fake has exactly CEP\'s names');
  assert.equal(withCep(real), real, 'CEP\'s real process API is accepted');
  const noStdin = Object.assign({}, real); delete noStdin.stdin;
  assert.equal(withCep(noStdin), null, 'no stdin: rejected');
  assert.equal(withCep(Object.assign({}, noStdin, { writeStdin: () => ({ err: 0 }) })), null, 'writeStdin alone is not enough');
  assert.equal(withCep(undefined), null, 'no cep at all');
  const fakeProcP = (answer) => { const f = fakeProc(answer); return Object.assign(f.p, { seen: f.seen }); };
  const once = (proc, pw, ms) => new Promise(ok => lib.runUnlock(proc, 'C:/node/node.exe', 'C:/ext/agent/bug-reports.js', pw, (r) => ok(JSON.parse(JSON.stringify(r))), ms));
  let proc = fakeProcP((s, data) => { s.out('{"ok":'); s.out((data === PW + '\n' ? 'true,"state":"active"}' : 'false,"error":"wrong"}') + '\n'); });
  assert.deepEqual(await once(proc, PW), { ok: true, state: 'active' });
  assert.deepEqual(proc.seen.calls, [['C:/node/node.exe', 'C:/ext/agent/bug-reports.js', '--unlock']], 'argv never holds the password');
  assert.deepEqual(proc.seen.sent, [PW + '\n'], 'the password goes to stdin, once');
  assert.equal((await once(proc, 'not the password at all')).error, 'wrong');
  proc = fakeProcP((s) => s.quit());
  assert.equal((await once(proc, PW)).error, 'failed', 'an exit without an answer');
  proc = fakeProcP(null);
  assert.equal((await once(proc, PW, 50)).error, 'timeout'); assert(proc.seen.killed, 'a hung unlock is ended');
  proc = fakeProcP(null); proc.createProcess = () => ({ err: 2 });
  assert.equal((await once(proc, PW)).error, 'launch');
  // The answer arrives without its newline, then the process exits: it still counts (same shape check).
  proc = fakeProcP((s, data) => { s.out(data === PW + '\n' ? '{"ok":true,"state":"active"}' : '{"ok":false,"error":"wrong"}'); s.quit(); });
  assert.deepEqual(await once(proc, PW), { ok: true, state: 'active' }, 'answer without a newline, then exit');
  assert.equal((await once(proc, 'not the password at all')).error, 'wrong');
  proc = fakeProcP((s) => { s.out('{"state":"active"}  '); s.quit(); });
  assert.equal((await once(proc, PW)).error, 'failed', 'an answer without "ok" is not success');
  proc = fakeProcP((s) => { s.out('not json'); s.quit(); });
  assert.equal((await once(proc, PW)).error, 'failed');
  // CEP refuses a call ({err} non-zero): fail at once and end the child, never wait for the 60 s timer.
  const fast = async (proc) => { const t0 = Date.now(); const r = await once(proc, PW, 60000); return { r, ms: Date.now() - t0 }; };
  proc = fakeProcP(null); const stdin0 = proc.stdin; proc.stdin = (pid, data) => { stdin0(pid, data); return { err: 3 }; };
  let res = await fast(proc);
  assert.equal(res.r.error, 'launch', 'stdin refused'); assert(res.ms < 1000, 'stdin refused fails fast: ' + res.ms); assert(proc.seen.killed, 'the child is ended');
  proc = fakeProcP(null); proc.stdout = () => ({ err: 1 });
  res = await fast(proc);
  assert.equal(res.r.error, 'launch', 'stdout refused'); assert(res.ms < 1000, 'stdout refused fails fast: ' + res.ms); assert(proc.seen.killed, 'the child is ended');
  assert.deepEqual(proc.seen.sent, [], 'no password is written when stdout cannot be read');
  assert.equal(lib.unlockWaitMs(0), 0); assert.equal(lib.unlockWaitMs(1), 2000); assert.equal(lib.unlockWaitMs(5), 60000);

  // The UI states (server render of the real component): active / locked / none.
  const React = uiRequire('react'), jsx = uiRequire('react/jsx-runtime'), { renderToStaticMarkup } = uiRequire('react-dom/server');
  const logged = [];
  const core = { useCore: () => ({ actions: { t: (k) => '[' + k + ']', log: (m) => logged.push(m) } }) };
  const host = { useHost: () => ({ hostOk: true, evalJsx: () => {}, parseResult: JSON.parse }) };
  const comp = load(path.join(ui, 'src/components/BugReports.tsx'), { react: React, 'react/jsx-runtime': jsx, '../context/core-context': core, '../hooks/use-host': host, '../lib/report-unlock': lib },
    { window: timers, localStorage: { getItem: () => '1', setItem() {} }, JSON, String, Array });
  const view = (state) => renderToStaticMarkup(React.createElement(comp.TeamUnlock, { keyState: { state, node: 'C:/node/node.exe', script: 'C:/ext/a.js' }, onUnlocked() {} }));
  assert.equal(view('active'), '<div class="hint" id="reportsKeyActive" role="status">[reportsActive]</div>');
  const lockedHtml = view('locked');
  for (const part of ['type="password"', 'autoComplete="off"'.toLowerCase(), '[reportsTeamPassword]', '[reportsUnlock]', '[reportsUnlockHint]']) assert(lockedHtml.toLowerCase().includes(part.toLowerCase()), part + ' in ' + lockedHtml);
  assert.equal(view('none'), ''); assert.equal(view(''), '');
  const box = renderToStaticMarkup(React.createElement(comp.BugReports));
  assert(box.includes('id="bugReportsBox"') && /<div class="field"><label class="checkbox">/.test(box), 'the box renders, the switch inside a field');
  // Source guards: no process API → its own message (not "repair"); the one-time notice has a locked wording.
  const tsx = fs.readFileSync(path.join(ui, 'src/components/BugReports.tsx'), 'utf8');
  assert(/if \(!proc\) \{ setMessage\("reportsUnlockUnsupported"\); return; \}/.test(tsx));
  assert(/actions\.t\(locked \? "reportsNoticeLocked" : "reportsNoticeOnce"\)/.test(tsx) && /setLocked\(!!r\.ok && r\.state === "locked"\)/.test(tsx));
  // Source guards: the password never reaches the host, the log or storage.
  const src = tsx + fs.readFileSync(path.join(ui, 'src/lib/report-unlock.ts'), 'utf8');
  for (const line of src.split('\n').filter(l => /evalJsx\(|actions\.log\(|localStorage|sessionStorage|console\./.test(l))) assert(!/\bpw\b|password/i.test(line.replace(/actions\.t\("reports\w*"\)/g, '')), 'no password in: ' + line.trim());
  assert.equal(logged.length, 0);
}

main().catch(e => { console.error(e); process.exitCode = 1; });
