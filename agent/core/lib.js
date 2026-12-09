/* Shared helpers for the Vectorizer Bridge agent. Runs under the system Node,
   driven by the CEP panel. No network calls of its own: it only drives Chrome. */

const fs = require('fs');
const net = require('net');
const path = require('path');

/* puppeteer-core is loaded on demand, not at require time. A top-level require meant a
   missing agent dependency killed the process before it could write a status file, so
   the panel waited for a state that never arrived and showed a sign-in timeout instead
   of the real cause. Now the failure is an ordinary error the caller reports. */
let puppeteer = null;
function requirePuppeteer() {
  if (puppeteer) return puppeteer;
  try {
    puppeteer = require('puppeteer-core');
  } catch (e) {
    const agentDir = path.resolve(__dirname, '..');
    // Keep the panel line short: the raw MODULE_NOT_FOUND message carries a whole require stack.
    const reason = e && e.code === 'MODULE_NOT_FOUND'
      ? 'puppeteer-core is not installed'
      : (e && e.message ? String(e.message).split('\n')[0] : e);
    throw new Error('Agent dependencies are missing: ' + reason +
      '. Run Install-Mockup-Studio.cmd again, or "npm install --omit=dev" in ' + agentDir + '.');
  }
  return puppeteer;
}

const SITE = 'https://vectorizer.ai/';

/* A normal desktop Chrome UA. Headless Chrome's default UA is refused by the
   site's worker connection ("Connect to worker -10"), but a regular UA works. */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

function chromeCandidates() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  return [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local ? path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].filter(Boolean);
}

function findBrowser() {
  for (const candidate of chromeCandidates()) {
    try { if (fs.existsSync(candidate)) return candidate; } catch (e) { }
  }
  return '';
}

function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

/* tmp + rename. On Windows the rename fails (EPERM/EBUSY/EACCES) while a reader holds the
   target open, which used to leave the final state stuck in the tmp file. Retry with a growing
   gap (about 1.2 s in all: a short read measured 316-393 ms on a real PC, so 250 ms was too
   little), then write in place as a last resort: a reader may see a torn file once (run.js
   re-reads the daemon record), but never a lost state. Throws if all fail. */
const RENAME_GAPS_MS = [20, 30, 50, 75, 100, 150, 200, 250, 300];
function writeJsonAtomic(file, obj) {
  const text = JSON.stringify(obj);
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  for (let i = 0; i <= RENAME_GAPS_MS.length; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) { if (i < RENAME_GAPS_MS.length) sleepSync(RENAME_GAPS_MS[i]); }
  }
  try { fs.writeFileSync(file, text, 'utf8'); }
  finally { try { fs.unlinkSync(tmp); } catch (e) { } }
}

/* The one JSON parse for files the host may also write (agent-daemon.json): ExtendScript can put a
   UTF-8 BOM in front, which JSON.parse refuses. Throws like JSON.parse; readJsonFile passes
   readFileSync's errors (ENOENT, EBUSY) through unchanged. */
function parseJsonText(text) {
  const s = String(text);
  return JSON.parse(s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s);
}
function readJsonFile(file) { return parseJsonText(fs.readFileSync(file, 'utf8')); }

/* Does a Chrome hold this profile right now? On Windows Chrome keeps <profile>\lockfile open for
   writing without write sharing and deletes it when it exits, even when killed (checked with
   Chrome 158: EBUSY while running, gone after a hard kill). So the profile is free only when that
   file is missing or opens for writing. A DevToolsActivePort that still answers also counts as in
   use. Any doubt counts as in use. Resolves { inUse, reason }. */
function profileInUse(profile) {
  return new Promise((resolve) => {
    const busy = reason => resolve({ inUse: true, reason });
    if (!profile) return busy('no profile path');
    if (process.platform === 'win32') {
      let fd = null, code = '';
      try { fd = fs.openSync(path.join(profile, 'lockfile'), 'r+'); }
      catch (e) { code = (e && e.code) || 'error'; }
      if (fd !== null) { try { fs.closeSync(fd); } catch (e) { } }
      if (code && code !== 'ENOENT') return busy('a Chrome holds the profile lock (' + code + ')');
    } else {
      try { fs.lstatSync(path.join(profile, 'SingletonLock')); return busy('the profile has a SingletonLock'); }
      catch (e) { if (!e || e.code !== 'ENOENT') return busy('the profile lock cannot be checked'); }
    }
    let port = 0;
    try { port = parseInt(String(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0], 10); }
    catch (e) { if (!e || e.code !== 'ENOENT') return busy('the DevTools port file cannot be read'); }
    if (!(port > 0)) return resolve({ inUse: false });
    const sock = net.connect({ host: '127.0.0.1', port });
    sock.setTimeout(800);
    sock.on('connect', () => { try { sock.destroy(); } catch (e) { } busy('a Chrome answers on the profile DevTools port'); });
    sock.on('timeout', () => { try { sock.destroy(); } catch (e) { } busy('the profile DevTools port did not answer in time'); });
    sock.on('error', (e) => { if (e && e.code === 'ECONNREFUSED') resolve({ inUse: false }); else busy('the profile DevTools port check failed'); });
  });
}

/* A Warm Chrome record that stays unreadable (empty, garbage, truncated) used to block every start
   and every run for good. Move it aside as <record>.bad-<time> (kept as evidence, never deleted),
   but only when no daemon can own the profile:
   - nothing wrote the record for quietMs (3 min). A live daemon rewrites it every 60 s and ctl
     writes it right before a daemon starts Chrome, so a quiet record has no live writer;
   - no Chrome holds the profile (profileInUse);
   - the record is still unreadable and unchanged after those checks.
   Resolves { healed: true, movedTo } or { healed: true, gone: true } (nothing left to move), or
   { healed: false, message } with what the user can do. */
const RECORD_QUIET_MS = 3 * 60 * 1000;
async function setAsideUnreadableRecord(infoPath, profile, opts = {}) {
  const quietMs = opts.quietMs !== undefined ? opts.quietMs : RECORD_QUIET_MS;
  const stamp = () => { try { const s = fs.statSync(infoPath); return { mtime: s.mtimeMs, size: s.size }; } catch (e) { return e && e.code === 'ENOENT' ? null : { error: (e && e.code) || 'error' }; } };
  const readable = () => { try { readJsonFile(infoPath); return true; } catch (e) { return false; } };
  const before = stamp();
  if (!before) return { healed: true, gone: true };
  if (before.error) return { healed: false, message: 'Warm Chrome record cannot be checked (' + before.error + '). Restart Windows, then retry.' };
  if (readable()) return { healed: false, readable: true, message: 'Warm Chrome record became readable again. Retry.' };
  const age = Date.now() - before.mtime;
  if (!(age >= quietMs)) {
    const wait = Math.max(1, Math.ceil((quietMs - Math.max(0, age)) / 60000));
    return { healed: false, message: 'Warm Chrome record is unreadable and was written ' + Math.max(0, Math.round(age / 1000)) + ' s ago, so Warm Chrome may be starting. Wait ' + wait + ' min, then retry.' };
  }
  const use = await (opts.profileInUse || profileInUse)(profile);
  if (use.inUse) return { healed: false, message: 'Warm Chrome record is unreadable and ' + use.reason + '. Close any Mockup Studio sign-in window, or restart Windows, then retry.' };
  const after = stamp();
  if (!after) return { healed: true, gone: true };
  if (after.error || after.mtime !== before.mtime || after.size !== before.size || readable()) return { healed: false, message: 'Warm Chrome record changed while it was checked. Retry.' };
  const movedTo = infoPath + '.bad-' + Date.now();
  try { fs.renameSync(infoPath, movedTo); }
  catch (e) {
    if (e && e.code === 'ENOENT') return { healed: true, gone: true };
    return { healed: false, message: 'Warm Chrome record is unreadable and could not be moved aside (' + ((e && e.code) || 'error') + '). Move ' + infoPath + ' out of that folder, then retry.' };
  }
  return { healed: true, movedTo };
}

function writeStatus(statusPath, payload) {
  try {
    if (!statusPath) return;
    writeJsonAtomic(statusPath, Object.assign({ time: Date.now(), pid: process.pid }, payload));
  } catch (e) { }
}

/* For vectorize job writers (runJob, the daemon, run.js): once Stop has marked the file
   'cancelled' the job goes quiet. Returns false, without writing, when it already reads 'cancelled'.
   shortcut: check-then-write is not atomic; a write racing the Stop can still land once. */
function writeJobStatus(statusPath, payload) {
  try { if (JSON.parse(fs.readFileSync(statusPath, 'utf8')).state === 'cancelled') return false; } catch (e) { }
  writeStatus(statusPath, payload);
  return true;
}

function fail(statusPath, message, extra) {
  const body = Object.assign({ state: 'error', message: String(message || 'unknown error') }, extra || {});
  writeStatus(statusPath, body);
}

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

/* Flags shared by every Chrome this extension starts. The translate bubble is
   switched off so it never covers the page, and the crash-restore bubble is
   suppressed because a cancelled run can leave the profile marked as crashed. */
/* The batch opens several pages in one headless Chrome. Chrome throttles
   background renderers (requestAnimationFrame stops, timers drop to once a
   second), and puppeteer's waitForFunction polls with rAF by default - so every
   page except the active one sat still until its wait timed out. That is the
   "second item stalls while the first finishes" batch hang. */
const COMMON_ARGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-crash-restore-bubble',
  '--disable-features=Translate,TranslateUI,MediaRouter',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding'
];

/* A hard-killed Chrome writes exit_type "Crashed" into the profile. Chrome then
   offers "Restore pages?" and can open a blank window instead of the site, which
   looks like an all-black sign-in page. Reset that flag before each launch. */
function sanitizeProfile(profile) {
  try {
    const prefs = path.join(profile, 'Default', 'Preferences');
    if (!fs.existsSync(prefs)) return;
    const data = JSON.parse(fs.readFileSync(prefs, 'utf8'));
    const settings = data.profile || (data.profile = {});
    if (settings.exit_type !== 'Normal' || settings.exited_cleanly !== true) {
      settings.exit_type = 'Normal';
      settings.exited_cleanly = true;
      fs.writeFileSync(prefs, JSON.stringify(data));
    }
  } catch (e) { /* a missing or locked profile is not fatal */ }
}

/* A Chrome that was killed mid-run leaves its DevToolsActivePort behind, and puppeteer
   then refuses to start with "The browser is already running for <profile>" - the whole
   panel looked broken until that file was deleted by hand. If nothing is listening on
   that port the file is stale, so clear it. A live browser is never touched. */
function clearStaleBrowserLock(profile) {
  return new Promise((resolve) => {
    try {
      const portFile = path.join(profile, 'DevToolsActivePort');
      if (!fs.existsSync(portFile)) return resolve(false);
      const port = parseInt(String(fs.readFileSync(portFile, 'utf8')).split(/\r?\n/)[0], 10);
      if (!(port > 0)) {
        try { fs.unlinkSync(portFile); } catch (e) { }
        return resolve(true);
      }
      let settled = false;
      const finish = (alive) => {
        if (settled) return;
        settled = true;
        if (alive) return resolve(false);
        try { fs.unlinkSync(portFile); } catch (e) { }
        try { fs.unlinkSync(path.join(profile, 'lockfile')); } catch (e) { }
        resolve(true);
      };
      const sock = net.connect({ host: '127.0.0.1', port });
      sock.setTimeout(800);
      sock.on('connect', () => { try { sock.destroy(); } catch (e) { } finish(true); });
      sock.on('timeout', () => { try { sock.destroy(); } catch (e) { } finish(false); });
      sock.on('error', () => finish(false));
    } catch (e) {
      resolve(false);
    }
  });
}

async function launch({ profile, headless }) {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error('Chrome or Edge was not found');

  sanitizeProfile(profile);
  await clearStaleBrowserLock(profile);

  const args = COMMON_ARGS.concat([
    '--disable-blink-features=AutomationControlled',
    '--window-size=1280,860'
  ]);
  if (headless) args.push('--window-position=-32000,-32000');

  return requirePuppeteer().launch({
    executablePath,
    headless: headless ? 'new' : false,
    userDataDir: profile,
    args,
    defaultViewport: { width: 1280, height: 860 }
  });
}

/* Args for the visible sign-in window. It is started as a plain Chrome process
   on purpose: the automation build can open without a visible window (Chrome
   only shows its popups), which reads as a black sign-in window.

   appWindow: true opens the site as a standalone app window (no tabs, no
   address bar) on the same profile the agent uses, which keeps the session and
   the agent's cookies identical. false opens a normal tab, which is what the
   optional "Install app" flow needs because Chrome only offers its install UI
   in a regular window. */
function signInArgs({ profile, appWindow }) {
  const args = COMMON_ARGS.concat([
    '--user-data-dir=' + profile,
    '--window-size=1280,860',
    '--window-position=80,60'
  ]);
  if (appWindow) return args.concat(['--app=' + SITE]);
  return args.concat(['--new-window', SITE]);
}

module.exports = {
  SITE,
  UA,
  requirePuppeteer,
  findBrowser,
  clearStaleBrowserLock,
  writeStatus,
  writeJsonAtomic,
  parseJsonText,
  readJsonFile,
  profileInUse,
  setAsideUnreadableRecord,
  RECORD_QUIET_MS,
  writeJobStatus,
  fail,
  parseArgs,
  launch,
  sanitizeProfile,
  signInArgs
};
