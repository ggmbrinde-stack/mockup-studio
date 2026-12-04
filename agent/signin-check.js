/* Sign-in check for the vectorizer-profile: no window, no credentials.
   Answers signedIn, signedOut or unknown. When the Warm Chrome daemon owns the profile the
   check goes through its /signin-check endpoint; otherwise it starts its own headless
   Chrome. It never launches while agent-daemon.json exists, so it cannot take the profile
   lock from the daemon.

   Writes {state:"signInChecking"} and then {state:"checked", signIn, reason}.
   Usage: node signin-check.js --profile <dir> --work <dir> --status <file> */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { SITE, UA, writeStatus, parseArgs, launch } = require('./lib');
const { isLoginPage, isSiteHost } = require('./job');

const RESULTS = ['signedIn', 'signedOut', 'unknown'];
const unknown = reason => ({ state: 'unknown', reason: String(reason || 'not recognised') });

/* Decide from what two pages showed. Signed out needs one clear sign; signed in needs the
   account page to load as itself plus a signed-in control. Anything else is unknown, so an
   unrecognised page can never read as signed in. */
function classify(home, account) {
  // A locale subdomain (pt.vectorizer.ai) is the same site, never "another host".
  const signOutUrl = u => isLoginPage(u) || !isSiteHost(u);
  if (home.loginLink || account.loginLink) return { state: 'signedOut', reason: 'the header offers Log in or Create account' };
  if (account.passwordField) return { state: 'signedOut', reason: 'the account page asks for a password' };
  if (signOutUrl(account.url)) return { state: 'signedOut', reason: 'the account page redirected to ' + account.url };
  const onAccount = account.status === 200 && /^\/account(\/|$)/.test(new URL(account.url).pathname);
  if (onAccount && (home.accountControl || account.accountControl)) return { state: 'signedIn', reason: 'the account page loaded' };
  return unknown('page structure not recognised (account HTTP ' + account.status + ')');
}

async function observe(page, url) {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // The header is filled in by script after DOMContentLoaded.
  await new Promise(r => setTimeout(r, 1500));
  const dom = await page.evaluate(() => {
    const label = el => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    const shown = el => !!(el.offsetParent || el.getClientRects().length);
    const controls = Array.from(document.querySelectorAll('a,button,[role="button"]'));
    // English plus Portuguese: the profile may be on pt.vectorizer.ai.
    return {
      loginLink: controls.filter(shown).some(el => /^(log ?in|sign ?in|create (an )?account|sign ?up|entrar|iniciar sess[ãa]o|criar (uma )?conta|regist(ar|e)(-se)?|inscrever-se)$/i.test(label(el))),
      accountControl: controls.some(el => /^(log ?out|sign ?out|sair|terminar sess[ãa]o|encerrar sess[ãa]o)$/i.test(label(el)) || /\/(logout|log-out|signout|sign-out)(\/|\?|$)/i.test(el.getAttribute('href') || '')),
      passwordField: !!document.querySelector('input[type="password"]')
    };
  });
  return Object.assign({ status: response ? response.status() : 0, url: page.url() }, dom);
}

async function checkSignIn(page) {
  try {
    const home = await observe(page, SITE);
    // Ask for /account on the host the home page landed on (e.g. pt.vectorizer.ai).
    const account = await observe(page, new URL('/account', isSiteHost(home.url) ? home.url : SITE).href);
    return classify(home, account);
  } catch (e) {
    return unknown('the site did not load: ' + (e && e.message ? e.message : e));
  }
}

function askDaemon(info) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: info.port, path: '/signin-check', method: 'POST', timeout: 90000, headers: { 'X-VB-Token': String(info.token) } }, res => {
      let out = '';
      res.on('data', c => { out += c; });
      res.on('end', () => { try { resolve(JSON.parse(out)); } catch (e) { reject(new Error('unreadable answer')); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function runCheck({ profile, work }, deps = {}) {
  const infoPath = path.join(work, 'agent-daemon.json');
  if (fs.existsSync(infoPath)) {
    let info = null;
    try { info = JSON.parse(fs.readFileSync(infoPath, 'utf8')); } catch (e) { }
    if (!info || !info.port || !info.token) return unknown('Warm Chrome is starting or stopping');
    try {
      const r = await (deps.askDaemon || askDaemon)(info);
      return r && RESULTS.includes(r.state) ? { state: r.state, reason: String(r.reason || '') } : unknown('Warm Chrome gave no answer');
    } catch (e) {
      return unknown('Warm Chrome did not answer: ' + (e && e.message ? e.message : e));
    }
  }
  let browser = null;
  try {
    browser = await (deps.launch || launch)({ profile, headless: true });
    const page = await browser.newPage();
    try { await page.setUserAgent(UA); } catch (e) { }
    return await (deps.checkSignIn || checkSignIn)(page);
  } catch (e) {
    return unknown('Chrome could not open the profile: ' + (e && e.message ? e.message : e));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { } }
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.profile || !args.work || !args.status) throw new Error('missing --profile/--work/--status');
  writeStatus(args.status, { state: 'signInChecking' });
  const r = await runCheck({ profile: args.profile, work: args.work });
  writeStatus(args.status, { state: 'checked', signIn: r.state, reason: r.reason });
}

module.exports = { classify, checkSignIn, runCheck };
if (require.main === module) {
  main().catch(e => {
    const args = parseArgs(process.argv);
    const reason = e && e.message ? e.message : String(e);
    if (args.status) writeStatus(args.status, { state: 'checked', signIn: 'unknown', reason });
    else console.error(reason);
    process.exit(1);
  });
}
