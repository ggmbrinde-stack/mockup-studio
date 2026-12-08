'use strict';
// Exercises the same check presentation used by the React panel; no updater/network actions.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const root = path.resolve(__dirname, '..');
const file = path.join(root, 'modern-ui/src/lib/update-check-display.ts');
const code = stripTypeScriptTypes(fs.readFileSync(file, 'utf8'))
  .replace('export function isFreshUpdateCheck(', 'function isFreshUpdateCheck(')
  .replace('export function updateCheckDisplay(', 'function updateCheckDisplay(')
  .replace('export function isTargetInstalled(', 'function isTargetInstalled(')
  .replace('export function isOlderStableTarget(', 'function isOlderStableTarget(')
  .replace('export function backupLabel(', 'function backupLabel(')
  .replace('export function updateRunStatus(', 'function updateRunStatus(')
  + '\nmodule.exports = { isFreshUpdateCheck, updateCheckDisplay, isTargetInstalled, updateRunStatus, isOlderStableTarget, backupLabel };';
const sandboxModule = { exports: {} };
vm.runInNewContext(code, { module: sandboxModule, exports: sandboxModule.exports, String, Number });
const { isFreshUpdateCheck, updateCheckDisplay, isTargetInstalled, updateRunStatus, isOlderStableTarget, backupLabel } = sandboxModule.exports;
const text = (key, version) => key + (version ? ':' + version : '');
const startedAt = 1_000_000;
assert.equal(isOlderStableTarget({ version: '3.0.0' }, 'stable', '3.0.7'), true);
assert.equal(isOlderStableTarget({ version: '3.0.10' }, 'stable', '3.0.7'), false);
assert.equal(isOlderStableTarget({ version: '3.0.7' }, 'stable', '3.0.7'), false);
assert.equal(isOlderStableTarget({ version: '3.0.0' }, 'commits', '3.0.7'), false);

{
  const d = new Date('2026-12-04T10:20:30Z'), p = n => String(n).padStart(2, '0');
  const local = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  assert.equal(backupLabel({ id: '3.0.7-2026-12-04T10-20-30-123Z', version: '3.0.7' }), '3.0.7 · ' + local);
  assert.equal(backupLabel({ id: '3.0.7-before-restore-2026-12-04T10-20-30-123Z', version: '3.0.7' }), '3.0.7 · ' + local);
  assert.equal(backupLabel({ id: 'odd', version: '1.0.0' }), '1.0.0 · odd');
  console.log('ok restore point label shows version and local date/time');
}
for (const state of ['available', 'uptodate']) {
  const stale = updateCheckDisplay({ state, current: '3.0.5', latest: '3.0.6', time: startedAt - 5, notes: 'Old news' }, '3.0.7', 0, text);
  assert.equal(stale.available, false);
  assert.equal(stale.remoteVersion, '');
  assert.equal(stale.notes, '');
  assert.equal(stale.statusText, 'updateCheckAgain');
  const oldResult = updateCheckDisplay({ state, current: '3.0.7', latest: '3.0.8', time: startedAt - 1 }, '3.0.7', startedAt, text);
  assert.equal(oldResult.statusText, 'updateCheckAgain', 'prior status is not fresh even with matching manifest');
  const wrongInstall = updateCheckDisplay({ state, current: '3.0.5', latest: '3.0.8', time: startedAt + 1 }, '3.0.7', startedAt, text);
  assert.equal(wrongInstall.statusText, 'updateCheckAgain', 'result from another installed version is cached');
  console.log('ok cached ' + state + ' cannot present a fresh release');
}
assert.equal(isFreshUpdateCheck({ state: 'checking', current: '3.0.7', time: startedAt - 1 }, '3.0.7', startedAt), false);
assert.equal(isFreshUpdateCheck({ state: 'checking', current: '3.0.7', time: startedAt }, '3.0.7', startedAt), true);
console.log('ok saved checking is stale; a new check is active');

const available = updateCheckDisplay({ state: 'available', current: '3.0.7', latest: '3.0.8', time: startedAt + 1, notes: 'Fix one\nFix two' }, '3.0.7', startedAt, text);
assert.equal(available.available, true);
assert.equal(available.remoteVersion, '3.0.8');
assert.equal(available.statusText, 'updateAvailable:3.0.8');
assert.equal(available.notes, 'v3.0.8 - Fix one • Fix two');
console.log('ok fresh available release');

const upToDate = updateCheckDisplay({ state: 'uptodate', current: '3.0.7', latest: '3.0.7', time: startedAt + 2 }, '3.0.7', startedAt, text);
assert.equal(upToDate.available, false);
assert.equal(upToDate.remoteVersion, '3.0.7');
assert.equal(upToDate.statusText, 'updateUpToDate:3.0.7');
console.log('ok fresh up-to-date result');

assert.equal(isTargetInstalled({ channel: 'commits', version: '3.0.7', commit: 'a'.repeat(40) }, '3.0.7', 'b'.repeat(40)), false);
assert.equal(isTargetInstalled({ channel: 'commits', version: '3.0.7', commit: 'a'.repeat(40) }, '3.0.7', 'a'.repeat(40)), true);
assert.equal(isTargetInstalled({ channel: 'stable', version: '3.0.7', commit: '' }, '3.0.7', 'a'.repeat(40)), false);
assert.equal(isTargetInstalled({ channel: 'stable', version: '3.0.7', commit: '' }, '3.0.7', ''), true);
console.log('ok exact commit identity and stable switch at same manifest version');

assert.equal(updateRunStatus({ state:'downloading' }, text), 'updateDownloading');
assert.equal(updateRunStatus({ state:'installing', restoring:true }, text), 'updateRestoring');
assert.equal(updateRunStatus({ state:'timeout' }, text), 'updateTimeout');
assert.equal(updateRunStatus({ state:'done', version:'3.0.7' }, text), 'updateDone:3.0.7');
assert.equal(updateRunStatus({ state:'restored', version:'3.0.6' }, text), 'updateRestored:3.0.6');
assert.equal(updateRunStatus({ state:'error', message:'copy', rollbackError:'locked', backup:'C:/safe' }, text),
  'updateFailed copy updateRollbackFailed locked updateBackupKept C:/safe');
console.log('ok running, installed, restored and failed recovery status');

const panel = fs.readFileSync(path.join(root, 'modern-ui/src/components/UpdatesPanel.tsx'), 'utf8');
const footer = fs.readFileSync(path.join(root, 'modern-ui/src/App.tsx'), 'utf8');
assert.match(panel, /updatesCurrent[\s\S]*?state\._appVersion/);
assert.match(footer, /id="versionText"[\s\S]*?state\._appVersion[\s\S]*?<span> · .*buildLabel/);
console.log('ok Updates and footer share manifest state; build label is separate');

/* Owner-only commits channel: off unless localStorage says so, and then every request is coerced to stable. */
const chSrc = stripTypeScriptTypes(fs.readFileSync(path.join(root, "modern-ui/src/lib/update-channel.ts"), "utf8")).replace(/export function/g, "function");
const store = {};
const ch = { exports: {} };
vm.runInNewContext(chSrc + "\nmodule.exports = { effectiveChannel, setCommitsChannelEnabled };", { module: ch, localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } } });
assert.equal(ch.exports.effectiveChannel("commits"), "stable", "colleagues never get the commits channel");
ch.exports.setCommitsChannelEnabled(true);
assert.equal(ch.exports.effectiveChannel("commits"), "commits");
assert.equal(ch.exports.effectiveChannel("bogus"), "stable");
ch.exports.setCommitsChannelEnabled(false);
assert.equal(ch.exports.effectiveChannel("commits"), "stable");
console.log("ok commits channel is opt-in per PC and coerced to stable otherwise");
ch.exports.setCommitsChannelEnabled(true);

const hookFile = path.join(root, 'modern-ui/src/hooks/use-vectorizer.ts');
const hookSource = stripTypeScriptTypes(fs.readFileSync(hookFile, 'utf8'))
  .replace(/^import .*;\s*$/gm, '').replace('export function useVectorizer', 'function useVectorizer');
const wk = { exports: {} };
vm.runInNewContext(stripTypeScriptTypes(fs.readFileSync(path.join(root, 'modern-ui/src/lib/warm-keeper.ts'), 'utf8')).replace(/export /g, '') + '\nmodule.exports = { newKeeper, keeperShouldStart, keeperStarted, keeperSaw, keeperState };', { module: wk });
const jobs = new Map(), callbacks = [], effects = [];
const state = { settings: {}, update: {} };
const actions = { live: state, t: key => key, extensionVersion: () => '3.0.7', events: {}, setState: next => Object.assign(state, next) };
const target = {};
let timer = 0;
vm.runInNewContext(hookSource + '\nuseVectorizer();', {
  window: target, useCore: () => ({ actions }), useRef: current => ({ current }),
  useMemo: fn => fn(), useCallback: fn => fn, useEffect: fn => effects.push(fn),
  hostBridge: { hostOk: true }, useHost: () => ({
    evalJsx: (script, callback) => callbacks.push({ script, callback }),
    parseResult: txt => txt ? JSON.parse(txt) : {},
  }),
  ...wk.exports, recordBugReport: () => {}, exportNote: () => '', workerCap: n => n, startSignIn: () => {}, checkSignIn: () => {},
  isFreshUpdateCheck, updateCheckDisplay, updateRunStatus, effectiveChannel: ch.exports.effectiveChannel,
  setTimeout: (callback, delay) => { jobs.set(++timer, { callback, delay }); return timer; },
  clearTimeout: id => jobs.delete(id),
});
effects.at(-1)();
const startUpdate = target.VBPanel.vectorizer.startUpdate;
function tick(delay) {
  const job = [...jobs].find(([, v]) => v.delay === delay);
  assert(job);
  jobs.delete(job[0]);
  job[1].callback();
}
startUpdate('check', 'stable');
assert.equal(state.update.checking, true);
startUpdate('restore', 'stable', 'old');
assert.equal(callbacks.length, 1, 'overlapping UI request is rejected before the host call');
tick(1000);
callbacks[1].callback('');
tick(1000);
tick(180000);
assert.equal(state.update.statusText, 'updateTimeout');
startUpdate('check', 'commits');
const oldId = /"([a-z0-9-]+)"\)$/.exec(callbacks[0].script)[1];
const newId = /"([a-z0-9-]+)"\)$/.exec(callbacks[3].script)[1];
assert.notEqual(oldId, newId);
assert.match(callbacks[2].script, new RegExp(oldId));
callbacks[2].callback('{"state":"done","version":"3.0.8"}');
callbacks[0].callback('error: stale');
assert.equal(state.update.checking, true);
tick(1000);
assert.match(callbacks[4].script, new RegExp(newId));
callbacks[4].callback(JSON.stringify({ state:'noBuilds', channel:'commits', current:'3.0.7', time:Date.now() }));
assert.equal(state.update.statusText, 'updateNoBuilds');
assert.equal(jobs.size, 0);
startUpdate('check', 'stable');
tick(1000);
callbacks.at(-1).callback(JSON.stringify({ state:'uptodate', channel:'stable', current:'3.0.7', latest:'3.0.7', time:Date.now(),
  selectedId:'', targets:[{ id:'stable:v3.0.6', version:'3.0.6' }] }));
assert.equal(state.update.selectedId, '');
assert.equal(state.update.available, false);
assert.equal(state.update.targets[0].id, 'stable:v3.0.6');
console.log('ok actual React update hook ignores stale status and callbacks, rejects overlap, and exposes timeout');
/* Restore points load from the first result that carries them, even a stale one. */
const bk = [{ id: '3.0.6-2026-12-03T09-00-00-000Z', valid: true, version: '3.0.6' }];
state.update.backups = []; state.update.selectedBackup = '';
target.VBPanel.vectorizer.startUpdate('check', 'stable');
tick(1000);
callbacks.at(-1).callback(JSON.stringify({ state: 'checking', current: '3.0.7', time: 1, backups: bk }));
assert.equal(state.update.backups.length, 1, 'stale startup result still fills restore points');
assert.equal(state.update.selectedBackup, bk[0].id);
console.log('ok restore points load without waiting for a fresh check');
