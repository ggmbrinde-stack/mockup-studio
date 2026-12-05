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

/* Fetch.requestPaused handler for the download. settle() receives {kind:'file', path},
   {kind:'login'} or {kind:'noSvg', message}. Anything that is not the SVG is passed on
   untouched (never a faked empty 200): a signed-out profile gets 303 -> /pricing, and
   faking that response hid the bounce and ended as "did not finish writing". */
function downloadHandler(client, svgPath, settle) {
  return async (ev) => {
    const pass = async () => { try { await client.send('Fetch.continueRequest', { requestId: ev.requestId }); } catch (e) {} };
    const code = Number(ev.responseStatusCode) || 0;
    const type = headerOf(ev.responseHeaders, 'content-type') || 'no content type';
    const noSvg = { kind: 'noSvg', message: 'The site returned no SVG (HTTP ' + code + ', ' + type + ').' };
    if (ev.resourceType === 'Image' || !isSiteHost(ev.request && ev.request.url)) return pass();
    if (code >= 300 && code < 400) {
      await pass();
      let to = '';
      try { to = new URL(headerOf(ev.responseHeaders, 'location'), (ev.request && ev.request.url) || SITE).href; } catch (e) {}
      // Any other redirect may still lead to the file; the login watcher and timeout cover the rest.
      if (isLoginPage(to)) settle({ kind: 'login' });
      return;
    }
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

/* Waits once for the site to either start processing or show its size dialog, instead of
   polling for the dialog blindly (~3 s per item; the batch PNGs are capped below its limit).
   The dialog can only appear before processing starts. Returns 'dialog', 'busy' or 'timeout'. */
async function uploadOutcome(page, timeoutMs) {
  try {
    const handle = await page.waitForFunction(() => {
      const shown = el => !!el && el.offsetParent !== null;
      if (shown(document.getElementById('App-Progress-Dialog')) || shown(document.getElementById('App-ProgressLightbox'))) return 'busy';
      const a = document.querySelector('.App-downloadLink');
      if (a && /^\/images\/[^/#]+/.test((a.getAttribute('href') || '').split('#')[0])) return 'busy';
      const dialog = Array.from(document.querySelectorAll('div,section,aside,form'))
        .some(el => el.offsetParent && /megapixel|megapíxel|size limit|limite de tamanho/i.test(el.innerText || ''));
      return dialog ? 'dialog' : false;
    }, { timeout: timeoutMs, polling: 150 });
    return await handle.jsonValue();
  } catch (e) {
    return 'timeout';
  }
}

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
  const report = body => { if (!writeJobStatus(statusPath, body)) throw CANCELLED; };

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
    await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#FileInput-Field', { timeout: 30000 });
    lap('loadMs');

    report({ state: 'uploading' });
    const input = await page.$('#FileInput-Field');
    await input.uploadFile(png);
    lap('uploadMs');

    // Accept the site's size reduction if it asks; otherwise go on as soon as it is processing.
    let sizeDialog = false;
    const outcome = await uploadOutcome(page, 3000);
    if (outcome === 'dialog') {
      // Its OK button may render a moment after the text.
      for (let i = 0; i < 10 && !sizeDialog; i++) {
        sizeDialog = await acceptSizeDialog(page);
        if (!sizeDialog) await sleep(300);
      }
    } else if (outcome === 'timeout') {
      sizeDialog = await acceptSizeDialog(page); // one last look, as the old poll's final try
    }
    lap('dialogMs');
    if (sizeDialog) {
      console.error('accepted the site size dialog: the upload was above its input limit');
      await saveShot(page, debugDir, 'size-dialog.png');
    }

    report({ state: 'vectorizing' });
    try {
      // polling: background pages get no requestAnimationFrame, so the default
      // rAF polling never fires for the second parallel item.
      await page.waitForFunction(() => {
        const progress = document.getElementById('App-Progress-Dialog');
        if (progress && progress.offsetParent !== null) return false;
        const lightbox = document.getElementById('App-ProgressLightbox');
        if (lightbox && lightbox.offsetParent !== null) return false;
        const a = document.querySelector('.App-downloadLink');
        return !!a && /^\/images\/[^/#]+/.test((a.getAttribute('href') || '').split('#')[0]);
        // vectorizer.ai asks clients for an idle timeout of at least 180s; 120s used to
        // abort traces that were still running (reported afterwards as "no download").
      }, { timeout: Math.min(240000, Math.max(60000, timeout - 5000)), polling: 250 });
    } catch (e) {
      try {
        await page.waitForFunction(() => {
          const a = document.querySelector('.App-downloadLink');
          return !!a && a.getAttribute('aria-disabled') !== 'true';
        }, { timeout: 30000, polling: 250 });
      } catch (e2) { }
    }
    lap('vectorizeMs');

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
    let fetchResolve;
    const fetchPromise = new Promise((resolve, reject) => {
      fetchResolve = resolve;
      fetchTimer = setTimeout(() => reject(new Error('Fetch.requestPaused timeout')), 120000);
    });
    // This run can return early (login bounce, site error) while the wait is still
    // pending. Without a handler that becomes an unhandled rejection 60s later,
    // which kills the warm daemon and can overwrite an already-written status.
    fetchPromise.catch(() => {});
    onRequestPaused = downloadHandler(client, svgPath, r => fetchResolve(r));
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
        report({ state: 'downloading', exportApplied });
        if (r.missing.length) console.error('Export options not on the page: ' + r.missing.join(', '));
      }
    } catch (e) {
      if (e === CANCELLED) throw e;
      console.error('Export options failed: ' + (e && e.message ? e.message : e));
    }
    lap('exportOptionsMs');

    await page.evaluate(() => {
      const btn = document.querySelector('button.export_download_button') || document.querySelector('a.App-downloadLink');
      if (btn) btn.click();
    });

    // Watch for the login bounce and for the download at the same time. This used
    // to be a fixed 1.2s wait for a redirect that almost never happens, paid by
    // every successful item on top of the download's own latency.
    let raced;
    try {
      raced = await Promise.race([
        fetchPromise,
        page.waitForFunction(() => {
          return /^\/(pricing|support|login|signin|sign-in)\/?$/.test(location.pathname);
        }, { timeout: 120000, polling: 150 }).then(() => ({ kind: 'login' }), () => ({ kind: 'timeout' }))
      ]);
    } catch (e) {
      raced = { kind: 'error' };
    }
    try { await client.send('Fetch.disable'); } catch (e) {}

    if (raced.kind === 'login' || isLoginPage(page.url()) || /\/support|\/pricing/i.test(page.url())) {
      await saveShot(page, debugDir, 'login-required.png');
      const err = { state: 'loginRequired', message: LOGIN_REQUIRED };
      report(err); return err;
    }
    if (raced.kind === 'noSvg') {
      await saveShot(page, debugDir, 'no-svg.png');
      const err = { state: 'error', message: raced.message };
      report(err); return err;
    }
    if (raced.kind !== 'file') {
      const err = { state: 'error', message: 'No download started. The site layout may have changed.' };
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
    try { if (client) { try { await client.send('Fetch.disable'); } catch (e) {} try { client.detach(); } catch (e) {} } } catch (e) {}
    try { if (page && onResponse) page.removeListener('response', onResponse); } catch (e) {}
    try { if (page && onDialog) page.removeListener('dialog', onDialog); } catch (e) {}
    try { if (client && onRequestPaused) client.removeListener('Fetch.requestPaused', onRequestPaused); } catch (e) {}
    // In daemon/reuse mode, keep page+browser alive; reset to a light state.
    if (opts.reuse && page) {
      try { await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 5000 }); } catch (e) {}
    }
    if (ownBrowser && browser) { try { await browser.close(); } catch (e) {} }
  }
}

module.exports = { runJob, makeRunError, isLoginPage, isSiteHost, waitForExportPage, downloadHandler, DOWNLOAD_PATTERN };

