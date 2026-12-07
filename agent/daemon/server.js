/* Warm Chrome daemon for Vectorizer Bridge (v2: bounded page pool).
   Keeps a headless browser and a pool of reusable pages on the signed-in
   profile so per-run cold launch/profile-attach cost is avoided, and batch
   jobs can run in parallel (bounded by --workers) without extra profile locks.

   IPC: HTTP on 127.0.0.1, port written to <work>/agent-daemon.json.
   Endpoints:
     GET  /health  -> { ok, pid, busy, active, workers, browserPid, profile, state, fingerprint, stale }
     POST /run     -> runs one vectorize job (JSON body = run args), returns status JSON
                      503 when all workers are busy (caller may retry/fallback), or
                      503 { stale: true } once the agent code on disk no longer matches
                      the fingerprint taken at startup (daemon/ctl.js or run.js restart it)
     POST /signin-check -> { state: signedIn|signedOut|unknown, reason } on a pooled page
     POST /workers -> { workers } resizes the page pool in place (1-4, token required)
     POST /stop    -> stops daemon and browser

   Notes:
   - Exclusive to the vectorizer-profile while running. Visible sign-in/login
     uses the same profile, so the host stops the daemon before launching login.
   - Jobs run on independent pages; each job gets its own CDP/Fetch session.
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SITE, UA, writeJobStatus, writeJsonAtomic, parseArgs, launch, sanitizeProfile } = require('../core/lib');
const { runJob, makeRunError } = require('../vectorizer/job');
const { codeFingerprint } = require('./fingerprint');

// One stray rejection must never take the warm daemon (and every parallel job) down.
process.on('unhandledRejection', (e) => {
  try { console.error('unhandledRejection:', e && e.stack ? e.stack : e); } catch (e2) {}
});

function readJson(req, max = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > max) { try { req.destroy(); } catch (e) {} reject(new Error('body too large')); } });
    req.on('end', () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('bad json body')); }
    });
    req.on('error', reject);
  });
}

/* The panel submits jobs straight to this process over localhost HTTP instead of
   spawning a VBS -> cmd -> node chain per item, so the responses have to be
   readable from a CEP page (file:// origin sends Origin: null). */
function send(res, code, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-VB-Token',
    'Access-Control-Max-Age': '600'
  });
  res.end(data);
}

async function resetPageForReuse(page) {
  try {
    const client = await page.target().createCDPSession();
    try { await client.send('Fetch.disable'); } catch (e) {}
    try { await client.detach(); } catch (e) {}
  } catch (e) {}
  try { if (page.removeAllListeners) page.removeAllListeners('response'); } catch (e) {}
  try { if (page.removeAllListeners) page.removeAllListeners('dialog'); } catch (e) {}
  try { await page.setExtraHTTPHeaders({}); } catch (e) {}
}

async function main() {
  const args = parseArgs(process.argv);
  const profile = args.profile;
  const work = args.work || (profile ? path.dirname(profile) : '');
  const infoPath = args.info || (work ? path.join(work, 'agent-daemon.json') : '');
  // REA: an idle parked page sends nothing, and churn (stop/start) looks less like a user than a quiet tab.
  const idleMs = parseInt(args['idle-ms'], 10) || (60 * 60 * 1000);
  let maxWorkers = parseInt(args.workers, 10);
  if (!isFinite(maxWorkers) || maxWorkers < 1) maxWorkers = 1;
  if (maxWorkers > 4) maxWorkers = 4;
  if (!profile || !work || !infoPath) throw new Error('missing --profile/--work/--info');

  /* Any page the user has open can reach 127.0.0.1, and /run takes a local file
     path to upload. Demand a token that only exists in agent-daemon.json, which a
     web page cannot read. */
  const token = crypto.randomBytes(16).toString('hex');
  function authorized(req, job) {
    try {
      const fromHeader = String(req.headers['x-vb-token'] || '');
      const fromBody = job && job.token ? String(job.token) : '';
      return fromHeader === token || fromBody === token;
    } catch (e) {
      return false;
    }
  }

  const fingerprint = codeFingerprint();
  let stale = false;
  let port = 0;
  let browser = null;
  let active = 0;
  let idleTimer = null;
  let stopping = false;
  const freePages = [];

  function bumpIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    if (stopping || active > 0) return;
    idleTimer = setTimeout(() => { shutdown('idle'); }, idleMs);
    try { if (idleTimer.unref) idleTimer.unref(); } catch (e) {}
  }

  async function shutdown(reason) {
    if (stopping) return;
    stopping = true;
    try { if (idleTimer) clearTimeout(idleTimer); } catch (e) {}
    try { if (browser) await browser.close(); } catch (e) {}
    try { fs.unlinkSync(infoPath); } catch (e) {}
    process.exit(0);
  }

  let writeInfo = (port) => {
    try {
      writeJsonAtomic(infoPath, {
        time: Date.now(),
        pid: process.pid,
        browserPid: browser && browser.process ? browser.process().pid : null,
        port, profile, workers: maxWorkers, state: 'ready', token, fingerprint, stale
      });
    } catch (e) {}
  };

  // Once stale, stays stale: refuse new work and flag it in agent-daemon.json for the host.
  function checkStale() {
    if (!stale && codeFingerprint() !== fingerprint) {
      stale = true;
      console.log('Warm Chrome code updated on disk; refusing new runs until restarted.');
      if (port) writeInfo(port);
    }
    return stale;
  }

  sanitizeProfile(profile);
  fs.mkdirSync(work, { recursive: true });

  browser = await Promise.race([
    launch({ profile, headless: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Chrome launch timed out (60s)')), 60000))
  ]);
  try { browser.on('disconnected', () => { shutdown('browser-disconnected'); }); } catch (e) {}

  async function newWorkerPage() {
    const page = await browser.newPage();
    try { await page.setUserAgent(UA); } catch (e) {}
    try { await page.setViewport({ width: 1280, height: 860 }); } catch (e) {}
    return page;
  }

  async function acquirePage() {
    while (freePages.length) {
      const p = freePages.pop();
      try { if (p && !p.isClosed()) return p; } catch (e) {}
    }
    return newWorkerPage();
  }

  /* Parks a finished page on the home page with the upload form, so the next job can skip its load
     (REA: an idle home page opens no worker socket and sends nothing). The page goes back to the
     pool at once with the parking still running; the next job awaits page._vbPark first, and
     runJob checks the page itself before trusting page._vbParkedAt. */
  function parkPage(page, after) {
    page._vbParkedAt = 0;
    page._vbPark = (async () => {
      // New pages park one after another (after = the previous page's parking), never in a burst.
      if (after) { try { await after; } catch (e) {} }
      try {
        await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForSelector('#FileInput-Field', { timeout: 15000 });
        page._vbParkedAt = Date.now();
      } catch (e) {
        try { if (!page.isClosed()) await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 5000 }); } catch (e2) {}
      }
    })();
  }

  async function releasePage(page) {
    if (!page) return;
    try { if (page.isClosed()) return; } catch (e) { return; }
    try { await resetPageForReuse(page); } catch (e) {}
    try {
      if (!page.isClosed() && freePages.length < maxWorkers) { parkPage(page); freePages.push(page); }
      else if (!page.isClosed()) await page.close();
    } catch (e) { try { if (!page.isClosed()) freePages.push(page); } catch (e2) {} }
  }

  // Pre-warm one page per worker. With a single warm page the items that start
  // at the same time still paid a page create + cold navigation each.
  // Each is parked on the home page too, so even the first job of a worker skips its load.
  let parking = null;
  async function addParkedPage() {
    const page = await newWorkerPage();
    parkPage(page, parking);
    parking = page._vbPark;
    freePages.push(page);
  }
  for (let i = 0; i < maxWorkers; i++) {
    try { await addParkedPage(); } catch (e) { break; }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = (req.url || '').split('?')[0];
      if (req.method === 'OPTIONS') return send(res, 204, { ok: true });
      if (req.method === 'GET' && url === '/health') {
        return send(res, 200, { ok: true, pid: process.pid, browserPid: browser && browser.process ? browser.process().pid : null, active, busy: active, workers: maxWorkers, profile, state: 'ready', fingerprint, stale: checkStale() });
      }
      if (req.method === 'POST' && url === '/stop') {
        send(res, 200, { ok: true, stopping: true });
        return shutdown('stop');
      }
      // Resize the pool in place (ctl start with another N): a worker-count change never restarts Chrome.
      if (req.method === 'POST' && url === '/workers') {
        let body;
        try { body = await readJson(req); } catch (e) { return send(res, 400, { ok: false, error: 'unreadable body' }); }
        if (!authorized(req, body)) return send(res, 401, { ok: false, error: 'missing or wrong daemon token' });
        const n = parseInt(body && body.workers, 10);
        if (!isFinite(n)) return send(res, 400, { ok: false, error: 'missing workers' });
        maxWorkers = Math.max(1, Math.min(4, n));
        while (freePages.length && freePages.length + active > maxWorkers) {
          const p = freePages.shift();
          try { if (p && !p.isClosed()) await p.close(); } catch (e) {}
        }
        while (freePages.length + active < maxWorkers) {
          try { await addParkedPage(); } catch (e) { break; }
        }
        writeInfo(port);
        return send(res, 200, { ok: true, workers: maxWorkers });
      }
      if (req.method === 'POST' && url === '/signin-check') {
        if (!authorized(req, null)) return send(res, 401, { ok: false, error: 'missing or wrong daemon token' });
        if (checkStale()) return send(res, 503, { state: 'unknown', reason: 'Warm Chrome is restarting: code updated', stale: true });
        if (active >= maxWorkers) return send(res, 503, { state: 'unknown', reason: 'Warm Chrome is busy' });
        active++;
        if (idleTimer) { try { clearTimeout(idleTimer); } catch (e) {} idleTimer = null; }
        let page = null;
        try {
          // Required here, not at the top: a missing or broken file must not stop /run.
          const { checkSignIn } = require('../signin-check');
          page = await acquirePage();
          if (page._vbPark) { try { await page._vbPark; } catch (e) {} }
          return send(res, 200, await checkSignIn(page));
        } catch (e) {
          return send(res, 200, { state: 'unknown', reason: e && e.message ? e.message : String(e) });
        } finally {
          active--;
          if (page) releasePage(page).catch(() => {});
          bumpIdle();
        }
      }
      if (req.method === 'POST' && url === '/run') {
        if (checkStale()) return send(res, 503, Object.assign(makeRunError('Warm Chrome is restarting: code updated'), { stale: true }));
        if (active >= maxWorkers) return send(res, 503, makeRunError('daemon busy'));
        // Reserve the slot BEFORE awaiting the body. Two items starting together both
        // passed this check when it sat after the await, so a 2-worker daemon could run
        // three jobs and every later admission decision was off by one.
        active++;
        let job;
        try { job = await readJson(req); } catch (e) { active--; return send(res, 400, makeRunError('unreadable job body')); }
        const statusPath = job && (job.status || job.statusPath);
        if (!job || !job.png || !job.out || !job.profile || !statusPath) {
          active--;
          return send(res, 400, makeRunError('missing --png/--out/--profile/--status'));
        }
        if (!authorized(req, job)) {
          active--;
          return send(res, 401, makeRunError('missing or wrong daemon token'));
        }
        // Acknowledge immediately. runJob runs in background and writes progress/result
        // to statusPath (panel/run.js poll that file). This avoids long-held HTTP
        // connections and stuck run.js processes in parallel batches.
        if (idleTimer) { try { clearTimeout(idleTimer); } catch (e) {} idleTimer = null; }
        try { writeJobStatus(statusPath, { state: 'launching', message: 'Accepted by warm Chrome daemon…', time: Date.now(), pid: process.pid, browserPid: browser && browser.process ? browser.process().pid : null, viaDaemon: true, warm: true }); } catch (e) {}
        send(res, 202, { state: 'accepted', accepted: true, viaDaemon: true, pid: process.pid });
        (async () => {
          let page = null;
          try {
            page = await acquirePage();
            if (page._vbPark) { try { await page._vbPark; } catch (e) {} }
            await runJob(Object.assign({}, job, { statusPath, browser, page, reuse: true, viaDaemon: true, parkedAt: page._vbParkedAt || 0, _ensurePage: async () => page, _resetPageForReuse: resetPageForReuse }));
          } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            try { writeJobStatus(statusPath, { state: 'error', message: msg, time: Date.now(), pid: process.pid, viaDaemon: true }); } catch (e2) {}
            try { if (page && !page.isClosed()) await page.close(); page = null; } catch (e3) {}
          } finally {
            active--;
            if (page) releasePage(page).catch(() => {});
            bumpIdle();
          }
        })().catch(() => {});
        return;
      }
      send(res, 404, { ok: false, error: 'not found' });
    } catch (e) {
      try { send(res, 500, { ok: false, error: e && e.message ? e.message : String(e) }); } catch (e2) {}
    }
  });

  await new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve());
    server.on('error', reject);
  });
  port = server.address().port;
  writeInfo(port);
  bumpIdle();

  // Heartbeat: the host treats an old agent-daemon.json timestamp as a dead daemon,
  // so keep refreshing it while we are alive (it used to be written once at startup).
  const heartbeat = setInterval(() => { if (!stopping) writeInfo(port); }, 60000);
  try { if (heartbeat.unref) heartbeat.unref(); } catch (e) {}
  const codeWatch = setInterval(() => { if (!stopping) checkStale(); }, 5000);
  try { if (codeWatch.unref) codeWatch.unref(); } catch (e) {}
}

/* daemon/ctl.js runs this file directly, so main() starts only when this is the
   script; agent/daemon.js calls main() itself from its own wrapper. */
module.exports = { main };
if (require.main === module) {
  main().catch(e => {
    try { console.error(e && e.stack ? e.stack : e); } catch (e2) {}
    process.exit(1);
  });
}

