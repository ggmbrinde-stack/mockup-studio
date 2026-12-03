'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { selfTest, PNG, TASK } = require('../agent/magnific/self-test');
const { upscale, allowedUrl, httpsTransport, API, MAX_SOURCE, MAX_RESULT, MAX_JSON } = require('../agent/magnific/client');
const { run } = require('../agent/magnific');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'magnific-check-'));
const input = path.join(root, 'source.png'); fs.writeFileSync(input, PNG);
function data(value) { return { status: 200, body: Buffer.from(JSON.stringify({ data: value })) }; }
function mock(calls, result = PNG, url = 'https://ai-statics.freepik.com/completed.jpg') {
  return async info => { calls.push(info);
    if (calls.length === 1) return data({ task_id: TASK, status: 'IN_PROGRESS' });
    if (calls.length === 2) return data({ task_id: TASK, status: 'COMPLETED', generated: [url] });
    return { status: 200, body: result };
  };
}
async function rejects(fn, code) { await assert.rejects(fn, e => e.code === code); }
async function main() {
  try {
    assert.equal(await selfTest(), true); // exact worker client; no key, no socket, no credits
    const work = path.join(root, 'worker');
    await run(['node', 'magnific.js', '--work', work, '--job', 'a'.repeat(24), '--mode', 'self-test'], {});
    assert.equal(JSON.parse(fs.readFileSync(path.join(work, 'magnific/status', 'a'.repeat(24) + '.json'))).stage, 'offline_check');
    const calls = [];
    await rejects(() => upscale({ input, output: root, key: '', request: mock(calls) }), 'missing_key');
    assert.equal(calls.length, 0);
    const result = await upscale({ input, output: path.join(root, 'results'), key: 'fake-local-only', request: mock(calls), wait: async () => {} });
    assert.equal(calls.length, 3); assert(fs.readFileSync(result.path).equals(PNG));
    assert.equal(calls[2].headers, undefined, 'API key never sent to signed result URL');
    const secret = 'fake-local-only';
    assert(!fs.readFileSync(result.path).toString().includes(secret));
    assert(!fs.readdirSync(path.dirname(result.path)).some(n => n.endsWith('.partial')));
    for (const mode of ['upscale', 'restore']) {
      const r = [];
      await upscale({ input, output: root, mode, key: 'fake-local-only', request: mock(r), wait: async () => {} });
      const payload = JSON.parse(r[0].body);
      assert.equal(payload.image, PNG.toString('base64'));
      assert.equal(r[0].headers['x-magnific-api-key'], 'fake-local-only');
      assert.equal(r[0].url, mode === 'restore' ? API + '-precision' : API);
    }
    await rejects(() => upscale({ input, output: root, key: 'fake', request: async () => ({ status: 401, body: Buffer.from('{}') }) }), 'auth');
    await rejects(() => upscale({ input, output: root, key: 'fake', request: async () => ({ status: 302, body: Buffer.alloc(0), headers: { location: 'https://attacker.invalid' } }) }), 'api_error');
    await rejects(() => upscale({ input, output: root, key: 'fake', request: mock([], PNG, 'https://attacker.invalid/result.jpg'), wait: async () => {} }), 'bad_url');
    await rejects(() => upscale({ input, output: root, key: 'fake', request: mock([], Buffer.from('<html>bad</html>')), wait: async () => {} }), 'bad_image');
    await rejects(() => upscale({ input, output: root, key: 'fake', request: async () => ({ status: 200, body: Buffer.alloc(MAX_JSON + 1) }) }), 'response_too_large');
    await rejects(() => upscale({ input, output: root, key: 'fake', request: async info => info.method === 'POST' ? data({ task_id: TASK }) : data({ task_id: TASK, status: 'IN_PROGRESS' }), wait: async () => {}, maxPolls: 2 }), 'timeout');
    assert.throws(() => allowedUrl('http://api.magnific.com/v1/ai/image-upscaler', 'api'));
    assert.throws(() => allowedUrl('https://api.magnific.com.evil/v1/ai/image-upscaler', 'api'));
    assert.throws(() => allowedUrl('https://ai-statics.freepik.com.evil/output.png?token=a', 'result'));
    assert.throws(() => allowedUrl('https://api.magnific.com/v1/ai/image-upscaler?key=x', 'api'));
    assert.equal(MAX_SOURCE < MAX_RESULT, true);
    assert.throws(() => httpsTransport({ url: 'http://api.magnific.com/v1/ai/image-upscaler', method: 'GET' }), e => e.code === 'bad_url');

    const coreSource = fs.readFileSync(path.join(__dirname, '../host/core.jsx'), 'utf8');
    const resolutionFunction = coreSource.slice(coreSource.indexOf('VB.exportResolution = function'), coreSource.indexOf('/* Fit a temporary document'));
    const geometry = { MAX_INPUT_PIXELS: 2097252, PNG_MAX_SCALE: 776.19 };
    vm.runInNewContext(resolutionFunction, { VB: geometry, Math, Number, isFinite });
    assert(geometry.exportResolution(3000, 2000, 2000).pixels <= 2097252, 'vectorizer default cap stays fixed');
    assert(geometry.exportResolution(3000, 2000, 2000, 1500000).pixels <= 1500000, '4x export fits API output budget');
    assert(geometry.exportResolution(3000, 2000, 2000, 6000000).pixels > 2097252, 'Magnific can use its own source budget');

    // Exercise the exact host bridge with a disposable Illustrator mock, including doc safety.
    const launched = [], doc = { fullName: 'C:/original.ai', name: 'original.ai', layers: [] };
    const VB = { extensionPath: root.replace(/\\/g, '/'), getBridgeFolderPath: () => root.replace(/\\/g, '/'), ensureBridgeFolder() {}, ensureFolder: p => { fs.mkdirSync(p, { recursive: true }); return true; },
      exportSelection: (size, dest, limit) => { assert.equal(size, 2400); assert.equal(limit, 6000000); fs.writeFileSync(dest, PNG); return JSON.stringify({ ok: true, union: { left: 10, top: 20, width: 30, height: 40 }, docFullName: doc.fullName }); },
      getNodeExe: () => path.join(root, 'node.exe'), agentPaths: () => ({ work: root }),
      quote: value => `"${value}"`, _startHiddenProcess: (exe, args) => `${exe} ${args}`,
      _psLaunch: (_p, _key, cmd) => { launched.push(cmd); return 'ok'; }, toJSON: JSON.stringify, fromJSON: JSON.parse,
      readTextFile: p => fs.readFileSync(p, 'utf8'), isDocEditable: () => true };
    fs.writeFileSync(path.join(root, 'node.exe'), 'mock');
    fs.mkdirSync(path.join(root, 'agent')); fs.writeFileSync(path.join(root, 'agent/magnific.js'), 'mock');
    function File(file) { this.fsName = file; this.length = fs.existsSync(file) ? fs.statSync(file).size : 0; this.exists = fs.existsSync(file); }
    const $ = { global: { VB } };
    const app = { documents: [doc], activeDocument: doc };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../host/magnific.jsx'), 'utf8'), { $, File, VB, app, Date, Math, Number, String });
    const prepared = JSON.parse(VB.magnificPrepare('2x', 'upscale')); assert.equal(prepared.ok, true);
    assert.equal(JSON.parse(VB.magnificStart(prepared.id, '2x', 'upscale')).ok, true);
    assert.equal(JSON.parse(VB.magnificStart(prepared.id, '2x', 'restore')).error, 'alreadyStarted', 'one export cannot submit twice');
    assert.equal(JSON.parse(VB.magnificSelfTest()).ok, true);
    assert(launched.every(cmd => !cmd.includes('MAGNIFIC_API_KEY') && !cmd.includes('fake-local-only')));
    assert.equal(JSON.parse(VB.magnificStart('../bad', '2x', 'upscale')).ok, false);
    const statusFile = path.join(root, 'magnific/status', prepared.id + '.json');
    fs.writeFileSync(statusFile, JSON.stringify({ state: 'done', file: path.join(root, 'magnific/results', 'magnific-' + 'b'.repeat(24) + '.png') }));
    doc.fullName = 'C:/different.ai';
    assert.equal(JSON.parse(VB.magnificPlace(prepared.id)).error, 'fileNotFound');
    fs.writeFileSync(path.join(root, 'magnific/results', 'magnific-' + 'b'.repeat(24) + '.png'), PNG);
    assert.equal(JSON.parse(VB.magnificPlace(prepared.id)).error, 'docChanged');
    assert.equal(doc.layers.length, 0);
    doc.fullName = 'C:/original.ai';
    const otherDoc = { fullName: doc.fullName, name: doc.name, layers: [] };
    app.activeDocument = otherDoc;
    assert.equal(JSON.parse(VB.magnificPlace(prepared.id)).error, 'docChanged', 'same name/path cannot place into another document object');
    app.activeDocument = doc;
    doc.layers.add = () => {
      const items = [];
      const newLayer = { name: '', visible: true, locked: false, pageItems: items,
        placedItems: { add: () => { const image = { width: 200, height: 100, remove() { items.splice(items.indexOf(this), 1); } }; items.push(image); return image; } } };
      doc.layers.push(newLayer); return newLayer;
    };
    assert.equal(JSON.parse(VB.magnificPlace(prepared.id)).ok, true);
    assert.equal(doc.layers.length, 1);
    assert.equal(doc.layers[0].name, 'Magnific');
    assert.equal(doc.layers[0].pageItems[0].width, 30);
    assert.equal(doc.layers[0].pageItems[0].height, 15);
    assert.equal(doc.layers[0].pageItems[0].left, 10);
    assert.equal(doc.layers[0].pageItems[0].top, 7.5);
    console.log('Magnific: offline self-check, Creative/Precision transport, auth/error/timeout/size/URL guards, host export/launch/document guard passed. No real API call or credits.');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
