'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
// Versions derive from the manifest, so a release bump does not break this test.
const [current, older, newer] = (() => {
  const [M, m, p] = /ExtensionBundleVersion="(\d+)\.(\d+)\.(\d+)"/.exec(fs.readFileSync(path.join(root, 'CSXS', 'manifest.xml'), 'utf8')).slice(1).map(Number);
  return [`${M}.${m}.${p}`, p > 0 ? `${M}.${m}.${p - 1}` : m > 0 ? `${M}.${m - 1}.99` : `${M - 1}.99.99`, `${M}.${m}.${p + 1}`];
})();
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-menu-'));
const app = path.join(base, 'App Data');
const home = path.join(base, 'User Profile');
const temp = path.join(base, 'Temp (a&b) é');
const local = path.join(base, 'Local Data');
const folder = path.join(base, 'Installer (a&b) é');
const dest = path.join(app, 'Adobe', 'CEP', 'extensions', 'com.bestofgifts.vectorizerbridge');
const work = path.join(home, 'Documents', 'VectorizerBridge');
for (const dir of [app, home, temp, local, folder, dest, work]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, APPDATA: app, USERPROFILE: home, TEMP: temp, TMP: temp, LOCALAPPDATA: local, VB_NO_UI: '1', MS_NO_PAUSE: '1' };
const cmd = path.join(folder, 'Install-Mockup-Studio.cmd');
// MS_TEST_INSTALLER_CMD tests a scratch build without rewriting the shipped CMD.
fs.copyFileSync(process.env.MS_TEST_INSTALLER_CMD || path.join(root, 'Install-Mockup-Studio.cmd'), cmd);
for (const dir of ['CSXS', 'dist', 'css', 'host', 'js', 'modules', 'agent']) {
  fs.cpSync(path.join(root, dir), path.join(dest, dir), { recursive: true, filter: p => !p.includes('node_modules') });
}
fs.cpSync(path.join(root, 'agent', 'node_modules'), path.join(dest, 'agent', 'node_modules'), { recursive: true });
fs.copyFileSync(path.join(root, 'index.html'), path.join(dest, 'index.html'));
fs.writeFileSync(path.join(work, 'keep.txt'), 'user files');
function run(input) {
  // PowerShell's Unicode process launch passes an accented path to the CMD accurately.
  const command = "& '"+cmd.replace(/'/g,"''")+"'; exit $LASTEXITCODE";
  const r = cp.spawnSync(process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoProfile','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],
    { env, input, encoding:'utf8', timeout:90000, maxBuffer:4*1024*1024 });
  if (r.error) throw r.error;
  return { status:r.status, out:(r.stdout||'')+(r.stderr||'') };
}
try {
  const original = fs.readFileSync(path.join(dest, 'host','core.jsx'));
  const manifest = path.join(dest,'CSXS','manifest.xml');
  const originalManifest = fs.readFileSync(manifest,'utf8');
  let r = run('1\n\n7\n');
  assert.equal(r.status, 0, r.out.slice(-1000));
  assert(r.out.includes('Installed: v' + current + ', build') && r.out.includes('Bundled:   v' + current + ', build'));
  assert(fs.readFileSync(path.join(dest, 'host','core.jsx')).equals(original), 'check is read only');
  assert(!fs.existsSync(path.join(work,'installer-log.txt')),'read-only check did not create a log');
  r = run('invalid\n0\n9\n4\nn\n7\n');
  assert.equal(r.status,0); assert(fs.readFileSync(manifest,'utf8') === originalManifest, 'invalid input/cancel left install alone');
  fs.writeFileSync(manifest, originalManifest.split(current).join(older));
  r = run('1\nn\n\n7\n'); assert.equal(r.status,2); assert(r.out.includes('Installed: v' + older) && r.out.includes('Bundled:   v' + current));
  assert(r.out.includes('Press Enter to install v' + current), 'older install offers the bundled build');
  assert(r.out.includes('Repair now? (Y/n)') && fs.readFileSync(manifest,'utf8').includes(older), 'declined repair changed nothing');
  r = run('\nn\n7\n'); assert.equal(r.status,0,r.out.slice(-1000));
  assert(r.out.includes('Install the bundled build shown above?') && fs.readFileSync(manifest,'utf8').includes(older), 'Enter selects Install; cancel kept the install');
  fs.writeFileSync(manifest, originalManifest.split(current).join(newer));
  r = run('4\n\n7\n');
  assert.equal(r.status,1); assert(r.out.includes('newer than bundled'),r.out.slice(-1200));
  assert(fs.readFileSync(manifest,'utf8').includes(newer), 'newer install preserved');
  fs.writeFileSync(manifest, originalManifest);
  const lockDir=path.join(local,'MockupStudio'); fs.mkdirSync(lockDir,{recursive:true});
  const lock=path.join(lockDir,'installer.lock'), ready=path.join(base,'lock-ready');
  const holderScript=`$h=[IO.File]::Open($env:MS_TEST_LOCK,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None); [IO.File]::WriteAllText($env:MS_TEST_READY,'ready'); try { Start-Sleep -Seconds 40 } finally { $h.Dispose() }`;
  const holder=cp.spawn(process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoProfile','-EncodedCommand',Buffer.from(holderScript,'utf16le').toString('base64')],
    {env:{...env,MS_TEST_LOCK:lock,MS_TEST_READY:ready},stdio:'ignore'});
  try {
    const deadline=Date.now()+5000;
    while(!fs.existsSync(ready) && Date.now()<deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50);
    assert(fs.existsSync(ready),'test lock holder started');
    r=run('4\n\n7\n'); assert.equal(r.status,1); assert(r.out.includes('Another installer action is running'),r.out.slice(-1000));
    assert.equal(fs.readFileSync(manifest,'utf8'),originalManifest,'concurrent action preserved install');
    const powershell=process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    for (const [file,args] of [
      [path.join(root,'install.ps1'),[]],
      [path.join(root,'uninstall.ps1'),[]],
      [path.join(root,'tools','installer-maintenance.ps1'),['-Action','Restore','-BackupId','none']]
    ]) {
      const blocked=cp.spawnSync(powershell,['-NoProfile','-ExecutionPolicy','Bypass','-File',file,...args],
        {env,encoding:'utf8',timeout:20000});
      assert.notEqual(blocked.status,0,'direct entrypoint blocked by CMD lock: '+file);
      assert(((blocked.stdout||'')+(blocked.stderr||'')).includes('Another installer action is running'),file);
      assert.equal(fs.readFileSync(manifest,'utf8'),originalManifest,'direct action preserved install');
    }
  } finally { holder.kill(); }
  r = run('3\n\n7\n');
  assert.equal(r.status, 0); assert(r.out.includes('No saved installer backup'));
  assert(r.out.includes('in-panel updates are restored from the panel'), 'restore screen points to the panel store');
  const ps = process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const saved = cp.spawnSync(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'tools','installer-maintenance.ps1'),'-Action','Backup'], {env,encoding:'utf8',timeout:60000});
  assert.equal(saved.status, 0, (saved.stdout||'')+(saved.stderr||''));
  fs.writeFileSync(path.join(dest, 'host','core.jsx'), 'broken');
  r = run('1\nn\n\n7\n'); assert.equal(r.status,2); assert(r.out.includes('Different from bundled build'));
  assert(!r.out.includes('Press Enter to install'), 'same version: no install hint');
  r = run('3\n1\ny\n\n7\n');
  assert.equal(r.status, 0, r.out.slice(-1600));
  assert(r.out.includes('Restore complete'));
  assert(fs.readFileSync(path.join(dest,'host','core.jsx')).equals(original));
  assert.equal(fs.readFileSync(path.join(work,'keep.txt'),'utf8'),'user files');
  assert(fs.readFileSync(path.join(work,'installer-log.txt'),'utf8').includes('Restored: v' + current),'persistent installer log captures the action');
  fs.rmSync(manifest);
  r = run('1\nn\n\n7\n'); assert.equal(r.status,2); assert(r.out.includes('PROBLEM: Missing: CSXS\\manifest.xml'));
  const owned=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
  const status=path.join(work,'agent-status-uninstall-test.json');
  fs.writeFileSync(status,JSON.stringify({pid:owned.pid,state:'running'}));
  try {
    r=run('5\ny\n\n7\n'); assert.equal(r.status,1,'active recorded agent blocks uninstall');
    assert(fs.existsSync(dest),'blocked uninstall kept panel');
    assert(owned.exitCode === null,'unrelated process was not killed');
  } finally { owned.kill(); fs.rmSync(status,{force:true}); }
  r = run('5\ny\n\n7\n');
  assert.equal(r.status,0,r.out.slice(-1200));
  assert(!fs.existsSync(dest), 'partial install removed');
  assert.equal(fs.readFileSync(path.join(work,'keep.txt'),'utf8'),'user files');
  r = run('1\nn\n\n7\n'); assert.equal(r.status,2); assert(r.out.includes('Panel is not installed.'));
  assert(r.out.includes('Press Enter to install v' + current), 'absent panel offers install');
  console.log('PASS final CMD healthy/older/newer/broken/absent checks, downgrade/concurrency guards, cancel, restore, partial uninstall; path with spaces, accents and shell characters.');
  if (!path.resolve(base).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw Error('Unsafe fixture path');
  fs.rmSync(base,{recursive:true,force:true});
} catch(e) { console.error(e); console.error('Test root retained: '+base); process.exitCode=1; }
