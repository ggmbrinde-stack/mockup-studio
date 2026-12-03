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
vm.runInNewContext(stripTypeScriptTypes(source).replace('export function', 'exports.startSignIn = function'), {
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
