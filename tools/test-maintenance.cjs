'use strict';
// Disposable Windows profile test. The install script copy disables only registry writes,
// which this sandbox denies; the shipped install.ps1 is never modified.
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
// Install and restore refuse while Illustrator runs, so the result would say nothing about the code.
if (/Illustrator\.exe/i.test(cp.spawnSync('tasklist', ['/FI', 'IMAGENAME eq Illustrator.exe', '/NH'], { encoding: 'utf8' }).stdout || '')) {
  console.error('BLOCKED: Illustrator is running. Close it and re-run; no fixture was created.');
  process.exit(1);
}
// Never copy a real per-PC credential into a fixture.
const notLocal = p => !p.includes('node_modules') && !/\.local\.json$/i.test(p);
// Versions derive from the manifest, so a release bump does not break this test.
const [current, older, newer] = (() => {
  const [M, m, p] = /ExtensionBundleVersion="(\d+)\.(\d+)\.(\d+)"/.exec(fs.readFileSync(path.join(root, 'CSXS', 'manifest.xml'), 'utf8')).slice(1).map(Number);
  return [`${M}.${m}.${p}`, p > 0 ? `${M}.${m}.${p - 1}` : m > 0 ? `${M}.${m - 1}.99` : `${M - 1}.99.99`, `${M}.${m}.${p + 1}`];
})();
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-maint-'));
const app = path.join(base, 'App Data');
const local = path.join(base, 'Local Data');
const home = path.join(base, 'User Profile');
const temp = path.join(base, 'Temp Space');
const src = path.join(base, 'Installer Source');
const dest = path.join(app, 'Adobe', 'CEP', 'extensions', 'com.bestofgifts.vectorizerbridge');
const work = path.join(home, 'Documents', 'VectorizerBridge');
const backups = path.join(work, 'backups', 'installer');
for (const dir of [app, local, home, temp, src, work, dest]) fs.mkdirSync(dir, { recursive: true });
// Repair always installs dependencies with -Clean. Supply a local npm fixture so this
// maintenance test exercises the swap without depending on the public registry.
const nodeDir = path.join(base, 'Fixture Node');
const fixtureModules = path.join(dest, 'agent', 'node_modules');
fs.mkdirSync(nodeDir);
fs.copyFileSync(process.execPath, path.join(nodeDir, 'node.exe'));
fs.writeFileSync(path.join(nodeDir, 'npm.cmd'), '@echo off\r\n"%~dp0node.exe" "%~dp0npm-fixture.cjs" %*\r\n');
fs.writeFileSync(path.join(nodeDir, 'npm-fixture.cjs'), `
const fs = require('fs');
const path = require('path');
if (process.argv[2] === '--version') { console.log('11.0.0'); process.exit(0); }
if (process.argv[2] !== 'install') process.exit(2);
fs.cpSync(process.env.MS_TEST_MODULES, path.join(process.cwd(), 'node_modules'), { recursive: true });
`);
const env = { ...process.env, APPDATA: app, LOCALAPPDATA: local, USERPROFILE: home, TEMP: temp, TMP: temp,
  VB_NO_UI: '1', Path: nodeDir + path.delimiter + process.env.Path, MS_TEST_MODULES: fixtureModules };
const ps = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const helper = path.join(src, 'installer-maintenance.ps1');
const runtime = ['CSXS', 'dist', 'css', 'host', 'js', 'modules', 'agent'];
for (const dir of runtime) {
  fs.cpSync(path.join(root, dir), path.join(src, dir), { recursive: true, filter: notLocal });
  fs.cpSync(path.join(src, dir), path.join(dest, dir), { recursive: true, filter: notLocal });
}
// Fake credentials: the installer source must never win over the one already installed.
const credRel = path.join('agent', 'notion-report.local.json');
const installedCred = '{"fixture":"installed, not a real token"}';
fs.writeFileSync(path.join(src, credRel), '{"fixture":"source, must not be installed"}');
fs.writeFileSync(path.join(dest, credRel), installedCred);
const credKept = when => assert.equal(fs.readFileSync(path.join(dest, credRel), 'utf8'), installedCred, 'installed credential kept after ' + when);
const noCredIn = dir => assert(!fs.readdirSync(dir, { recursive: true }).some(n => /\.local\.json$/i.test(String(n))), 'no credential copied into ' + dir);
fs.cpSync(path.join(root, 'agent', 'node_modules'), path.join(dest, 'agent', 'node_modules'), { recursive: true });
assert(fs.existsSync(path.join(fixtureModules, 'puppeteer-core', 'package.json')), 'local dependency fixture missing');
fs.copyFileSync(path.join(root, 'index.html'), path.join(src, 'index.html'));
fs.copyFileSync(path.join(root, 'index.html'), path.join(dest, 'index.html'));
for (const file of ['installer-maintenance.ps1', 'backup-manifest.cjs', 'installer-lock.ps1']) fs.copyFileSync(path.join(root, 'tools', file), path.join(src, file));
let install = fs.readFileSync(path.join(root, 'install.ps1'), 'utf8');
const registry = "$csxsVersions = @('9','10','11','12','13','14','15','16')";
assert(install.includes(registry), 'registry test anchor');
install = install.replace(registry, '$csxsVersions = @() # isolated test: registry unavailable');
fs.writeFileSync(path.join(src, 'install.ps1'), install);
fs.writeFileSync(path.join(work, 'keep.txt'), 'artwork and profile sentinel');
const manifest = path.join(dest, 'CSXS', 'manifest.xml');
fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').split(current).join(older));
function run(file, args, extra = {}) {
  const r = cp.spawnSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args],
    { env: { ...env, ...extra }, encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
  if (r.error) throw r.error;
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
function backupNames() { return fs.existsSync(backups) ? fs.readdirSync(backups).filter(n => !n.startsWith('.')) : []; }
// Check reads the real HKCU CEP keys; snapshot them to prove it never writes.
const cepKeys = () => ['9','10','11','12','13','14','15','16'].map(v =>
  cp.spawnSync('reg', ['query', 'HKCU\\Software\\Adobe\\CSXS.' + v], { encoding: 'utf8' }).stdout || '');
const regBefore = cepKeys();
const debugOn = regBefore.every(out => /PlayerDebugMode\s+REG_\w+\s+(0x)?1\s*$/m.test(out));
try {
  let r = run(helper, ['-Action', 'Check']);
  assert.equal(r.code, 2); assert(r.out.includes('v' + older) && r.out.includes('v' + current));
  assert(r.out.includes('no matching validated backup'), 'older build cannot be fully compared before backup');
  assert(r.out.includes(debugOn ? 'CEP debug mode: on for CSXS 9-16' : 'PlayerDebugMode) is off'), 'debug mode line: ' + r.out.slice(-800));
  assert.deepEqual(cepKeys(), regBefore, 'Check never writes the registry');
  assert(!/New-ItemProperty|Set-ItemProperty|Remove-ItemProperty|reg(\.exe)?\s+(add|delete)/i.test(fs.readFileSync(helper, 'utf8')), 'helper has no registry writes');
  r = run(helper, ['-Action', 'Backup']);
  assert.equal(r.code, 0, r.out);
  const previous = backupNames()[0]; assert(previous, 'backup created');
  assert(fs.existsSync(path.join(backups, previous, 'installer-backup.json')));
  noCredIn(path.join(backups, previous)); credKept('backup');
  r = run(helper, ['-Action', 'Check']); assert(r.out.includes('Healthy:') || !debugOn, r.out.slice(-1000));
  const warmInfo = path.join(work, 'agent-daemon.json');
  fs.writeFileSync(warmInfo, JSON.stringify({ pid: process.pid, port: 1 }));
  r = run(helper, ['-Action', 'Check']); fs.rmSync(warmInfo);
  assert(r.out.includes('Warm Chrome: running (agent PID ' + process.pid + ')'), 'warm agent info line: ' + r.out.slice(-800));
  fs.writeFileSync(path.join(dest, 'host', 'core.jsx'), 'damaged');
  r = run(helper, ['-Action', 'Check']);
  assert(r.out.includes('PROBLEM:') || r.out.includes('Different'), 'broken install reported');
  r = run(path.join(src, 'install.ps1'), ['-Clean']);
  assert.equal(r.code, 0, r.out.slice(-2000));
  assert(fs.readFileSync(manifest, 'utf8').includes(current), 'repaired with bundled build');
  credKept('repair (install.ps1 -Clean)');
  r = run(helper, ['-Action', 'Check']);
  assert(!/local\.json/i.test(r.out), 'check does not flag a local credential: ' + r.out.slice(-800));
  assert.equal(backupNames().length, 1, 'damaged installation not saved as validated backup');
  const batchFile = path.join(dest, 'host', 'batch.jsx');
  const batchOriginal = fs.readFileSync(batchFile);
  fs.writeFileSync(batchFile, 'corrupt batch script');
  r = run(helper, ['-Action', 'Check']);
  assert(r.out.includes('host/batch.jsx') || r.out.includes('host\\batch.jsx'), 'check catches non-required runtime corruption: ' + r.out.slice(-1200));
  r = run(helper, ['-Action', 'Backup', '-AllowInvalidSource']);
  assert.equal(r.code, 2, 'corrupt non-required runtime is not validated as backup: ' + r.out.slice(-1200));
  fs.writeFileSync(batchFile, batchOriginal);
  // A backup made before this rule may hold and list a credential: it still verifies and never wins.
  const legacyMeta = path.join(backups, previous, 'installer-backup.json');
  const meta = JSON.parse(fs.readFileSync(legacyMeta, 'utf8'));
  meta.files['agent/notion-report.local.json'] = 'f'.repeat(64);
  fs.writeFileSync(legacyMeta, JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(backups, previous, credRel), '{"fixture":"legacy backup copy"}');
  r = run(helper, ['-Action', 'Restore', '-BackupId', previous]);
  assert.equal(r.code, 0, r.out);
  assert(fs.readFileSync(manifest, 'utf8').includes(older), 'previous version restored');
  credKept('restore');
  assert.equal(fs.readFileSync(path.join(work, 'keep.txt'), 'utf8'), 'artwork and profile sentinel');
  const interrupted = path.join(app,'Adobe','CEP','extensions','.mockup-restore-old-test');
  fs.renameSync(dest,interrupted);
  r = run(helper,['-Action','Recover']); assert.equal(r.code,0,r.out);
  assert(fs.existsSync(dest) && !fs.existsSync(interrupted),'interrupted replacement recovered');
  r = run(helper,['-Action','Recover']); assert.equal(r.code,0,'recovery retry is idempotent');
  const currentBackup = backupNames().find(n => n !== previous);
  assert(currentBackup, 'current build saved before restore; backups: ' + backupNames().join(', ') + '; restore: ' + r.out.slice(-1200));
  const before = fs.readFileSync(manifest);
  const daemonInfo = path.join(work, 'agent-daemon.json');
  fs.writeFileSync(daemonInfo, JSON.stringify({port:1}));
  r = run(helper, ['-Action', 'WaitAgent']);
  assert.notEqual(r.code, 0); assert(r.out.includes('no valid PID'));
  assert(fs.existsSync(daemonInfo)); fs.rmSync(daemonInfo);
  // One-shot runs: a fresh active status with a live process refuses before anything is stopped or replaced.
  const jobStatus = path.join(work, 'agent-status-busy-0.json');
  const deadJobPid = cp.spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(jobStatus, JSON.stringify({ state: 'vectorizing', pid: process.pid, time: Date.now() }));
  r = run(helper, ['-Action', 'WaitAgent']);
  assert.notEqual(r.code, 0, 'busy one-shot run blocks replacement'); assert(r.out.includes('Vectorizing is in progress'), r.out.slice(-800));
  for (const job of [{ state: 'uploading', pid: deadJobPid, time: Date.now() }, { state: 'done', pid: deadJobPid, time: Date.now() }]) {
    fs.writeFileSync(jobStatus, JSON.stringify(job));
    r = run(helper, ['-Action', 'WaitAgent']);
    assert.equal(r.code, 0, 'finished or dead run does not block: ' + JSON.stringify(job) + r.out.slice(-800));
  }
  // The host's pid-less pre-launch marker counts as busy for 15 s, then not.
  fs.writeFileSync(jobStatus, JSON.stringify({ state: 'starting', time: Date.now() }));
  r = run(helper, ['-Action', 'WaitAgent']);
  assert.notEqual(r.code, 0, 'fresh pid-less starting blocks'); assert(r.out.includes('Vectorizing is in progress'), r.out.slice(-800));
  fs.writeFileSync(jobStatus, JSON.stringify({ state: 'starting', time: Date.now() - 20000 }));
  r = run(helper, ['-Action', 'WaitAgent']);
  assert.equal(r.code, 0, 'old pid-less starting does not block' + r.out.slice(-800));
  fs.rmSync(jobStatus);
  // A recorded warm daemon is stopped through the installed ctl (install and restore call this
  // before replacing files); the helper never kills its PID or deletes its marker.
  const exitedPid = cp.spawnSync(process.execPath, ['-e', '']).pid;
  const ctlFile = path.join(dest, 'agent', 'daemon', 'ctl.js'), ctlOriginal = fs.readFileSync(ctlFile);
  const ctlLog = path.join(base, 'ctl-calls.json');
  fs.writeFileSync(daemonInfo, JSON.stringify({ pid: exitedPid, port: 1 }));
  try {
    fs.writeFileSync(ctlFile, 'process.exit(1)');
    r = run(helper, ['-Action', 'WaitAgent']);
    assert.notEqual(r.code, 0, 'failed daemon stop blocks replacement'); assert(r.out.includes('Could not stop the warm agent'), r.out.slice(-800));
    // A busy daemon (jobs in flight) makes ctl refuse via --result; install, repair, restore and remove refuse too.
    fs.writeFileSync(ctlFile, `const a = process.argv, i = a.indexOf('--result');
      if (i > 0) require('fs').writeFileSync(a[i + 1], JSON.stringify({ ok: false, state: 'profile-busy' })); process.exitCode = 1;`);
    const beforeBusy = fs.readFileSync(manifest);
    r = run(helper, ['-Action', 'WaitAgent']);
    assert.notEqual(r.code, 0, 'busy daemon blocks replacement'); assert(r.out.includes('Vectorizing is in progress'), r.out.slice(-800));
    assert(fs.readFileSync(manifest).equals(beforeBusy) && fs.existsSync(daemonInfo), 'busy refusal changed nothing');
    fs.writeFileSync(ctlFile, `require('fs').writeFileSync(${JSON.stringify(ctlLog)}, JSON.stringify(process.argv.slice(2)))`);
    r = run(helper, ['-Action', 'WaitAgent']);
    assert.equal(r.code, 0, r.out.slice(-800));
    const ctlArgs = JSON.parse(fs.readFileSync(ctlLog, 'utf8'));
    assert.deepEqual(ctlArgs.slice(0, 4), ['stop', '--work', work, '--result']);
    assert(ctlArgs[4] && !fs.existsSync(ctlArgs[4]), 'ctl result file is temporary and removed');
    assert(fs.existsSync(daemonInfo), 'helper never deletes the daemon marker');
    assert(!/taskkill|Stop-Process/i.test(fs.readFileSync(helper, 'utf8')), 'helper never kills a PID');
  } finally { fs.writeFileSync(ctlFile, ctlOriginal); fs.rmSync(daemonInfo, { force: true }); }
  const owned = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  assert(owned.pid);
  const status = path.join(work, 'agent-status-test.json');
  fs.writeFileSync(status, JSON.stringify({ pid: owned.pid, state: 'running' }));
  try {
    r = run(helper, ['-Action', 'Restore', '-BackupId', currentBackup]);
    assert.notEqual(r.code, 0, 'live recorded agent must block restore');
    assert(r.out.includes('Agent process'), r.out.slice(-800));
    assert(fs.readFileSync(manifest).equals(before));
  } finally { owned.kill(); fs.rmSync(status, { force: true }); }
  // A handle opened without FILE_SHARE_DELETE must block the directory swap.
  const script = '$h=[IO.File]::Open($env:MS_LOCK_FILE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None); try { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $env:MS_HELPER -Action Restore -BackupId $env:MS_BACKUP_ID; exit $LASTEXITCODE } finally { $h.Dispose() }';
  const lock = cp.spawnSync(ps, ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { env: { ...env, MS_LOCK_FILE: path.join(dest, 'host', 'core.jsx'), MS_HELPER: helper, MS_BACKUP_ID: currentBackup }, encoding: 'utf8', timeout: 90000 });
  assert.notEqual(lock.status, 0, 'locked folder should refuse restore');
  assert(fs.readFileSync(manifest).equals(before), 'locked restore retained current install');
  const corrupt = path.join(backups, currentBackup, 'host', 'core.jsx');
  fs.writeFileSync(corrupt, 'corrupt');
  r = run(helper, ['-Action', 'Restore', '-BackupId', currentBackup]);
  assert.notEqual(r.code, 0); assert(r.out.includes('missing or corrupt'));
  assert(fs.readFileSync(manifest).equals(before));
  fs.rmSync(path.join(backups, previous, 'installer-backup.json'));
  r = run(helper, ['-Action', 'Restore', '-BackupId', previous]);
  assert.notEqual(r.code, 0); assert(fs.readFileSync(manifest).equals(before));
  // Retention: the newest 5 backups stay; the one just made and the one restored from are never removed.
  fs.rmSync(backups, { recursive: true, force: true });
  r = run(helper, ['-Action', 'Backup']); assert.equal(r.code, 0, r.out.slice(-1200));
  const oldest = backupNames()[0];
  const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  for (let i = 1; i <= 5; i++) { pause(); fs.cpSync(path.join(backups, oldest), path.join(backups, 'copy-' + i), { recursive: true }); }
  fs.mkdirSync(path.join(backups, 'no-metadata')); pause();
  r = run(helper, ['-Action', 'Restore', '-BackupId', oldest]); assert.equal(r.code, 0, r.out.slice(-1200));
  let kept = backupNames();
  assert(kept.includes(oldest) && !kept.includes('copy-1') && kept.includes('no-metadata') && kept.length === 7,
    'restore pruned to 5 newest plus the restored-from backup: ' + kept.join(', '));
  const madeByRestore = kept.find(n => n !== oldest && !n.startsWith('copy-') && n !== 'no-metadata');
  r = run(helper, ['-Action', 'Backup']); assert.equal(r.code, 0, r.out.slice(-1200));
  kept = backupNames().filter(n => n !== 'no-metadata');
  const newest = kept.find(n => n !== madeByRestore && !n.startsWith('copy-'));
  assert.equal(kept.length, 5, '7 backups pruned to 5: ' + kept.join(', '));
  assert(newest && kept.includes(madeByRestore) && ['copy-3', 'copy-4', 'copy-5'].every(n => kept.includes(n)), 'newest kept: ' + kept.join(', '));
  assert(fs.existsSync(path.join(backups, 'no-metadata')), 'folders without metadata are not touched');
  console.log('PASS check healthy/broken, repair, backup, restore, corrupt/missing backup, locked folder, rollback. Test root: '+base);
  if (!path.resolve(base).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw Error('Unsafe fixture path');
  fs.rmSync(base, { recursive: true, force: true });
} catch (e) { console.error(e); console.error('Test root retained: '+base); process.exitCode = 1; }
