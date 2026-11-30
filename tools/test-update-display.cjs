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
  .replace('export function updateRunStatus(', 'function updateRunStatus(')
  + '\nmodule.exports = { isFreshUpdateCheck, updateCheckDisplay, isTargetInstalled, updateRunStatus };';
const sandboxModule = { exports: {} };
vm.runInNewContext(code, { module: sandboxModule, exports: sandboxModule.exports, String, Number });
const { isFreshUpdateCheck, updateCheckDisplay, isTargetInstalled, updateRunStatus } = sandboxModule.exports;
const text = (key, version) => key + (version ? ':' + version : '');
const startedAt = 1_000_000;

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
