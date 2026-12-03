'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const vm = require('node:vm');
const { tryDaemon } = require('../agent/run');
const root = path.resolve(__dirname, '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-daemon-cancel-'));
const work = path.join(base, 'work'), profile = path.join(base, 'profile');
fs.mkdirSync(work); fs.mkdirSync(profile);
const record = path.join(work, 'agent-daemon.json');
const ctl = path.join(root, 'agent/daemon/ctl.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
const read = () => { try { return JSON.parse(fs.readFileSync(record, 'utf8')); } catch { return null; } };
const run = () => tryDaemon({ work, profile, status: path.join(base, 'job.json') });
const childSource = path.join(base, 'fake-daemon.cjs');
fs.writeFileSync(childSource, `
const fs=require('fs'),http=require('http');
const record=process.argv[2],profile=process.argv[3];
let server=http.createServer((req,res)=>{
 if(req.url==='/health'){res.end(JSON.stringify({ok:true,workers:1,pid:process.pid,profile}));return}
 if(req.url==='/stop'){res.end(JSON.stringify({ok:true}));setTimeout(()=>server.close(()=>process.exit(0)),700);return}
 res.statusCode=503;res.end(JSON.stringify({state:'busy'}));
});
server.listen(0,'127.0.0.1',()=>{
 fs.writeFileSync(record,JSON.stringify({time:Date.now(),pid:process.pid,port:server.address().port,profile,token:'fixture',state:'ready'}));
});
`);
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await wait(40); }
  throw new Error('fixture deadline expired');
}
async function main() {
  const hostSource = fs.readFileSync(path.join(root, 'host/agent.jsx'), 'utf8');
  const hostStop = hostSource.slice(hostSource.indexOf('VB._agentStopPath = function'), hostSource.indexOf('/* Stop a specific run'));
  assert(hostStop.startsWith('VB._agentStopPath = function'));
  const data = {
    '/fixture/agent-status-1-0.json': JSON.stringify({ state:'loading', time:Date.now(), pid:4321, viaDaemon:true }),
    '/fixture/agent-daemon.json': JSON.stringify({ time:Date.now(), pid:4321, port:12345, token:'fixture' }),
  };
  let stopSeen = false, killed = false;
  const VB = {
    agentPaths: () => ({ work:'/fixture', profile:'/fixture/profile', status:'/fixture/agent-status.json' }),
    _isSafeStatusPath: () => true, readTextFile: p => data[p] || '',
    fromJSON: JSON.parse, log() {}, _statusKey: () => 'fixture',
    agentStart: mode => { assert.equal(mode, 'daemon-stop'); assert(data['/fixture/agent-daemon.json']); stopSeen = true; return 'started'; },
    _psLaunch: () => { killed = true; throw Error('must not kill daemon PID'); },
  };
  class FakeFile {
    constructor(p) { this.path = p; this.exists = !!data[p]; }
    open() { return true; } write(s) { data[this.path] = s; } close() { }
  }
  vm.runInNewContext(hostStop, { VB, File:FakeFile, Date, Number, parseInt, String });
  assert.equal(VB._agentStopPath('/fixture/agent-status-1-0.json'), 'ok');
  assert(stopSeen && !killed);
  assert(data['/fixture/agent-daemon.json'], 'host leaves daemon record for controller');
  console.log('ok host cancellation hands intact daemon record to stop controller without taskkill');

  const daemon = cp.spawn(process.execPath, [childSource, record, profile], { stdio: 'ignore' });
  try {
    await until(() => read()?.port);
    const job = path.join(base, 'active-job.json');
    fs.writeFileSync(job, JSON.stringify({ state:'loading', time:Date.now(), pid:daemon.pid, viaDaemon:true }));
    const result = path.join(work, 'signin-stop-test.json');
    const stopping = cp.spawn(process.execPath, [ctl,'stop','--work',work,'--result',result], { stdio:['ignore','pipe','pipe'] });
    let out = '', err = '';
    stopping.stdout.on('data', b => out += b);
    stopping.stderr.on('data', b => err += b);
    await until(() => read()?.state === 'stopping' || stopping.exitCode !== null, 22000);
    assert.equal(read()?.state, 'stopping', err || out || 'daemon did not acknowledge stop');
    const during = await run();
    assert.equal(during.state, 'error');
    assert.match(during.message, /stopping/);
    const code = await new Promise(resolve => stopping.on('exit', resolve));
    assert.equal(code, 0, err || out);
    assert.deepEqual(JSON.parse(fs.readFileSync(result, 'utf8')), { ok: true, state: 'stopped' });
    assert.equal(read(), null, 'record removed only after daemon process exits');
    assert.equal(await run(), null, 'immediate retry may use the free profile');
    console.log('ok active daemon cancellation blocks fallback until exit, then permits retry');

    const dead = 99999999;
    fs.writeFileSync(record, JSON.stringify({ state:'stopping', pid:dead, browserPid:dead, profile, token:'old' }));
    const recovered = cp.spawnSync(process.execPath, [ctl,'stop','--work',work,'--result',result], { encoding:'utf8', timeout:8000 });
    assert.equal(recovered.status, 0, recovered.stderr || recovered.stdout);
    assert.equal(read(), null);
    fs.writeFileSync(record, JSON.stringify({ state:'stale', time:Date.now()-500000, pid:dead, port:9, profile, token:'old' }));
    assert.equal(await run(), null);
    assert.equal(read(), null, 'dead stale record is removed');
    fs.writeFileSync(record, JSON.stringify({ state:'stale', time:Date.now()-500000, pid:process.pid, port:9, profile, token:'live' }));
    const unanswered = await run();
    assert.equal(unanswered.state, 'error', 'unanswered daemon with live PID cannot fall back');
    assert(read(), 'unanswered live daemon record retained');
    const timedOut = cp.spawnSync(process.execPath, [ctl,'stop','--work',work,'--result',result], { encoding:'utf8', timeout:18000 });
    assert.equal(timedOut.status, 1, timedOut.stderr || timedOut.stdout);
    assert.deepEqual(JSON.parse(fs.readFileSync(result, 'utf8')), { ok: false, state: 'stop-timeout' });
    assert.equal(read()?.pid, process.pid, 'unanswered stop retains the profile guard');
    assert.equal((await tryDaemon({ work, profile, noDaemon:true })).state, 'error', 'forced one-shot cannot reuse occupied profile');
    fs.writeFileSync(record, JSON.stringify({ state:'starting', time:Date.now()-500000, pid:process.pid, profile }));
    const pending = await run();
    assert.equal(pending.state, 'error', 'startup timeout with live process keeps profile guarded');
    assert(read(), 'live startup record retained');
    const blocked = cp.spawnSync(process.execPath, [ctl,'start','--work',work,'--profile',profile], { encoding:'utf8', timeout:8000 });
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stdout, /profile-busy/);
    assert(read(), 'start refusal preserves ownership record');
    fs.writeFileSync(record, '{broken');
    assert.equal((await run()).state, 'error', 'malformed record cannot authorize a Chrome fallback');
    const invalid = cp.spawnSync(process.execPath, [ctl,'start','--work',work,'--profile',profile], { encoding:'utf8', timeout:8000 });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stdout, /profile-unknown/);
    const refused = cp.spawnSync(process.execPath, [ctl,'stop','--work',work,'--result',result], { encoding:'utf8', timeout:8000 });
    assert.equal(refused.status, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(result, 'utf8')), { ok: false, state: 'profile-unknown' });
    assert.equal(fs.readFileSync(record, 'utf8'), '{broken');
    console.log('ok dead stale record clears; live startup timeout refuses fallback and second daemon');
  } finally {
    try { daemon.kill(); } catch { }
    const target = path.resolve(base);
    if (target.startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(target, { recursive:true, force:true });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
