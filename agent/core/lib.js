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
   target open, which used to leave the final state stuck in the tmp file. Retry, then write
   in place: a reader may see a torn file once, but never a lost state. Throws if all fail. */
function writeJsonAtomic(file, obj) {
  const text = JSON.stringify(obj);
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  for (let i = 0; i < 10; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) { if (i < 9) sleepSync(25); }
  }
  try { fs.writeFileSync(file, text, 'utf8'); }
  finally { try { fs.unlinkSync(tmp); } catch (e) { } }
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
  writeJobStatus,
  fail,
  parseArgs,
  launch,
  sanitizeProfile,
  signInArgs
};
