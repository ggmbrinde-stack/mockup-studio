'use strict';
/* Magnific Creative upscaler. Production transport is fixed to the official HTTPS API.
   The injected transport exists solely for offline contract checks; it never reaches the network. */
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { randomBytes } = require('node:crypto');

const API = 'https://api.magnific.com/v1/ai/image-upscaler';
const PRECISION = 'https://api.magnific.com/v1/ai/image-upscaler-precision';
const OUTPUT_HOSTS = new Set(['ai-statics.freepik.com', 'cdn-magnific.freepik.com']);
const MAX_SOURCE = 12 * 1024 * 1024;
const MAX_RESULT = 32 * 1024 * 1024;
const MAX_JSON = 16 * 1024;
const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERROR = Object.freeze({ 401: 'auth', 403: 'forbidden', 429: 'rate_limit' });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function failure(code) { const e = new Error(code); e.code = code; return e; }
function imageType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw failure('bad_image');
}
function allowedUrl(input, type) {
  let u; try { u = new URL(input); } catch { throw failure('bad_url'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port && u.port !== '443' || u.hash) throw failure('bad_url');
  if (type === 'api' ? u.hostname !== 'api.magnific.com' : !OUTPUT_HOSTS.has(u.hostname)) throw failure('bad_url');
  if (type === 'api' && (u.search || !/^\/v1\/ai\/(?:image-upscaler|image-upscaler-precision)(?:\/[0-9a-f-]{36})?$/.test(u.pathname))) throw failure('bad_url');
  return u;
}
function httpsTransport({ url, method, headers = {}, body, maxBytes = MAX_JSON, timeout = 12000 }) {
  const u = allowedUrl(url, url.startsWith(API) || url.startsWith(PRECISION) ? 'api' : 'result');
  return new Promise((resolve, reject) => {
    const req = https.request(u, { method, headers, timeout }, res => {
      const chunks = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > maxBytes) { req.destroy(); reject(failure('response_too_large')); } else chunks.push(chunk); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', () => reject(failure('network')));
    });
    req.on('timeout', () => req.destroy(failure('timeout')));
    req.on('error', error => reject(error.code === 'timeout' ? error : failure('network')));
    req.end(body);
  });
}
function checkedResponse(res, max = MAX_JSON) {
  if (!res || !Buffer.isBuffer(res.body) || res.body.length > max) throw failure('response_too_large');
  if (res.status !== 200) throw failure(ERROR[res.status] || 'api_error');
  try { return JSON.parse(res.body.toString('utf8')); } catch { throw failure('bad_response'); }
}
function safeOutputUrl(value) { return allowedUrl(value, 'result').href; }
async function upscale({ input, output, mode = 'upscale', scale = '2x', key, request = httpsTransport, wait = pause, onStage = () => {}, maxPolls = 120 }) {
  if (!key || typeof key !== 'string' || /[\r\n]/.test(key)) throw failure('missing_key');
  if (!['upscale', 'restore'].includes(mode)) throw failure('bad_mode');
  if (!['2x', '4x'].includes(scale)) throw failure('bad_scale');
  const stat = fs.lstatSync(input);
  if (!stat.isFile() || stat.size < 8 || stat.size > MAX_SOURCE) throw failure('bad_source');
  const bytes = fs.readFileSync(input); imageType(bytes);
  const api = mode === 'restore' ? PRECISION : API;
  const payload = Buffer.from(JSON.stringify(mode === 'restore'
    ? { image: bytes.toString('base64'), sharpen: 50, smart_grain: 7, ultra_detail: 30 }
    : { image: bytes.toString('base64'), scale_factor: scale, optimized_for: 'art_n_illustration',
      engine: 'automatic', creativity: 0, hdr: 0, resemblance: 0, fractality: 0 }));
  const auth = { 'x-magnific-api-key': key };
  onStage('submitting');
  const created = checkedResponse(await request({ url: api, method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', 'Content-Length': payload.length }, body: payload, maxBytes: MAX_JSON }));
  const taskId = created?.data?.task_id;
  if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) throw failure('bad_response');
  let generated;
  onStage('processing');
  for (let i = 0; i < maxPolls; i++) {
    await wait(3000);
    const state = checkedResponse(await request({ url: api + '/' + taskId, method: 'GET', headers: auth, maxBytes: MAX_JSON }));
    if (state?.data?.task_id !== taskId) throw failure('bad_response');
    if (state.data.status === 'FAILED' || state.data.status === 'ERROR' || state.data.status === 'CANCELLED') throw failure('task_failed');
    if (state.data.status === 'COMPLETED') { generated = state.data.generated?.[0]; break; }
    if (!['CREATED', 'IN_PROGRESS', 'PENDING', 'PROCESSING'].includes(state.data.status)) throw failure('bad_response');
  }
  if (!generated) throw failure('timeout');
  const resultUrl = safeOutputUrl(generated); // signed URL stays only in memory
  onStage('downloading');
  const image = await request({ url: resultUrl, method: 'GET', maxBytes: MAX_RESULT, timeout: 30000 });
  if (image.status !== 200 || !Buffer.isBuffer(image.body) || image.body.length < 8 || image.body.length > MAX_RESULT) throw failure('bad_result');
  const kind = imageType(image.body);
  fs.mkdirSync(output, { recursive: true });
  const dest = path.join(output, 'magnific-' + randomBytes(12).toString('hex') + '.' + kind);
  const part = dest + '.partial';
  try {
    fs.writeFileSync(part, image.body, { flag: 'wx' });
    fs.renameSync(part, dest);
  } catch (e) { try { fs.rmSync(part, { force: true }); } catch {} throw failure('write_failed'); }
  return { path: dest, kind, bytes: image.body.length, taskId };
}
module.exports = { upscale, httpsTransport, checkedResponse, allowedUrl, imageType, API, PRECISION, MAX_SOURCE, MAX_RESULT, MAX_JSON };
