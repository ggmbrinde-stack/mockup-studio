'use strict';
// Runs the bundled CMD against disposable Windows user folders, never the live CEP folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');
const crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const base = fs.mkdtempSync(path.join(root, '.installer-test-'));
const app = path.join(base, 'App Data');
const local = path.join(base, 'Local Data');
const home = path.join(base, 'User Profile');
const temp = path.join(base, 'Temp Space');
const folder = path.join(base, 'Installer With Spaces');
for (const p of [app, local, home, temp, folder]) fs.mkdirSync(p, { recursive: true });
const cmd = path.join(folder, 'Install-Mockup-Studio.cmd');
fs.copyFileSync(path.join(root, 'Install-Mockup-Studio.cmd'), cmd);
const dest = path.join(app, 'Adobe', 'CEP', 'extensions', 'com.bestofgifts.vectorizerbridge');
const data = path.join(home, 'Documents', 'VectorizerBridge');
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(path.join(data, 'keep.txt'), 'user-data');
const env = { ...process.env, APPDATA: app, LOCALAPPDATA: local, USERPROFILE: home, TEMP: temp, TMP: temp, MS_NO_PAUSE: '1', VB_NO_UI: '1' };
function run(label, input, overrides = {}) {
  const result = cp.spawnSync('cmd.exe', ['/d', '/c', cmd], { env: { ...env, ...overrides }, input, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  const out = (result.stdout || '') + (result.stderr || '');
  console.log(label + ': exit=' + result.status + ', installed=' + fs.existsSync(path.join(dest, 'dist', 'index.html')));
  if (result.error) throw result.error;
  if (result.status !== 0) console.log(out.slice(-2500));
  return { ...result, out };
}
try {
  if (!process.argv.includes('--bootstrap-only')) {
  let r = run('quit', '7\n');
  assert.equal(r.status, 0);
  assert(!fs.existsSync(dest), 'quit makes no installation');
  r = run('read-only check', '1\n\n7\n');
  assert.equal(r.status, 2); assert(!fs.existsSync(dest));
  r = run('fresh', '4\ny\n\n7\n');
  if (r.status !== 0 && r.out.includes('could not write the registry keys')) {
    assert(!fs.existsSync(dest), 'registry failure must leave no installation');
    console.log('Registry writes unavailable here; lifecycle is covered by test-maintenance.cjs and test-installer-menu.cjs.');
  } else {
  assert.equal(r.status, 0, 'fresh install');
  assert(fs.existsSync(path.join(dest, 'agent', 'node_modules', 'puppeteer-core', 'package.json')));
  assert(fs.existsSync(path.join(dest, 'dist', 'assets')));
  assert.equal(fs.readFileSync(path.join(data, 'keep.txt'), 'utf8'), 'user-data');
  r = run('cancel repair', '2\nn\n7\n');
  assert.equal(r.status, 0);
  assert(fs.existsSync(path.join(dest, 'dist', 'index.html')));
  fs.writeFileSync(path.join(data, 'agent-daemon.json'), JSON.stringify({ port: 1, pid: 2147483647 }));
  r = run('update', '4\ny\n\n7\n');
  assert.equal(r.status, 0, 'update');
  assert(!fs.existsSync(path.join(data, 'agent-daemon.json')), 'stale daemon record cleared before swap');
  r = run('repair', '2\ny\n\n7\n');
  assert.equal(r.status, 0, 'clean install');
  assert(fs.existsSync(path.join(dest, 'agent', 'node_modules', 'puppeteer-core', 'package.json')));
  const shim = path.join(base, 'Broken Node');
  fs.mkdirSync(shim);
  fs.copyFileSync(process.execPath, path.join(shim, 'node.exe'));
  fs.writeFileSync(path.join(shim, 'npm.cmd'), '@echo off\r\nif "%1"=="--version" (echo 11.0.0& exit /b 0)\r\necho simulated npm failure 1>&2\r\nexit /b 7\r\n');
  const manifest = path.join(dest, 'CSXS', 'manifest.xml');
  const previous = fs.readFileSync(manifest);
  r = run('repair failure preserves install', '2\ny\n\n7\n', { Path: shim + ';' + (process.env.Path || process.env.PATH) });
  assert.notEqual(r.status, 0, 'npm failure must be returned');
  assert(r.out.includes('npm install failed'), 'failure should explain npm');
  assert(fs.readFileSync(manifest).equals(previous), 'old installation retained');
  assert(fs.existsSync(path.join(dest, 'agent', 'node_modules', 'puppeteer-core', 'package.json')));
  r = run('remove', '5\ny\n\n7\n');
  assert.equal(r.status, 0, 'remove');
  assert(!fs.existsSync(dest), 'extension removed');
  assert.equal(fs.readFileSync(path.join(data, 'keep.txt'), 'utf8'), 'user-data');
  }
  }
  // Exercise the real bootstrap logic with replaceable HTTP functions in a disposable
  // copy of the script. No network, global Node install, or live CEP folder is touched.
  const bootstrap = path.join(base, 'Bootstrap Source');
  fs.mkdirSync(path.join(bootstrap, 'CSXS'), { recursive: true });
  fs.copyFileSync(path.join(root, 'CSXS', 'manifest.xml'), path.join(bootstrap, 'CSXS', 'manifest.xml'));
  fs.copyFileSync(path.join(root, 'tools', 'installer-maintenance.ps1'), path.join(bootstrap, 'installer-maintenance.ps1'));
  fs.copyFileSync(path.join(root, 'tools', 'backup-manifest.cjs'), path.join(bootstrap, 'backup-manifest.cjs'));
  fs.copyFileSync(path.join(root, 'tools', 'installer-lock.ps1'), path.join(bootstrap, 'installer-lock.ps1'));
  const fakeZip = Buffer.from('not a zip');
  const correctHash = crypto.createHash('sha256').update(fakeZip).digest('hex');
  const original = fs.readFileSync(path.join(root, 'install.ps1'), 'utf8');
  const systemPath = [process.env.SystemRoot + '\\System32', process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0'].join(';');
  const ps = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const noNpm = path.join(base, 'No Npm');
  fs.mkdirSync(noNpm);
  fs.copyFileSync(process.execPath, path.join(noNpm, 'node.exe'));
  fs.writeFileSync(path.join(bootstrap, 'install.ps1'), original);
  let absent = cp.spawnSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(bootstrap, 'install.ps1')], { env: { ...env, Path: noNpm + ';' + systemPath }, encoding: 'utf8', timeout: 30000 });
  assert.notEqual(absent.status, 0);
  assert(((absent.stdout || '') + (absent.stderr || '')).includes('npm.cmd/npm.exe is missing'), 'missing npm message');
  console.log('missing npm: exit=' + absent.status);
  const oldNode = path.join(base, 'Old Node');
  fs.mkdirSync(oldNode);
  fs.writeFileSync(path.join(oldNode, 'node.cmd'), '@echo off\r\necho v20.0.0\r\n');
  fs.writeFileSync(path.join(oldNode, 'npm.cmd'), '@echo off\r\necho 10.0.0\r\n');
  absent = cp.spawnSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(bootstrap, 'install.ps1')], { env: { ...env, Path: oldNode + ';' + systemPath }, encoding: 'utf8', timeout: 30000 });
  assert.notEqual(absent.status, 0);
  assert(((absent.stdout || '') + (absent.stderr || '')).includes('unsupported'), 'unsupported Node message');
  console.log('unsupported Node: exit=' + absent.status);
  for (const scenario of ['network', 'checksum', 'extraction']) {
    const expected = scenario === 'network' ? correctHash : (scenario === 'checksum' ? '0'.repeat(64) : correctHash);
    const mock = `function Get-HttpsText([string]$Url) { if ($env:MS_BOOTSTRAP_CASE -eq 'network') { throw 'simulated network failure' }; if ($Url -like '*index.json') { return '[{"version":"v22.12.0","lts":"Jod"}]' }; return '${expected}  node-v22.12.0-win-x64.zip' }\nfunction Save-HttpsFile([string]$Url,[string]$OutFile) { [IO.File]::WriteAllBytes($OutFile,[byte[]](110,111,116,32,97,32,122,105,112)) }\n`;
    fs.writeFileSync(path.join(bootstrap, 'install.ps1'), original.replace("Initialize-Ui\nHead", mock + "Initialize-Ui\nHead"));
    const result = cp.spawnSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(bootstrap, 'install.ps1')], { env: { ...env, Path: systemPath, MS_BOOTSTRAP_CASE: scenario }, encoding: 'utf8', timeout: 30000 });
    const output = (result.stdout || '') + (result.stderr || '');
    console.log('bootstrap ' + scenario + ': exit=' + result.status);
    assert.notEqual(result.status, 0, scenario + ' must fail');
    assert(output.includes(scenario === 'network' ? 'simulated network failure' : scenario === 'checksum' ? 'did not match its published SHA-256' : 'ExtractToDirectory'), 'expected ' + scenario + ' failure, got: ' + output.slice(-900));
    assert(!fs.existsSync(dest), scenario + ' must leave CEP untouched');
    assert.equal(fs.readFileSync(path.join(data, 'keep.txt'), 'utf8'), 'user-data');
  }
  const label = process.argv.includes('--bootstrap-only') ? 'Node bootstrap failure checks' : 'CMD and Node failure checks';
  console.log('Disposable ' + label + ' passed. Test root: ' + base);
  if (!path.resolve(base).startsWith(path.resolve(root) + path.sep)) throw Error('Unsafe fixture path');
  fs.rmSync(base, { recursive: true, force: true });
} catch (e) {
  console.error(e);
  console.error('Test root retained: ' + base);
  process.exitCode = 1;
}
