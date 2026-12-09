/* Daemon control: start/stop/status for the warm Chrome daemon.
   Usage:
     node daemon-ctl.js start --profile <dir> --work <dir> [--workers N]
     node daemon-ctl.js stop  --work <dir>
     node daemon-ctl.js status --work <dir>
*/
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { parseArgs, writeJsonAtomic, readJsonFile, setAsideUnreadableRecord } = require('../core/lib');
const { isStale } = require('./fingerprint');

function infoPathFor(args) {
  if (args.info) return args.info;
  const work = args.work || (args.profile ? path.dirname(args.profile) : '');
  return work ? path.join(work, 'agent-daemon.json') : '';
}

function readInfo(p) { try { return readJsonFile(p); } catch (e) { return null; } }
function alive(pid) {
  const n = Number(pid);
  if (!Number.isSafeInteger(n) || n <= 0) return false;
  try { process.kill(n, 0); return true; }
  catch (e) { return !e || e.code !== 'ESRCH'; }
}
function processesAlive(info) { return !!info && (alive(info.pid) || alive(info.browserPid)); }
function hasProcessIdentity(info) { return !!info && (Number.isSafeInteger(Number(info.pid)) && Number(info.pid) > 0); }
function removeIfSame(p, info) {
  const current = readInfo(p);
  if (current && info && current.pid === info.pid && current.token === info.token) {
    try { fs.unlinkSync(p); } catch (e) { }
  }
}
function markStopping(p, info) {
  const current = readInfo(p);
  if (!current || current.pid !== info.pid || current.token !== info.token) return;
  // Only a hint for the host: a failed write must not skip the /stop that follows.
  try { writeJsonAtomic(p, { ...current, state: 'stopping', time: Date.now() }); } catch (e) { }
}
async function waitForExit(info, timeoutMs) {
  if (!hasProcessIdentity(info)) return false;
  const deadline = Date.now() + timeoutMs;
  while (processesAlive(info) && Date.now() < deadline) await new Promise(r => setTimeout(r, 150));
  return !processesAlive(info);
}

function reqJson(method, port, urlPath, timeoutMs, body, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, timeout: timeoutMs || 2000, headers: headers || {} }, res => {
      let out = ''; res.on('data', c => out += c); res.on('end', () => { try { resolve(JSON.parse(out)); } catch (e) { resolve(null); } });
    });
    req.on('timeout', () => { try { req.destroy(); } catch (e) {} reject(new Error('timeout')); });
    req.on('error', reject); req.end(body);
  });
}

async function main() {
  const args = parseArgs(process.argv);
  const cmd = (process.argv[2] && !process.argv[2].startsWith('--')) ? process.argv[2] : (args.cmd || '');
  const ip = infoPathFor(args);
  if (!ip) throw new Error('missing --work/--profile/--info');
  let info = readInfo(ip);

  if (cmd === 'status') {
    if (!info || !info.port) { console.log(JSON.stringify({ ok: false, state: 'stopped' })); return; }
    try { console.log(JSON.stringify(await reqJson('GET', info.port, '/health', 1500))); }
    catch (e) { console.log(JSON.stringify({ ok: false, state: 'stale' })); }
    return;
  }
  if (cmd === 'stop') {
    function finish(ok, state) {
      const result = JSON.stringify({ ok, state });
      if (args.result) {
        const tmp = args.result + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, result);
        fs.renameSync(tmp, args.result);
      }
      console.log(result);
      if (!ok) process.exitCode = 1;
    }
    if (!info) {
      const bad = fs.existsSync(ip);
      finish(!bad, bad ? 'profile-unknown' : 'stopped');
      return;
    }
    let owner = info;
    if (!hasProcessIdentity(owner)) { finish(false, 'profile-unknown'); return; }
    const deadline = Date.now() + 12000;
    // The start reservation may still belong to ctl; wait for its daemon to publish IPC.
    while (!owner.port && owner.state === 'starting' && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 150));
      const current = readInfo(ip);
      if (current && current.profile === owner.profile && hasProcessIdentity(current)) owner = current;
      if (!processesAlive(owner)) break;
    }
    if (owner.port && processesAlive(owner)) {
      try {
        const health = await reqJson('GET', owner.port, '/health', 1500);
        if (health?.ok && health.pid === owner.pid && health.profile === owner.profile) {
          if (args.result && Number(health.active) > 0) { finish(false, 'profile-busy'); return; }
          markStopping(ip, owner);
          await reqJson('POST', owner.port, '/stop', 2000);
        }
      } catch (e) { }
    }
    if (await waitForExit(owner, 12000)) {
      if (args.result && owner.state === 'starting' && !owner.browserPid && fs.existsSync(ip)) {
        finish(false, 'profile-unknown');
        return;
      }
      removeIfSame(ip, owner);
      const released = !fs.existsSync(ip);
      finish(released, released ? 'stopped' : 'profile-busy');
    } else {
      // Preserve a pointer while the profile may still be owned. Never kill an unverified PID.
      try { fs.writeFileSync(ip, JSON.stringify({ ...owner, state: 'stopping', time: Date.now() }), { flag: 'wx' }); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
      finish(false, 'stop-timeout');
    }
    return;
  }
  if (cmd === 'start') {
    const profile = args.profile;
    const work = args.work || path.dirname(profile);
    if (!profile) throw new Error('missing --profile');
    if (!info && fs.existsSync(ip)) {
      // An unreadable record: move it aside only when no daemon or Chrome can own the profile.
      const healed = await setAsideUnreadableRecord(ip, profile);
      info = readInfo(ip);
      // readable: another caller healed it meanwhile; the record it left goes through the normal checks below.
      if (!healed.healed && !(healed.readable && info)) { console.log(JSON.stringify({ ok: false, state: 'profile-unknown', message: healed.message })); process.exitCode = 1; return; }
    }
    let workers = parseInt(args.workers, 10);
    if (!isFinite(workers) || workers < 1) workers = 1;
    if (workers > 4) workers = 4;
    let restarted = '';
    if (info && info.port) {
      try {
        const h = await reqJson('GET', info.port, '/health', 1500);
        if (h && h.ok) {
          const cur = parseInt(h.workers || info.workers || 1, 10);
          // A daemon started before an update runs old code: restart it, but never mid-run.
          const codeStale = isStale(h);
          if (cur === workers && !codeStale) { console.log(JSON.stringify(h)); return; }
          if (!codeStale) {
            // Another worker count: resize the running pool. Never stop an up-to-date daemon for it,
            // even when the resize fails: its running jobs would die. The batch uses the pages it has.
            let r = null;
            if (info.token) {
              try { r = await reqJson('POST', info.port, '/workers', 15000, JSON.stringify({ workers }), { 'Content-Type': 'application/json', 'X-VB-Token': String(info.token) }); } catch (e) { }
            }
            if (r && r.ok && Number(r.workers) === workers) { console.log(JSON.stringify(Object.assign({}, h, { workers }))); return; }
            console.log(JSON.stringify(Object.assign({}, h, { message: 'Warm Chrome kept with ' + cur + ' workers: resize to ' + workers + ' failed' })));
            return;
          }
          if (codeStale && Number(h.active) > 0) { console.log(JSON.stringify({ ok: false, state: 'stale-busy', active: h.active })); process.exitCode = 1; return; }
          if (codeStale) restarted = 'Warm Chrome restarted: code updated';
          markStopping(ip, info);
          try { await reqJson('POST', info.port, '/stop', 2000); } catch (e) { }
          if (!(await waitForExit(info, 12000))) {
            console.log(JSON.stringify({ ok: false, state: 'stop-timeout' })); process.exitCode = 1; return;
          }
          removeIfSame(ip, info);
        }
      } catch (e) {}
    }
    if (readInfo(ip)) {
      if (!hasProcessIdentity(info)) { console.log(JSON.stringify({ ok: false, state: 'profile-unknown' })); process.exitCode = 1; return; }
      if (processesAlive(info)) { console.log(JSON.stringify({ ok: false, state: 'profile-busy', pid: info.pid })); process.exitCode = 1; return; }
      removeIfSame(ip, info);
    }
    if (readInfo(ip)) { console.log(JSON.stringify({ ok: false, state: 'profile-busy' })); process.exitCode = 1; return; }
    fs.mkdirSync(work, { recursive: true });
    // Reserve the profile before spawning; two panel requests must not launch two Chromes.
    try { fs.writeFileSync(ip, JSON.stringify({ time: Date.now(), pid: process.pid, profile, state: 'starting', workers }), { flag: 'wx' }); }
    catch (e) { console.log(JSON.stringify({ ok: false, state: 'profile-busy' })); process.exitCode = 1; return; }
    const child = spawn(process.execPath, [path.join(__dirname, 'server.js'), '--profile', profile, '--work', work, '--info', ip, '--workers', String(workers)], {
      detached: true, stdio: 'ignore', cwd: __dirname, windowsHide: true
    });
    child.unref();
    // The reservation above stays the start lock; the child's pid goes in through tmp + rename, so a
    // reader (run.js, the host) never sees this record empty or half-written. A failed write must not
    // end ctl: the reservation would keep ctl's dead pid while the server runs on, and the next start
    // would take it for dead and launch a second server. Retry while the record is still ours.
    const pidRecord = () => ({ time: Date.now(), pid: child.pid, profile, state: 'starting', workers });
    let pidWritten = false;
    try { writeJsonAtomic(ip, pidRecord()); pidWritten = true; } catch (e) { }
    // wait briefly for info file
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 200));
      if (!pidWritten) {
        const own = readInfo(ip);
        if (own && own.pid !== process.pid) pidWritten = true; // the server published its record
        else if (own) { try { writeJsonAtomic(ip, pidRecord()); pidWritten = true; } catch (e) { } }
      }
      const ni = readInfo(ip);
      if (ni && ni.port && ni.pid === child.pid) { console.log(JSON.stringify(Object.assign({ ok: true, state: 'starting', port: ni.port, pid: ni.pid, workers: ni.workers || workers }, restarted ? { message: restarted } : {}))); return; }
    }
    if (!alive(child.pid)) removeIfSame(ip, { pid: child.pid, token: undefined });
    console.log(JSON.stringify({ ok: false, state: 'start-timeout', pid: child.pid, profileBusy: alive(child.pid) }));
    process.exitCode = 1;
    return;
  }
  throw new Error('usage: node daemon-ctl.js start|stop|status --profile <dir> --work <dir> [--workers N]');
}

if (require.main === module) {
  main().catch(e => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = { infoPathFor, main };

