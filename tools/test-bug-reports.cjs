'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { sendPending, endpoint, request, validateReport, MAX_ATTEMPTS, MAX_REQUEST } = require('../agent/bug-reports');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup-report-check-'));
function File(file) { this.fsName = file; this.name = path.basename(file); this.encoding = 'UTF-8'; this.data = ''; }
Object.defineProperties(File.prototype, { exists: { get() { return fs.existsSync(this.fsName); } }, length: { get() { return fs.existsSync(this.fsName) ? fs.statSync(this.fsName).size : 0; } } });
File.prototype.open = function (mode) { this.mode = mode; this.data = ''; return true; };
File.prototype.write = function (data) { this.data += data; };
File.prototype.close = function () { if (this.mode === 'w') fs.writeFileSync(this.fsName, this.data); };
File.prototype.rename = function (name) { const next = path.join(path.dirname(this.fsName), name); if (fs.existsSync(next)) return false; fs.renameSync(this.fsName, next); this.fsName = next; this.name = name; return true; };
File.prototype.remove = function () { if (this.exists) fs.rmSync(this.fsName); return true; };
function Folder(folder) { this.fsName = folder; }
Object.defineProperty(Folder.prototype, 'exists', { get() { return fs.existsSync(this.fsName); } });
Folder.prototype.create = function () { fs.mkdirSync(this.fsName, { recursive: true }); return true; };
Folder.prototype.getFiles = function (filter) { return fs.readdirSync(this.fsName).map(n => new File(path.join(this.fsName, n))).filter(filter); };
const VB = { extensionPath: root, getBridgeFolderPath: () => root, ensureBridgeFolder: () => new Folder(root),
  toJSON: JSON.stringify, fromJSON: JSON.parse, readTextFile: f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '' };
fs.mkdirSync(path.join(root, 'CSXS'));
fs.writeFileSync(path.join(root, 'CSXS', 'manifest.xml'), '<ExtensionManifest ExtensionBundleVersion="3.0.7"/>');
const context = vm.createContext({ VB, $: { global: { VB }, os: 'Windows 10.0' }, app: { version: '30.1.4' }, File, Folder, Date, Math, JSON, Number, String, decodeURIComponent });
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
    console.log('Bug reports: host atomic writes, retention, consent/revocation, redaction, cancellation, delivery/receipts/retries, endpoint controls passed (disposable fixture).');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
