'use strict';
/* Hidden worker. No API key in CLI arguments, status, logs, or panel storage. */
const fs = require('node:fs');
const path = require('node:path');
const { upscale } = require('./magnific/client');
const { selfTest } = require('./magnific/self-test');
const JOB = /^[0-9a-f]{24}$/;
function args(argv) { const out = {}; for (let i = 2; i < argv.length; i += 2) out[argv[i]] = argv[i + 1]; return out; }
function writeStatus(file, data) {
  const temp = file + '.' + process.pid + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify({ time: Date.now(), ...data }), { mode: 0o600 });
  fs.renameSync(temp, file);
}
async function run(argv = process.argv, env = process.env) {
  const a = args(argv), id = a['--job'], work = a['--work'];
  if (!JOB.test(id || '') || !work || !path.isAbsolute(work)) throw new Error('bad_args');
  const root = path.join(work, 'magnific');
  const status = path.join(root, 'status', id + '.json');
  try {
    if (a['--mode'] === 'self-test') {
      await selfTest();
      writeStatus(status, { state: 'done', stage: 'offline_check', mode: 'self-test' });
      return;
    }
    if (a['--mode'] !== 'upscale' && a['--mode'] !== 'restore') throw new Error('bad_mode');
    writeStatus(status, { state: 'running', stage: 'preparing' });
    const result = await upscale({ input: path.join(root, 'source', id + '.png'), output: path.join(root, 'results'),
      mode: a['--mode'], scale: a['--scale'], key: env.MAGNIFIC_API_KEY,
      onStage: stage => writeStatus(status, { state: 'running', stage }) });
    writeStatus(status, { state: 'done', stage: 'done', file: result.path, kind: result.kind, bytes: result.bytes });
  } catch (e) {
    // Allowlisted code only. A network error, signed URL, path, or key never reaches status.
    const codes = new Set(['missing_key', 'bad_scale', 'bad_source', 'bad_image', 'bad_url', 'auth', 'forbidden', 'rate_limit',
      'response_too_large', 'api_error', 'bad_response', 'task_failed', 'timeout', 'bad_result', 'write_failed', 'network']);
    writeStatus(status, { state: 'error', code: codes.has(e.code) ? e.code : 'internal' });
    process.exitCode = 1;
  }
}
if (require.main === module) run().catch(() => { process.exitCode = 1; });
module.exports = { run, writeStatus };
