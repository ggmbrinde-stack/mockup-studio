'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const assert = require('assert');
const root = path.resolve(__dirname, '..');
// Install and repair refuse while Illustrator runs, so the result would say nothing about the code.
if (/Illustrator\.exe/i.test(cp.spawnSync('tasklist', ['/FI', 'IMAGENAME eq Illustrator.exe', '/NH'], { encoding: 'utf8' }).stdout || '')) {
  console.error('BLOCKED: Illustrator is running. Close it and re-run; no fixture was created.');
  process.exit(1);
}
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
  // Never copy a real per-PC credential (*.local.json) into a fixture.
  fs.cpSync(path.join(root, dir), path.join(dest, dir), { recursive: true, filter: p => !p.includes('node_modules') && !/\.local\.json$/i.test(p) });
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
  let r = run('1\n\n8\n');
  assert.equal(r.status, 0, r.out.slice(-1000));
  assert(r.out.includes('Installed: v' + current + ', build') && r.out.includes('Bundled:   v' + current + ', build'));
  assert(fs.readFileSync(path.join(dest, 'host','core.jsx')).equals(original), 'check is read only');
  assert(!fs.existsSync(path.join(work,'installer-log.txt')),'read-only check did not create a log');
  r = run('invalid\n0\n9\n4\nn\n8\n');
  assert.equal(r.status,0); assert(fs.readFileSync(manifest,'utf8') === originalManifest, 'invalid input/cancel left install alone');

  // Error reports (item 7): a fake installed bug-reports.js records its argv and exits with a chosen code.
  const menuSrc = fs.readFileSync(path.join(root, 'tools', 'setup-menu.ps1'), 'utf8');
  const reportsFn = menuSrc.slice(menuSrc.indexOf('function Invoke-ReportsAgent'), menuSrc.indexOf('function Open-DataFolder'));
  assert(reportsFn.includes('UseShellExecute = $false') && !/Redirect|Out-Host|Out-Null|\$env:\w+\s*=/.test(reportsFn),
    'unlock and setup run on the console without redirection and set no environment variable');
  const agentFile = path.join(dest, 'agent', 'bug-reports.js'), agentOriginal = fs.readFileSync(agentFile);
  const fakeLog = path.join(base, 'reports-argv.jsonl'), fakeCode = path.join(base, 'reports-code.txt'), fakeState = path.join(base, 'reports-state.txt');
  Object.assign(env, { MS_FAKE_LOG: fakeLog, MS_FAKE_CODE: fakeCode, MS_FAKE_STATE: fakeState });
  fs.writeFileSync(agentFile, `const fs = require('fs'), a = process.argv.slice(2);
fs.appendFileSync(process.env.MS_FAKE_LOG, JSON.stringify(a) + '\\n');
if (a[0] === '--status') { process.stdout.write(fs.readFileSync(process.env.MS_FAKE_STATE, 'utf8') + '\\n'); process.exit(0); }
process.exit(Number(fs.readFileSync(process.env.MS_FAKE_CODE, 'utf8')));`);
  const lastArgv = () => JSON.parse(fs.readFileSync(fakeLog, 'utf8').trim().split('\n').pop());
  try {
    r = run('8\n'); assert(['Error reports', '8  Quit'].every(s => r.out.includes(s)), 'menu lists Error reports and Quit as 8');
    for (const [state, text] of [['active', 'active on this PC'], ['locked', 'locked on this PC'], ['none', 'not set up']]) {
      fs.writeFileSync(fakeState, state);
      r = run('7\n1\n\n8\n'); assert.equal(r.status, 0, r.out.slice(-800));
      assert(['1  Status', '2  Unlock error reports', '3  Admin: Set up team key', '4  Forget key on this PC'].every(s => r.out.includes(s)), 'four error-report options');
      assert(r.out.includes(text), 'status ' + state + ': ' + r.out.slice(-600)); assert.deepEqual(lastArgv(), ['--status']);
    }
    const ctrlC = -1073741510; // 0xC000013A, node ended by Ctrl+C
    for (const [code, text] of [[0, 'active on this PC'], [1, 'Not unlocked (cancelled, or see the message above)'], [2, 'Wrong password three times'],
      [3, 'no encrypted team key yet'], [4, 'team key in this installation is damaged'], [ctrlC, 'Cancelled. Nothing was changed'], [9, 'Unlock failed (exit 9)']]) {
      fs.writeFileSync(fakeCode, String(code));
      r = run('7\n2\n\n8\n'); assert.equal(r.status, 0, r.out.slice(-800));
      assert(r.out.includes(text), 'unlock exit ' + code + ': ' + r.out.slice(-600)); assert.deepEqual(lastArgv(), ['--unlock'], 'no password in argv');
    }
    r = run('7\n3\nn\n\n8\n'); assert(r.out.includes('Admin only') && r.out.includes('Cancelled.'), 'admin setup needs a yes');
    assert(r.out.includes('type REPLACE first'), 'setup warns that an existing team key is replaced');
    for (const [code, text] of [[0, 'Done. To use error reports again'], [1, 'Nothing was removed.'], [ctrlC, 'Cancelled. Nothing was removed.'], [7, 'Forget failed (exit 7)']]) {
      fs.writeFileSync(fakeCode, String(code));
      r = run('7\n4\n\n8\n'); assert.equal(r.status, 0, r.out.slice(-800));
      assert(r.out.includes(text), 'forget exit ' + code + ': ' + r.out.slice(-600)); assert.deepEqual(lastArgv(), ['--forget'], 'forget argv');
    }
    // Typed through piped stdin (console code page), so ASCII; spaces and & still test the quoting.
    const exportDir = path.join(base, 'Export (a&b) x');
    fs.mkdirSync(exportDir);
    for (const [code, input, text, argv] of [
      [0, '\n', 'Team key written.', ['--setup']],
      [1, '\n', 'Nothing was written; an existing team key was kept.', ['--setup']],
      [ctrlC, '\n', 'Cancelled. Nothing was written', ['--setup']],
      [0, exportDir + '\\\n', 'with a copy in ' + exportDir, ['--setup', '--export', exportDir + '\\']],
      [5, exportDir + '\n', 'but the copy to ' + exportDir + ' failed', ['--setup', '--export', exportDir]],
    ]) {
      fs.writeFileSync(fakeCode, String(code));
      r = run('7\n3\ny\n' + input + '\n8\n'); assert.equal(r.status, 0, r.out.slice(-800));
      assert(r.out.includes(text), 'setup exit ' + code + ': ' + r.out.slice(-600)); assert.deepEqual(lastArgv(), argv, 'setup argv carries only the export folder');
    }
    const repoAgent = path.join(home, 'Videos', 'GGM', 'repos', 'mockup-studio', 'agent');
    fs.mkdirSync(repoAgent, { recursive: true }); fs.writeFileSync(fakeCode, '0');
    r = run('7\n3\ny\n\n\n8\n'); assert(r.out.includes('Also save a copy to ' + repoAgent), r.out.slice(-600));
    assert.deepEqual(lastArgv(), ['--setup', '--export', repoAgent], 'repository agent folder is the default export');
    fs.rmSync(path.join(home, 'Videos'), { recursive: true, force: true });
    const log = path.join(work, 'installer-log.txt');
    assert(!fs.existsSync(log) || !fs.readFileSync(log, 'utf8').includes('Error reports'), 'error reports never reach the installer log');
  } finally { fs.writeFileSync(agentFile, agentOriginal); }
  fs.writeFileSync(manifest, originalManifest.split(current).join(older));
  r = run('1\nn\n\n8\n'); assert.equal(r.status,2); assert(r.out.includes('Installed: v' + older) && r.out.includes('Bundled:   v' + current));
  assert(r.out.includes('Press Enter to install v' + current), 'older install offers the bundled build');
  assert(r.out.includes('Repair now? (Y/n)') && fs.readFileSync(manifest,'utf8').includes(older), 'declined repair changed nothing');
  r = run('\nn\n8\n'); assert.equal(r.status,0,r.out.slice(-1000));
  assert(r.out.includes('Install the bundled build shown above?') && fs.readFileSync(manifest,'utf8').includes(older), 'Enter selects Install; cancel kept the install');
  fs.writeFileSync(manifest, originalManifest.split(current).join(newer));
  r = run('4\n\n8\n');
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
    r=run('4\n\n8\n'); assert.equal(r.status,1); assert(r.out.includes('Another installer action is running'),r.out.slice(-1000));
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
  r = run('3\n\n8\n');
  assert.equal(r.status, 0); assert(r.out.includes('No saved installer backup'));
  assert(r.out.includes('in-panel updates are restored from the panel'), 'restore screen points to the panel store');
  const ps = process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const saved = cp.spawnSync(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(root,'tools','installer-maintenance.ps1'),'-Action','Backup'], {env,encoding:'utf8',timeout:60000});
  assert.equal(saved.status, 0, (saved.stdout||'')+(saved.stderr||''));
  fs.writeFileSync(path.join(dest, 'host','core.jsx'), 'broken');
  r = run('1\nn\n\n8\n'); assert.equal(r.status,2); assert(r.out.includes('Different from bundled build'));
  assert(!r.out.includes('Press Enter to install'), 'same version: no install hint');
  r = run('3\n1\ny\n\n8\n');
  assert.equal(r.status, 0, r.out.slice(-1600));
  assert(r.out.includes('Restore complete'));
  assert(fs.readFileSync(path.join(dest,'host','core.jsx')).equals(original));
  assert.equal(fs.readFileSync(path.join(work,'keep.txt'),'utf8'),'user files');
  assert(fs.readFileSync(path.join(work,'installer-log.txt'),'utf8').includes('Restored: v' + current),'persistent installer log captures the action');
  fs.rmSync(manifest);
  r = run('1\nn\n\n8\n'); assert.equal(r.status,2); assert(r.out.includes('PROBLEM: Missing: CSXS\\manifest.xml'));
  const owned=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
  const status=path.join(work,'agent-status-uninstall-test.json');
  fs.writeFileSync(status,JSON.stringify({pid:owned.pid,state:'running'}));
  try {
    r=run('5\ny\n\n8\n'); assert.equal(r.status,1,'active recorded agent blocks uninstall');
    assert(fs.existsSync(dest),'blocked uninstall kept panel');
    assert(owned.exitCode === null,'unrelated process was not killed');
  } finally { owned.kill(); fs.rmSync(status,{force:true}); }
  r = run('5\ny\n\n8\n');
  assert.equal(r.status,0,r.out.slice(-1200));
  assert(!fs.existsSync(dest), 'partial install removed');
  assert.equal(fs.readFileSync(path.join(work,'keep.txt'),'utf8'),'user files');
  r = run('1\nn\n\n8\n'); assert.equal(r.status,2); assert(r.out.includes('Panel is not installed.'));
  assert(r.out.includes('Press Enter to install v' + current), 'absent panel offers install');
  r = run('7\n\n8\n'); assert.equal(r.status, 0); assert(r.out.includes('The panel is not installed, or this version has no error reports'), 'error reports without a panel');
  console.log('PASS final CMD healthy/older/newer/broken/absent checks, downgrade/concurrency guards, cancel, restore, partial uninstall; path with spaces, accents and shell characters.');
  if (!path.resolve(base).startsWith(path.resolve(os.tmpdir()) + path.sep)) throw Error('Unsafe fixture path');
  fs.rmSync(base,{recursive:true,force:true});
} catch(e) { console.error(e); console.error('Test root retained: '+base); process.exitCode=1; }
