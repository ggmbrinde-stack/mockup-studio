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
// Code-fingerprint daemon: argv fingerprint ('none' = older daemon) and busy window in ms.
const fpSource = path.join(base, 'fake-fp-daemon.cjs');
fs.writeFileSync(fpSource, `
const fs=require('fs'),http=require('http');
const [record,profile,fp,busyMs,events]=process.argv.slice(2);
const busyUntil=Date.now()+Number(busyMs);
const log=e=>fs.appendFileSync(events,JSON.stringify(Object.assign({at:Date.now(),busyUntil},e))+'\\n');
const fpField=fp==='none'?{}:{fingerprint:fp};
const server=http.createServer((req,res)=>{
 if(req.url==='/health'){res.end(JSON.stringify(Object.assign({ok:true,workers:1,pid:process.pid,profile,active:Date.now()<busyUntil?1:0},fpField)));return}
 if(req.url==='/stop'){log({ev:'stop'});res.end('{"ok":true}');setTimeout(()=>server.close(()=>process.exit(0)),300);return}
 if(req.url==='/run'){let b='';req.on('data',c=>b+=c);req.on('end',()=>{log({ev:'run'});fs.writeFileSync(JSON.parse(b).status,JSON.stringify({state:'done',svgPath:'x.svg'}));res.statusCode=202;res.end('{"accepted":true}')});return}
 res.statusCode=404;res.end('{}');
});
server.listen(0,'127.0.0.1',()=>fs.writeFileSync(record,JSON.stringify(Object.assign({time:Date.now(),pid:process.pid,port:server.address().port,profile,token:'fx',state:'ready',workers:1},fpField))));
`);
const fakes = [];
const events = path.join(base, 'fp-events.jsonl');
// run.js restarts a stale daemon through deps.startDaemon here, so the fresh one is a fake too.
const freshEvents = path.join(base, 'fp-fresh.jsonl');
const freshDeps = (fp, started) => ({ startDaemon: async () => { started.push(await startFp(fp, 0, freshEvents)); } });
const evs = (log = events) => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
async function startFp(fp, busyMs = 0, log = events) {
  try { fs.rmSync(log); } catch { }
  const d = cp.spawn(process.execPath, [fpSource, record, profile, fp, String(busyMs), log], { stdio: 'ignore' });
  fakes.push(d);
  await until(() => read()?.pid === d.pid);
  return d;
}
const exited = d => new Promise(r => d.exitCode !== null ? r() : d.on('exit', r));
const alive = d => d.exitCode === null;
const ctlStart = () => cp.spawnSync(process.execPath, [ctl, 'start', '--work', work, '--profile', profile, '--workers', '1'], { encoding: 'utf8', timeout: 30000 });
/* After a stale stop, ctl starts a real server.js: headless Chrome on the temp profile, no
   page loaded. Check it carries the current fingerprint, then stop it the normal way. */
function freshStarted(res, oldPid, current) {
  const out = JSON.parse(res.stdout.trim().split('\n').pop());
  assert.notEqual(out.pid, oldPid);
  if (out.ok) {
    assert.equal(out.message, 'Warm Chrome restarted: code updated');
    assert.equal(read()?.fingerprint, current, 'fresh daemon records the current fingerprint');
  } else assert.equal(out.state, 'start-timeout', res.stdout + res.stderr); // no Chrome here
  const stopped = cp.spawnSync(process.execPath, [ctl, 'stop', '--work', work], { encoding: 'utf8', timeout: 30000 });
  assert.equal(read(), null, 'fresh daemon stopped: ' + stopped.stdout);
}

async function fingerprintCases() {
  const { codeFingerprint, isStale } = require('../agent/daemon/fingerprint');
  const current = codeFingerprint();
  assert.equal(isStale({ ok: true, fingerprint: current }), false);
  assert.equal(isStale({ ok: true }), true, 'no fingerprint = older daemon = stale');

  // (a) matching fingerprint: ctl reuses it and run.js posts the job.
  let d = await startFp(current);
  const reuse = ctlStart();
  assert.equal(reuse.status, 0, reuse.stdout + reuse.stderr);
  assert(alive(d) && !evs().some(e => e.ev === 'stop'), 'current daemon is reused, not stopped');
  assert.equal((await run()).state, 'done');
  assert.deepEqual(evs().map(e => e.ev), ['run']);
  d.kill(); await exited(d); fs.rmSync(record, { force: true });
  console.log('ok (a) a daemon with the current code fingerprint is reused');

  // (b) mismatch while idle: ctl stops it through its stop path, then starts a fresh one.
  d = await startFp('0'.repeat(64));
  const restart = ctlStart();
  await exited(d);
  assert.deepEqual(evs().map(e => e.ev), ['stop'], 'old daemon stopped via /stop, never posted to');
  freshStarted(restart, d.pid, current);
  console.log('ok (b) an idle daemon with old code is stopped through daemon-ctl, then started fresh');

  // (f) two run.js jobs at once (workers=2): one stop, one fresh start, both jobs posted to it.
  d = await startFp('0'.repeat(64));
  const started = [];
  const job = n => tryDaemon({ work, profile, status: path.join(base, 'job-' + n + '.json') }, freshDeps(current, started));
  const both = await Promise.all([job(1), job(2)]);
  await exited(d);
  assert.deepEqual(both.map(r => r && r.state), ['done', 'done'], 'no one-shot fallback: ' + JSON.stringify(both));
  assert.deepEqual(evs().map(e => e.ev), ['stop'], 'old daemon stopped once and never posted to');
  assert.equal(started.length, 1, 'one fresh start');
  assert.deepEqual(evs(freshEvents).map(e => e.ev), ['run', 'run'], 'both jobs went to the fresh daemon');
  assert(!fs.existsSync(path.join(work, 'agent-daemon-restart.lock')), 'restart lock released');
  started[0].kill(); await exited(started[0]); fs.rmSync(record, { force: true });
  console.log('ok (f) parallel jobs share one restart of an old daemon, with no one-shot Chrome');

  // (g) a restart that still serves old code ends in an error: no loop, no one-shot.
  d = await startFp('0'.repeat(64));
  const again = [];
  const looped = await tryDaemon({ work, profile, status: path.join(base, 'job.json') }, freshDeps('1'.repeat(64), again));
  await exited(d);
  assert.equal(looped && looped.state, 'error');
  assert.match(looped.message, /after a restart/);
  assert.equal(again.length, 1, 'restarted once only');
  again[0].kill(); await exited(again[0]); fs.rmSync(record, { force: true });
  console.log('ok (g) a restart is tried once per job');

  // (h) a restart lock left behind (empty and old, or from a dead pid) is taken over.
  const lock = path.join(work, 'agent-daemon-restart.lock');
  for (const [body, ageMs] of [['', 3600000], ['99999999', 0]]) {
    d = await startFp('0'.repeat(64));
    fs.writeFileSync(lock, body);
    if (ageMs) fs.utimesSync(lock, new Date(Date.now() - ageMs), new Date(Date.now() - ageMs));
    const took = [];
    const r = await tryDaemon({ work, profile, status: path.join(base, 'job.json') }, freshDeps(current, took));
    await exited(d);
    assert.equal(r && r.state, 'done', 'lock ' + JSON.stringify(body) + ' was taken over: ' + JSON.stringify(r));
    assert(!fs.existsSync(lock), 'lock released');
    took[0].kill(); await exited(took[0]); fs.rmSync(record, { force: true });
  }
  console.log('ok (h) an old empty or dead-pid restart lock is taken over');

  // (c) mismatch while busy: no stop mid-run; ctl refuses, run.js waits for the drain.
  d = await startFp('0'.repeat(64), 2500);
  const busy = ctlStart();
  assert.equal(busy.status, 1);
  assert.match(busy.stdout, /stale-busy/);
  assert(alive(d) && evs().length === 0, 'busy stale daemon is not stopped');
  const restarted = [];
  const drained = tryDaemon({ work, profile, status: path.join(base, 'job.json') }, freshDeps(current, restarted));
  const waitingMsg = () => { try { return /code updated/.test(JSON.parse(fs.readFileSync(path.join(base, 'job.json'), 'utf8')).message || ''); } catch { return false; } };
  await until(waitingMsg, 2000).catch(() => { throw new Error('no "waiting for restart" status'); });
  assert.equal((await drained).state, 'done');
  const stop = evs().find(e => e.ev === 'stop');
  assert(stop && stop.at >= stop.busyUntil, 'stopped only after its run finished');
  assert(!evs().some(e => e.ev === 'run'), 'no new run posted to old code');
  assert.deepEqual(evs(freshEvents).map(e => e.ev), ['run'], 'job went to the fresh daemon');
  await exited(d);
  restarted[0].kill(); await exited(restarted[0]); fs.rmSync(record, { force: true });
  console.log('ok (c) a busy daemon with old code finishes its runs before it is stopped');

  // (d) an older daemon without a fingerprint is stale: host stops reusing it, ctl restarts it.
  d = await startFp('none');
  const hostSource = fs.readFileSync(path.join(root, 'host/agent.jsx'), 'utf8');
  const statusFn = hostSource.slice(hostSource.indexOf('VB.daemonStatus = function'), hostSource.indexOf('VB.getNodeExe = function'));
  const VB = { agentPaths: () => ({ work }), readTextFile: p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }, fromJSON: JSON.parse, toJSON: JSON.stringify };
  vm.runInNewContext(statusFn, { VB, Date, Number });
  await wait(50); // the host reads a record written this very millisecond as age < 0 (stale)
  assert.deepEqual(JSON.parse(VB.daemonStatus()), { state: 'stale', codeUpdated: true, pid: d.pid });
  const old = ctlStart();
  await exited(d);
  assert.deepEqual(evs().map(e => e.ev), ['stop'], old.stdout);
  freshStarted(old, d.pid, current);
  fs.writeFileSync(record, JSON.stringify({ time: Date.now(), pid: 1, port: 2, token: 't', fingerprint: current }));
  assert.equal(JSON.parse(VB.daemonStatus()).state, 'running', 'current daemon reads as running');
  fs.rmSync(record);
  console.log('ok (d) a daemon without a fingerprint is treated as stale');

  // (e) one unanswered /health never deletes the marker, stale or not.
  fs.writeFileSync(record, JSON.stringify({ time: Date.now() - 500000, pid: process.pid, port: 9, profile, token: 'live', state: 'ready' }));
  assert.equal((await run()).state, 'error');
  assert(read(), 'run.js keeps the marker');
  const probe = ctlStart();
  assert.notEqual(probe.status, 0);
  assert.match(probe.stdout, /profile-busy/);
  assert.equal(read()?.token, 'live', 'ctl keeps the marker');
  fs.rmSync(record);
  console.log('ok (e) the marker survives an unanswered health probe');

  // (i) Warm Chrome still starting (record without a port): run.js waits for it, no error, no one-shot.
  const starting = () => fs.writeFileSync(record, JSON.stringify({ time: Date.now(), pid: process.pid, profile, state: 'starting', workers: 1 }));
  starting();
  const waiting = tryDaemon({ work, profile, status: path.join(base, 'job-start.json') }, { startPollMs: 100 });
  await wait(600);
  const ready = await startFp(current);
  const waited = await waiting;
  assert.equal(waited && waited.state, 'done', JSON.stringify(waited));
  assert.deepEqual(evs().map(e => e.ev), ['run'], 'the job went to the daemon once it was up');
  ready.kill(); await exited(ready); fs.rmSync(record, { force: true });
  // (j) the start fails and its record goes: the profile is free, so the one-shot fallback (null) stays.
  starting();
  const failedStart = tryDaemon({ work, profile, status: path.join(base, 'job-start.json') }, { startPollMs: 100 });
  await wait(300); fs.rmSync(record, { force: true });
  assert.equal(await failedStart, null);
  // (k) the wait is bounded.
  starting();
  const never = await tryDaemon({ work, profile, status: path.join(base, 'job-start.json') }, { startPollMs: 50, startWaitMs: 400 });
  assert.equal(never && never.state, 'error');
  assert.match(never.message, /starting/);
  fs.rmSync(record, { force: true });
  // (l) one bound per daemon start, not per job: a start that began 75 s ago gets no new wait.
  fs.writeFileSync(record, JSON.stringify({ time: Date.now() - 75000, pid: process.pid, profile, state: 'starting', workers: 1 }));
  const lateT0 = Date.now();
  const late = await tryDaemon({ work, profile, status: path.join(base, 'job-start.json') }, { startPollMs: 50 });
  assert.equal(late && late.state, 'error');
  assert(Date.now() - lateT0 < 2000, 'no second full wait: ' + (Date.now() - lateT0) + ' ms');
  fs.rmSync(record, { force: true });
  console.log('ok (i-l) a starting Warm Chrome is waited for once per start (bounded); a failed start falls back to one-shot');

  // (n) A record caught mid-rewrite (empty, torn) or with a BOM is read again, not reported as unreadable.
  const startingText = () => JSON.stringify({ time: Date.now(), pid: process.pid, profile, state: 'starting', workers: 1 });
  const startJob = (extra) => tryDaemon({ work, profile, status: path.join(base, 'job-torn.json') }, Object.assign({ startPollMs: 50, startWaitMs: 400, recordRetryMs: 50 }, extra));
  fs.writeFileSync(record, '');
  setTimeout(() => fs.writeFileSync(record, startingText()), 150);
  const healed = await startJob();
  assert.match(healed && healed.message || '', /starting/, 'an empty record that is rewritten is waited for: ' + JSON.stringify(healed));
  fs.writeFileSync(record, '{"time":1,"pid":');
  setTimeout(() => fs.rmSync(record, { force: true }), 150);
  assert.equal(await startJob(), null, 'a torn record that then goes away frees the profile');
  fs.writeFileSync(record, '\uFEFF' + startingText());
  const bom = await startJob();
  assert.match(bom && bom.message || '', /starting/, 'a BOM is not unreadable: ' + JSON.stringify(bom));
  fs.rmSync(record, { force: true });
  // (o) A record that stays unreadable is still an error, never a one-shot, and it is kept.
  fs.writeFileSync(record, '{"time":1,"pid":');
  const stuck = await startJob({ recordTries: 3 });
  assert.equal(stuck && stuck.state, 'error');
  assert.match(stuck.message, /unreadable/);
  assert(fs.existsSync(record), 'an unreadable record is never deleted');
  fs.rmSync(record, { force: true });
  // (p) During the start wait a torn read is not "the start failed": no one-shot (null) on a profile it may own.
  fs.writeFileSync(record, startingText());
  const midWait = startJob({ startWaitMs: 900, recordTries: 2, recordRetryMs: 30 });
  setTimeout(() => fs.writeFileSync(record, ''), 150);
  setTimeout(() => fs.writeFileSync(record, startingText()), 450);
  const afterTorn = await midWait;
  assert.equal(afterTorn && afterTorn.state, 'error', 'a torn read mid-wait never returns the one-shot fallback: ' + JSON.stringify(afterTorn));
  assert.match(afterTorn.message, /starting/);
  fs.rmSync(record, { force: true });
  console.log('ok (n-p) an empty, torn or BOM record is re-read; one that stays unreadable is an error and is kept');

  // (q) ctl start writes the child's pid into the record through tmp + rename: the only in-place write to the
  // record is the exclusive ('wx') reservation that serves as the start lock. A preload logs every in-place
  // write to agent-daemon.json and swaps server.js for a tiny fake that publishes a port the same way.
  const writesLog = path.join(base, 'ctl-writes.log');
  const fakeServer = path.join(base, 'fake-server.cjs');
  fs.writeFileSync(fakeServer, `
const http=require('http');const {writeJsonAtomic}=require(${JSON.stringify(path.join(root, 'agent/core/lib.js'))});
const a=process.argv;const ip=a[a.indexOf('--info')+1],profile=a[a.indexOf('--profile')+1];
const s=http.createServer((q,r)=>r.end(JSON.stringify({ok:true,workers:1,pid:process.pid,profile}))).listen(0,'127.0.0.1',()=>{
 setTimeout(()=>writeJsonAtomic(ip,{time:Date.now(),pid:process.pid,port:s.address().port,profile,workers:1,state:'ready',token:'q'}),300);
});setTimeout(()=>process.exit(0),8000);
`);
  const preload = path.join(base, 'ctl-preload.cjs');
  fs.writeFileSync(preload, `
const fs=require('fs'),cp=require('child_process');const log=${JSON.stringify(writesLog)},fake=${JSON.stringify(fakeServer)};
const w=fs.writeFileSync;fs.writeFileSync=function(p,d,o){if(/agent-daemon\\.json$/.test(String(p))){const flag=o&&typeof o==='object'?o.flag:'';fs.appendFileSync(log,(flag||'w')+'\\n');}return w.apply(this,arguments);};
const sp=cp.spawn;cp.spawn=function(cmd,args,opts){return sp.call(this,cmd,args.map(x=>/server\\.js$/.test(String(x))?fake:x),opts);};
`);
  fs.rmSync(record, { force: true });
  const qStart = cp.spawnSync(process.execPath, ['-r', preload, ctl, 'start', '--work', work, '--profile', profile, '--workers', '1'], { encoding: 'utf8', timeout: 30000 });
  const qOut = JSON.parse(qStart.stdout.trim().split('\n').pop());
  assert.equal(qOut.ok, true, 'ctl start with the fake server: ' + qStart.stdout + qStart.stderr);
  assert.equal(read()?.port, qOut.port, 'the published record is the fake server\'s');
  assert.deepEqual(fs.readFileSync(writesLog, 'utf8').trim().split('\n'), ['wx'], 'only the exclusive reservation writes the record in place');
  try { process.kill(qOut.pid); } catch { }
  await wait(300);
  fs.rmSync(record, { force: true });
  console.log('ok (q) ctl start reserves the record exclusively, then writes it only through tmp + rename');

  // (r) S1: run.js, ctl and signin-check share one BOM-tolerant parse. A BOM 'stopping' record whose pids are
  // dead is cleared by run.js (no longer stuck), and ctl start then starts; ctl clears one on its own too.
  const fakeStart = () => {
    const r = cp.spawnSync(process.execPath, ['-r', preload, ctl, 'start', '--work', work, '--profile', profile, '--workers', '1'], { encoding: 'utf8', timeout: 30000 });
    return { raw: r.stdout + r.stderr, out: JSON.parse(r.stdout.trim().split('\n').pop()) };
  };
  const stopFake = async (o) => { try { process.kill(o.pid); } catch { } await wait(300); fs.rmSync(record, { force: true }); };
  const deadOne = cp.spawnSync(process.execPath, ['-e', '']).pid;
  const bomStopping = () => fs.writeFileSync(record, '\uFEFF' + JSON.stringify({ state: 'stopping', time: Date.now(), pid: deadOne, browserPid: 0, profile }));
  bomStopping();
  assert.equal(await run(), null, 'a BOM stopping record with dead pids is no daemon');
  assert.equal(fs.existsSync(record), false, 'run.js removes the BOM record of an exited daemon');
  const afterBom = fakeStart();
  assert.equal(afterBom.out.ok, true, 'ctl start succeeds after the BOM record is cleared: ' + afterBom.raw);
  await stopFake(afterBom.out);
  bomStopping();
  const ctlBom = fakeStart();
  assert.equal(ctlBom.out.ok, true, 'ctl reads a BOM record, sees dead pids and starts: ' + ctlBom.raw);
  await stopFake(ctlBom.out);
  const { runCheck } = require('../agent/signin-check');
  fs.writeFileSync(record, '\uFEFF' + JSON.stringify({ pid: process.pid, port: 1, token: 't' }));
  let asked = null;
  await runCheck({ profile, work }, { askDaemon: async (info) => { asked = info; return { state: 'signedIn' }; } });
  assert.equal(asked && asked.token, 't', 'signin-check reads a BOM record');
  fs.rmSync(record, { force: true });
  console.log('ok (r) a BOM record is parsed everywhere: a dead BOM stopping record clears and Warm Chrome starts');

  // (s) Self-heal: a record that stays unreadable is moved aside as .bad-<time> (kept, not deleted) only when
  // nothing wrote it for 3 min and no Chrome holds the profile. Then run.js and ctl start carry on normally.
  const { profileInUse } = require('../agent/core/lib');
  const badText = '\0\0\0{"time":';
  const oldBad = () => { fs.writeFileSync(record, badText); const old = (Date.now() - 10 * 60 * 1000) / 1000; fs.utimesSync(record, old, old); };
  const badCopies = () => fs.readdirSync(work).filter(f => f.startsWith('agent-daemon.json.bad-'));
  const clearBad = () => { for (const f of badCopies()) fs.rmSync(path.join(work, f), { force: true }); };
  assert.deepEqual(await profileInUse(profile), { inUse: false }, 'an unused profile is free');
  oldBad();
  assert.equal(await startJob({ recordTries: 2, recordRetryMs: 20 }), null, 'run.js carries on (one-shot) after moving a provably dead record aside');
  assert.equal(fs.existsSync(record), false);
  assert.equal(badCopies().length, 1, 'the bad record is kept as evidence');
  assert.equal(fs.readFileSync(path.join(work, badCopies()[0]), 'utf8'), badText);
  clearBad();
  oldBad();
  const healedStart = fakeStart();
  assert.equal(healedStart.out.ok, true, 'ctl start moves a provably dead record aside and starts: ' + healedStart.raw);
  assert.equal(badCopies().length, 1);
  await stopFake(healedStart.out);
  clearBad();
  // Not provably free (1): written moments ago, so a daemon may be starting. Kept, and the message says to wait.
  fs.writeFileSync(record, badText);
  const recent = await startJob({ recordTries: 2, recordRetryMs: 20 });
  assert.equal(recent && recent.state, 'error');
  assert.match(recent.message, /unreadable.*may be starting.*Wait \d+ min/);
  const recentCtl = fakeStart();
  assert.equal(recentCtl.out.state, 'profile-unknown', recentCtl.raw);
  assert.match(recentCtl.out.message || '', /Wait \d+ min/);
  assert(fs.existsSync(record) && badCopies().length === 0, 'a recent unreadable record is kept in place');
  // Not provably free (2): a Chrome holds the profile. A helper opens <profile>\lockfile the way Chrome does
  // (write access, read sharing only) on Windows; elsewhere a SingletonLock link stands in.
  oldBad();
  let release = async () => { };
  if (process.platform === 'win32') {
    const lockPath = path.join(profile, 'lockfile').replace(/'/g, "''");
    const holder = cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$f=[System.IO.File]::Open('${lockPath}','OpenOrCreate','Write','Read'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Close()`],
      { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    await new Promise((res, rej) => { holder.stdout.on('data', d => { if (/held/.test(String(d))) res(); }); holder.on('exit', () => rej(new Error('lock holder exited early'))); });
    release = async () => { holder.stdin.end('\n'); await exited(holder); };
  } else {
    fs.symlinkSync('host-1', path.join(profile, 'SingletonLock'));
    release = async () => fs.rmSync(path.join(profile, 'SingletonLock'), { force: true });
  }
  try {
    assert.equal((await profileInUse(profile)).inUse, true, 'a held profile lock is in use');
    const inUse = await startJob({ recordTries: 2, recordRetryMs: 20 });
    assert.equal(inUse && inUse.state, 'error', 'never a one-shot while a Chrome holds the profile');
    assert.match(inUse.message, /unreadable.*holds the profile lock.*restart Windows/);
    const inUseCtl = fakeStart();
    assert.equal(inUseCtl.out.state, 'profile-unknown', inUseCtl.raw);
    assert.match(inUseCtl.out.message || '', /holds the profile lock/);
    assert.equal(fs.readFileSync(record, 'utf8'), badText, 'the record stays untouched while the profile may be in use');
    assert.equal(badCopies().length, 0);
  } finally { await release(); }
  // A lockfile left behind but no longer held is no proof of use.
  assert.deepEqual(await profileInUse(profile), { inUse: false }, 'a stale, unheld lockfile is free');
  fs.rmSync(path.join(profile, 'lockfile'), { force: true });
  // A DevToolsActivePort that still answers is in use; a dead one is not.
  const devServer = require('node:http').createServer();
  await new Promise(r => devServer.listen(0, '127.0.0.1', r));
  const devFile = path.join(profile, 'DevToolsActivePort');
  fs.writeFileSync(devFile, devServer.address().port + '\n/devtools/browser/x');
  assert.equal((await profileInUse(profile)).inUse, true, 'an answering DevTools port is in use');
  await new Promise(r => devServer.close(r));
  assert.deepEqual(await profileInUse(profile), { inUse: false }, 'a dead DevTools port is free');
  fs.rmSync(devFile, { force: true });
  fs.rmSync(record, { force: true });
  console.log('ok (s) an unreadable record is moved aside (kept as .bad-*) only when quiet for 3 min and no Chrome holds the profile');

  // (t) N4: the first pid write fails outright (every rename and the in-place write throw). ctl must not die with
  // its own dead pid in the reservation: it retries and the record ends up owned by the started server.
  const failPreload = path.join(base, 'ctl-fail-preload.cjs');
  fs.writeFileSync(failPreload, `
const fs=require('fs'),cp=require('child_process');const fake=${JSON.stringify(fakeServer)};let renames=0,writes=0;
const isRec=p=>/agent-daemon\\.json$/.test(String(p));
const rn=fs.renameSync;fs.renameSync=function(a,b){if(isRec(b)&&renames++<10){const e=new Error('held');e.code='EBUSY';throw e;}return rn.apply(this,arguments);};
const w=fs.writeFileSync;fs.writeFileSync=function(p,d,o){const wx=o&&typeof o==='object'&&o.flag==='wx';if(isRec(p)&&!wx&&writes++<1){const e=new Error('held');e.code='EBUSY';throw e;}return w.apply(this,arguments);};
const sp=cp.spawn;cp.spawn=function(cmd,args,opts){return sp.call(this,cmd,args.map(x=>/server\\.js$/.test(String(x))?fake:x),opts);};
`);
  fs.rmSync(record, { force: true });
  const tStart = cp.spawnSync(process.execPath, ['-r', failPreload, ctl, 'start', '--work', work, '--profile', profile, '--workers', '1'], { encoding: 'utf8', timeout: 30000 });
  const tLine = tStart.stdout.trim().split('\n').pop();
  assert.equal(tStart.status, 0, 'ctl survives a failed pid write: ' + tStart.stdout + tStart.stderr);
  const tOut = JSON.parse(tLine);
  assert.equal(tOut.ok, true, tLine);
  assert.equal(read()?.pid, tOut.pid, 'the record names the started server, not ctl');
  await stopFake(tOut);
  console.log('ok (t) a failed pid write never leaves ctl\'s dead pid as the start reservation');

  // (u) R1: B finds the record unreadable, but A heals it first (moved aside, then a new record written)
  // before B's set-aside runs. B sees "readable again" and takes the normal path once, without failing.
  const { setAsideUnreadableRecord } = require('../agent/core/lib');
  const deadA = cp.spawnSync(process.execPath, ['-e', '']).pid;
  const healedByA = () => JSON.stringify({ state: 'stopping', time: Date.now(), pid: deadA, browserPid: 0, profile });
  fs.writeFileSync(record, badText);
  let bSaw = null;
  const bRun = await startJob({ recordTries: 2, recordRetryMs: 20, setAside: async (p, prof, o) => {
    fs.writeFileSync(record, healedByA()); // A's heal lands between B's read and B's set-aside
    bSaw = await setAsideUnreadableRecord(p, prof, o);
    return bSaw;
  } });
  assert.equal(bSaw && bSaw.readable, true, 'B\'s set-aside found the record readable: ' + JSON.stringify(bSaw));
  assert.equal(bRun, null, 'B goes on normally (the exited daemon\'s record is no daemon): ' + JSON.stringify(bRun));
  assert.equal(fs.existsSync(record), false, 'and clears it as usual');
  assert.equal(badCopies().length, 0, 'B moves nothing aside');
  // The same race for ctl start: its first read is unreadable; A's record appears before its set-aside.
  const raceRecord = path.join(base, 'healed-by-a.json');
  fs.writeFileSync(raceRecord, healedByA());
  const racePreload = path.join(base, 'ctl-race-preload.cjs');
  fs.writeFileSync(racePreload, `
const fs=require('fs'),cp=require('child_process');const fake=${JSON.stringify(fakeServer)},healed=${JSON.stringify(raceRecord)};let first=true;
const st=fs.statSync;fs.statSync=function(p){if(first&&/agent-daemon\\.json$/.test(String(p))){first=false;fs.copyFileSync(healed,p);}return st.apply(this,arguments);};
const sp=cp.spawn;cp.spawn=function(cmd,args,opts){return sp.call(this,cmd,args.map(x=>/server\\.js$/.test(String(x))?fake:x),opts);};
`);
  fs.writeFileSync(record, badText);
  const uStart = cp.spawnSync(process.execPath, ['-r', racePreload, ctl, 'start', '--work', work, '--profile', profile, '--workers', '1'], { encoding: 'utf8', timeout: 30000 });
  const uOut = JSON.parse(uStart.stdout.trim().split('\n').pop());
  assert.equal(uOut.ok, true, 'ctl start goes on after another caller healed the record: ' + uStart.stdout + uStart.stderr);
  assert.equal(badCopies().length, 0);
  await stopFake(uOut);
  console.log('ok (u) a caller that finds the record healed by another one goes on normally (run.js and ctl start)');

  // (m) A hard-crashed daemon (record with a port, nothing answering) is what the keeper restarts through
  // ctl start: a dead pid is replaced; a pid that is still alive is never touched and the record stays.
  const freePort = await new Promise((r) => { const sv = require('node:http').createServer().listen(0, '127.0.0.1', () => { const pt = sv.address().port; sv.close(() => r(pt)); }); });
  const deadPid = cp.spawnSync(process.execPath, ['-e', '']).pid;
  const crashed = (pid) => fs.writeFileSync(record, JSON.stringify({ time: Date.now() - 10 * 60 * 1000, pid, port: freePort, profile, workers: 1, state: 'ready', token: 'gone', fingerprint: current }));
  crashed(process.pid);
  const held = JSON.parse(ctlStart().stdout.trim().split('\n').pop());
  assert.equal(held.state, 'profile-busy', 'a live pid keeps the profile: ' + JSON.stringify(held));
  assert.equal(read()?.pid, process.pid, 'the record is kept, nothing killed');
  crashed(deadPid);
  const replaced = ctlStart();
  const out = JSON.parse(replaced.stdout.trim().split('\n').pop());
  assert.notEqual(out.pid, deadPid, replaced.stdout);
  if (out.ok) assert.notEqual(read()?.pid, deadPid, 'a fresh daemon owns the record');
  else assert.equal(out.state, 'start-timeout', replaced.stdout + replaced.stderr); // no Chrome here
  cp.spawnSync(process.execPath, [ctl, 'stop', '--work', work], { encoding: 'utf8', timeout: 30000 });
  assert.equal(read(), null);
  console.log('ok (m) a crashed Warm Chrome is replaced through ctl start (dead pid only; a live pid is never touched)');
}

/* Page parking (speed idea 3): the real daemon/server.js with a fake Chrome (lib.launch) and a fake
   runJob, in a child process. A finished page is parked on the home page, and the next job on it
   gets parkedAt; the parking navigation is awaited before the job starts. */
async function parkingCases() {
  const parkWork = path.join(base, 'park-work'), parkProfile = path.join(base, 'park-profile');
  fs.mkdirSync(parkWork); fs.mkdirSync(parkProfile);
  const parkEvents = path.join(base, 'park-events.jsonl');
  const src = path.join(base, 'park-daemon.cjs');
  fs.writeFileSync(src, `
const fs=require('fs'),path=require('path');
const root=process.env.MS_ROOT,events=process.env.MS_EVENTS;
const log=e=>fs.appendFileSync(events,JSON.stringify(e)+'\\n');
const lib=require(path.join(root,'agent/core/lib.js'));
let n=0;
lib.launch=async()=>({newPage:async()=>{const id=++n;let url='about:blank',closed=false;log({ev:'newPage',page:id});return{_id:id,
 goto:async u=>{log({ev:'goto',page:id,url:u,t:Date.now()});await new Promise(r=>setTimeout(r,150));url=u},
 waitForSelector:async()=>{},url:()=>url,isClosed:()=>closed,close:async()=>{closed=true;log({ev:'close',page:id})},
 setUserAgent:async()=>{},setViewport:async()=>{},setExtraHTTPHeaders:async()=>{},removeAllListeners(){},
 target:()=>({createCDPSession:async()=>({send:async()=>({}),detach:async()=>{}})})}},
 on(){},process:()=>({pid:process.pid}),close:async()=>{}});
const job=require(path.join(root,'agent/vectorizer/job.js'));
job.runJob=async o=>{log({ev:'run',page:o.page._id,parkedAt:o.parkedAt,url:o.page.url(),png:o.png});if(/cancel/.test(o.png))return{state:'cancelled'};fs.writeFileSync(o.statusPath,JSON.stringify({state:'done'}))};
require(path.join(root,'agent/daemon/server.js')).main();
`);
  const child = cp.spawn(process.execPath, [src, '--profile', parkProfile, '--work', parkWork, '--workers', '1'], { env: Object.assign({}, process.env, { MS_ROOT: root, MS_EVENTS: parkEvents }), stdio: 'ignore' });
  fakes.push(child);
  const parkRecord = path.join(parkWork, 'agent-daemon.json');
  const info = () => { try { return JSON.parse(fs.readFileSync(parkRecord, 'utf8')); } catch { return null; } };
  await until(() => info()?.port);
  const { port, token } = info();
  const post = (url, body, key = token) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body || {});
    const req = require('node:http').request({ host: '127.0.0.1', port, path: url, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VB-Token': key } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end(data);
  });
  const status = (i) => path.join(base, 'park-status-' + i + '.json');
  const job = (i) => ({ png: 'x.png', out: base, profile: parkProfile, status: status(i) });
  const state = (i) => { try { return JSON.parse(fs.readFileSync(status(i), 'utf8')).state; } catch { return ''; } };
  assert.equal(await post('/run', job(1)), 202);
  await until(() => state(1) === 'done');
  await wait(100); // the panel notices 'done' 350 ms later at best
  assert.equal(await post('/run', job(2)), 202);
  await until(() => state(2) === 'done');
  const ev = evs(parkEvents);
  const runs = ev.filter((e) => e.ev === 'run');
  assert.equal(runs.length, 2);
  assert(runs[0].parkedAt > 0, 'the pre-warmed page is parked at start: ' + JSON.stringify(runs[0]));
  assert.equal(runs[0].url, 'https://vectorizer.ai/', 'its first job starts on the parked home page');
  assert.equal(runs[1].page, runs[0].page, 'the same pooled page is reused');
  assert(runs[1].parkedAt > 0, 'the reused page was parked: ' + JSON.stringify(runs[1]));
  assert.equal(runs[1].url, 'https://vectorizer.ai/', 'the job starts only after the parking navigation finished');
  assert(!ev.some((e) => e.ev === 'goto' && e.url === 'about:blank'), 'no about:blank between jobs: ' + JSON.stringify(ev));
  console.log('ok a finished Warm Chrome page is parked on the home page and the next job gets parkedAt');
  // Dynamic workers: another worker count resizes the pool in place, Chrome is never restarted.
  const pages = () => evs(parkEvents).filter((e) => e.ev === 'newPage').length;
  const before = pages();
  assert.equal(await post('/workers', { workers: 3 }, 'wrong'), 401, 'resize needs the token');
  assert.equal(await post('/workers', { workers: 3 }), 200);
  assert.equal(info().workers, 3, 'the record shows the new size');
  assert.equal(pages() - before, 2, 'two more pages pre-opened up to the cap');
  await wait(400);
  const grown = evs(parkEvents).filter((e) => e.ev === 'goto' && e.page > 1 && e.url === 'https://vectorizer.ai/');
  assert.equal(grown.length, 2, 'the new pages are parked too: ' + JSON.stringify(grown));
  assert(grown[1].t - grown[0].t >= 140, 'one after another, not in a burst: ' + JSON.stringify(grown));
  assert.equal(await post('/workers', { workers: 9 }), 200);
  assert.equal(info().workers, 4, 'the 1-4 clamp holds');
  // The real controller asked for 2: it resizes the running daemon instead of stopping it.
  const pid = info().pid;
  const out = cp.execFileSync(process.execPath, [path.join(root, 'agent/daemon/ctl.js'), 'start', '--profile', parkProfile, '--work', parkWork, '--workers', '2'], { encoding: 'utf8' });
  assert.equal(JSON.parse(out).workers, 2, out);
  assert.equal(info().pid, pid, 'same daemon process, not restarted');
  assert.equal(info().workers, 2);
  assert.equal(evs(parkEvents).filter((e) => e.ev === 'close').length, 2, 'the free pages above the new size are closed');
  assert.equal(await post('/run', job(3)), 202, 'the resized daemon still runs jobs');
  await until(() => state(3) === 'done');
  console.log('ok a worker-count change resizes the Warm Chrome pool in place (token, 1-4 clamp, ctl start)');
  // Stop: the job's status reads 'cancelled', the job ends quietly, the same daemon serves the next job.
  fs.writeFileSync(status(4), JSON.stringify({ state: 'cancelled', time: Date.now() }));
  assert.equal(await post('/run', Object.assign(job(4), { png: 'cancel.png' })), 202);
  await until(() => evs(parkEvents).some((e) => e.ev === 'run' && e.png === 'cancel.png'));
  assert.equal(state(4), 'cancelled', 'the accept never overwrites a cancelled status');
  assert.equal(await post('/run', job(5)), 202);
  await until(() => state(5) === 'done');
  assert.equal(info().pid, pid, 'Warm Chrome kept running after the Stop');
  console.log('ok after a Stop the job ends quietly and Warm Chrome serves the next job');
  await post('/stop').catch(() => { });
}

async function resizeFailCase() {
  // A resize the daemon cannot do (here /workers answers 500) must never stop it: its jobs keep running.
  const work = path.join(base, 'resize-fail'), profile = path.join(work, 'profile');
  fs.mkdirSync(profile, { recursive: true });
  const { codeFingerprint } = require(path.join(root, 'agent/daemon/fingerprint.js'));
  const fingerprint = codeFingerprint();
  const hits = [];
  const server = require('node:http').createServer((req, res) => {
    hits.push(req.method + ' ' + req.url);
    const body = req.url === '/health' ? { ok: true, pid: process.pid, profile, workers: 1, active: 1, state: 'ready', fingerprint, stale: false } : { ok: false };
    res.writeHead(req.url === '/health' ? 200 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const record = path.join(work, 'agent-daemon.json');
  fs.writeFileSync(record, JSON.stringify({ time: Date.now(), pid: process.pid, port: server.address().port, profile, workers: 1, state: 'ready', token: 'tok', fingerprint }));
  try {
    const out = await new Promise((resolve, reject) => cp.execFile(process.execPath, [path.join(root, 'agent/daemon/ctl.js'), 'start', '--profile', profile, '--work', work, '--workers', '3'], { encoding: 'utf8' }, (e, so) => e ? reject(e) : resolve(so)));
    const r = JSON.parse(out);
    assert.equal(r.workers, 1, out);
    assert.match(r.message, /kept with 1 workers/);
    assert(hits.includes('POST /workers'), hits.join(' '));
    assert(!hits.some((h) => h.startsWith('POST /stop')), 'no /stop after a failed resize: ' + hits.join(' '));
    assert(fs.existsSync(record), 'the daemon record is left alone');
  } finally { server.close(); }
  console.log('ok a failed resize keeps the running Warm Chrome (no /stop, jobs keep running)');
}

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
  let killed = false;
  const VB = {
    agentPaths: () => ({ work:'/fixture', profile:'/fixture/profile', status:'/fixture/agent-status.json' }),
    _isSafeStatusPath: () => true, readTextFile: p => data[p] || '',
    fromJSON: JSON.parse, toJSON: JSON.stringify, log() {}, _statusKey: () => 'fixture',
    agentStart: mode => { throw Error('Stop must not stop Warm Chrome: ' + mode); },
    _psLaunch: () => { killed = true; throw Error('must not kill daemon PID'); },
  };
  class FakeFile {
    constructor(p) { this.path = p; this.exists = !!data[p]; }
    open() { return true; } write(s) { data[this.path] = s; } close() { }
  }
  vm.runInNewContext(hostStop, { VB, File:FakeFile, Date, Number, parseInt, String });
  assert.equal(VB._agentStopPath('/fixture/agent-status-1-0.json'), 'ok');
  assert(!killed);
  assert.equal(JSON.parse(data['/fixture/agent-status-1-0.json']).state, 'cancelled', 'the job is told to stop');
  assert(data['/fixture/agent-daemon.json'], 'the daemon record is untouched');
  console.log('ok Stop cancels a Warm Chrome job and leaves Chrome warm (no daemon-stop, no taskkill)');

  {
    // R4a: one Stop with several active Warm Chrome items marks every active item cancelled and
    // never stops Warm Chrome; a finished item is left alone.
    const stopAll = hostSource.slice(hostSource.indexOf('VB._agentStopPath = function'), hostSource.indexOf('/* --- Safe updater bridge'));
    const files = {
      '/fixture/agent-status-9-0.json': JSON.stringify({ state:'vectorizing', time:Date.now(), pid:4321, viaDaemon:true }),
      '/fixture/agent-status-9-1.json': JSON.stringify({ state:'loading', time:Date.now(), pid:4321, viaDaemon:true }),
      '/fixture/agent-status-9-2.json': JSON.stringify({ state:'launching', time:Date.now(), pid:4321, viaDaemon:true }),
      '/fixture/agent-status-9-3.json': JSON.stringify({ state:'done', time:Date.now(), pid:4321, viaDaemon:true, svgPath:'x.svg' }),
      '/fixture/agent-daemon.json': JSON.stringify({ time:Date.now(), pid:4321, port:12345, token:'fixture' }),
    };
    const stops = [];
    const VB2 = {
      agentPaths: () => ({ work:'/fixture', profile:'/fixture/profile', status:'/fixture/agent-status.json' }),
      _isSafeStatusPath: () => true, readTextFile: p => files[p] || '',
      fromJSON: JSON.parse, toJSON: JSON.stringify, log() {}, _statusKey: () => 'fixture',
      agentStart: mode => { stops.push(mode); return 'started'; },
      _psLaunch: () => { throw Error('must not kill daemon PID'); },
    };
    class File2 { constructor(p) { this.path = p; } open() { return true; } write(s) { files[this.path] = s; } close() { } }
    class Folder2 {
      constructor(p) { this.path = p; this.exists = true; }
      getFiles(filter) { return Object.keys(files).map(p => ({ name: p.split('/').pop(), fsName: p })).filter(filter); }
    }
    vm.runInNewContext(stopAll, { VB: VB2, File: File2, Folder: Folder2, Date, Number, parseInt, String, decodeURIComponent });
    assert.equal(VB2.agentStopAll(), 'ok');
    assert.deepEqual(stops, [], 'no daemon-stop on Stop: ' + stops.join(','));
    for (const i of [0, 1, 2]) assert.equal(JSON.parse(files['/fixture/agent-status-9-' + i + '.json']).state, 'cancelled', 'item ' + i);
    assert.equal(JSON.parse(files['/fixture/agent-status-9-3.json']).state, 'done', 'a finished item is untouched');
    // A single-item stop: cancelled too, still no daemon-stop.
    files['/fixture/agent-status-9-0.json'] = JSON.stringify({ state:'vectorizing', time:Date.now(), pid:4321, viaDaemon:true });
    assert.equal(VB2.agentStop('/fixture/agent-status-9-0.json'), 'ok');
    assert.equal(JSON.parse(files['/fixture/agent-status-9-0.json']).state, 'cancelled');
    assert.deepEqual(stops, []);
    console.log('ok R4a: one Stop cancels every active Warm Chrome item and keeps Chrome warm');
  }

  {
    // Stop fix (A+B+C): leftovers without a positive owner are never killed, a scoped Stop touches
    // only the batch's own files, and a one-shot run is ended by command line, never by a stored pid.
    const stopAll = hostSource.slice(hostSource.indexOf('VB._agentStopPath = function'), hostSource.indexOf('/* --- Safe updater bridge'));
    const now = Date.now();
    const files = {};
    const reset = () => {
      for (const k of Object.keys(files)) delete files[k];
      Object.assign(files, {
        '/fixture/agent-daemon.json': JSON.stringify({ time: now, pid: 4321, port: 12345, token: 'fixture' }),
        // 16:50-style leftovers: a 'result' with no marker and the pid of a daemon that is gone,
        // and a viaDaemon status from that earlier daemon.
        '/fixture/agent-status-1-0.json': JSON.stringify({ state: 'result', time: now, pid: 31980 }),
        '/fixture/agent-status-1-1.json': JSON.stringify({ state: 'vectorizing', time: now, pid: 31980, viaDaemon: true }),
        // The current batch.
        '/fixture/agent-status-2-0.json': JSON.stringify({ state: 'vectorizing', time: now, pid: 4321, viaDaemon: true }),
        '/fixture/agent-status-2-1.json': JSON.stringify({ state: 'vectorizing', time: now, pid: 999, oneShot: true }),
      });
    };
    const stops = [], launches = [];
    const VB3 = {
      agentPaths: () => ({ work: '/fixture', profile: '/fixture/profile', status: '/fixture/agent-status.json' }),
      _isSafeStatusPath: (p, sp) => String(sp).indexOf('/fixture/agent-status') === 0, readTextFile: p => files[p] || '',
      fromJSON: JSON.parse, toJSON: JSON.stringify, log() {}, _statusKey: sp => String(sp).split('/').pop(),
      agentStart: mode => { stops.push(mode); return 'started'; },
      _psLaunch: (p, key, body) => { launches.push({ key, body }); return 'ok'; },
    };
    class File3 { constructor(p) { this.path = p; } open() { return true; } write(s) { files[this.path] = s; } close() { } }
    class Folder3 {
      constructor(p) { this.exists = true; }
      getFiles(filter) { return Object.keys(files).map(p => ({ name: p.split('/').pop(), fsName: p })).filter(filter); }
    }
    vm.runInNewContext(stopAll, { VB: VB3, File: File3, Folder: Folder3, Date, Number, parseInt, String, decodeURIComponent });
    const state = (k) => JSON.parse(files['/fixture/agent-status-' + k + '.json']).state;

    // (1) Unmarked or earlier-daemon leftovers: cancelled, no process touched, no daemon-stop.
    reset();
    delete files['/fixture/agent-status-2-0.json']; delete files['/fixture/agent-status-2-1.json'];
    // A sign-in window's status (it has its own cancel): Stop's folder walk never touches it.
    files['/fixture/agent-status-signin-abc.json'] = JSON.stringify({ state: 'loginOpen', time: now, pid: 16460, browserPid: 16461 });
    assert.equal(VB3.agentStopAll(), 'ok');
    assert.deepEqual([stops, launches], [[], []], 'no kill and no daemon-stop for leftovers or sign-in');
    assert.deepEqual([state('1-0'), state('1-1'), state('signin-abc')], ['cancelled', 'cancelled', 'loginOpen']);

    // (2) A scoped Stop touches only the listed files of the current batch.
    reset(); stops.length = 0; launches.length = 0;
    const scope = encodeURIComponent(JSON.stringify(['/fixture/agent-status-2-0.json', '/fixture/agent-status-2-1.json', 'C:/elsewhere/agent-status-9-9.json']));
    assert.equal(VB3.agentStopAll(scope), 'ok');
    assert.deepEqual(stops, [], 'the current Warm Chrome item is cancelled, Chrome is not stopped');
    assert.deepEqual([state('2-0'), state('2-1')], ['cancelled', 'cancelled']);
    assert.deepEqual([state('1-0'), state('1-1')], ['result', 'vectorizing'], 'files outside the list are untouched');

    // (3) The one-shot item is ended by command line (run.js + its status path), never by its stored pid.
    assert.equal(launches.length, 1);
    const body = launches[0].body;
    assert(/run\.js/.test(body) && body.indexOf("'/fixture/agent-status-2-1.json'") >= 0, body);
    assert(body.indexOf('/PID $_.ProcessId /T /F') >= 0, 'tree kill of the matched process');
    assert(!/\/PID\s+\d/.test(body), 'never a pid from the status file: ' + body);

    // An empty list (a batch with nothing started) stops nothing.
    reset(); stops.length = 0; launches.length = 0;
    assert.equal(VB3.agentStopAll(encodeURIComponent('[]')), 'ok');
    assert.deepEqual([stops, launches, state('2-0')], [[], [], 'vectorizing']);
    console.log('ok Stop: leftovers are never killed, scope is the current batch, one-shot runs end by command line');
  }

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
    fs.rmSync(record);
    await fingerprintCases();
    await parkingCases();
    await resizeFailCase();
  } finally {
    try { daemon.kill(); } catch { }
    for (const d of fakes) { try { d.kill(); } catch { } }
    const target = path.resolve(base);
    // A just-killed child can still hold the folder for a moment on Windows.
    if (target.startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(target, { recursive:true, force:true, maxRetries:10, retryDelay:200 });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
