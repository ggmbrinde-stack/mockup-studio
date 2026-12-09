/* Checks the agent's stale-profile-lock cleanup, which is what turns a killed
   Chrome into a working one again without deleting the profile by hand.
   Run: node tools/verify-agent-lib.cjs */
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { clearStaleBrowserLock, writeStatus, writeJsonAtomic, writeJobStatus } = require('../agent/core/lib');

/* Holds `file` open for reading in another process, without delete sharing, the way the
   panel's status reads can (that blocks the tmp -> status rename on Windows). Resolves once open. */
function holdOpen(file, share, ms) {
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$f=[IO.File]::Open($env:HOLD_FILE,'Open','Read',$env:HOLD_SHARE); [Console]::Out.WriteLine('open'); " +
    "[Console]::Out.Flush(); Start-Sleep -Milliseconds ([int]$env:HOLD_MS); $f.Close()"],
    { env: Object.assign({}, process.env, { HOLD_FILE: file, HOLD_SHARE: share, HOLD_MS: String(ms) }), windowsHide: true });
  const exited = new Promise(r => ps.on('exit', r));
  const opened = new Promise((resolve, reject) => {
    ps.stdout.on('data', d => { if (/open/.test(String(d))) resolve(); });
    ps.on('exit', code => reject(new Error('reader exited before opening (code ' + code + ')')));
  });
  return { opened, exited };
}

function renameBlocked(file) {
  const probe = file + '.probe';
  fs.writeFileSync(probe, '{}');
  try { fs.renameSync(probe, file); return false; }
  catch (e) { fs.unlinkSync(probe); return true; }
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function leftovers(dir) { return fs.readdirSync(dir).filter(n => /\.tmp$|\.probe$/.test(n)); }

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log('  ok   ' + name); }
  catch (e) { failures++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}

function profileWithPort(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-lock-'));
  fs.writeFileSync(path.join(dir, 'DevToolsActivePort'), String(port) + '\n/devtools/browser/dead\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'lockfile'), '', 'utf8');
  return dir;
}

(async () => {
  console.log('agent lib:');

  await check('a port nobody listens on is treated as stale and cleared', async () => {
    const dir = profileWithPort(1); // reserved, nothing listens there
    const cleared = await clearStaleBrowserLock(dir);
    assert.strictEqual(cleared, true);
    assert.strictEqual(fs.existsSync(path.join(dir, 'DevToolsActivePort')), false);
    assert.strictEqual(fs.existsSync(path.join(dir, 'lockfile')), false);
  });

  await check('a live browser is left untouched', async () => {
    const server = net.createServer(() => {});
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const dir = profileWithPort(port);
    try {
      const cleared = await clearStaleBrowserLock(dir);
      assert.strictEqual(cleared, false);
      assert.strictEqual(fs.existsSync(path.join(dir, 'DevToolsActivePort')), true);
    } finally {
      await new Promise(r => server.close(r));
    }
  });

  await check('a profile with no port file is a no-op', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-lock2-'));
    assert.strictEqual(await clearStaleBrowserLock(dir), false);
  });

  await check("a job status write never overwrites a Stop's cancelled", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-cancel-'));
    const file = path.join(dir, 'agent-status-1-0.json');
    assert.strictEqual(writeJobStatus(file, { state: 'loading' }), true, 'no file yet: writes');
    assert.strictEqual(writeJobStatus(file, { state: 'vectorizing' }), true);
    fs.writeFileSync(file, JSON.stringify({ state: 'cancelled', time: 1 }));
    assert.strictEqual(writeJobStatus(file, { state: 'done', svgPath: 'x.svg' }), false);
    assert.strictEqual(writeJobStatus(file, { state: 'error', message: 'late' }), false);
    assert.strictEqual(readJson(file).state, 'cancelled');
    assert.deepStrictEqual(leftovers(dir), []);
  });

  if (process.platform === 'win32') {
    await check('a final status lands while a reader briefly holds the file (rename retry)', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-status-'));
      const file = path.join(dir, 'agent-status-1-0.json');
      writeStatus(file, { state: 'downloading' });
      const reader = holdOpen(file, 'Read', 60);
      await reader.opened;
      assert.strictEqual(renameBlocked(file), true, 'the held reader should block a plain rename');
      writeStatus(file, { state: 'done', svg: 'x.svg' });
      await reader.exited;
      assert.strictEqual(readJson(file).state, 'done');
      assert.deepStrictEqual(leftovers(dir), []);
    });

    // A read-only holder blocks both the rename and the in-place write, so only the retry budget saves
    // the state. 400 ms held (plus PowerShell's own close time) is longer than the old 250 ms budget.
    await check('a final status lands while a read-only reader holds the file for 400 ms (retry budget)', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-status3-'));
      const file = path.join(dir, 'agent-daemon.json');
      writeJsonAtomic(file, { state: 'starting' });
      const reader = holdOpen(file, 'Read', 400);
      await reader.opened;
      assert.strictEqual(renameBlocked(file), true, 'the held reader should block a plain rename');
      const t0 = Date.now();
      writeJsonAtomic(file, { state: 'ready', port: 1 });
      const took = Date.now() - t0;
      await reader.exited;
      assert.strictEqual(readJson(file).state, 'ready');
      assert(took < 1500, 'the retries stay bounded (' + took + ' ms)');
      assert.deepStrictEqual(leftovers(dir), []);
    });

    await check('a final status lands while a reader holds the file longer (direct-write fallback)', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-status2-'));
      const file = path.join(dir, 'agent-daemon.json');
      writeJsonAtomic(file, { state: 'ready' });
      const reader = holdOpen(file, 'ReadWrite', 1500);
      await reader.opened;
      assert.strictEqual(renameBlocked(file), true, 'the held reader should block a plain rename');
      writeJsonAtomic(file, { state: 'stopping' });
      assert.strictEqual(readJson(file).state, 'stopping');
      await reader.exited;
      assert.deepStrictEqual(leftovers(dir), []);
    });
  }

  console.log(failures ? '\n' + failures + ' check(s) failed' : '\nAll agent-lib checks passed');
  process.exit(failures ? 1 : 0);
})();
