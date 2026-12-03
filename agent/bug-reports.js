/* Optional diagnostic delivery. No endpoint is configured in the distributed build.
   Only explicitly supplied, company-approved settings may activate this interface. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const REPORT = /^report-([0-9a-f]{24})\.json$/;
const MAX_REQUEST = 4096, MAX_RESPONSE = 2048, MAX_ATTEMPTS = 3;
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function regular(file) { try { return fs.lstatSync(file).isFile(); } catch { return false; } }
function atomic(file, data) {
  const temp = file + '.' + process.pid + '.' + require('node:crypto').randomBytes(6).toString('hex') + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
  try { fs.renameSync(temp, file); } catch (e) { try { fs.rmSync(temp); } catch {} throw e; }
}
function consent(folder) {
  const names = fs.readdirSync(folder).filter(n => /^consent-[0-9]{13}-[0-9]{6}\.json$/.test(n)).sort().reverse();
  if (!names.length) return null;
  const file = path.join(folder, names[0]);
  return regular(file) ? readJson(file) : null;
}
function validateReport(raw, id) {
  if (!raw || raw.schemaVersion !== 1 || raw.reportId !== id || !/^[0-9a-f]{24}$/.test(id)) return null;
  if (typeof raw.utc !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(raw.utc) || !Number.isFinite(Date.parse(raw.utc))) return null;
  const version = x => x === 'unknown' || typeof x === 'string' && /^\d+(?:\.\d+){0,3}$/.test(x);
  if (![raw.addonVersion, raw.illustratorVersion, raw.windowsVersion].every(version)) return null;
  if (raw.commitSha !== undefined && !/^[0-9a-f]{40}$/.test(raw.commitSha)) return null;
  if (!['vectorize', 'daemon'].includes(raw.feature) || !['export', 'bounds', 'launch', 'agent', 'placement', 'daemon_start', 'daemon_stop', 'cancellation'].includes(raw.stage)) return null;
  if (!['failed', 'skipped', 'empty_bounds', 'no_status', 'no_svg', 'timeout', 'login_required', 'doc_changed', 'cancelled', 'stop_failed'].includes(raw.code)) return null;
  if (typeof raw.warmChrome !== 'boolean' || !Number.isInteger(raw.workers) || raw.workers < 1 || raw.workers > 4 || !Number.isInteger(raw.elapsedMs) || raw.elapsedMs < 0 || raw.elapsedMs > 3600000) return null;
  if (!['not_requested', 'stopped', 'failed', 'unknown'].includes(raw.daemonStop)) return null;
  const report = { schemaVersion: 1, reportId: id, utc: raw.utc, addonVersion: raw.addonVersion,
    illustratorVersion: raw.illustratorVersion, windowsVersion: raw.windowsVersion, feature: raw.feature,
    stage: raw.stage, code: raw.code, warmChrome: raw.warmChrome, workers: raw.workers,
    daemonStop: raw.daemonStop, elapsedMs: raw.elapsedMs };
  if (raw.commitSha) report.commitSha = raw.commitSha;
  return report;
}
function endpoint(config) {
  if (!config || !Array.isArray(config.allowedHosts) || config.allowedHosts.length === 0 || !config.url) return null;
  let url;
  try { url = new URL(config.url); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port && url.port !== '443') return null;
  if (!config.allowedHosts.some(host => typeof host === 'string' && host === url.hostname && !host.endsWith('.'))) return null;
  return url;
}
function request(url, body, requestImpl = https.request) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = result => { if (!settled) { settled = true; resolve(result); } };
    try {
      const req = requestImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Idempotency-Key': JSON.parse(body).reportId }, timeout: 4000 }, res => {
        let n = 0;
        res.on('data', chunk => { n += chunk.length; if (n > MAX_RESPONSE) { req.destroy(); finish(false); } });
        res.on('end', () => finish(res.statusCode === 200 || res.statusCode === 201 || res.statusCode === 208));
        res.on('error', () => finish(false));
      });
      req.on('timeout', () => { req.destroy(); finish(false); });
      req.on('error', () => finish(false));
      req.end(body);
    } catch { finish(false); }
  });
}
async function sendPending(folder, config, requestImpl) {
  const url = endpoint(config);
  if (!url || !fs.existsSync(folder) || !fs.lstatSync(folder).isDirectory()) return { disabled: true, sent: 0, pending: 0 };
  const choice = consent(folder);
  if (!choice || !choice.enabled || !Number.isFinite(Date.parse(choice.enabledAt)) || choice.destination !== url.origin || choice.noticeVersion !== 1) return { disabled: true, sent: 0, pending: 0 };
  const delivery = path.join(folder, 'delivery'); fs.mkdirSync(delivery, { recursive: true });
  if (!fs.lstatSync(delivery).isDirectory()) return { disabled: true, sent: 0, pending: 0 };
  let sent = 0, pending = 0;
  for (const name of fs.readdirSync(folder).filter(n => REPORT.test(n)).sort()) {
    // Re-check consent before each request so revoking it stops the queue.
    const current = consent(folder);
    if (!current || !current.enabled || current.enabledAt !== choice.enabledAt || current.destination !== choice.destination || current.noticeVersion !== 1) break;
    const id = REPORT.exec(name)[1];
    const file = path.join(folder, name);
    if (!regular(file)) continue; // never follow a link to a profile, document or other private file
    const raw = readJson(file);
    const report = validateReport(raw, id);
    if (!report || report.utc <= choice.enabledAt) continue;
    const statusFile = path.join(delivery, id + '.json');
    if (fs.existsSync(statusFile) && !regular(statusFile)) continue;
    const previous = readJson(statusFile) || {};
    if (previous.delivered || previous.attempts >= MAX_ATTEMPTS) continue;
    const body = JSON.stringify(report);
    if (Buffer.byteLength(body) > MAX_REQUEST) continue;
    // Atomic lock prevents two panel windows or checker runs from sending one ID concurrently.
    const lock = path.join(delivery, id + '.lock');
    let fd; try { fd = fs.openSync(lock, 'wx'); } catch { continue; }
    try {
      const latest = readJson(statusFile) || previous;
      if (latest.delivered || latest.attempts >= MAX_ATTEMPTS) continue;
      // Persist the attempt before network I/O. An interrupted send may be retried;
      // server must deduplicate using Idempotency-Key/reportId.
      const attempts = (latest.attempts || 0) + 1;
      atomic(statusFile, { attempts, delivered: false });
      const ok = await request(url, body, requestImpl);
      if (ok) { atomic(statusFile, { attempts, delivered: true }); sent++; }
      else pending++;
    } finally { fs.closeSync(fd); fs.rmSync(lock, { force: true }); }
  }
  return { disabled: false, sent, pending };
}
module.exports = { sendPending, validateReport, endpoint, request, consent, MAX_REQUEST, MAX_RESPONSE, MAX_ATTEMPTS };
