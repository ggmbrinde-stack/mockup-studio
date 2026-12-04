'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { stripTypeScriptTypes } = require('node:module');
const { EventEmitter } = require('node:events');

const VB = {};
const files = new Map();
const launches = [];
let now = 100000;
class File {
  constructor(name) { this.name = name; }
  get exists() { return files.has(this.name); }
  get length() { return files.get(this.name)?.length || 0; }
  get fsName() { return this.name; }
  remove() { files.delete(this.name); }
  open() { files.set(this.name, ''); return true; }
  writeln(content) { files.set(this.name, `${files.get(this.name)}${content}\r\n`); }
  close() {}
}
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../host/agent.jsx'), 'utf8'), {
  $: { global: { VB } }, File,
  Date: class { getTime() { return now; } },
});
VB.agentPaths = () => ({ work: '/work' });
VB.readTextFile = file => files.get(file);
VB.fromJSON = JSON.parse;
VB.agentStart = (mode, _, id) => { launches.push([mode, id]); return 'started'; };
const guard = '/work/agent-daemon.json';
function result(id, ok, state) { files.set(`/work/signin-stop-${id}.json`, JSON.stringify({ ok, state })); }
function finish(id) { files.set(`/work/agent-status-signin-${id}.json`, '{"state":"cancelled"}'); }

for (const mode of ['login', 'autologin']) {
  const id = `warm-${mode}`;
  files.set(guard, '{}');
  const begin = launches.length;
  assert.equal(VB.signInHandover(mode, id), 'waiting');
  assert.equal(VB.signInHandover(mode, id, true), 'waiting');
  assert.match(VB.signInHandover(mode, 'rival'), /another sign-in/);
  files.delete(guard);
  assert.equal(VB.signInHandover(mode, id, true), 'waiting', 'marker absence alone is insufficient');
  result(id, true, 'stopped');
  assert.equal(VB.signInHandover(mode, id, true), 'started');
  assert.equal(VB.signInHandover(mode, id, true), 'started');
  assert.equal(VB.signInHandover('cancel', id), 'cancelled');
  assert(files.has(`/work/signin-cancel-${id}`));
  assert.equal(VB.signInHandover(mode, id, true), 'cancelled');
  assert.deepEqual(launches.slice(begin), [['daemon-stop', id], [mode, id]]);
  finish(id);
}

files.set(guard, '{broken');
assert.equal(VB.signInHandover('login', 'malformed'), 'waiting');
result('malformed', false, 'profile-unknown');
assert.match(VB.signInHandover('login', 'malformed', true), /profile-unknown/);
assert.equal(files.get(guard), '{broken');
assert.equal(VB.signInHandover('login', 'slow'), 'waiting');
now += 31000;
assert.match(VB.signInHandover('login', 'slow', true), /in time/);
assert.equal(VB.signInHandover('login', 'cancel-me'), 'waiting');
assert.equal(VB.signInHandover('cancel', 'cancel-me'), 'cancelled');
result('cancel-me', true, 'stopped');
assert.equal(VB.signInHandover('login', 'cancel-me', true), 'cancelled');
assert.equal(VB.signInHandover('login', 'retry'), 'waiting');
files.delete(guard);
result('retry', true, 'stopped');
assert.equal(VB.signInHandover('login', 'retry', true), 'started');
finish('retry');
console.log('ok host handover waits for controller acknowledgement and handles both modes, failure, timeout, cancellation and retry');

const source = fs.readFileSync(path.join(__dirname, '../modern-ui/src/lib/sign-in-handover.ts'), 'utf8');
const exported = {};
const timers = new Map();
let timerId = 0;
vm.runInNewContext(stripTypeScriptTypes(source).replace(/export function (\w+)/g, 'exports.$1 = function'), {
  exports: exported, setTimeout: (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; },
  clearTimeout: id => timers.delete(id),
});
function tick(delay) {
  const next = [...timers].find(([, timer]) => timer.delay === delay);
  assert(next, `missing timer ${delay}`);
  timers.delete(next[0]);
  next[1].callback();
}
const calls = [];
const states = [];
const begin = mode => exported.startSignIn((script, callback) => calls.push({ script, callback }), mode,
  () => states.push('waiting'), result => states.push(result));
const request = begin('autologin');
tick(0);
assert.match(calls[0].script, /'autologin'.*false/);
calls[0].callback('waiting');
tick(500);
request.cancel();
assert.match(calls[2].script, /'cancel'/);
calls[1].callback('started');
assert.deepEqual(states, ['waiting']);
assert.equal(timers.size, 0);
begin('login');
tick(0);
calls[3].callback('waiting');
tick(500);
calls[4].callback('started');
assert.deepEqual(states, ['waiting', 'waiting', 'started']);
assert.equal(timers.size, 0);
begin('login');
tick(0);
tick(33000);
calls.at(-2).callback('started');
assert.equal(states.at(-1), 'timeout');
assert.equal(timers.size, 0);
console.log('ok shared panel handover discards callbacks after cancel or timeout and starts once after retry');

for (const warm of [false, true]) {
  for (const timeout of [false, true]) {
    let response, callback, id;
    if (warm) files.set(guard, '{}');
    const request = exported.startSignIn((script, onReply) => {
      const call = /^VB\.signInHandover\('([^']+)', '([^']+)'(?:, (true|false))?\)$/.exec(script);
      id = call[2];
      response = VB.signInHandover(call[1], id, call[3] === 'true');
      if (onReply) callback = onReply;
    }, warm ? 'autologin' : 'login', () => {}, output => assert.equal(output, 'timeout'));
    tick(0);
    if (warm) {
      assert.equal(response, 'waiting');
      callback(response);
      files.delete(guard);
      result(id, true, 'stopped');
      tick(500);
    }
    assert.equal(response, 'started');
    if (timeout) tick(33000); else request.cancel();
    callback('started');
    assert(files.has(`/work/signin-cancel-${id}`), 'cancel in reply gap reaches the actual launched request');
    assert.equal(timers.size, 0);
    finish(id);
  }
}
console.log('ok cancel and timeout reach only the launched request even before the panel receives its reply');

const workers = path.join(__dirname, '../agent');
const chrome = new EventEmitter();
chrome.pid = 42;
chrome.unref = () => {};
let closes = 0;
chrome.kill = () => { closes++; return true; };
let cancelRequested = false;
let inspectCancellation;
const workerStates = [];
vm.runInNewContext(fs.readFileSync(path.join(workers, 'login.js'), 'utf8'), {
  require(name) {
    if (name === 'child_process') return { spawn: () => chrome };
    if (name === 'fs') return { existsSync: () => cancelRequested, mkdirSync() {} };
    assert.equal(name, './lib');
    return {
      parseArgs: () => ({ profile: '/profile', status: '/status', cancel: '/this-request' }),
      writeStatus: (_, value) => workerStates.push(value.state),
      findBrowser: () => '/chrome', signInArgs: () => [], sanitizeProfile() {},
    };
  },
  process: { argv: [], exit(code) { assert.equal(code, 0); } },
  setInterval(callback) { inspectCancellation = callback; }, clearInterval() {}, setTimeout() {},
});
cancelRequested = true;
inspectCancellation();
assert.equal(closes, 1);
assert.deepEqual(workerStates, ['loginWindow', 'loginOpen']);
chrome.emit('exit');
assert.equal(workerStates.at(-1), 'cancelled');
console.log('ok manual worker waits for its own Chrome child to exit before releasing cancellation');

VB.agentPaths = () => ({ work: '/work', agent: '/agent', log: '/work/log' });
VB.getNodeExe = () => '/node.exe';
VB.ensureFolder = () => true;
VB.log = () => {};
VB._psLaunch = () => 'ok';
VB.extensionPath = '/install';
files.set('/agent/update.js', 'updater');
files.set('/work/agent-update.lock', '{"pid":99999999,"status":"/work/old.json"}');
assert.equal(VB.startUpdate('check', 'stable', '', 'first-check'), 'started', 'worker owns dead-lock recovery');
assert.match([...files.values()].find(content => content.includes('--action check')), /--status "\/work\/agent-update-first-check\.json".*--start-before/);
assert.match(VB.startUpdate('restore', 'stable', 'old', 'second'), /still active/);
files.set('/work/agent-update-first-check.json', '{"state":"uptodate"}');
assert.equal(VB.startUpdate('restore', 'stable', 'old', 'second'), 'started');
assert.equal(VB.updateStatus('second'), undefined);
assert.equal(VB.updateStatus('first-check'), '{"state":"uptodate"}');
console.log('ok CEP bridge scopes update status and delegates stale-lock recovery to the worker');

{
  // Two launches written at once never share a redirect target.
  const a = VB._loggedCommand('"node" a.js', '/work/agent-job-1.cmd', '/work/agent-log.txt');
  const b = VB._loggedCommand('"node" b.js', '/work/agent-job-2.cmd', '/work/agent-log.txt');
  assert.equal(a[0], '"node" a.js > "\\work\\agent-job-1.log" 2>&1');
  assert.notEqual(a[0], b[0].replace('b.js', 'a.js'), 'each launch logs to its own file');
  assert.match(a[2], /^type "\\work\\agent-job-1\.log" >> "\\work\\agent-log\.txt" 2>nul && del "\\work\\agent-job-1\.log"$/);
  assert.equal(a[3], 'exit /b %VB_EXIT%');
  const update = [...files.values()].find(content => content.includes('--action check'));
  assert(!/>>/.test(update.split('\r\n').find(line => line.includes('--action check'))), 'update node line has no shared redirect');
  assert.match(update, /> "[^"]*agent-update-[^"]*\.log" 2>&1\r\nset VB_EXIT=%ERRORLEVEL%\r\ntype "[^"]*\.log" >> /);
  console.log('ok each launcher logs to its own file and copies it into agent-log.txt afterwards');
}

if (process.platform === 'win32') {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "mockup launcher ' & "));
  try {
    const artifact = path.join(__dirname, '../agent/hidden-launcher.exe');
    const image = fs.readFileSync(artifact);
    const peOffset = image.readUInt32LE(0x3c);
    assert.equal(image.readUInt16LE(peOffset + 24 + 68), 2, 'GUI-subsystem PE');
    const executable = path.join(temp, 'probe.exe');
    const command = path.join(temp, 'run check.cmd');
    const marker = path.join(temp, 'passed.txt');
    fs.copyFileSync(artifact, executable);
    fs.writeFileSync(command, `@echo off\r\n>"${marker}" echo launched\r\nexit /b 7\r\n`);
    fs.writeFileSync(path.join(temp, 'probe.ps1'), '\uFEFF' + VB._startHiddenCmd(command));
    const run = spawnSync(executable, [], { timeout: 15000 });
    assert.equal(run.status, 7, String(run.error || run.stderr));
    assert.equal(fs.readFileSync(marker, 'utf8').trim(), 'launched');
    assert.match(fs.readFileSync(path.join(temp, 'agent-launcher-log.txt'), 'utf8'), /PowerShell exit 7/);
    for (const worker of ['login.js', 'autologin.js']) {
      const status = path.join(temp, `${worker}.json`);
      const args = [path.join(__dirname, '../agent', worker), '--profile', temp, '--status', status, '--cancel', marker];
      const cancelled = spawnSync(process.execPath, args, { timeout: 5000 });
      assert.equal(cancelled.status, 0, String(cancelled.error || cancelled.stderr));
      assert.equal(JSON.parse(fs.readFileSync(status)).state, 'cancelled', `${worker} exits before opening a browser`);
    }
    console.log('ok Windows GUI launcher runs a quoted command and records its failure code');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (process.platform === 'win32') (async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup log & '));
  try {
    /* agent-log.txt held open by an old-style launch (">> agent-log.txt" for its whole run)
       must not stop a new launch: it runs, keeps its exit code, and its output lands in
       agent-log.txt or, if that was still busy, stays in its own .log. */
    const shared = path.join(temp, 'agent-log.txt');
    const hold = path.join(temp, 'hold.js');
    fs.writeFileSync(hold, "require('fs').writeFileSync(process.argv[2], 'ran'); console.log('out-' + process.argv[3]); setTimeout(() => process.exit(+process.argv[4]), 1500);");
    const job = (name, line) => { const p = path.join(temp, `agent-${name}.cmd`); fs.writeFileSync(p, '@echo off\r\n' + line + '\r\n'); return p; };
    const node = `"${process.execPath}" "${hold}"`;
    const oldStyle = job('old', `${node} "${path.join(temp, 'old.ran')}" old 0 >> "${shared}" 2>&1`);
    const fresh = ['one', 'two'].map(n => job(n, VB._loggedCommand(`${node} "${path.join(temp, n + '.ran')}" ${n} 3`, path.join(temp, `agent-${n}.cmd`), shared).join('\r\n')));
    const runCmd = p => new Promise(resolve => require('node:child_process').spawn('cmd.exe', ['/d', '/s', '/c', `""${p}""`], { windowsVerbatimArguments: true, stdio: 'ignore' }).on('exit', resolve));
    const holder = runCmd(oldStyle);
    await new Promise(r => setTimeout(r, 400)); // the old-style launch now holds agent-log.txt
    const codes = await Promise.all(fresh.map(runCmd));
    await holder;
    assert.deepEqual(codes, [3, 3], 'both launches ran and kept their exit code');
    for (const n of ['one', 'two']) {
      assert(fs.existsSync(path.join(temp, n + '.ran')), n + ' ran while agent-log.txt was busy');
      const own = path.join(temp, `agent-${n}.log`);
      const logged = fs.readFileSync(shared, 'utf8') + (fs.existsSync(own) ? fs.readFileSync(own, 'utf8') : '');
      assert.match(logged, new RegExp('out-' + n), n + ' output kept');
    }
    console.log('ok a launch runs while another agent process holds agent-log.txt open');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });

// Windowless sign-in check: host bookkeeping, the three results, and the profile-lock rule.
{
  const begin = launches.length;
  assert.equal(VB.signInCheck('check-1'), 'started');
  assert.deepEqual(launches.slice(begin), [['signin-check', 'check-1']]);
  assert.match(VB.signInHandover('login', 'during-check'), /another sign-in/, 'a check holds the profile like a sign-in');
  files.set('/work/agent-status-signin-check-1.json', JSON.stringify({ state: 'checked', signIn: 'signedOut' }));
  assert.equal(VB._signInActive(VB._signInHandover, now), false, 'a finished check releases the profile');
  assert.match(VB.signInCheck('bad id'), /invalid/);
  console.log('ok host sign-in check launches once and blocks runs only while it is active');

  const results = [];
  const evals = [];
  exported.checkSignIn((script, callback) => evals.push({ script, callback }), result => results.push(result));
  assert.match(evals[0].script, /^VB\.signInCheck\('[a-z0-9-]+'\)$/);
  evals[0].callback('started');
  tick(700);
  assert.match(evals[1].script, /^VB\.signInStatus\(/);
  evals[1].callback('{"state":"signInChecking"}');
  tick(700);
  evals[2].callback('{"state":"checked","signIn":"signedOut"}');
  exported.checkSignIn((script, callback) => callback('error: another sign-in is in progress'), result => results.push(result));
  exported.checkSignIn((script, callback) => callback(/signInCheck/.test(script) ? 'started' : '{"state":"checked","signIn":"maybe"}'), result => results.push(result));
  tick(700);
  assert.deepEqual(results, ['signedOut', 'unknown', 'unknown'], 'a failed start or an unexpected answer is unknown, never signedIn');
  assert.equal(timers.size, 0, 'no timer survives a result');
  console.log('ok panel sign-in check reports one result and treats anything unexpected as unknown');
}

(async () => {
  const check = require('../agent/signin-check.js');
  // landing: where https://vectorizer.ai/ ends up (a pt profile is redirected to pt.vectorizer.ai).
  const requested = [];
  const page = (home, account, landing = 'https://vectorizer.ai/') => {
    let at = '';
    let onAccount = false;
    return {
      goto: async (url) => {
        onAccount = /\/account$/.test(url);
        if (onAccount) requested.push(url);
        at = onAccount ? (account.url || url) : landing;
        return { status: () => (onAccount ? account.status : 200) };
      },
      url: () => at,
      evaluate: async (fn) => (typeof home === 'function' ? home(fn, onAccount) : onAccount ? account : home),
    };
  };
  const blank = { loginLink: false, accountControl: false, passwordField: false };
  const signedIn = await check.checkSignIn(page(blank, { ...blank, accountControl: true, status: 200 }));
  assert.equal(signedIn.state, 'signedIn', signedIn.reason);
  assert.equal((await check.checkSignIn(page({ ...blank, loginLink: true }, { ...blank, status: 200 }))).state, 'signedOut');
  assert.equal((await check.checkSignIn(page(blank, { ...blank, status: 200, url: 'https://vectorizer.ai/login' }))).state, 'signedOut');
  assert.equal((await check.checkSignIn(page(blank, { ...blank, status: 200, url: 'https://accounts.example.com/sso' }))).state, 'signedOut');
  assert.equal((await check.checkSignIn(page(blank, { ...blank, passwordField: true, status: 200 }))).state, 'signedOut');
  assert.equal((await check.checkSignIn(page(blank, { ...blank, status: 200 }))).state, 'unknown', 'no signed-in control: never a false signedIn');
  assert.equal((await check.checkSignIn(page(blank, { ...blank, accountControl: true, status: 404 }))).state, 'unknown');
  assert.equal((await check.checkSignIn({ goto: async () => { throw new Error('net::ERR'); } })).state, 'unknown');
  console.log('ok sign-in check returns signedIn, signedOut and unknown from what the pages show');

  const pt = 'https://pt.vectorizer.ai/';
  requested.length = 0;
  assert.equal((await check.checkSignIn(page(blank, { ...blank, accountControl: true, status: 200 }, pt))).state, 'signedIn', 'pt.vectorizer.ai is the same site');
  assert.deepEqual(requested, ['https://pt.vectorizer.ai/account'], '/account is asked on the host the home page landed on');
  assert.equal((await check.checkSignIn(page({ ...blank, loginLink: true }, { ...blank, status: 200 }, pt))).state, 'signedOut');
  assert.equal((await check.checkSignIn(page(blank, { ...blank, status: 200, url: 'https://pt.vectorizer.ai/login' }, pt))).state, 'signedOut');
  assert.equal((await check.checkSignIn(page(blank, { ...blank, accountControl: true, status: 200, url: 'https://evilvectorizer.ai/account' }, pt))).state, 'signedOut', 'a look-alike host is another host');
  // The real in-page probe, run against a fake DOM with the Portuguese header.
  const dom = labels => (fn) => vm.runInNewContext('(' + fn + ')()', { document: {
    querySelectorAll: () => labels.map(([text, href]) => ({ innerText: text, offsetParent: {}, getClientRects: () => [1], getAttribute: () => href || '' })),
    querySelector: () => null,
  } });
  const ptOut = dom([['Preços'], ['Entrar']]);
  const ptIn = dom([['Preços'], ['Conta', '/account'], ['Terminar sessão']]);
  assert.equal((await check.checkSignIn(page((fn) => ptOut(fn), { status: 200 }, pt))).state, 'signedOut', 'Portuguese "Entrar" means signed out');
  assert.equal((await check.checkSignIn(page((fn) => ptIn(fn), { status: 200 }, pt))).state, 'signedIn', 'Portuguese "Terminar sessão" counts as a signed-in control');
  assert.equal((await check.checkSignIn(page(dom([['Log In']]), { status: 200 }))).state, 'signedOut');
  console.log('ok sign-in check treats pt.vectorizer.ai as the same site and reads its Portuguese header');

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-signin-check-'));
  try {
    let launched = 0;
    const deps = { launch: async () => { launched++; return { newPage: async () => ({ setUserAgent: async () => {} }), close: async () => {} }; }, checkSignIn: async () => ({ state: 'signedIn', reason: 'own' }) };
    assert.deepEqual(await check.runCheck({ profile: work, work }, deps), { state: 'signedIn', reason: 'own' });
    assert.equal(launched, 1);
    fs.writeFileSync(path.join(work, 'agent-daemon.json'), JSON.stringify({ pid: 1, state: 'starting' }));
    assert.equal((await check.runCheck({ profile: work, work }, deps)).state, 'unknown', 'a starting daemon may hold the profile');
    fs.writeFileSync(path.join(work, 'agent-daemon.json'), JSON.stringify({ pid: 1, port: 5, token: 't' }));
    assert.deepEqual(await check.runCheck({ profile: work, work }, { ...deps, askDaemon: async (info) => ({ state: 'signedOut', reason: info.token }) }), { state: 'signedOut', reason: 't' });
    assert.equal((await check.runCheck({ profile: work, work }, { ...deps, askDaemon: async () => { throw new Error('ECONNREFUSED'); } })).state, 'unknown');
    assert.equal((await check.runCheck({ profile: work, work }, { ...deps, askDaemon: async () => ({ state: 'yes' }) })).state, 'unknown');
    assert.equal(launched, 1, 'never launches Chrome while agent-daemon.json exists');
    assert(fs.existsSync(path.join(work, 'agent-daemon.json')), 'never deletes the daemon marker');
    fs.rmSync(path.join(work, 'agent-daemon.json'));
    assert.equal((await check.runCheck({ profile: work, work }, { launch: async () => { throw new Error('profile in use'); } })).state, 'unknown');
    console.log('ok sign-in check goes through Warm Chrome when it owns the profile and never takes its lock');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
