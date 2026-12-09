'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const root = path.resolve(__dirname, '..');
const updater = require('../agent/update');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-updater-fixture-'));
const shaA = 'a'.repeat(40), shaB = 'b'.repeat(40);
const date = '2026-11-30T12:00:00.000Z';
function write(dir, file, data) {
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
}
function fixture(dir, version, sha = '', legacy = false) {
  write(dir, 'CSXS/manifest.xml', `<ExtensionManifest ExtensionBundleVersion="${version}"/>`);
  write(dir, 'dist/index.html', '<script src="./assets/panel.js"></script>');
  write(dir, 'dist/assets/panel.js', 'panel for ' + (sha || version));
  for (const rel of updater.REQUIRED_FILES.filter(rel => rel !== 'dist/index.html')) write(dir, rel, rel);
  if (legacy) {
    for (const rel of ['agent/hidden-launcher.exe', 'agent/update-request-lock.ps1', 'host/magnific.jsx', 'host/reports.jsx', 'agent/signin-check.js', 'agent/daemon/fingerprint.js']) {
      fs.unlinkSync(path.join(dir, rel));
    }
  } else {
    write(dir, 'host/agent.jsx', 'agent/hidden-launcher.exe');
    write(dir, 'agent/update.js', 'update-applier.ps1 update-request-lock.ps1');
    write(dir, 'agent/daemon/server.js', "require('../signin-check'); require('./fingerprint')");
    write(dir, 'dist/assets/panel.js', '"/host/magnific.jsx"; "/host/reports.jsx"; "/host/watch.jsx";');
  }
  const dependencies = { demo: '1.0.0' };
  write(dir, 'agent/package.json', JSON.stringify({ dependencies }));
  write(dir, 'agent/package-lock.json', JSON.stringify({ packages: {
    '': { dependencies }, 'node_modules/demo': { version: '1.0.0', integrity: 'fixture' },
  } }));
  if (sha) write(dir, 'build-info.json', JSON.stringify({ format: 1, commit: sha, date }));
}
function release(sha, digest) {
  return { tag_name: 'build-' + sha, prerelease: true, draft: false,
    body: `ExtensionVersion: 3.0.7. BuildDate: ${date}.`,
    assets: [{ state: 'uploaded', name: 'mockup-studio-build-' + sha + '.zip', digest: 'sha256:' + digest,
      browser_download_url: 'https://github.com/example/repo/releases/download/build-' + sha + '/asset.zip' }] };
}
function shell(script, args) {
  const r = cp.spawnSync('powershell', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script, ...args],
    { encoding: 'utf8', timeout: 90000, env: { ...process.env, LOCALAPPDATA: path.join(base, 'LocalData') } });
  if (r.error) throw r.error;
  return r;
}
function args(source, dest, backup, status, version, mode = 'apply', commit = '') {
  return ['-Mode', mode, '-Source', source, '-Dest', dest, '-Backup', backup, '-Status', status,
    '-Version', version, '-Previous', '3.0.6', '-TargetId', 'commit:' + (commit || shaA),
    '-Commit', commit, '-ExpectedCurrent', '3.0.6', '-ExpectedCommit', ''];
}
try {
  const releases = [release(shaB, '1'.repeat(64)), release(shaA, '2'.repeat(64)),
    { tag_name: 'v3.0.7', prerelease: false, draft: false, assets: [{ name: 'stable.zip', state: 'uploaded', digest: 'sha256:' + '3'.repeat(64) }] }];
  assert.deepEqual(updater.catalogFromReleases(releases, 'commits').map(t => t.commit), [shaB, shaA]);
  assert.deepEqual(updater.catalogFromReleases(releases, 'stable').map(t => t.id), ['stable:v3.0.7']);
  assert.equal(updater.catalogFromReleases(releases.filter(r => r.tag_name !== 'build-' + shaB), 'commits').length, 1);
  assert.equal(updater.catalogFromReleases([release(shaA, '')], 'commits').length, 0);
  console.log('ok published exact SHA catalog, stable channel and digest requirement');

  const src = path.join(base, 'source'), dest = path.join(base, 'installed');
  fixture(src, '3.0.7', shaA); fixture(dest, '3.0.6');
  assert.equal(updater.installedIdentity(dest).commit, '');
  const selected = { version: '3.0.7', commit: shaA, date };
  updater.validateStaged(src, selected);
  assert.throws(() => updater.validateStaged(src, { ...selected, commit: shaB }), /commit metadata/);
  assert.throws(() => updater.validateStaged(src, { ...selected, version: '3.0.8' }), /manifest version/);
  assert.throws(() => updater.validateStaged(src, { ...selected, date: '2026-11-29T12:00:00.000Z' }), /commit metadata/);
  fs.unlinkSync(path.join(src, 'host/place.jsx'));
  assert.throws(() => updater.validateStaged(src, selected), /missing/);
  write(src, 'host/place.jsx', 'host/place.jsx');
  fs.unlinkSync(path.join(src, 'agent/hidden-launcher.exe'));
  assert.throws(() => updater.validateStaged(src, selected), /missing agent\/hidden-launcher\.exe/);
  write(src, 'agent/hidden-launcher.exe', 'agent/hidden-launcher.exe');
  fs.unlinkSync(path.join(src, 'agent/signin-check.js'));
  assert.throws(() => updater.validateStaged(src, selected), /missing agent\/signin-check\.js/);
  write(src, 'agent/signin-check.js', 'agent/signin-check.js');
  fs.unlinkSync(path.join(src, 'agent/daemon/fingerprint.js'));
  assert.throws(() => updater.validateStaged(src, selected), /missing agent\/daemon\/fingerprint\.js/);
  write(src, 'agent/daemon/fingerprint.js', 'agent/daemon/fingerprint.js');
  console.log('ok staged manifest, commit, date, assets and required files');

  const zip = path.join(base, 'fixture.zip');
  let packed = cp.spawnSync('tar', ['-a','-cf',zip,'-C',src,'.'], { encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  const catalog = path.join(base, 'catalog.json');
  fs.writeFileSync(catalog, JSON.stringify([release(shaA, digest), release(shaB, '0'.repeat(64))]));
  const cliDest = path.join(base, 'cli-installed'), cliWork = path.join(base, 'cli-work');
  fixture(cliDest, '3.0.6'); fs.mkdirSync(cliWork);
  write(cliDest, 'agent/node_modules/.package-lock.json', JSON.stringify({ packages: {
    'node_modules/demo': { version: '1.0.0', integrity: 'fixture' },
  } }));
  write(cliDest, 'agent/node_modules/demo/package.json', '{"version":"2.0.0"}');
  const cliStatus = path.join(cliWork, 'status.json');
  function cli(target, catalogFile = catalog, archive = zip, channel = 'commits') {
    return cp.spawnSync(process.execPath, [path.join(root, 'agent/update.js'), '--action','apply',
      '--work',cliWork,'--install',cliDest,'--status',cliStatus,'--channel',channel,
      '--catalog',catalogFile,'--zip',archive,'--target',target],
      { encoding:'utf8', timeout: 90000, env: { ...process.env, LOCALAPPDATA: path.join(base, 'CliLocalData') } });
  }
  let selectedRun = cli('commit:' + shaB);
  assert.notEqual(selectedRun.status, 0, 'wrong exact SHA has no matching archive');
  assert.equal(updater.installedIdentity(cliDest).version, '3.0.6');
  const badCatalog = path.join(base, 'bad-catalog.json');
  fs.writeFileSync(badCatalog, JSON.stringify([release(shaA, 'f'.repeat(64))]));
  selectedRun = cli('commit:' + shaA, badCatalog);
  assert.notEqual(selectedRun.status, 0, 'incorrect published digest rejects archive');
  assert.equal(updater.installedIdentity(cliDest).version, '3.0.6');
  // A one-shot run in flight refuses before the archive is read or dependencies are checked.
  const jobStatus = path.join(cliWork, 'agent-status-test-0.json'), missingZip = path.join(base, 'not-downloaded.zip');
  const deadPid = cp.spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(jobStatus, JSON.stringify({ state: 'vectorizing', pid: process.pid, time: Date.now() }));
  selectedRun = cli('commit:' + shaA, catalog, missingZip);
  assert.notEqual(selectedRun.status, 0, 'busy one-shot run refuses the update');
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /Vectorizing is in progress/);
  assert.equal(updater.installedIdentity(cliDest).version, '3.0.6');
  assert.equal(fs.existsSync(path.join(cliWork, 'backups')), false);
  // Stale, terminal or dead-process status files do not block: the dependency check is reached instead.
  for (const job of [{ state: 'vectorizing', pid: process.pid, time: Date.now() - 31 * 60 * 1000 },
    { state: 'done', pid: process.pid, time: Date.now() }, { state: 'uploading', pid: deadPid, time: Date.now() }]) {
    fs.writeFileSync(jobStatus, JSON.stringify(job));
    selectedRun = cli('commit:' + shaA);
    assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /dependency mismatch/, 'not busy: ' + JSON.stringify(job));
  }
  // The host's pid-less pre-launch marker counts as busy for 15 s, then not.
  fs.writeFileSync(jobStatus, JSON.stringify({ state: 'starting', time: Date.now() }));
  selectedRun = cli('commit:' + shaA, catalog, missingZip);
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /Vectorizing is in progress/, 'fresh pid-less starting is busy');
  fs.writeFileSync(jobStatus, JSON.stringify({ state: 'starting', time: Date.now() - 20000 }));
  selectedRun = cli('commit:' + shaA);
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /dependency mismatch/, 'old pid-less starting is not busy');
  fs.rmSync(jobStatus);
  // The request status exists before the catalog is read, so the panel's 20 s no-status timeout cannot fire.
  const preload = path.join(base, 'seen-status.cjs'), seen = path.join(base, 'seen-status.txt');
  fs.writeFileSync(preload, `const fs = require('fs'), read = fs.readFileSync;
fs.readFileSync = function (p, ...rest) {
  if (String(p) === process.env.MS_CATALOG && !fs.existsSync(process.env.MS_SEEN))
    fs.writeFileSync(process.env.MS_SEEN, fs.existsSync(process.env.MS_STATUS) ? read.call(fs, process.env.MS_STATUS, 'utf8') : 'missing');
  return read.call(this, p, ...rest);
};`);
  fs.rmSync(cliStatus, { force: true });
  cp.spawnSync(process.execPath, ['-r', preload, path.join(root, 'agent/update.js'), '--action','apply','--work',cliWork,'--install',cliDest,
    '--status',cliStatus,'--channel','commits','--catalog',catalog,'--zip',zip,'--target','commit:' + shaA],
    { encoding:'utf8', timeout: 90000, env: { ...process.env, LOCALAPPDATA: path.join(base, 'CliLocalData'), MS_CATALOG: catalog, MS_STATUS: cliStatus, MS_SEEN: seen } });
  assert.equal(JSON.parse(fs.readFileSync(seen, 'utf8')).state, 'installing', 'status written right after the request lock');
  selectedRun = cli('commit:' + shaA);
  assert.notEqual(selectedRun.status, 0, 'incompatible retained dependencies are rejected');
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /dependency mismatch/);
  assert.equal(updater.installedIdentity(cliDest).version, '3.0.6');
  assert.equal(fs.existsSync(path.join(cliWork, 'backups')), false);
  write(cliDest, 'agent/node_modules/demo/package.json', '{"version":"1.0.0"}');
  // Warm daemon: the installed ctl must stop it before any file changes; a failed stop changes nothing.
  const marker = path.join(cliWork, 'agent-daemon.json'), ctlLog = path.join(base, 'ctl-calls.json');
  fs.writeFileSync(marker, JSON.stringify({ pid: 1, port: 1 }));
  write(cliDest, 'agent/daemon/ctl.js', 'process.exit(1)');
  selectedRun = cli('commit:' + shaA);
  assert.notEqual(selectedRun.status, 0, 'failed daemon stop refuses the update');
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /warm agent could not be stopped/);
  assert.equal(updater.installedIdentity(cliDest).version, '3.0.6');
  assert.equal(fs.existsSync(path.join(cliWork, 'backups')), false);
  assert(fs.existsSync(marker), 'updater never deletes the daemon marker');
  // A daemon reporting active jobs refuses before the archive is read.
  write(cliDest, 'agent/daemon/ctl.js', `if (process.argv[2] === 'status') console.log(JSON.stringify({ ok: true, active: 1 })); else process.exitCode = 1;`);
  selectedRun = cli('commit:' + shaA, catalog, missingZip);
  assert.notEqual(selectedRun.status, 0, 'busy daemon refuses before any download');
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /Vectorizing is in progress/);
  assert.equal(fs.existsSync(path.join(cliWork, 'backups')), false);
  // A busy daemon (jobs in flight) makes ctl refuse via --result; the update refuses too.
  write(cliDest, 'agent/daemon/ctl.js', `const a = process.argv, i = a.indexOf('--result');
    if (i > 0) require('fs').writeFileSync(a[i + 1], JSON.stringify({ ok: false, state: 'profile-busy' })); process.exitCode = 1;`);
  selectedRun = cli('commit:' + shaA);
  assert.notEqual(selectedRun.status, 0, 'busy daemon refuses the update');
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /Vectorizing is in progress/);
  assert.equal(updater.installedIdentity(cliDest).version, '3.0.6');
  assert.equal(fs.existsSync(path.join(cliWork, 'backups')), false);
  assert(fs.existsSync(marker), 'updater never deletes the daemon marker');
  write(cliDest, 'agent/daemon/ctl.js', `require('fs').writeFileSync(${JSON.stringify(ctlLog)}, JSON.stringify({ args: process.argv.slice(2),
    manifest: require('fs').readFileSync(${JSON.stringify(path.join(cliDest, 'CSXS/manifest.xml'))}, 'utf8') }));`);
  selectedRun = cli('commit:' + shaA);
  assert.equal(selectedRun.status, 0, selectedRun.stderr);
  const ctlCall = JSON.parse(fs.readFileSync(ctlLog, 'utf8'));
  assert.deepEqual(ctlCall.args.slice(0, 4), ['stop', '--work', cliWork, '--result']);
  assert(ctlCall.args[4] && !fs.existsSync(ctlCall.args[4]), 'ctl result file is temporary and removed');
  assert.match(ctlCall.manifest, /3\.0\.6/, 'daemon stopped before files were replaced');
  assert(fs.existsSync(marker), 'updater never deletes the daemon marker');
  assert(!/taskkill|process\.kill\((?![^,()]+,\s*0\))/.test(fs.readFileSync(path.join(root, 'agent/update.js'), 'utf8')), 'updater never kills a PID');
  fs.rmSync(marker);
  assert.equal(updater.installedIdentity(cliDest).commit, shaA);
  assert.equal(JSON.parse(fs.readFileSync(cliStatus)).targetId, 'commit:' + shaA);
  const srcB = path.join(base, 'source-b'), zipB = path.join(base, 'fixture-b.zip');
  fixture(srcB, '3.0.7', shaB);
  packed = cp.spawnSync('tar', ['-a','-cf',zipB,'-C',srcB,'.'], { encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const digestB = crypto.createHash('sha256').update(fs.readFileSync(zipB)).digest('hex');
  fs.writeFileSync(catalog, JSON.stringify([release(shaB, digestB), release(shaA, digest)]));
  selectedRun = cli('commit:' + shaB, catalog, zipB);
  assert.equal(selectedRun.status, 0, selectedRun.stderr);
  assert.equal(updater.installedIdentity(cliDest).commit, shaB);
  selectedRun = cli('commit:' + shaA);
  assert.equal(selectedRun.status, 0, selectedRun.stderr);
  assert.equal(updater.installedIdentity(cliDest).commit, shaA, 'explicit older commit selected');
  const stableSrc = path.join(base, 'stable-source'), stableZip = path.join(base, 'stable.zip');
  fixture(stableSrc, '3.0.7');
  packed = cp.spawnSync('tar', ['-a','-cf',stableZip,'-C',stableSrc,'.'], { encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const stableDigest = crypto.createHash('sha256').update(fs.readFileSync(stableZip)).digest('hex');
  const stableCatalog = path.join(base, 'stable-catalog.json');
  fs.writeFileSync(stableCatalog, JSON.stringify([{ tag_name: 'v3.0.7', prerelease: false, draft: false,
    assets: [{ name: 'stable.zip', state: 'uploaded', digest: 'sha256:' + stableDigest }] }]));
  selectedRun = cli('stable:v3.0.7', stableCatalog, stableZip, 'stable');
  assert.equal(selectedRun.status, 0, selectedRun.stderr);
  assert.equal(updater.installedIdentity(cliDest).commit, '', 'stable at same version replaces commit build');
  const emptyCatalog = path.join(base, 'empty-catalog.json');
  fs.writeFileSync(emptyCatalog, '[]');
  const noBuildsRun = cp.spawnSync(process.execPath, [path.join(root, 'agent/update.js'), '--action','check',
    '--work',cliWork,'--install',cliDest,'--status',cliStatus,'--channel','commits','--catalog',emptyCatalog],
    { encoding:'utf8', timeout:30000 });
  assert.equal(noBuildsRun.status, 0, noBuildsRun.stderr);
  assert.equal(JSON.parse(fs.readFileSync(cliStatus)).state, 'noBuilds');
  const checkCatalog = path.join(base, 'check-stable.json');
  const checkStatus = path.join(cliWork, 'request-check.json');
  const stable = version => ({ ...JSON.parse(fs.readFileSync(stableCatalog))[0], tag_name: 'v' + version });
  const check = () => cp.spawnSync(process.execPath, [path.join(root, 'agent/update.js'), '--action','check',
    '--work',cliWork,'--install',cliDest,'--status',checkStatus,'--channel','stable','--catalog',checkCatalog],
    { encoding:'utf8', timeout:30000, env: { ...process.env, LOCALAPPDATA: path.join(base, 'LocalData') } });
  fs.writeFileSync(checkCatalog, JSON.stringify([stable('3.0.6'), stable('3.0.7')]));
  assert.equal(check().status, 0);
  let checked = JSON.parse(fs.readFileSync(checkStatus));
  assert.equal(checked.state, 'uptodate');
  assert.equal(checked.selectedId, '');
  assert.deepEqual(checked.targets.map(t => t.version), ['3.0.6', '3.0.7']);
  fs.writeFileSync(checkCatalog, JSON.stringify([stable('3.0.8'), stable('3.0.6'), stable('3.0.10')]));
  const requestLock = path.join(cliWork, 'agent-update.lock');
  fs.writeFileSync(requestLock, JSON.stringify({ pid: process.pid, status: cliStatus }));
  const occupiedStatus = fs.readFileSync(cliStatus, 'utf8');
  assert.equal(cli('stable:v3.0.7', stableCatalog, stableZip, 'stable').status, 1);
  assert.equal(fs.readFileSync(cliStatus, 'utf8'), occupiedStatus);
  assert.equal(check().status, 1);
  assert.match(JSON.parse(fs.readFileSync(checkStatus)).message, /another update request/i);
  assert(fs.existsSync(requestLock));
  fs.writeFileSync(requestLock, JSON.stringify({ pid: 99999999, status: cliStatus }));
  assert.equal(check().status, 0);
  checked = JSON.parse(fs.readFileSync(checkStatus));
  assert.equal(checked.selectedId, 'stable:v3.0.10');
  assert.equal(checked.state, 'available');
  assert(!fs.existsSync(requestLock), 'a dead owner is reclaimed when the installer lock is free');
  const oldStable = path.join(base, 'older-stable');
  const oldArchive = path.join(base, 'older-stable.zip');
  fixture(oldStable, '3.0.6', '', true);
  assert.equal(cp.spawnSync('tar', ['-a','-cf',oldArchive,'-C',oldStable,'.']).status, 0);
  const oldRelease = stable('3.0.6');
  oldRelease.assets[0].digest = 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(oldArchive)).digest('hex');
  fs.writeFileSync(checkCatalog, JSON.stringify([oldRelease]));
  // An older stable is refused before download (rollback goes through Restore); its legacy archive still validates.
  selectedRun = cli('stable:v3.0.6', checkCatalog, missingZip, 'stable');
  assert.notEqual(selectedRun.status, 0, 'stable downgrade is refused');
  assert.match(JSON.parse(fs.readFileSync(cliStatus)).message, /older version/);
  assert.equal(updater.installedIdentity(cliDest).version, '3.0.7');
  updater.validateStaged(oldStable, { version: '3.0.6' });
  console.log('ok exact older/newer commit and stable selection; digest rejected before live copy');

  const ps = path.join(root, 'agent/update-applier.ps1');
  const backup = path.join(base, 'backups', '3.0.6-one');
  const status = path.join(base, 'status.json');
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.writeFileSync(requestLock, JSON.stringify({ pid: process.pid, status: cliStatus }));
  const expiredOwner = shell(ps, [...args(src, dest, backup, status, '3.0.7', 'apply', shaA),
    '-RequestLock', requestLock, '-RequestOwner', '99999999']);
  assert.equal(expiredOwner.status, 1);
  assert.match(JSON.parse(fs.readFileSync(status)).message, /no longer owns/);
  assert.equal(updater.installedIdentity(dest).version, '3.0.6');
  assert(!fs.existsSync(backup));
  fs.unlinkSync(requestLock);
  // Six older updater backups, the installer store and a folder without a manifest: after a
  // successful apply only the newest 5 updater backups remain, the new one included.
  const store = path.dirname(backup), pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  for (let i = 1; i <= 6; i++) { write(path.join(store, 'old-' + i), 'updater-backup.json', '{}'); pause(); }
  write(path.join(store, 'installer'), 'keep.txt', 'installer store');
  write(path.join(store, 'no-manifest'), 'keep.txt', 'not an updater backup');
  // A per-PC credential (fake value) lives only in the live install: /MIR must not delete it, backups must not copy it.
  const cred = path.join(dest, 'agent', 'notion-report.local.json'), credBytes = '{"fixture":"not a real token"}';
  const credKept = (when) => assert.equal(fs.readFileSync(cred, 'utf8'), credBytes, 'local credential kept after ' + when);
  write(dest, 'agent/notion-report.local.json', credBytes);
  let r = shell(ps, args(src, dest, backup, status, '3.0.7', 'apply', shaA));
  if (r.status !== 0) console.error('APPLIER:', r.stderr, r.stdout, fs.existsSync(status) ? fs.readFileSync(status, 'utf8') : 'no status');
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(JSON.parse(fs.readFileSync(status)).state, 'done');
  credKept('apply');
  assert(!fs.existsSync(path.join(backup, 'agent', 'notion-report.local.json')), 'backup never copies a local credential');
  assert.deepEqual(fs.readdirSync(store).sort(), ['3.0.6-one', 'installer', 'no-manifest', 'old-3', 'old-4', 'old-5', 'old-6'],
    'retention keeps the newest 5 updater backups and nothing else is touched');
  console.log('ok retention after apply keeps the newest 5 updater backups');
  assert.equal(updater.installedIdentity(dest).commit, shaA);
  assert.equal(updater.validateBackup(backup).version, '3.0.6');
  // A backup made by the 3.0.8 applier lists (and holds) per-PC credentials; it must still validate.
  const metaFile = path.join(backup, 'updater-backup.json'), metaRaw = fs.readFileSync(metaFile, 'utf8');
  const legacy = JSON.parse(metaRaw); legacy.files['agent/legacy-test.local.json'] = '0'.repeat(64);
  fs.writeFileSync(metaFile, JSON.stringify(legacy));
  write(backup, 'agent/legacy-test.local.json', '{"fixture":"not a real token"}');
  assert.equal(updater.validateBackup(backup).version, '3.0.6', 'legacy backup that lists a credential still validates');
  fs.writeFileSync(metaFile, metaRaw); fs.rmSync(path.join(backup, 'agent', 'legacy-test.local.json'));
  console.log('ok legacy backup listing a credential validates');
  write(backup, 'host/core.jsx', 'corrupt');
  assert.equal(updater.listBackups(base).find(b => b.id === '3.0.6-one').valid, false);
  console.log('ok apply and verified backup; corrupt backup disabled');

  // The source-copy failure is injected into a disposable copy of the applier, never production code.
  const failBackup = path.join(base, 'fail-backup.ps1');
  const original = fs.readFileSync(ps, 'utf8');
  fs.writeFileSync(failBackup, original.replace('Copy-Tree $Dest $partial', "throw 'test backup failure'"));
  const before = fs.readFileSync(path.join(dest, 'CSXS/manifest.xml'));
  r = shell(failBackup, args(src, dest, path.join(base, 'backups', 'fail-one'), status, '3.0.7', 'apply', shaA)
    .map((v, i, all) => all[i - 1] === '-ExpectedCurrent' ? '3.0.7' : all[i - 1] === '-ExpectedCommit' ? shaA : v));
  assert.notEqual(r.status, 0);
  const failed = JSON.parse(fs.readFileSync(status));
  assert.equal(failed.rolledBack, false);
  assert.equal(failed.liveTouched, false);
  assert(fs.readFileSync(path.join(dest, 'CSXS/manifest.xml')).equals(before));
  console.log('ok failed backup leaves live install intact, no false rollback');

  function altered(name, find, replacement) {
    assert(original.includes(find), 'injection location exists: ' + find);
    const file = path.join(base, name + '.ps1');
    fs.writeFileSync(file, original.replace(find, replacement));
    return file;
  }
  function run(file, name, source = src, mode = 'apply', version = '3.0.7', commit = shaA) {
    const a = args(source, dest, path.join(base, 'backups', name), status, version, mode, commit)
      .map((v, i, all) => all[i - 1] === '-ExpectedCurrent' ? '3.0.7' : all[i - 1] === '-ExpectedCommit' ? shaA : v);
    const result = shell(file, a);
    return { result, report: JSON.parse(fs.readFileSync(status, 'utf8')) };
  }
  const partialName = 'interrupted-backup';
  const partialPath = path.join(base, 'backups', partialName + '.partial');
  const partialScript = altered('partial-backup', 'Copy-Tree $Dest $partial',
    "New-Item -ItemType Directory -Path $partial -Force | Out-Null; Copy-Item -LiteralPath (Join-Path $Dest 'CSXS/manifest.xml') -Destination $partial; throw 'test interrupted backup copy'");
  const liveBefore = ['CSXS/manifest.xml', 'host/core.jsx', 'dist/assets/panel.js']
    .map(rel => fs.readFileSync(path.join(dest, rel)));
  let outcome = run(partialScript, partialName);
  assert.notEqual(outcome.result.status, 0);
  assert.equal(outcome.report.liveTouched, false);
  assert.equal(outcome.report.rolledBack, false);
  assert.equal(fs.existsSync(partialPath), false, 'this action cleans its incomplete partial copy');
  ['CSXS/manifest.xml', 'host/core.jsx', 'dist/assets/panel.js'].forEach((rel, i) =>
    assert(fs.readFileSync(path.join(dest, rel)).equals(liveBefore[i]), 'live byte parity after partial backup: ' + rel));
  write(partialPath, 'orphan.txt', 'interrupted prior attempt');
  outcome = run(ps, partialName);
  assert.equal(outcome.result.status, 0, outcome.result.stderr);
  assert.equal(fs.existsSync(partialPath), false, 'retry removes only its stale partial directory');
  assert.equal(updater.validateBackup(path.join(base, 'backups', partialName)).commit, shaA);
  console.log('ok interrupted partial backup leaves live bytes intact and same-target retry succeeds');

  const failApply = altered('fail-apply', 'Copy-Tree $Source $Dest', "Copy-Tree $Source $Dest; throw 'test apply copy failure'");
  outcome = run(failApply, 'apply-copy-failure');
  assert.notEqual(outcome.result.status, 0);
  assert.equal(outcome.report.rolledBack, true);
  assert.equal(outcome.report.liveTouched, true);
  assert.equal(updater.validateBackup(outcome.report.backup).commit, shaA);
  assert.equal(updater.installedIdentity(dest).commit, shaA);
  credKept('rollback');
  const bothFail = altered('fail-both', 'Copy-Tree $Source $Dest', "throw 'test apply copy failure'");
  fs.writeFileSync(bothFail, fs.readFileSync(bothFail, 'utf8').replace('Copy-Tree $Backup $Dest', "throw 'test rollback failure'"));
  outcome = run(bothFail, 'rollback-failure');
  assert.notEqual(outcome.result.status, 0);
  assert.equal(outcome.report.rolledBack, false);
  assert.match(outcome.report.rollbackError, /test rollback failure/);
  assert.equal(updater.validateBackup(outcome.report.backup).commit, shaA);
  assert.equal(updater.installedIdentity(dest).commit, shaA);
  console.log('ok apply copy failure rolls back; rollback failure is reported with intact backup');

  const originalBackup = path.join(base, 'backups', 'apply-copy-failure');
  // An older valid point remains selectable when the newest is corrupt.
  const listed = updater.listBackups(base);
  assert(listed.some(b => b.id === '3.0.6-one' && !b.valid));
  assert(listed.some(b => b.id === 'apply-copy-failure' && b.valid));
  // Make it a 3.0.8-style backup: it lists and holds a different credential. The applier must accept it
  // and keep the live credential (credKept below), never restore the backup's copy.
  const legacyMeta = path.join(originalBackup, 'updater-backup.json');
  const legacyBackup = JSON.parse(fs.readFileSync(legacyMeta, 'utf8'));
  write(originalBackup, 'agent/notion-report.local.json', '{"fixture":"old backup copy, not a real token"}');
  legacyBackup.files['agent/notion-report.local.json'] = crypto.createHash('sha256').update(fs.readFileSync(path.join(originalBackup, 'agent/notion-report.local.json'))).digest('hex');
  fs.writeFileSync(legacyMeta, JSON.stringify(legacyBackup));
  outcome = run(ps, 'before-restore-success', originalBackup, 'restore', '3.0.7', shaA);
  assert.equal(outcome.result.status, 0, outcome.result.stderr);
  assert.equal(outcome.report.state, 'restored');
  assert.equal(outcome.report.restart, true);
  credKept('restore');
  assert.equal(updater.validateBackup(outcome.report.backup).commit, shaA);

  const failRestore = altered('fail-restore', 'Copy-Tree $Source $Dest', "Copy-Tree $Source $Dest; throw 'test interrupted restore'");
  outcome = run(failRestore, 'before-restore-failure', originalBackup, 'restore', '3.0.7', shaA);
  assert.notEqual(outcome.result.status, 0);
  assert.equal(outcome.report.rolledBack, true);
  assert.equal(updater.installedIdentity(dest).commit, shaA);
  outcome = run(bothFail, 'before-restore-rollback-failure', originalBackup, 'restore', '3.0.7', shaA);
  assert.equal(outcome.report.rolledBack, false);
  assert.match(outcome.report.rollbackError, /test rollback failure/);
  assert.equal(updater.validateBackup(outcome.report.backup).commit, shaA);
  assert.throws(() => updater.restore({ work: base, install: dest, backup: '3.0.6-one' }, status), /invalid or missing/);
  assert.throws(() => updater.restore({ work: path.join(base, 'no-backups'), install: dest, backup: 'anything' }, status), /invalid or missing/);
  console.log('ok restore success, interruption/recovery, corrupt newest and no valid backup');

  const lock = path.join(base, 'LocalData', 'MockupStudio', 'installer.lock');
  const lockedPartial = path.join(base, 'backups', 'locked-attempt.partial');
  write(lockedPartial, 'held.txt', 'other action owns the lock');
  const hold = cp.spawn('powershell', ['-NoProfile','-NonInteractive','-Command',
    `$f=[IO.File]::Open('${lock.replace(/'/g,"''")}',[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None); [Console]::WriteLine('locked'); Start-Sleep -Seconds 60; $f.Dispose()`],
    { stdio: ['ignore','pipe','pipe'] });
  try {
    // Give the fixture lock process a bounded time to acquire the exclusive handle. A cold CI runner
    // can take well over 4 s to start PowerShell, so allow 30 s and sleep between probes instead of
    // spinning. A missing lock file (ENOENT) means the fixture has not opened it yet. The fixture holds
    // the lock for 60 s after acquiring it, and the finally block kills it as soon as the checks end.
    const nap = new Int32Array(new SharedArrayBuffer(4));
    const until = Date.now() + 30000;
    let acquired = false;
    while (Date.now() < until) {
      try { const fd = fs.openSync(lock, 'r+'); fs.closeSync(fd); }
      catch (e) { if (e.code !== 'ENOENT') { acquired = true; break; } }
      Atomics.wait(nap, 0, 0, 100);
    }
    assert(acquired, 'fixture process acquired lock');
    outcome = run(ps, 'locked-attempt');
    assert.notEqual(outcome.result.status, 0);
    assert.match(outcome.report.message, /Another installer or update action/);
    assert.equal(outcome.report.liveTouched, false);
    assert.equal(fs.readFileSync(path.join(lockedPartial, 'held.txt'), 'utf8'), 'other action owns the lock');
    fs.writeFileSync(requestLock, JSON.stringify({ pid: 99999999, status: cliStatus }));
    assert.equal(check().status, 1, 'dead Node owner is not reclaimed while the installer lock is held');
    assert.match(JSON.parse(fs.readFileSync(checkStatus)).message, /another update request/i);
    assert.equal(JSON.parse(fs.readFileSync(requestLock)).pid, 99999999);
    fs.unlinkSync(requestLock);
  } finally { hold.kill(); }
  console.log('ok concurrent update rejects locked attempt without touching live install');

  const archive = path.join(base, 'worktree-build.zip');
  // Plant a fake per-PC credential so the exclusion check below holds on a clean checkout too.
  // Unique name and 'wx': it can never overwrite a real credential; removed right after packaging.
  const planted = path.join(root, 'agent', 'test-updater-' + process.pid + '.local.json');
  fs.writeFileSync(planted, '{"fixture":"not a real token"}', { flag: 'wx' });
  try { require('./make-release-zip.cjs').build(archive, { commit: shaA, date }); }
  finally { fs.rmSync(planted, { force: true }); }
  const unpacked = path.join(base, 'worktree-package');
  fs.mkdirSync(unpacked);
  packed = cp.spawnSync('tar', ['-xf',archive,'-C',unpacked], { encoding:'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  const listing = cp.spawnSync('tar', ['-tf', archive], { encoding:'utf8' });
  assert.equal(listing.status, 0, listing.stderr);
  assert(!/\.local\.json$/im.test(listing.stdout), 'release archive never contains a local credential');
  for (const rel of ['agent/update.js','agent/update-applier.ps1','agent/update-request-lock.ps1','agent/hidden-launcher.exe','host/agent.jsx','dist/index.html','agent/signin-check.js','agent/daemon/fingerprint.js',
    ...fs.readdirSync(path.join(root, 'dist/assets')).filter(n => n.endsWith('.js')).map(n => 'dist/assets/' + n)]) {
    assert(fs.readFileSync(path.join(unpacked, rel)).equals(fs.readFileSync(path.join(root, rel))), 'packaged source parity: ' + rel);
  }
  updater.validateStaged(unpacked, { version: updater.readManifestVersion(path.join(root, 'CSXS/manifest.xml')), commit: shaA, date });
  console.log('ok packaged updater, host, panel bytes match reviewed worktree; archive sha256 ' +
    crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex'));
} finally {
  const target = path.resolve(base), allowed = path.resolve(os.tmpdir()) + path.sep;
  if (target.startsWith(allowed)) fs.rmSync(target, { recursive: true, force: true });
}
