/* Shared vectorization job used by one-shot run.js and the warm daemon.
   Exports runJob(opts) which drives a single PNG->SVG flow and writes status.
*/
const fs = require('fs');
const path = require('path');
const { SITE, UA, writeJobStatus, launch } = require('../core/lib');
const exportOptions = require('./export-options');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function saveShot(page, debugDir, name) {
  if (!debugDir) return;
  try {
    fs.mkdirSync(debugDir, { recursive: true });
    await page.screenshot({ path: path.join(debugDir, name) });
  } catch (e) { }
}

function pathOf(url) {
  try { return new URL(url).pathname; } catch (e) { return ''; }
}

function isLoginPage(url) {
  return /^\/(support|pricing|login|signin|sign-in)\/?$/.test(pathOf(url));
}

async function waitForExportPage(page, timeoutMs) {
  try {
    const quick = await page.evaluate(() => ({
      ready: !!document.querySelector('button.export_download_button, a.App-downloadLink'),
      href: location.href
    }));
    if (quick.ready) return 'ready';
    if (isLoginPage(quick.href)) return 'login';
  } catch (e) { }
  try {
    const outcome = await Promise.race([
      page.waitForFunction(
        () => !!document.querySelector('button.export_download_button, a.App-downloadLink'),
        { timeout: timeoutMs, polling: 200 }
      ).then(() => 'ready'),
      page.waitForFunction(
        () => /^\/(support|pricing|login|signin|sign-in)\/?$/.test(location.pathname),
        { timeout: timeoutMs, polling: 200 }
      ).then(() => 'login')
    ]);
    return outcome;
  } catch (e) {
    try {
      const state = await page.evaluate(() => ({
        ready: !!document.querySelector('button.export_download_button, a.App-downloadLink'),
        href: location.href
      }));
      if (state.ready) return 'ready';
      if (isLoginPage(state.href)) return 'login';
    } catch (e2) { }
    try { if (isLoginPage(page.url())) return 'login'; } catch (e3) { }
    return 'timeout';
  }
}

/* Only the SVG download itself: the old '*://*vectorizer.ai*\/download*' also caught the
   site's download icon. Locale subdomains (pt.vectorizer.ai) must match too; downloadHandler
   checks the host, because this glob alone would also take e.g. evilvectorizer.ai. */
const DOWNLOAD_PATTERN = '*://*vectorizer.ai/images/*/download*';

/* vectorizer.ai or any of its subdomains (pt.vectorizer.ai is the same site). */
function isSiteHost(url) {
  try { return /(^|\.)vectorizer\.ai$/i.test(new URL(url).hostname); } catch (e) { return false; }
}

function headerOf(headers, name) {
  const hit = (headers || []).find(h => String(h.name).toLowerCase() === name);
  return hit ? String(hit.value) : '';
}

/* Does a URL match DOWNLOAD_PATTERN (CDP glob: * is any run of characters)? */
function matchesDownload(url) {
  const re = new RegExp('^' + DOWNLOAD_PATTERN.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return re.test(String(url || '')) && isSiteHost(url);
}

/* origin + path, no query: what the evidence file and a followed redirect keep of a URL. */
function shortUrl(url) {
  try { const u = new URL(url); return u.origin + u.pathname; } catch (e) { return ''; }
}

/* Fetch.requestPaused handler for the download. settle() receives {kind:'file', path},
   {kind:'login'} or {kind:'noSvg', message}. Anything that is not the SVG is passed on
   untouched (never a faked empty 200): a signed-out profile gets 303 -> /pricing, and
   faking that response hid the bounce and ended as "did not finish writing".
   A redirect away from DOWNLOAD_PATTERN (another path or host) is followed once: its
   target is added to the intercept before the redirect goes on, so the file it leads
   to is captured instead of the wait running out. `trace` (optional) collects what
   the handler saw, for the no-download evidence file. */
function downloadHandler(client, svgPath, settle, trace) {
  let followed = '';
  const note = (ev, extra) => { if (trace && trace.length < 20) trace.push(Object.assign({ status: Number(ev.responseStatusCode) || 0, url: shortUrl(ev.request && ev.request.url) }, extra)); };
  return async (ev) => {
    const pass = async () => { try { await client.send('Fetch.continueRequest', { requestId: ev.requestId }); } catch (e) {} };
    const code = Number(ev.responseStatusCode) || 0;
    const type = headerOf(ev.responseHeaders, 'content-type') || 'no content type';
    const noSvg = { kind: 'noSvg', message: 'The site returned no SVG (HTTP ' + code + ', ' + type + ').' };
    const url = (ev.request && ev.request.url) || '';
    const fromFollowed = !!followed && shortUrl(url) === followed;
    // Only the download itself or the followed redirect target: anything else (site scripts, XHR) is passed on.
    if (ev.resourceType === 'Image' || !(matchesDownload(url) || fromFollowed)) return pass();
    if (code >= 300 && code < 400) {
      let to = '';
      try { to = new URL(headerOf(ev.responseHeaders, 'location'), url || SITE).href; } catch (e) {}
      note(ev, { to: shortUrl(to) });
      if (to && !followed && !isLoginPage(to) && !matchesDownload(to) && shortUrl(to)) {
        followed = shortUrl(to);
        // That URL only, with or without a query: never a prefix (a redirect to the site root must not catch the site).
        const glob = followed.replace(/[\\*?]/g, '\\$&');
        try {
          await client.send('Fetch.enable', { patterns: [{ urlPattern: DOWNLOAD_PATTERN, requestStage: 'Response' },
            { urlPattern: glob, requestStage: 'Response' }, { urlPattern: glob + '?*', requestStage: 'Response' }] });
        } catch (e) {}
      }
      await pass();
      // A redirect inside the pattern is caught again by itself; the login watcher and timeout cover the rest.
      if (isLoginPage(to)) settle({ kind: 'login' });
      return;
    }
    note(ev, { type });
    if (code !== 200) { await pass(); return settle(noSvg); }
    try {
      const result = await client.send('Fetch.getResponseBody', { requestId: ev.requestId });
      const data = result.base64Encoded ? Buffer.from(result.body, 'base64') : Buffer.from(result.body, 'utf8');
      const head = data.toString('utf8', 0, 64);
      if (!data.length || (!/<svg/i.test(head) && !/<\?xml/i.test(head))) { await pass(); return settle(noSvg); }
      fs.writeFileSync(svgPath, data);
      try { await client.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 200, body: result.body, base64Encoded: !!result.base64Encoded }); } catch (e) {}
      settle({ kind: 'file', path: svgPath });
    } catch (e) {
      console.error('Fetch error:', e);
      await pass();
      settle({ kind: 'noSvg', message: 'The SVG download failed: ' + (e && e.message ? e.message : e) });
    }
  };
}

/* A signed-in account with no plan or credits gets the same bounce to /pricing as a signed-out one. */
const LOGIN_REQUIRED = 'vectorizer.ai needs you signed in with an active plan. Use "Sign in", or check your vectorizer.ai subscription.';

function makeRunError(message) {
  return { state: 'error', message: String(message || 'unknown error') };
}

/* vectorizer.ai answers an upload above its input limit (3 megapixels / 30 MB) with a
   pre-crop dialog offering to reduce the image, not with a vectorization. Left alone it
   blocks forever, which is how a run ends as "Download link not found" minutes later.
   Accept the reduction: a reduced result beats a dead run. */
async function acceptSizeDialog(page) {
  try {
    return await page.evaluate(() => {
      const text = el => (el && el.innerText) ? el.innerText : '';
      const boxes = Array.from(document.querySelectorAll('div,section,aside,form'))
        .filter(el => el.offsetParent && /megapixel|megapíxel|size limit|limite de tamanho/i.test(text(el)));
      for (const box of boxes) {
        const buttons = Array.from(box.querySelectorAll('button,[role="button"]'));
        const ok = buttons.find(b => /^\s*(ok|okay|confirm|confirmar)\s*$/i.test((b.innerText || b.textContent || '').trim()));
        if (ok) { ok.click(); return true; }
      }
      return false;
    });
  } catch (e) {
    return false;
  }
}

/* vectorizer.ai shows its size dialog only above its 3 MP input limit. Reads width x height
   from the PNG's IHDR chunk; 0 when the file is not a readable PNG (the caller then keeps the
   dialog check). The live progress overlay could not be detected reliably, so the size decides. */
const SITE_MAX_PIXELS = 3000000;

/* The download wait: the whole bound, and when a click that sent nothing is repeated once. */
const DOWNLOAD_WAIT_MS = 120000;
const RECLICK_MS = 10000;

/* Clicks Download (the first click exactly as before). The repeat, when the button is
   disabled or gone, submits its form instead. The mark tells a re-rendered button apart. */
const CLICK_DOWNLOAD = (retry) => {
  const btn = document.querySelector('button.export_download_button') || document.querySelector('a.App-downloadLink');
  if (!btn) return 'none';
  const form = btn.form || (btn.closest ? btn.closest('form') : null);
  const off = btn.disabled || btn.getAttribute('aria-disabled') === 'true';
  if (retry && off && form && form.requestSubmit) { form.requestSubmit(); return 'submit'; }
  btn.__vbClicked = true;
  btn.click();
  return off ? 'click-disabled' : 'click';
};
function pngPixels(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(24);
    if (fs.readSync(fd, head, 0, 24, 0) < 24) return 0;
    if (head.readUInt32BE(0) !== 0x89504e47 || head.readUInt32BE(4) !== 0x0d0a1a0a || head.toString('ascii', 12, 16) !== 'IHDR') return 0;
    return head.readUInt32BE(16) * head.readUInt32BE(20);
  } catch (e) {
    return 0;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { } }
  }
}

// Thrown by pollPage when the page or its browser is gone (Warm Chrome stopped, panel closed).
const PAGE_CLOSED = { pageClosed: true };
function isClosed(page) { try { return !!(page && page.isClosed && page.isClosed()); } catch (e) { return false; } }
function isClosedError(e, page) {
  return isClosed(page) || /Target closed|Session closed|Connection closed|browser has disconnected|detached Frame/i.test(String((e && e.message) || e));
}

/* Polls the page from Node: every look is a fresh evaluate in whatever document is loaded. After
   an upload the site moves the page from / to /images/<id>/edit (seen in real runs); an in-page
   waitForFunction started before that move can be left stranded, which hung batches in
   'vectorizing'. A look that fails mid-navigation is simply retried. Returns the last result. */
async function pollPage(page, probe, timeoutMs, everyMs, onTick) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    try { last = await page.evaluate(probe); }
    catch (e) { if (isClosedError(e, page)) throw PAGE_CLOSED; last = null; }
    if (last && last.ready) return last;
    if (onTick) await onTick();
    if (Date.now() >= deadline) return last;
    if (isClosed(page)) throw PAGE_CLOSED;
    await sleep(everyMs);
  }
}

/* Done vectorizing (REA, observed in the site's code): the result start moves the page to
   /images/<token>/edit and gives the download link href /images/<token>. The progress dialog
   closes later (after the preview), so it is deliberately not part of the signal. */
const RESULT_PROBE = () => {
  const href = ((document.querySelector('.App-downloadLink') || { getAttribute: () => '' }).getAttribute('href') || '').split('#')[0];
  return { ready: /^\/images\/[^/]+\/edit$/.test(location.pathname) && /^\/images\/[^/?#]+(\?|$)/.test(href) };
};
// Fallback after the main wait: an enabled download link with a real result href (idle it is '#').
const LINK_ENABLED_PROBE = () => {
  const a = document.querySelector('.App-downloadLink');
  return { ready: !!a && a.getAttribute('aria-disabled') !== 'true' && /^\/images\/[^/?#]+(\?|$)/.test((a.getAttribute('href') || '').split('#')[0]) };
};
// What a slow page looks like, for agent-debug. Paths only: no query strings or tokens.
const SLOW_STATE_PROBE = () => {
  const vis = el => (el ? (el.offsetParent !== null ? 'visible' : 'hidden') : 'absent');
  const a = document.querySelector('.App-downloadLink');
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[class*="Dialog"],[class*="Lightbox"],[class*="modal"]'))
    .filter(el => el.offsetParent !== null)
    .map(el => (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 4);
  return {
    path: location.pathname,
    progressDialog: vis(document.getElementById('App-Progress-Dialog')),
    progressLightbox: vis(document.getElementById('App-ProgressLightbox')),
    downloadLink: vis(a),
    downloadLinkPath: a ? (a.getAttribute('href') || '').split('#')[0].split('?')[0] : '',
    downloadLinkDisabled: a ? a.getAttribute('aria-disabled') : null,
    dialogs,
  };
};

/* The site's own progress bars (REA markup: `div.progress > div.progress-bar#App-Progress-*-Bar`, no
   aria): path plus upload and process fraction 0..1, or null for a bar that cannot be read (never
   guessed). The inline "width: N%" comes first: it is set even while the dialog is hidden. */
const PROGRESS_PROBE = () => {
  const frac = id => {
    const bar = document.getElementById(id);
    if (!bar) return null;
    const pct = /^\s*([\d.]+)%\s*$/.exec((bar.style && bar.style.width) || '');
    if (pct) return Math.max(0, Math.min(1, Number(pct[1]) / 100));
    const track = bar.parentElement ? bar.parentElement.getBoundingClientRect().width : 0;
    return track > 0 ? Math.max(0, Math.min(1, bar.getBoundingClientRect().width / track)) : null;
  };
  return { path: location.pathname, upload: frac('App-Progress-Upload-Bar'), process: frac('App-Progress-Process-Bar') };
};
/* Stalled = the upload is in (upload bar full) but processing never left its floor (the site shows
   "Processamento 1%"), on /images/processing. The site itself never times this out. */
const PROCESS_FLOOR = 0.05;
/* Unverified, inferred from the site's JS (REA): an overloaded worker closes the socket with reason -3
   ("Workers overloaded") and the page retries 3 times. That the text then shows on the page is an
   assumption, not yet captured. Read every second while vectorizing, so the panel can back off early. */
const BUSY_PROBE = () => /workers overloaded/i.test((document.body && document.body.innerText) || '');
const BUSY_MESSAGE = 'vectorizer.ai is busy (workers overloaded). Try again later.';
function stalledRead(r) {
  return !!r && r.path === '/images/processing' && r.upload !== null && r.upload >= 0.99 && r.process !== null && r.process <= PROCESS_FLOOR;
}
// How long the stall above must hold before the item fails. Healthy jobs took 8-45 s on 2026-12-07
// (two parallel jobs at 42-45 s), so keep a wide margin.
const SITE_STALL_MS = 90000;
// A parked daemon page (on the home page with the upload form) is reused only when younger than this.
const PARK_MAX_MS = 30 * 60 * 1000; // REA: an idle home page has no timers that go stale; reload after 30 min anyway

/* The visible modal's structure for agent-debug: tags, the class, id, role, aria, style and max attributes
   and short labels only (no links, sources, long text or input values), capped at 30 KB. */
const MODAL_HTML_PROBE = () => {
  const dlg = Array.from(document.querySelectorAll('[role="dialog"],[class*="Dialog"],[class*="Lightbox"],[class*="modal"]'))
    .find(el => el.offsetParent !== null);
  if (!dlg) return '';
  const keep = /^(class|id|role|style|max|aria-[a-z]+)$/i;
  const out = [];
  let size = 0;
  const push = t => { out.push(t); size += t.length; };
  const walk = (el, depth) => {
    if (size > 30000 || depth > 30) return;
    const tag = el.tagName.toLowerCase();
    const attrs = Array.from(el.attributes).filter(a => keep.test(a.name))
      .map(a => ' ' + a.name + '="' + String(a.value).replace(/"/g, "'").slice(0, 200) + '"').join('');
    push('<' + tag + attrs + '>');
    for (const node of el.childNodes) {
      if (node.nodeType === 3) { const t = (node.textContent || '').trim(); if (t && t.length <= 40) push(t.replace(/[<>]/g, '')); }
      else if (node.nodeType === 1) walk(node, depth + 1);
    }
    push('</' + tag + '>');
  };
  walk(dlg, 0);
  return out.join('').slice(0, 30000);
};

/* Once per job, when vectorizing passes the threshold (or stalls): a screenshot, the page state
   and the modal's structure, so the next hang explains itself. */
async function saveSlowState(page, debugDir, stamp, elapsedMs) {
  let state = null, progress = null, modal = '';
  try { state = await page.evaluate(SLOW_STATE_PROBE); } catch (e) { state = { error: String((e && e.message) || e).slice(0, 200) }; }
  try { progress = await page.evaluate(PROGRESS_PROBE); } catch (e) { progress = null; }
  try { modal = await page.evaluate(MODAL_HTML_PROBE); } catch (e) { modal = ''; }
  const body = Object.assign({ elapsedMs, url: pathOf(page.url()), siteProgress: progress }, state);
  console.error('slow vectorize: ' + JSON.stringify(body));
  if (!debugDir) return;
  try { fs.mkdirSync(debugDir, { recursive: true }); } catch (e) { }
  try { fs.writeFileSync(path.join(debugDir, 'slow-vectorize-' + stamp + '.txt'), JSON.stringify(body, null, 2)); } catch (e) { }
  if (modal) { try { fs.writeFileSync(path.join(debugDir, 'slow-vectorize-' + stamp + '.html'), modal); } catch (e) { } }
  await saveShot(page, debugDir, 'slow-vectorize-' + stamp + '.png');
}

// Thrown by the vectorize watcher when the site's own progress stops moving.
class SiteStalled { constructor(pct) { this.pct = pct; } }
// Thrown by the same watcher when the page says its workers are overloaded.
class SiteBusy { }

// Thrown by report() when Stop has marked the status 'cancelled': runJob ends quietly.
const CANCELLED = { cancelled: true };

async function runJob(opts) {
  const png = opts.png;
  const outDir = opts.out;
  const profile = opts.profile;
  const statusPath = opts.statusPath || opts.status;
  const timeout = parseInt(opts.timeout, 10) || 5 * 60 * 1000;
  const debugDir = opts.debug || '';
  const runT0 = Date.now();
  // Optional per-stage ms in the done status, for reading one real batch (S6).
  const timings = {};
  let lapT = runT0;
  const lap = name => { const now = Date.now(); timings[name] = now - lapT; lapT = now; };
  // Every status says who runs the job: Stop may end a one-shot run.js, never Warm Chrome by pid.
  const owner = opts.viaDaemon ? { viaDaemon: true } : { oneShot: true };
  const report = body => { if (!writeJobStatus(statusPath, Object.assign({}, owner, body))) throw CANCELLED; };
  // Stop marks the status 'cancelled' and leaves Warm Chrome running: the long waits check it too.
  const cancelled = () => { try { return JSON.parse(fs.readFileSync(statusPath, 'utf8')).state === 'cancelled'; } catch (e) { return false; } };

  if (!png || !outDir || !profile || !statusPath) throw new Error('missing --png/--out/--profile/--status');
  if (!fs.existsSync(png)) throw new Error('input PNG not found: ' + png);

  fs.mkdirSync(outDir, { recursive: true });
  const runStamp = new Date().toISOString().replace(/[:.]/g, '-');

  let browser = opts.browser || null;
  let page = opts.page || null;
  const ownBrowser = !opts.browser;
  let client = null;
  let onDialog = null;
  let onResponse = null;
  let onRequestPaused = null;
  let downloadUrl = null;
  let downloadResolve = null;
  let fetchTimer = null;
  let reclickTimer = null;
  let onPageRequest = null;
  let onFrameNav = null;

  try {
    if (!browser) {
      report({ state: 'launching' });
      browser = await Promise.race([
        launch({ profile, headless: true }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Chrome launch timed out (60s). Close other Chrome windows using this profile or restart Chrome.')), 60000))
      ]);
    } else {
      report({ state: 'launching', warm: true });
    }

    if (!page) {
      if (opts._ensurePage) page = await opts._ensurePage(browser);
      else {
        page = (await browser.pages())[0] || await browser.newPage();
        try { await page.setUserAgent(UA); } catch (e) {}
      }
    }
    // Clean prior run listeners/state if reused.
    if (opts.reuse) {
      if (opts._resetPageForReuse) { try { await opts._resetPageForReuse(page); } catch (e) {} }
      try { page.removeAllListeners('response'); } catch (e) {}
      try { page.removeAllListeners('dialog'); } catch (e) {}
    }

    client = await page.target().createCDPSession();
    onResponse = res => {
      const u = res.url();
      if (/\/download\?/.test(u) && !downloadUrl) { downloadUrl = u; if (downloadResolve) downloadResolve(u); }
    };
    page.on('response', onResponse);
    // Browser.setDownloadBehavior is browser-global and contends across parallel
    // jobs/pages; we capture the SVG via per-page CDP Fetch interception below.
    onDialog = async d => { try { await d.dismiss(); } catch (e) { } };
    page.on('dialog', onDialog);
    lap('launchMs');

    report({ state: 'loading' });
    // A Warm Chrome page parked on the home page skips the load; anything doubtful loads as before.
    let parked = false;
    if (opts.reuse && opts.parkedAt > 0 && Date.now() - opts.parkedAt < PARK_MAX_MS && isSiteHost(page.url())) {
      try { parked = await page.evaluate(() => location.pathname === '/' && !!document.querySelector('#FileInput-Field')); } catch (e) { parked = false; }
    }
    if (parked) timings.parked = true;
    else {
      await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('#FileInput-Field', { timeout: 30000 });
    }
    lap('loadMs');

    report({ state: 'uploading' });
    const input = await page.$('#FileInput-Field');
    await input.uploadFile(png);
    lap('uploadMs');

    // At or below the site's limit there is no size dialog to wait for. Above it, or for a PNG
    // whose size cannot be read, give the site a moment to ask and accept its reduction.
    let sizeDialog = false;
    const pixels = pngPixels(png);
    if (pixels > 0 && pixels <= SITE_MAX_PIXELS) {
      timings.dialogSkipped = true;
    } else {
      for (let i = 0; i < 10 && !sizeDialog; i++) {
        sizeDialog = await acceptSizeDialog(page);
        if (!sizeDialog) await sleep(300);
      }
    }
    lap('dialogMs');
    if (sizeDialog) {
      console.error('accepted the site size dialog: the upload was above its input limit');
      await saveShot(page, debugDir, 'size-dialog.png');
    }

    report({ state: 'vectorizing' });
    // Wait (at most 3 s) until the page leaves the home page; the polling below is safe without it.
    // /images/processing only means the page moved: the site has accepted the upload once it
    // reaches /images/<id>/edit, so only that counts as uploadAck.
    const ackT0 = Date.now();
    while (pathOf(page.url()) === '/' && Date.now() - ackT0 < 3000) {
      if (isClosed(page)) break;
      await sleep(100);
    }
    timings.uploadAck = /^\/images\/[^/]+\/edit$/.test(pathOf(page.url()));
    const vecT0 = Date.now();
    const slowMs = opts.slowDiagMs || 45000; // normal runs take ~7 s
    const stallMs = opts.stallMs || SITE_STALL_MS;
    let slowSaved = false;
    const snapshot = async () => {
      if (slowSaved) return;
      slowSaved = true;
      // Diagnostics must never hold up the job: at most 3 s.
      await Promise.race([saveSlowState(page, debugDir, runStamp, Date.now() - vecT0).catch(() => {}), sleep(3000)]);
    };
    // The site's own progress: upload in, processing at its floor for stallMs = not processing this image.
    let stallSince = 0, progressAt = 0;
    const onTick = async () => {
      const now = Date.now();
      if (now - progressAt >= 1000) {
        progressAt = now;
        if (cancelled()) throw CANCELLED;
        let read = null;
        try { read = await page.evaluate(PROGRESS_PROBE); } catch (e) { read = null; }
        let busy = false;
        try { busy = await page.evaluate(BUSY_PROBE); } catch (e) { busy = false; }
        if (busy === true) { await snapshot(); throw new SiteBusy(); }
        if (!stalledRead(read)) stallSince = 0;
        else if (!stallSince) stallSince = now;
        else if (now - stallSince >= stallMs) { await snapshot(); throw new SiteStalled(Math.round(read.process * 100)); }
      }
      if (now - vecT0 >= slowMs) await snapshot();
    };
    try {
      // vectorizer.ai asks clients for an idle timeout of at least 180s; 120s used to
      // abort traces that were still running (reported afterwards as "no download").
      const done = await pollPage(page, RESULT_PROBE, Math.min(240000, Math.max(60000, timeout - 5000)), 250, onTick);
      if (!done || !done.ready) await pollPage(page, LINK_ENABLED_PROBE, 30000, 250, onTick);
    } catch (e) {
      if (e instanceof SiteBusy) { const err = makeRunError(BUSY_MESSAGE); report(err); return err; }
      if (e instanceof SiteStalled) {
        const err = makeRunError('vectorizer.ai is not processing your image (stuck at ' + e.pct + '%). Try again later.');
        report(err); return err;
      }
      if (e !== PAGE_CLOSED) throw e;
      // Never 'result' from a closed page. report() ends quietly if Stop already wrote 'cancelled'.
      const err = makeRunError('The vectorizer.ai page closed before the result was ready (Warm Chrome stopped).');
      report(err); return err;
    }
    lap('vectorizeMs');
    // The site took the upload once the page reached its result (/images/<id>/edit).
    if (!timings.uploadAck) timings.uploadAck = /^\/images\/[^/]+\/edit$/.test(pathOf(page.url()));

    try {
      const siteError = await page.evaluate(() => {
        const a = document.querySelector('.App-downloadLink');
        if (!a) return false;
        const ctx = (a.parentElement && a.parentElement.innerText) || '';
        return /TASK ERROR|Network Error|Connect to worker/i.test(ctx);
      });
      if (siteError) {
        await saveShot(page, debugDir, 'site-error.png');
        const err = { state: 'error', message: 'vectorizer.ai could not process the image (site error).' };
        report(err); return err;
      }
    } catch (e) { if (e === CANCELLED) throw e; }

    if (isClosed(page)) {
      const err = makeRunError('The vectorizer.ai page closed before the result was ready (Warm Chrome stopped).');
      report(err); return err;
    }
    report({ state: 'result' });

    // The result page swaps its DOM shortly after the progress overlay disappears,
    // and with several pages running at once that swap lags. Poll briefly instead of
    // failing on the first look (this was the "Download link not found" batch failure).
    let link = null;
    for (let attempt = 0; attempt < 20 && !link; attempt++) {
      if (attempt) await sleep(500);
      try {
        link = await page.evaluate(() => {
          const links = [...document.querySelectorAll('.App-downloadLink')].filter(a => a.offsetParent !== null);
          const a = links[0];
          if (!a) return null;
          return (a.getAttribute('href') || '').split('#')[0];
        });
      } catch (e) { link = null; }
    }
    if (!link) {
      const err = {
        state: 'error',
        message: sizeDialog
          ? 'The image was above vectorizer.ai\'s size limit. It was reduced to fit, but no download appeared - try a smaller PNG size in Settings.'
          : 'Download link not found.'
      };
      report(err); return err;
    }

    let target = link;
    // Stay on the host the page is on: a profile may use a locale subdomain such as pt.vectorizer.ai.
    try { target = new URL(link, isSiteHost(page.url()) ? page.url() : SITE).href; } catch (e) { }
    lap('resultMs');
    // S12: is the page already on the result URL, which would make this goto a reload?
    // Also in the done status: Warm Chrome's console goes nowhere. Paths only: no query or tokens.
    const resultGoto = pathOf(page.url()) + ' -> ' + pathOf(target);
    console.error('result page: ' + resultGoto);
    try { await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 }); }
    catch (e) { console.error('goto download page failed: ' + e.message); }

    if (isLoginPage(page.url()) || /\/support|\/pricing/i.test(page.url())) {
      const err = { state: 'loginRequired', message: LOGIN_REQUIRED };
      report(err); return err;
    }

    const pageState = await waitForExportPage(page, 30000);
    if (debugDir) {
      try { fs.writeFileSync(path.join(debugDir, 'page-state.txt'), 'pageState=' + pageState + ' url=' + page.url()); } catch (e) { }
    }
    if (pageState === 'login') {
      await saveShot(page, debugDir, 'login-required.png');
      const err = { state: 'loginRequired', message: LOGIN_REQUIRED };
      report(err); return err;
    }
    if (pageState !== 'ready') {
      await saveShot(page, debugDir, 'no-export-button.png');
      const err = { state: 'error', message: 'Download page did not load.' };
      report(err); return err;
    }

    lap('downloadPageMs');
    report({ state: 'downloading' });
    const svgPath = path.join(outDir, 'vectorizer_export_' + runStamp + '.svg');
    const waitMs = opts.downloadWaitMs || DOWNLOAD_WAIT_MS;
    const fetchTrace = [];
    let fetchSeen = 0;
    let fetchResolve;
    const fetchPromise = new Promise((resolve, reject) => {
      fetchResolve = resolve;
      fetchTimer = setTimeout(() => reject(new Error('Fetch.requestPaused timeout')), waitMs);
    });
    // This run can return early (login bounce, site error) while the wait is still
    // pending. Without a handler that becomes an unhandled rejection 60s later,
    // which kills the warm daemon and can overwrite an already-written status.
    fetchPromise.catch(() => {});
    const handle = downloadHandler(client, svgPath, r => fetchResolve(r), fetchTrace);
    onRequestPaused = ev => { if (ev.resourceType !== 'Image') fetchSeen++; return handle(ev); };
    client.on('Fetch.requestPaused', onRequestPaused);
    try {
      await client.send('Fetch.enable', { patterns: [{ urlPattern: DOWNLOAD_PATTERN, requestStage: 'Response' }] });
    } catch (e) {
      try { await client.send('Fetch.disable'); } catch (e2) {}
      const err = { state: 'error', message: 'Fetch.enable failed: ' + (e && e.message ? e.message : e) };
      report(err); return err;
    }

    // Put the panel's export choices into the site's Download form before asking
    // for the file: those fields are what the site serialises into the SVG. A
    // failure here must not cost the item, so it is logged and the download goes
    // ahead with the site's current settings.
    let exportApplied = null;
    try {
      const vx = exportOptions.loadOptionsFile(opts);
      if (vx) {
        const r = await exportOptions.applyExportOptions(page, vx);
        exportApplied = { preset: vx.preset, applied: r.applied.length, missing: r.missing, values: r.values };
        if (Object.keys(r.adjusted).length) exportApplied.adjusted = r.adjusted;
        if (r.missing.length) console.error('Export options not on the page: ' + r.missing.join(', '));
        // General on a page already set that way changes nothing: no wait, no check, as before.
        if (r.changed) {
          exportApplied.changed = r.changed;
          const settled = await exportOptions.settleForm(page);
          const fixed = await exportOptions.fixInvalidForm(page, r, settled);
          if (fixed.note) {
            exportApplied.note = fixed.note;
            exportApplied.invalid = settled.invalid.map(f => f.name + '=' + f.value + (f.message ? ' (' + f.message + ')' : ''));
            console.error('Export options left the Download form invalid (' + exportApplied.invalid.join('; ') + '): ' +
              (fixed.note === 'general' ? 'this item uses the General preset.' : fixed.note + '.'));
          }
          if (fixed.state && fixed.state.button && !fixed.state.button.enabled) console.error('The Download button is still disabled after the export options.');
        }
        report({ state: 'downloading', exportApplied });
      }
    } catch (e) {
      if (e === CANCELLED) throw e;
      console.error('Export options failed: ' + (e && e.message ? e.message : e));
    }
    lap('exportOptionsMs');

    // What the click led to: requests and navigations, for the re-click and the evidence file.
    const clickAt = Date.now();
    const seen = [];
    const navs = [];
    onPageRequest = req => {
      try {
        const type = req.resourceType();
        if (/^(image|font|stylesheet|media)$/.test(type) || seen.length >= 40) return;
        seen.push({ ms: Date.now() - clickAt, method: req.method(), url: shortUrl(req.url()), type, nav: req.isNavigationRequest() });
      } catch (e) { }
    };
    onFrameNav = frame => { try { if (frame === page.mainFrame() && navs.length < 20) navs.push({ ms: Date.now() - clickAt, url: shortUrl(frame.url()) }); } catch (e) { } };
    try { page.on('request', onPageRequest); page.on('framenavigated', onFrameNav); } catch (e) { }
    const clicks = [];
    clicks.push(await page.evaluate(CLICK_DOWNLOAD, false).catch(e => 'error'));
    // A click that sent nothing (a button re-rendered or disabled for a moment) is repeated once.
    const sentDownload = () => fetchSeen > 0 || seen.some(r => matchesDownload(r.url)) || navs.length > 0;
    reclickTimer = setTimeout(async () => {
      reclickTimer = null;
      if (sentDownload()) return;
      const how = await page.evaluate(CLICK_DOWNLOAD, true).catch(e => 'error');
      clicks.push(how);
      console.error('No download request ' + Math.round((opts.reclickMs || RECLICK_MS) / 1000) + ' s after the click: Download again (' + how + ').');
    }, opts.reclickMs || RECLICK_MS);

    // Watch for the login bounce and for the download at the same time. This used
    // to be a fixed 1.2s wait for a redirect that almost never happens, paid by
    // every successful item on top of the download's own latency.
    let raced;
    try {
      raced = await Promise.race([
        fetchPromise,
        page.waitForFunction(() => {
          return /^\/(pricing|support|login|signin|sign-in)\/?$/.test(location.pathname);
        }, { timeout: waitMs, polling: 150 }).then(() => ({ kind: 'login' }), () => ({ kind: 'timeout' }))
      ]);
    } catch (e) {
      raced = { kind: 'error' };
    }
    if (reclickTimer) { clearTimeout(reclickTimer); reclickTimer = null; }
    try { await client.send('Fetch.disable'); } catch (e) {}

    if (raced.kind === 'login' || isLoginPage(page.url()) || /\/support|\/pricing/i.test(page.url())) {
      await saveShot(page, debugDir, 'login-required.png');
      const err = { state: 'loginRequired', message: LOGIN_REQUIRED };
      report(err); return err;
    }
    if (raced.kind === 'noSvg') {
      await saveShot(page, debugDir, 'no-svg.png');
      const err = { state: 'error', message: raced.message };
      if (exportApplied) err.exportApplied = exportApplied;
      report(err); return err;
    }
    if (raced.kind !== 'file') {
      const err = { state: 'error', message: 'No download started. The site layout may have changed.' };
      if (exportApplied) err.exportApplied = exportApplied;
      let form = null;
      try { form = await page.evaluate(exportOptions.formStateInPage); } catch (e) { }
      const evidence = { url: shortUrl(page.url()), waitedMs: Date.now() - clickAt, clicks, form, exportApplied, requests: seen, navigations: navs, fetch: fetchTrace };
      console.error('No download: clicks=' + clicks.join(',') + ' requests=' + seen.length + ' navigations=' + navs.length +
        ' form=' + (form ? (form.form ? (form.valid ? 'valid' : 'invalid ' + form.invalid.map(f => f.name).join(',')) : 'none') + ' button=' + JSON.stringify(form.button) : 'unreadable'));
      if (debugDir) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        await saveShot(page, debugDir, 'no-download-' + stamp + '.png');
        try { fs.writeFileSync(path.join(debugDir, 'no-download-' + stamp + '.txt'), JSON.stringify(evidence, null, 2)); } catch (e) { }
      }
      report(err); return err;
    }
    const result = raced.path;

    if (!result || !fs.existsSync(svgPath) || fs.statSync(svgPath).size === 0) {
      await saveShot(page, debugDir, 'no-download.png');
      const err = { state: 'error', message: 'The download did not finish writing.' };
      report(err); return err;
    }

    lap('downloadMs');
    const done = { state: 'done', svgPath, elapsedMs: Date.now() - runT0, warm: !!opts.browser, viaDaemon: !!opts.viaDaemon, timings, resultGoto };
    if (exportApplied) done.exportApplied = exportApplied;
    report(done);
    return done;
  } catch (e) {
    if (e !== CANCELLED) throw e;
    console.error('status reads cancelled: the job stopped without writing');
    return { state: 'cancelled' };
  } finally {
    if (fetchTimer) { try { clearTimeout(fetchTimer); } catch (e) {} fetchTimer = null; }
    if (reclickTimer) { try { clearTimeout(reclickTimer); } catch (e) {} reclickTimer = null; }
    try { if (page && onPageRequest) page.removeListener('request', onPageRequest); } catch (e) {}
    try { if (page && onFrameNav) page.removeListener('framenavigated', onFrameNav); } catch (e) {}
    try { if (client) { try { await client.send('Fetch.disable'); } catch (e) {} try { client.detach(); } catch (e) {} } } catch (e) {}
    try { if (page && onResponse) page.removeListener('response', onResponse); } catch (e) {}
    try { if (page && onDialog) page.removeListener('dialog', onDialog); } catch (e) {}
    try { if (client && onRequestPaused) client.removeListener('Fetch.requestPaused', onRequestPaused); } catch (e) {}
    // In daemon/reuse mode page and browser stay alive: the daemon's releasePage parks the page.
    if (ownBrowser && browser) { try { await browser.close(); } catch (e) {} }
  }
}

module.exports = { runJob, makeRunError, isLoginPage, isSiteHost, waitForExportPage, downloadHandler, DOWNLOAD_PATTERN, matchesDownload, CLICK_DOWNLOAD, DOWNLOAD_WAIT_MS, RECLICK_MS, pngPixels, PROGRESS_PROBE, MODAL_HTML_PROBE, RESULT_PROBE, LINK_ENABLED_PROBE, BUSY_PROBE, BUSY_MESSAGE, stalledRead, SITE_STALL_MS, PARK_MAX_MS };

