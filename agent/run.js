/* Headless vectorizer run (smart entrypoint).
   - If a warm daemon is healthy for this profile, runs the job via it (fast).
   - Otherwise runs the job in-process (one-shot, original behavior).
   - If --no-daemon is passed, skips daemon attempt.

   Usage:
     node run.js --png <file> --out <dir> --profile <dir> --status <file>
                 [--timeout <ms>] [--debug <dir>] [--work <dir>] [--no-daemon]
*/
const fs = require('fs');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const { isStale } = require('./daemon/fingerprint');
// Every write here is for this job's status file: never overwrite a Stop's 'cancelled'.
// oneShot: written by this run.js process, which Stop may end (matched by its command line).
const { writeJobStatus, readJsonFile, setAsideUnreadableRecord } = require('./lib');
const writeStatus = (statusPath, payload) => writeJobStatus(statusPath, Object.assign({ oneShot: true }, payload));

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) { out[key] = next; i++; }
      else { out[key] = 'true'; }
    }
  }
  return out;
}

function fail(statusPath, message, extra) {
  const body = Object.assign({ state: 'error', message: String(message || 'unknown error') }, extra || {});
  writeStatus(statusPath, body);
}

process.on('uncaughtException', (e) => {
  try { const a = parseArgs(process.argv); fail(a.status, 'uncaught: ' + (e && e.stack ? e.stack : e)); } catch (e2) { }
  process.exit(1);
});
process.on('unhandledRejection', (e) => {
  try { const a = parseArgs(process.argv); fail(a.status, 'unhandled: ' + (e && e.stack ? e.stack : e)); } catch (e2) { }
  process.exit(1);
});

function httpJson(method, port, urlPath, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}, timeout: timeoutMs || 5000 }, (res) => {
      let out = '';
      res.on('data', c => out += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: out ? JSON.parse(out) : null }); }
        catch (e) { resolve({ status: res.statusCode, body: null, raw: out }); }
      });
    });
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} reject(new Error('timeout')); });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function readStatusFile(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}
async function pollStatusFile(statusPath, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 330000);
  let lastState = '';
  while (Date.now() < deadline) {
    const s = readStatusFile(statusPath);
    if (s && s.state) {
      lastState = s.state;
      if (s.state === 'done' || s.state === 'error' || s.state === 'loginRequired' || s.state === 'loginClosed' || s.state === 'cancelled') return s;
    }
    await new Promise(r => setTimeout(r, 450));
  }
  return { state: 'error', message: 'Timed out waiting for daemon result' + (lastState ? (' (last: ' + lastState + ')') : '') + '.' };
}

/* The warm daemon writes agent-daemon.json before it can answer /health (Chrome is
   launched first), and every job in a parallel batch reads that file at the same
   moment. Deleting it on the first unanswered probe made the sibling jobs decide the
   daemon was gone and start their own Chrome on the same profile - the profile-lock
   pile-up that showed up as "stuck: starting". So wait briefly for a warm daemon and
   only drop the file once it is genuinely stale. */
const DAEMON_WAIT_MS = 20000;
// A daemon that is still starting (record without a port) gets this long from the start of its
// start (the record's time), shared by every job: Chrome's launch cap is 60 s.
const DAEMON_START_WAIT_MS = 75000;
const DAEMON_STALE_MS = 3 * 60 * 1000;
function daemonProcessAlive(info) {
  const pids = [info && info.pid, info && info.browserPid];
  return pids.some(pid => {
    const n = Number(pid);
    if (!Number.isSafeInteger(n) || n <= 0) return false;
    try { process.kill(n, 0); return true; }
    catch (e) { return e && e.code === 'EPERM'; }
  });
}
function forgetExitedDaemon(infoPath, info) {
  try {
    const current = readJsonFile(infoPath);
    if (current.pid === info.pid && current.token === info.token && !daemonProcessAlive(current)) fs.unlinkSync(infoPath);
  } catch (e) { }
}

async function waitForDaemonHealth(info, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const h = await httpJson('GET', info.port, '/health', null, 1200);
      if (h && h.body && h.body.ok) return h.body;
    } catch (e) { /* port not listening yet */ }
    if (Date.now() >= deadline) return null;
    await new Promise(r => setTimeout(r, 400));
  }
}

const CTL = path.join(__dirname, 'daemon', 'ctl.js');
function startDaemon(work, profile, workers) {
  // ctl start waits until the new daemon publishes its port, or reports why it could not.
  cp.spawnSync(process.execPath, [CTL, 'start', '--work', work, '--profile', profile, '--workers', String(workers)], { windowsHide: true, timeout: 90000 });
}
function readRecord(p) { try { return readJsonFile(p); } catch (e) { return null; } }
/* The record is rewritten in place at times (ctl's start reservation, writeJsonAtomic's fallback while
   a reader holds the file, the host's guard), and a held file blocks reads for a moment on Windows.
   So an unreadable record is retried briefly before it counts. 'missing' only on ENOENT: a record
   that stays unreadable is never taken as "no daemon". */
async function readRecordSettled(p, deps = {}) {
  const tries = deps.recordTries || 8, gap = deps.recordRetryMs || 250;
  for (let i = 0; ; i++) {
    try { return { info: readJsonFile(p) }; }
    catch (e) {
      if (e && e.code === 'ENOENT') return { missing: true };
      if (i >= tries - 1) return { unreadable: true };
    }
    await sleep(gap);
  }
}
/* One restarter per profile. A lock is free again when its run.js died, or when it is older
   than a whole restart may take (an empty or partial file, a reused pid). */
function takeLock(lock, maxAgeMs, retry = true) {
  try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); return true; }
  catch (e) {
    if (e.code !== 'EEXIST' || !retry) return false;
    const pid = parseInt((() => { try { return fs.readFileSync(lock, 'utf8'); } catch (e2) { return ''; } })(), 10);
    let age = 0;
    try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch (e4) { }
    if ((pid > 0 && !daemonProcessAlive({ pid })) || age > maxAgeMs) { try { fs.unlinkSync(lock); } catch (e3) { } return takeLock(lock, maxAgeMs, false); }
    return false;
  }
}
const sleep = ms => new Promise(res => setTimeout(res, ms));
// Refreshes 'launching' so the panel's age check (180 s on s.time) never fires mid-restart.
function markRestarting(args) {
  writeStatus(args.status, { state: 'launching', message: 'Waiting for Warm Chrome to restart (code updated)...', time: Date.now() });
}
function waitingForRestart(args) {
  markRestarting(args);
  return sleep(900);
}

// Wait until the old daemon's runs finish, then stop it through daemon-ctl (never taskkill).
async function drainAndStop(args, info, infoPath, work, deadline) {
  const result = path.join(work, 'daemon-stop-' + process.pid + '.json');
  while (Date.now() < deadline) {
    // Someone else (another run.js, the panel, an update) is already stopping or replaced it.
    const cur = readRecord(infoPath);
    if (!cur || cur.state === 'stopping' || cur.pid !== info.pid || cur.token !== info.token) return null;
    const h = await waitForDaemonHealth(info, 3000);
    if (!h) {
      if (info.pid && !daemonProcessAlive(info)) { forgetExitedDaemon(infoPath, info); return null; }
      return { state: 'error', message: 'Warm Chrome is not answering but may still own this profile. Stop it and retry.' };
    }
    if (!(Number(h.active) > 0)) {
      cp.spawnSync(process.execPath, [CTL, 'stop', '--work', work, '--result', result], { windowsHide: true, timeout: 30000 });
      let r = null;
      try { r = JSON.parse(fs.readFileSync(result, 'utf8')); } catch (e) { }
      try { fs.unlinkSync(result); } catch (e) { }
      if (r && r.ok) return null;
      // profile-busy: a run slipped in between the probe and the stop; wait for it.
      if (!r || r.state !== 'profile-busy') return { state: 'error', message: 'Warm Chrome runs old code and could not be stopped (' + (r ? r.state : 'no answer') + '). Stop it and retry.' };
    }
    await waitingForRestart(args);
  }
  return { state: 'error', message: 'Warm Chrome still runs old code and stayed busy. Wait, then retry.' };
}

/* A daemon started before an update runs old code. Never post to it and never fall back to
   a one-shot Chrome on its profile: one caller (lock) drains, stops and restarts it through
   daemon-ctl; every caller then posts its job to the fresh daemon through the normal path. */
async function restartStaleDaemon(args, info, infoPath, work, timeoutMs, deps) {
  if (args.staleRetry) return { state: 'error', message: 'Warm Chrome still runs old code after a restart. Stop it and retry.' };
  const deadline = Date.now() + timeoutMs;
  const lock = path.join(work, 'agent-daemon-restart.lock');
  while (!takeLock(lock, timeoutMs)) {
    if (Date.now() > deadline) return { state: 'error', message: 'Warm Chrome restart did not finish. Wait, then retry.' };
    await waitingForRestart(args);
  }
  let failure = null;
  try {
    const cur = readRecord(infoPath);
    const same = !!cur && cur.pid === info.pid && cur.token === info.token;
    if (same) failure = await drainAndStop(args, info, infoPath, work, deadline);
    // Another caller restarted it already when the record changed; start only if needed.
    if (!failure && (same || !cur)) { markRestarting(args); await (deps.startDaemon || startDaemon)(work, args.profile, info.workers || 1); }
  } finally {
    try { fs.unlinkSync(lock); } catch (e) { }
  }
  if (failure) return failure;
  const until = Date.now() + 60000;
  // Wait while a daemon is starting or still stopping, so the retry sees the settled state.
  for (let rec = readRecord(infoPath); rec && (!rec.port || rec.state === 'stopping') && rec.pid && daemonProcessAlive(rec) && Date.now() < until; rec = readRecord(infoPath)) { markRestarting(args); await sleep(300); }
  return tryDaemon(Object.assign({}, args, { staleRetry: true }), deps);
}

async function tryDaemon(args, deps = {}) {
  const noDaemon = args['no-daemon'] || args.noDaemon;
  const work = args.work || (args.profile ? path.dirname(args.profile) : '');
  if (!work) return null;
  const infoPath = path.join(work, 'agent-daemon.json');
  const first = await readRecordSettled(infoPath, deps);
  if (first.missing) return null;
  if (first.unreadable) {
    // Persistently unreadable: move it aside only when no daemon or Chrome can own the profile.
    const healed = await (deps.setAside || setAsideUnreadableRecord)(infoPath, args.profile, deps.setAsideOpts || {});
    if (healed.healed) return null;
    // Another caller healed it meanwhile (moved it aside, or a new start wrote it): take the normal path once.
    if (healed.readable && !deps._reread) return tryDaemon(args, Object.assign({}, deps, { _reread: true }));
    return { state: 'error', message: healed.message || 'Warm Chrome record is unreadable; cannot confirm the profile is free.' };
  }
  let info = first.info;
  if (!info || typeof info !== 'object') return { state: 'error', message: 'Warm Chrome record has no usable identity; profile state is unknown.' };
  if (info.profile && args.profile && path.resolve(info.profile) !== path.resolve(args.profile)) return null;
  if (noDaemon) {
    if (info.pid && !daemonProcessAlive(info)) { forgetExitedDaemon(infoPath, info); return null; }
    return { state: 'error', message: 'Warm Chrome may own this profile. Stop it before a one-shot run.' };
  }
  if (info.state === 'stopping') {
    if (info.pid && !daemonProcessAlive(info)) { forgetExitedDaemon(infoPath, info); return null; }
    return { state: 'error', message: 'Warm Chrome is stopping. Wait for its browser to exit before retrying.' };
  }
  if (!info.port) {
    if (info.pid && !daemonProcessAlive(info)) { forgetExitedDaemon(infoPath, info); return null; }
    // Starting: wait for it (bounded) instead of a one-shot Chrome on the same profile.
    const began = Number(info.time) > 0 && Number(info.time) <= Date.now() ? Number(info.time) : Date.now();
    const until = began + (deps.startWaitMs || DAEMON_START_WAIT_MS);
    while (!info.port && Date.now() < until) {
      try { writeStatus(args.status, { state: 'launching', message: 'Waiting for Warm Chrome to start...', time: Date.now() }); } catch (e) {}
      await sleep(deps.startPollMs || 500);
      const read = await readRecordSettled(infoPath, deps);
      if (read.missing) return null; // the start failed and released the profile: a one-shot run is safe
      if (read.unreadable) continue; // never proof the profile is free; the deadline below still holds
      const cur = read.info;
      if (!cur || typeof cur !== 'object') continue;
      if (cur.pid && !cur.port && !daemonProcessAlive(cur)) { forgetExitedDaemon(infoPath, cur); return null; }
      info = cur;
    }
    if (!info.port) return { state: 'error', message: 'Warm Chrome is starting or its profile is still in use. Wait for it to stop before retrying.' };
  }
  const fresh = Number(info.time || 0) > 0 && (Date.now() - Number(info.time || 0)) < DAEMON_STALE_MS;
  const health = await waitForDaemonHealth(info, fresh ? DAEMON_WAIT_MS : 3000);
  if (!health) {
    if (info.pid && !daemonProcessAlive(info)) { forgetExitedDaemon(infoPath, info); return null; }
    return { state: 'error', message: 'Warm Chrome is not answering but may still own this profile. Stop it and retry.' };
  }
  const jobTimeout = Math.max(60000, (parseInt(args.timeout, 10) || 300000) + 30000);
  if (isStale(health)) return restartStaleDaemon(args, info, infoPath, work, jobTimeout, deps);
  const job = {
    png: args.png, out: args.out, profile: args.profile, status: args.status,
    timeout: parseInt(args.timeout, 10) || 300000, debug: args.debug || '', work,
    token: info.token || ''
  };
  const deadline = Date.now() + 120000; // wait for a slot
  while (Date.now() < deadline) {
    try {
      // Short request timeout: daemon should ack quickly (async /run v2) or reply 503.
      const r = await httpJson('POST', info.port, '/run', job, 8000);
      // A restarted daemon may own the same profile. Recheck before any fallback.
      if (r && r.status === 401) return { state: 'error', message: 'Warm Chrome restarted during this run. Retry after it is ready.' };
      if (r && r.body && r.body.stale) return restartStaleDaemon(args, info, infoPath, work, jobTimeout, deps);
      if (r && (r.status === 409 || r.status === 503)) {
        try { writeStatus(args.status, { state: 'launching', message: 'Waiting for a warm Chrome slot...', time: Date.now() }); } catch (e) {}
        await new Promise(res => setTimeout(res, 900));
        continue;
      }
      if (r && r.body && (r.body.accepted || r.status === 202 || r.body.viaDaemon)) {
        return await pollStatusFile(args.status, jobTimeout);
      }
      if (r && r.body && r.body.state) return r.body;
      return { state: 'error', message: 'Daemon returned an unexpected response.' };
    } catch (e) {
      // A failed POST is not proof the daemon is gone: it may be mid-start while a
      // sibling item is already using it. Only drop the pointer when /health also
      // fails, otherwise the next item in the batch would launch a second Chrome on
      // the same profile (the profile-lock pile-up).
      const stillUp = await waitForDaemonHealth(info, 4000);
      if (!stillUp && info.pid && !daemonProcessAlive(info)) { forgetExitedDaemon(infoPath, info); return null; }
      return { state: 'error', message: 'Warm Chrome stopped answering while its profile may still be in use. Wait and retry.' };
    }
  }
  return { state: 'error', message: 'Vectorizer daemon stayed busy. Reduce parallel workers or wait, then retry.' };
}

async function main() {
  const args = parseArgs(process.argv);
  const t0 = Date.now();
  try {
    if (!args.png || !args.out || !args.profile || !args.status) {
      writeStatus(args.status || '', { state: 'error', message: 'Missing --png/--out/--profile/--status.' });
      process.exit(1);
    }
    // Host/launcher writes a "starting" marker; keep status fresh even before daemon/job progress.
    try { writeStatus(args.status, { state: 'starting' }); } catch (e) {}
    let result = null;
    try { result = await tryDaemon(args); }
    catch (e) { result = { state: 'error', message: 'Could not confirm the warm Chrome profile is free: ' + (e.message || e) }; }
    if (result && result.state) {
      const out = Object.assign({}, result);
      if (!out.time) out.time = Date.now();
      if (out.state === 'done' && !out.viaDaemon) out.viaDaemon = false;
      try { writeStatus(args.status, out); } catch (e) {}
      process.exit(out.state === 'done' ? 0 : 1);
    }
    // One-shot fallback (only when daemon missing/unreachable)
    let runJob;
    try { ({ runJob } = require('./job')); }
    catch (e) { throw new Error('Agent failed to load: ' + (e && e.message ? e.message : e) + '. Check agent-log.txt.'); }
    result = await runJob(Object.assign({}, args, { statusPath: args.status }));
    process.exit(result && result.state === 'done' ? 0 : 1);
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    try { writeStatus(args.status, { state: 'error', message: msg, time: Date.now() }); } catch (e2) {}
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { tryDaemon, daemonProcessAlive };
