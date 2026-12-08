/* Diagnostic delivery. sendPending: the generic company endpoint interface (never configured).
   sendNotion: the automatic Notion delivery (Brief F), see below. */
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
/* ---- Notion delivery (Brief F; user decision 2026-12-07) ----
   After a terminal failure the panel asks the host to start `node bug-reports.js --send --folder <bug-reports>`
   in the background. Each new report (report-<id>.json plus the host's details-<id>.json) becomes one row in the
   Notion database "Mockup Studio · Bug reports" through an insert-only integration. The key lives in
   notion-report.local.json next to this file (never in Git); it is read at send time only, and a missing or empty
   file means reporting is off, silently. Only allowlisted fields are sent; every free text (error message, logs)
   is scrubbed of paths, file and document names, the Windows user name, URLs' queries, cookies and tokens. */
const NOTION_HOST = 'api.notion.com';
const NOTION_VERSION = '2025-09-03'; // the first API version with data source parents
const DATA_SOURCE_ID = '42fb6705-ae1f-8105-855a-000b149a87b2';
const CREDENTIAL_FILE = path.join(__dirname, 'notion-report.local.json');
const NOTION_MAX_RESPONSE = 64 * 1024, NOTION_MAX_REQUEST = 200 * 1024, NOTION_TIMEOUT_MS = 15000;
const NOTION_MAX_ATTEMPTS = 5, RETRY_GAP_MS = 10 * 60 * 1000, RATE_MS = 60 * 60 * 1000, RUN_LOCK_STALE_MS = 5 * 60 * 1000;
const STEPS = ['Export', 'Upload', 'Vectorize', 'Download', 'Place', 'Daemon', 'Sign-in', 'Other'];
const TEXT_MAX = 2000, BLOCKS_MAX = 100, PANEL_LINES = 100, AGENT_LOG_MAX = 8000;

/* The token, or '' (reporting off). Never logged, never part of a result. Tolerates what Windows tools write: a
   UTF-8 BOM (PowerShell 5.1 Set-Content -Encoding utf8), CRLF, pretty-printed JSON, spaces around the value. */
function readToken(file) {
  try {
    if (!regular(file) || fs.statSync(file).size > 64 * 1024) return '';
    const t = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).token;
    return typeof t === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(t.trim()) ? t.trim() : '';
  } catch { return ''; }
}

/* A Notion integration key as pasted: spaces and line breaks around it are dropped; the shape must be ntn_… or
   secret_… with safe characters and a sane length. Returns the key or ''. */
function cleanKey(text) {
  const k = String(text == null ? '' : text).replace(/^\uFEFF/, '').trim();
  return /^(?:ntn_|secret_)[A-Za-z0-9_-]{16,190}$/.test(k) ? k : '';
}

/* Default on: only an explicit "off" in the latest choice (the Bug reports switch) stops sending. */
function sendingOn(folder) {
  try { const c = consent(folder); return !(c && c.enabled === false); } catch { return true; }
}

/* A random ID per install, created once; never a person's or computer's name. */
function installId(folder) {
  const file = path.join(folder, 'install-id.json');
  const saved = regular(file) ? readJson(file) : null;
  if (saved && /^ms-[0-9a-f]{16}$/.test(saved.id)) return saved.id;
  const id = 'ms-' + require('node:crypto').randomBytes(8).toString('hex');
  try { atomic(file, { id }); } catch {}
  return id;
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* Free text out of the logs and error messages, made safe to leave this PC. `names` are words to remove
   wherever they appear (document names, the Windows user name). Order matters: tokens and URLs first. */
function scrub(text, names) {
  let s = String(text == null ? '' : text)
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 <redacted>')
    .replace(/\b(set-cookie|cookie|authorization|token|access[_-]?token|api[_-]?key|secret|password|passwd|session(?:id)?|ntn|key)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s;,&]+)/gi, '$1$2<redacted>')
    .replace(/\b(?:ntn|secret)_[A-Za-z0-9]{10,}/g, '<redacted>')
    .replace(/\b(https?:\/\/[^\s"'<>?#]+)[?#][^\s"'<>]*/gi, '$1?<query>')
    .replace(/(\/images\/)[^\s\/?#"'<>]+/g, '$1<id>')
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z]{2,}/g, '<email>')
    // A Windows path may hold spaces: it runs to a quote, a line end, or a word that ends the path in a message.
    .replace(/(?<![A-Za-z])[A-Za-z]:[\\/][^"'<>|\r\n]*?(?=\)?\s+(?:failed|error|not|is|was|at|in|on|from|to|->)(?:\s|$)|\)?["'<>|\r\n]|\)?$)/g, '<path>')
    .replace(/(?<![A-Za-z])[A-Za-z]:[\\/][^\s"'<>|]*/g, '<path>')
    .replace(/\\\\[^\s"'<>|]+/g, '<path>')
    .replace(/(^|[\s"'(=])(?:~|\/(?:Users|home|mnt|c|d))\/[^\s"'<>]*/gi, '$1<path>')
    .replace(/%[A-Za-z]+%[\\/][^\s"'<>]*/g, '<path>');
  for (const n of (names || []).filter(n => typeof n === 'string' && n.trim().length >= 3).sort((a, b) => b.length - a.length)) {
    s = s.replace(new RegExp('(^|[^A-Za-z0-9])' + escapeRe(n.trim()) + '(?=[^A-Za-z0-9]|$)', 'gi'), '$1<name>');
  }
  return s
    .replace(/(?<!\/\/[^\s\/]*)(?<![^\s\\/:*?"'<>|])(?!(?:[\w-]+\.)*vectorizer\.ai\b)[^\s\\/:*?"'<>|]+\.(?:ai|ait|eps|pdf|svg|svgz|png|jpe?g|tiff?|psd|gif|webp|json|txt|log|zip|indd|cdr|dxf)\b/gi, '<file>')
    .replace(/\b[0-9a-f]{20,}\b/gi, '<id>')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<id>');
}

function clip(s, max) { s = String(s == null ? '' : s); return s.length > max ? s.slice(0, max - 1) + '…' : s; }
function chunks(s, size) { const out = []; for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size)); return out; }

/* The step a failure belongs to: the report stage first, then the agent's last state, then its message. */
function stepOf(report, details) {
  const st = report.stage, msg = String(details.message || ''), state = String(details.agentState || '');
  if (report.code === 'login_required' || state === 'loginRequired') return 'Sign-in';
  if (st === 'export' || st === 'bounds') return 'Export';
  if (st === 'placement') return 'Place';
  if (st === 'daemon_start' || st === 'daemon_stop') return 'Daemon';
  if (state === 'uploading') return 'Upload';
  if (state === 'vectorizing' || state === 'result') return 'Vectorize';
  if (state === 'downloading') return 'Download';
  if (/sign(ed)? in|active plan/i.test(msg)) return 'Sign-in';
  if (/download|no svg|did not finish writing/i.test(msg) || report.code === 'no_svg') return 'Download';
  if (/not processing your image|overloaded|busy|stuck|vectoriz/i.test(msg)) return 'Vectorize';
  if (/upload/i.test(msg)) return 'Upload';
  if (st === 'launch') return 'Daemon';
  return 'Other';
}

/* A short code for the title and the hourly rate limit: the known agent errors by name, else the report code. */
function errorCode(report, details) {
  const msg = String(details.message || '');
  const known = [
    [/No download started/i, 'no_download'], [/returned no SVG/i, 'no_svg_response'], [/did not finish writing/i, 'download_incomplete'],
    [/Download page did not load/i, 'download_page'], [/not processing your image/i, 'site_stalled'], [/overloaded|busy/i, 'site_busy'],
    [/signed in|active plan/i, 'login_required'], [/page closed before the result/i, 'page_closed'], [/Chrome launch timed out/i, 'chrome_launch']
  ];
  for (const [re, code] of known) if (re.test(msg)) return code;
  return report.code;
}

function richText(s) { return [{ type: 'text', text: { content: clip(s, TEXT_MAX) } }]; }

/* The Notion request body for one report: exact property names and types, the data source parent, and the
   scrubbed logs as code blocks (each piece <= 2000 characters, <= 100 blocks). */
function buildPage(report, details, ctx) {
  const names = [].concat(ctx.userName ? [ctx.userName] : [], Array.isArray(details.scrubNames) ? details.scrubNames : []);
  const clean = s => scrub(s, names);
  const step = stepOf(report, details);
  const code = errorCode(report, details);
  const version = report.addonVersion;
  const exportSettings = clean(details.exportSettings || '');
  const message = clean(details.message || '') || report.code;
  const summary = [
    'Stage ' + report.stage + ' · code ' + report.code + ' · ' + (report.elapsedMs / 1000).toFixed(1) + ' s',
    'Illustrator ' + report.illustratorVersion + ' · Windows ' + report.windowsVersion,
    'Warm Chrome ' + (report.warmChrome ? 'on' : 'off') + ' · workers ' + report.workers + ' · daemon stop ' + report.daemonStop,
    details.agentState ? 'Last agent state: ' + clean(details.agentState) : '',
    'Report ' + report.reportId
  ].filter(Boolean).join('\n');
  const blocks = [{ object: 'block', type: 'paragraph', paragraph: { rich_text: richText(summary) } }];
  const section = (title, text) => {
    if (!text) return;
    blocks.push({ object: 'block', type: 'heading_3', heading_3: { rich_text: richText(title) } });
    for (const piece of chunks(text, TEXT_MAX)) blocks.push({ object: 'block', type: 'code', code: { language: 'plain text', rich_text: richText(piece) } });
  };
  const panelLog = (Array.isArray(details.panelLog) ? details.panelLog : []).slice(-PANEL_LINES).map(l => clip(clean(l), 400)).join('\n');
  section('Panel log (last ' + PANEL_LINES + ' lines)', panelLog);
  section('Agent log (end)', clean(String(details.agentLog || '').slice(-AGENT_LOG_MAX)));
  return {
    parent: { type: 'data_source_id', data_source_id: DATA_SOURCE_ID },
    properties: {
      'Report': { title: richText(step + ': ' + code + ' (v' + version + ')') },
      'Date': { date: { start: report.utc } },
      'Version': { rich_text: richText(version) },
      'Build': { rich_text: richText(report.commitSha ? report.commitSha.slice(0, 12) : 'release') },
      'Install ID': { rich_text: richText(ctx.installId) },
      'Step': { select: { name: STEPS.indexOf(step) >= 0 ? step : 'Other' } },
      'Error': { rich_text: richText(clip(message, 1000)) },
      'Export settings': { rich_text: richText(clip(exportSettings, 1000)) },
      'Workers': { number: report.workers },
      'Warm Chrome': { checkbox: !!report.warmChrome },
      'Status': { select: { name: 'New' } }
    },
    children: blocks.slice(0, BLOCKS_MAX)
  };
}

/* The local details the host saved next to a report, allowlisted again here. */
function readDetails(folder, id) {
  const file = path.join(folder, 'details-' + id + '.json');
  if (!regular(file)) return null;
  const raw = readJson(file);
  if (!raw || typeof raw !== 'object') return null;
  const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
  return {
    message: str(raw.message, 2000), agentState: /^[A-Za-z]{1,24}$/.test(raw.agentState || '') ? raw.agentState : '',
    exportSettings: str(raw.exportSettings, 1000), agentLog: str(raw.agentLog, 20000),
    panelLog: Array.isArray(raw.panelLog) ? raw.panelLog.filter(l => typeof l === 'string').slice(-PANEL_LINES) : [],
    scrubNames: Array.isArray(raw.scrubNames) ? raw.scrubNames.filter(n => typeof n === 'string').slice(0, 40) : []
  };
}

/* Trusted CAs: Node's own plus the Windows store (a company proxy that inspects TLS signs with the latter). */
function systemCa() {
  try {
    const tls = require('node:tls');
    if (typeof tls.getCACertificates !== 'function') return undefined;
    return Array.from(new Set(tls.getCACertificates('default').concat(tls.getCACertificates('system'))));
  } catch { return undefined; }
}

/* One POST to api.notion.com/v1/pages. Resolves { ok, status } and never rejects. */
function notionRequest(body, token, requestImpl = https.request) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = r => { if (!settled) { settled = true; resolve(r); } };
    try {
      const options = { protocol: 'https:', hostname: NOTION_HOST, port: 443, path: '/v1/pages', method: 'POST', timeout: NOTION_TIMEOUT_MS,
        headers: { 'Authorization': 'Bearer ' + token, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } };
      const ca = systemCa();
      if (ca) options.ca = ca;
      const req = requestImpl(options, res => {
        let n = 0;
        res.on('data', chunk => { n += chunk.length; if (n > NOTION_MAX_RESPONSE) { req.destroy(); finish({ ok: false, status: 0 }); } });
        res.on('end', () => finish({ ok: res.statusCode === 200, status: res.statusCode || 0 }));
        res.on('error', () => finish({ ok: false, status: 0 }));
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, status: 0 }); });
      req.on('error', () => finish({ ok: false, status: 0 }));
      req.end(body);
    } catch { finish({ ok: false, status: 0 }); }
  });
}

/* Sends every new report once. opts (tests): credential, requestImpl, now, userName. One run at a time
   (a run lock); per report a receipt in delivery/<id>.json kept apart from the report, so nothing is sent twice;
   offline or 429/5xx: retried on a later run, at most NOTION_MAX_ATTEMPTS times, 10 min more apart each time;
   at most one row per error code + version per hour (delivery/rate.json). Cancellations are never sent. */
async function sendNotion(folder, opts = {}) {
  const off = { disabled: true, sent: 0, pending: 0 };
  if (!folder || !fs.existsSync(folder) || !fs.lstatSync(folder).isDirectory()) return off;
  const token = readToken(opts.credential || CREDENTIAL_FILE);
  if (!token || !sendingOn(folder)) return off;
  const now = () => (opts.now ? opts.now() : Date.now());
  const delivery = path.join(folder, 'delivery'); fs.mkdirSync(delivery, { recursive: true });
  if (!fs.lstatSync(delivery).isDirectory()) return off;
  const runLock = path.join(delivery, 'notion.lock');
  try { if (now() - fs.statSync(runLock).mtimeMs > RUN_LOCK_STALE_MS) fs.rmSync(runLock, { force: true }); } catch {}
  let lockFd; try { lockFd = fs.openSync(runLock, 'wx'); } catch { return { disabled: false, busy: true, sent: 0, pending: 0 }; }
  let sent = 0, pending = 0, limited = 0, failed = 0;
  try {
    const ctx = { installId: installId(folder), userName: opts.userName !== undefined ? opts.userName : (() => { try { return require('node:os').userInfo().username; } catch { return ''; } })() };
    const rateFile = path.join(delivery, 'rate.json');
    const rate = (regular(rateFile) && readJson(rateFile)) || {};
    for (const name of fs.readdirSync(folder).filter(n => REPORT.test(n)).sort()) {
      if (!sendingOn(folder)) break; // the switch turned off mid-run
      const id = REPORT.exec(name)[1];
      const file = path.join(folder, name);
      if (!regular(file)) continue;
      const report = validateReport(readJson(file), id);
      if (!report || report.stage === 'cancellation' || report.code === 'cancelled') continue;
      const details = readDetails(folder, id);
      if (!details) continue; // reports from before automatic sending stay local
      const statusFile = path.join(delivery, id + '.json');
      if (fs.existsSync(statusFile) && !regular(statusFile)) continue;
      const receipt = readJson(statusFile) || {};
      if (receipt.delivered || receipt.skipped || receipt.failed || (receipt.attempts || 0) >= NOTION_MAX_ATTEMPTS) continue;
      if (receipt.lastAttemptAt && now() - receipt.lastAttemptAt < RETRY_GAP_MS * receipt.attempts) { pending++; continue; }
      const key = errorCode(report, details) + '|' + report.addonVersion;
      if (rate[key] && now() - rate[key] < RATE_MS) { atomic(statusFile, { skipped: 'rate', at: now() }); limited++; continue; }
      const body = JSON.stringify(buildPage(report, details, ctx));
      if (Buffer.byteLength(body) > NOTION_MAX_REQUEST) { atomic(statusFile, { failed: 'size' }); failed++; continue; }
      const attempts = (receipt.attempts || 0) + 1;
      // The attempt is saved before the request: an interrupted run may retry, never loop.
      atomic(statusFile, { attempts, delivered: false, lastAttemptAt: now() });
      const r = await notionRequest(body, token, opts.requestImpl);
      if (r.ok) {
        atomic(statusFile, { attempts, delivered: true, at: now() });
        rate[key] = now(); atomic(rateFile, rate);
        sent++;
      } else if (r.status === 401 || r.status === 403) {
        pending++; break; // the key itself is refused: stop, so other reports keep their attempts
      } else if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 409 && r.status !== 429) {
        atomic(statusFile, { attempts, failed: r.status }); failed++; // Notion rejected this row; a retry would too
      } else pending++;
    }
  } finally { try { fs.closeSync(lockFd); } catch {} fs.rmSync(runLock, { force: true }); }
  return { disabled: false, sent, pending, limited, failed };
}

/* ---- The shipped key, encrypted (Brief G; the repository is public) ----
   notion-report.enc.json ships in Git, the installer and the update ZIP; it holds the key only as AES-256-GCM
   ciphertext under a key derived with scrypt from a team password that colleagues get privately. Unlocking
   (`node bug-reports.js --unlock`, the password on stdin, never argv) writes notion-report.local.json, the same
   { token } file the sender reads; the updater and the installer keep *.local.json. `--setup` (the installer menu's
   admin option) makes the .enc.json; `--status` says active / locked / none; `--forget` removes this PC's unlocked key. A failed GCM check means a wrong
   password (or a changed file): the two cannot be told apart. */
const ENC_FILE = path.join(__dirname, 'notion-report.enc.json');
const KDF = { N: 1 << 18, r: 8, p: 1 }; // about 0.6 s on a fast PC, about 1 s on an ordinary one; 256 MiB
const PASSWORD_MIN = 20, PASSWORD_MAX = 512;
const AAD = (f) => Buffer.from('mockup-studio notion-report|' + [f.v, f.kdf, f.N, f.r, f.p].join('|'));

function deriveKey(password, salt, p) {
  const crypto = require('node:crypto');
  return crypto.scryptSync(Buffer.from(String(password).normalize('NFC'), 'utf8'), salt, 32,
    { N: p.N, r: p.r, p: p.p, maxmem: 128 * p.N * p.r * p.p + 64 * 1024 * 1024 });
}

/* The .enc.json object for a token. Test callers may pass cheaper kdf params. */
function encryptToken(token, password, kdf = KDF) {
  const crypto = require('node:crypto');
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,200}$/.test(token)) throw new Error('not a valid key');
  const f = { v: 1, kdf: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p };
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt, f), iv);
  cipher.setAAD(AAD(f));
  const ct = Buffer.concat([cipher.update(JSON.stringify({ token }), 'utf8'), cipher.final()]);
  return { ...f, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') };
}

/* { ok: true, token } or { ok: false, error: 'badFile' | 'wrong' }. Bounds on the params keep a changed file from
   asking for a huge amount of memory or time. */
function decryptToken(enc, password) {
  const crypto = require('node:crypto');
  const b64 = (s, min, max) => { if (typeof s !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null; const b = Buffer.from(s, 'base64'); return b.length >= min && b.length <= max ? b : null; };
  const f = enc && typeof enc === 'object' ? enc : {};
  const pow2 = Number.isInteger(f.N) && f.N >= 1 << 14 && f.N <= 1 << 19 && (f.N & (f.N - 1)) === 0;
  const salt = b64(f.salt, 16, 64), iv = b64(f.iv, 12, 12), tag = b64(f.tag, 16, 16), ct = b64(f.ct, 1, 4096);
  if (f.v !== 1 || f.kdf !== 'scrypt' || !pow2 || !Number.isInteger(f.r) || f.r < 1 || f.r > 16 ||
    !Number.isInteger(f.p) || f.p < 1 || f.p > 4 || !salt || !iv || !tag || !ct) return { ok: false, error: 'badFile' };
  let plain;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, salt, f), iv);
    decipher.setAAD(AAD(f)); decipher.setAuthTag(tag);
    plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch { return { ok: false, error: 'wrong' }; }
  let token = '';
  try { token = JSON.parse(plain).token; } catch {}
  return typeof token === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? { ok: true, token } : { ok: false, error: 'badFile' };
}

/* Unlocks once: reads the .enc.json, writes the { token } credential the sender reads. An existing credential is
   kept as it is. Paths are for tests. The result never holds the token or the password. */
function unlock(password, opts = {}) {
  const encFile = opts.enc || ENC_FILE, out = opts.out || CREDENTIAL_FILE;
  if (readToken(out)) return { ok: true, state: 'active', already: true };
  if (typeof password !== 'string' || !password.length || password.length > PASSWORD_MAX) return { ok: false, error: 'wrong' };
  if (!regular(encFile)) return { ok: false, error: 'noFile' };
  const r = decryptToken(readJson(encFile), password);
  if (!r.ok) return { ok: false, error: r.error };
  try { atomic(out, { token: r.token }); } catch { return { ok: false, error: 'writeFailed' }; }
  return readToken(out) === r.token ? { ok: true, state: 'active' } : { ok: false, error: 'writeFailed' };
}

/* One line from stdin (the panel writes the password and a newline; it cannot close the pipe), at most
   PASSWORD_MAX + 2 bytes, within `ms`. Never echoed or logged. */
function readStdinLine(ms = 60000) {
  return new Promise(resolve => {
    let buf = Buffer.alloc(0), done = false;
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); process.stdin.pause(); process.stdin.removeAllListeners('data'); resolve(v); };
    const timer = setTimeout(() => finish(null), ms);
    process.stdin.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(10);
      if (nl >= 0) finish(buf.subarray(0, nl).toString('utf8').replace(/\r$/, ''));
      else if (buf.length > PASSWORD_MAX * 4 + 2) finish(null);
    });
    process.stdin.on('end', () => finish(buf.length ? buf.toString('utf8').replace(/\r?\n?$/, '') : null));
    process.stdin.on('error', () => finish(null));
  });
}

/* ---- Console modes for the installer menu: --setup, --unlock on a console, --status ---- */

/* The password list: every consonant-vowel-consonant-vowel word over 18 consonants and 5 vowels (8100 words). Each
   syllable is exactly one consonant and one vowel, so no two entries are the same word. */
const WORDS = (() => {
  const syllables = [];
  for (const c of 'bdfghjklmnprstvwyz') for (const v of 'aeiou') syllables.push(c + v);
  const out = [];
  for (const x of syllables) for (const y of syllables) out.push(x + y);
  return out;
})();
const GENERATED_WORDS = 6;
const GENERATED_BITS = GENERATED_WORDS * Math.log2(WORDS.length); // about 77.9
const MIN_BITS = 70;

/* The team password: 6 words picked with crypto.randomInt, joined with "-". */
function generatePassword(randomInt = require('node:crypto').randomInt) {
  const words = [];
  for (let i = 0; i < GENERATED_WORDS; i++) words.push(WORDS[randomInt(WORDS.length)]);
  return words.join('-');
}

/* Words that make a typed password guessable here: the project, the company, the year, the classics. Checked as
   substrings of the password with everything but letters and digits removed. */
const WEAK_PARTS = ['mockup', 'studio', 'bog', 'bestofgifts', 'gifts', 'brinde', 'companhia', 'ggm', 'vectorizer', 'illustrator',
  'adobe', 'notion', 'report', 'team', 'equipa', 'password', 'passw0rd', 'palavra', 'senha', 'secret', 'admin', 'welcome',
  'letmein', 'qwerty', 'azerty', 'asdf', 'iloveyou', 'correcthorse', '2024', '2025', '2026', '2027', '1234', 'abcd'];

/* A conservative strength estimate for a typed password (--setup --choose): { bits, reason }. Letter runs of 3-10
   count as one dictionary word (about 14.3 bits, +1 if mixed case); longer or shorter letter runs, digit runs and
   symbols count by their alphabet; a year counts 7 bits; a single space, dash, dot or underscore counts 1 bit. */
function passwordStrength(pw) {
  const text = String(pw || '');
  const flat = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (WEAK_PARTS.some(w => flat.includes(w))) return { bits: 0, reason: 'common' };
  if (/(.)\1\1/.test(text) || /(.{4,}).*\1/i.test(text)) return { bits: 0, reason: 'repeat' };
  for (let i = 0; i + 3 < text.length; i++) {
    const d = text.charCodeAt(i + 1) - text.charCodeAt(i);
    if (Math.abs(d) === 1 && text.charCodeAt(i + 2) - text.charCodeAt(i + 1) === d && text.charCodeAt(i + 3) - text.charCodeAt(i + 2) === d) return { bits: 0, reason: 'run' };
  }
  if (new Set(text).size < 10) return { bits: 0, reason: 'few' };
  let bits = 0;
  for (const run of text.match(/[A-Za-z]+|[0-9]+|[^A-Za-z0-9]+/g) || []) {
    if (/^[A-Za-z]+$/.test(run)) {
      const mixed = /[a-z]/.test(run) && /[A-Z]/.test(run);
      bits += run.length >= 3 && run.length <= 10 ? Math.log2(20000) + (mixed ? 1 : 0) : run.length * Math.log2(mixed ? 52 : 26);
    } else if (/^[0-9]+$/.test(run)) bits += /^(19|20)\d\d$/.test(run) ? 7 : run.length * Math.log2(10);
    else bits += run.length === 1 && /[ \-._]/.test(run) ? 1 : run.length * Math.log2(33);
  }
  return bits >= MIN_BITS ? { bits, reason: '' } : { bits, reason: 'weak' };
}

/* Hidden line reader on a console (raw mode: nothing echoed; Backspace works; Ctrl+C gives null). `screen` gets the
   prompts. */
function makeReader(input, screen) {
  const raw = !!input.isTTY && typeof input.setRawMode === 'function';
  let buffered = '', waiting = null, ended = false, interrupted = false;
  if (typeof input.setEncoding === 'function') input.setEncoding('utf8');
  if (raw) input.setRawMode(true);
  const onData = (chunk) => {
    for (const ch of String(chunk)) {
      if (ch === '\u0003') { interrupted = true; ended = true; break; }
      if (raw && (ch === '\u0008' || ch === '\u007f')) { buffered = buffered.slice(0, -1); continue; }
      buffered += ch;
    }
    if (echo && raw) {
      // A visible answer (REPLACE, y/N): show what is typed on the current line, Backspace included.
      const line = buffered.split(/\r|\n/)[0];
      if (line.length > shown) screen.write(line.slice(shown));
      else if (line.length < shown) screen.write(String.fromCharCode(8, 32, 8).repeat(shown - line.length));
      shown = line.length;
    }
    flush();
  };
  let echo = false, shown = 0;
  const onEnd = () => { ended = true; flush(); };
  input.on('data', onData); input.on('end', onEnd);
  if (typeof input.resume === 'function') input.resume();
  function flush() {
    if (!waiting) return;
    const nl = buffered.search(/\r|\n/);
    if (nl >= 0 && !interrupted) {
      const line = buffered.slice(0, nl);
      buffered = buffered.slice(nl + 1).replace(/^\n/, '');
      const w = waiting; waiting = null; w(line);
    } else if (ended) { const w = waiting; waiting = null; w(null); }
  }
  const read = () => new Promise((resolve) => { waiting = resolve; flush(); });
  return {
    async ask(prompt) {
      screen.write(prompt);
      const line = await read();
      if (raw) screen.write('\n');
      return line;
    },
    /* A short answer that is not secret (REPLACE, y/N): shown as it is typed. */
    async askVisible(prompt) {
      screen.write(prompt);
      echo = true; shown = 0;
      try { return await read(); } finally { echo = false; shown = 0; if (raw) screen.write('\n'); }
    },
    /* A pasted value: blank lines before it are skipped (a paste that starts with a line break). */
    async askValue(prompt) {
      screen.write(prompt);
      let line = await read();
      for (let i = 0; i < 3 && line !== null && !line.trim(); i++) line = await read();
      if (raw) screen.write('\n');
      return line;
    },
    close() {
      if (raw) input.setRawMode(false);
      input.removeListener('data', onData); input.removeListener('end', onEnd);
      if (typeof input.pause === 'function') input.pause();
    },
  };
}

function argValue(argv, name) { const at = argv.indexOf(name); return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : undefined; }

/* "active" (a usable unlocked key), "locked" (only the encrypted file), or "none". Never the key. */
function keyState(opts = {}) {
  if (readToken(opts.out || CREDENTIAL_FILE)) return 'active';
  return regular(opts.enc || ENC_FILE) ? 'locked' : 'none';
}

function writeEnc(file, enc) {
  const temp = file + '.' + process.pid + '.' + require('node:crypto').randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(enc, null, 2) + '\n', { flag: 'wx' });
  try { fs.renameSync(temp, file); } catch (e) { try { fs.rmSync(temp); } catch {} throw e; }
}

/* --setup (admin, on a console only): the Notion key typed hidden (or --from-file [file], BOM/CRLF/pretty JSON fine),
   a generated 6-word password shown once and typed back (or --choose: a typed one that passes passwordStrength),
   then notion-report.enc.json next to this file and, with --export <dir>, a copy there. Never a .local.json.
   Returns the exit code: 0 written; 1 refused or failed (nothing written); 5 written here but the --export copy failed.
   io (tests): argv, input, output (prompts, the one password display, the result lines), errors, randomInt. */
async function setup(io = {}) {
  const argv = io.argv || process.argv.slice(2);
  const input = io.input || process.stdin, output = io.output || process.stdout, errors = io.errors || process.stderr;
  const fail = (message) => { errors.write(message + ' Nothing was written.\n'); return 1; };
  if (argv.includes('--fast') && !argValue(argv, '--out')) return fail('--fast is for tests and needs --out: a weak file must never replace the shipped one.');
  if (!input.isTTY || !output.isTTY) return fail('Run this in a console window (the installer menu, PowerShell or Command Prompt): the key and the password are typed hidden and the password is shown only on screen.');
  const outFile = path.resolve(argValue(argv, '--out') || ENC_FILE);
  const kdf = argv.includes('--fast') ? { N: 1 << 14, r: 8, p: 1 } : KDF;
  let exportFile = '';
  if (argv.includes('--export')) {
    const dir = argValue(argv, '--export');
    if (!dir) return fail('--export needs a folder.');
    try { if (!fs.statSync(dir).isDirectory()) throw new Error(); } catch { return fail('The --export folder does not exist: ' + path.resolve(dir) + '.'); }
    exportFile = path.resolve(dir, 'notion-report.enc.json');
    if (exportFile.toLowerCase() === outFile.toLowerCase()) exportFile = '';
  }

  const reader = makeReader(input, output);
  let token = '', password;
  try {
    // An existing team key: replacing it changes the team password for everyone, so it takes a typed REPLACE.
    if (regular(outFile) || (exportFile && regular(exportFile))) {
      output.write('A team key already exists. A new setup makes a new team password; every colleague must unlock again with it.\n');
      const answer = await reader.askVisible('Type REPLACE to continue: ');
      if (answer === null || answer.trim() !== 'REPLACE') return fail('Cancelled: the existing team key was kept.');
    }
    if (argv.includes('--from-file')) {
      const inFile = path.resolve(argValue(argv, '--from-file') || CREDENTIAL_FILE);
      token = cleanKey(readToken(inFile));
      if (!token) return fail('No usable key in ' + path.basename(inFile) + ' (it needs {"token": "ntn_..."}).');
    } else {
      const pasted = await reader.askValue('Notion integration key (paste it and press Enter; nothing is shown): ');
      token = cleanKey(pasted);
      if (!token) return fail(pasted === null || !pasted.trim() ? 'No key given.' : 'That does not look like a Notion key (ntn_... or secret_..., letters and digits only).');
    }
    if (argv.includes('--choose')) {
      const first = await reader.ask('Team password (hidden): ');
      if (first === null) return fail('No password given.');
      if (first.length < PASSWORD_MIN || first.length > PASSWORD_MAX) return fail('The password needs ' + PASSWORD_MIN + '-' + PASSWORD_MAX + ' characters.');
      const s = passwordStrength(first);
      if (s.reason) {
        return fail({ common: 'The password contains a common or project word (mockup, studio, the year...).', repeat: 'The password repeats itself.',
          run: 'The password has a run like abcd or 1234.', few: 'The password uses too few different characters.' }[s.reason] ||
          'The password is too easy to guess (about ' + Math.floor(s.bits) + ' bits; ' + MIN_BITS + ' needed). Leave out --choose to get a generated one.');
      }
      if (await reader.ask('Type it again: ') !== first) return fail('The two passwords differ.');
      password = first;
    } else {
      password = generatePassword(io.randomInt);
      output.write('\nTeam password (6 random words, about ' + Math.floor(GENERATED_BITS) + ' bits):\n\n    ' + password + '\n\n' +
        'Write this down now and keep it somewhere safe. It is NOT saved anywhere, and it will not be shown again.\n' +
        'Give it to colleagues privately (in person or by phone), never in Git, chat or the issue tracker.\n\n');
      const typed = await reader.ask('Type it back to confirm (hidden): ');
      if (typed === null || typed.trim() !== password) return fail('That was not the same password. Run setup again for a new one.');
    }
  } finally { reader.close(); }

  const enc = encryptToken(token, password, kdf);
  const check = decryptToken(enc, password);
  if (!check.ok || check.token !== token) return fail('The encrypted file did not open again.');
  try { writeEnc(outFile, enc); } catch { return fail('Could not write ' + outFile + '.'); }
  output.write('Wrote ' + outFile + '\n');
  if (exportFile) {
    try { writeEnc(exportFile, enc); } catch { errors.write('Could not write the copy ' + exportFile + '.\n'); return 5; }
    output.write('Wrote ' + exportFile + '\n');
  }
  output.write('No plain key file was written. Error reports on this PC start after Unlock with the team password.\n');
  return 0;
}

const UNLOCK_EXIT = { wrong: 2, noFile: 3, badFile: 4 };
const unlockExit = (r) => (r.ok ? 0 : UNLOCK_EXIT[r.error] || 1);

/* --unlock on a console: a hidden prompt, up to 3 tries with a short pause after a wrong one. Prints the same one JSON
   line on stdout as the panel mode, plus a human line on `errors`. io (tests): argv, input, output, errors, delayMs. */
async function unlockConsole(io = {}) {
  const argv = io.argv || process.argv.slice(2);
  const input = io.input || process.stdin, output = io.output || process.stdout, errors = io.errors || process.stderr;
  const opts = { enc: argValue(argv, '--enc'), out: argValue(argv, '--out') };
  const say = { active: 'Error reports are active on this PC.', wrong: 'Wrong password.', noFile: 'This installation has no encrypted key (notion-report.enc.json).',
    badFile: 'The encrypted key file is damaged. Repair Mockup Studio.', badInput: 'No password given.', writeFailed: 'Could not save the unlocked key.' };
  let r;
  if (readToken(opts.out || CREDENTIAL_FILE)) r = { ok: true, state: 'active', already: true };
  else if (!regular(opts.enc || ENC_FILE)) r = { ok: false, error: 'noFile' };
  else {
    const reader = makeReader(input, errors);
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const pw = await reader.ask('Team password (hidden): ');
        r = pw === null ? { ok: false, error: 'badInput' } : unlock(pw, opts);
        if (r.ok || r.error !== 'wrong') break;
        if (attempt < 3) { errors.write(say.wrong + ' Try again.\n'); await new Promise(ok => setTimeout(ok, io.delayMs !== undefined ? io.delayMs : 2000)); }
      }
    } finally { reader.close(); }
  }
  output.write(JSON.stringify(r) + '\n');
  errors.write((r.already ? 'Error reports are already active on this PC. If the Notion key was changed (a new team key), run --forget, then --unlock again.'
    : r.ok ? say.active : say[r.error] || 'Unlock failed.') + '\n');
  return unlockExit(r);
}

/* --forget (on a console, y/N): removes this PC's unlocked key (notion-report.local.json) so the next --unlock asks
   for the team password again, e.g. after the Notion key was rotated. Never reads or prints the key; never touches
   the .enc.json. Returns 0 removed or nothing to forget; 1 cancelled, not a console, or failed. io (tests): argv
   (--out <file> names the unlocked file), input, output, errors. */
async function forget(io = {}) {
  const argv = io.argv || process.argv.slice(2);
  const input = io.input || process.stdin, output = io.output || process.stdout, errors = io.errors || process.stderr;
  const file = path.resolve(argValue(argv, '--out') || CREDENTIAL_FILE);
  if (!input.isTTY || !output.isTTY) { errors.write('Run this in a console window (the installer menu, PowerShell or Command Prompt). Nothing was removed.\n'); return 1; }
  let st = null;
  try { st = fs.lstatSync(file); } catch {}
  if (!st) { output.write('Nothing to forget: this PC has no unlocked error-report key.\n'); return 0; }
  if (!st.isFile() && !st.isSymbolicLink()) { errors.write('The unlocked key is not a file. Nothing was removed.\n'); return 1; }
  output.write('This removes the unlocked error-report key from this PC. Reports are kept on this PC and not sent until you unlock again with the team password.\n');
  const reader = makeReader(input, output);
  let answer;
  try { answer = await reader.askVisible('Remove it? (y/N): '); } finally { reader.close(); }
  if (answer === null || !/^\s*y(es)?\s*$/i.test(answer)) { errors.write('Cancelled. Nothing was removed.\n'); return 1; }
  try { fs.rmSync(file); } catch { errors.write('Could not remove the unlocked key. Nothing was removed.\n'); return 1; }
  output.write('Removed. Run --unlock to enter the team password again.\n');
  return 0;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const done = (p) => p.then((code) => { process.exitCode = code; }, () => { process.stderr.write('Failed.\n'); process.exitCode = 1; });
  if (argv.includes('--setup')) done(setup());
  else if (argv.includes('--forget')) done(forget());
  else if (argv.includes('--status')) process.stdout.write(keyState({ enc: argValue(argv, '--enc'), out: argValue(argv, '--out') }) + '\n');
  else if (argv.includes('--unlock') && process.stdin.isTTY) done(unlockConsole());
  else if (argv.includes('--unlock')) {
    // The panel: one password line on stdin (a pipe), one JSON line back.
    readStdinLine().then(password => {
      const r = password === null ? { ok: false, error: 'badInput' } : unlock(password, { enc: argValue(argv, '--enc'), out: argValue(argv, '--out') });
      process.stdout.write(JSON.stringify(r) + '\n');
      process.exitCode = unlockExit(r);
    }, () => { process.stdout.write('{"ok":false,"error":"failed"}\n'); process.exitCode = 1; });
  } else if (argv.includes('--send')) {
    const at = argv.indexOf('--folder');
    const folder = at >= 0 ? argv[at + 1] : '';
    // Only the bug-reports folder itself: the sender never reads anywhere else.
    if (!folder || path.basename(folder) !== 'bug-reports') process.exit(2);
    sendNotion(folder).then(r => { process.stdout.write(JSON.stringify(r) + '\n'); }, () => { process.exitCode = 1; });
  }
}

module.exports = { sendPending, validateReport, endpoint, request, consent, MAX_REQUEST, MAX_RESPONSE, MAX_ATTEMPTS,
  sendNotion, buildPage, scrub, stepOf, errorCode, notionRequest, readToken, sendingOn, installId,
  NOTION_HOST, NOTION_VERSION, DATA_SOURCE_ID, CREDENTIAL_FILE, NOTION_MAX_ATTEMPTS, RETRY_GAP_MS, RATE_MS, STEPS,
  ENC_FILE, KDF, PASSWORD_MIN, PASSWORD_MAX, encryptToken, decryptToken, unlock, cleanKey,
  WORDS, GENERATED_BITS, MIN_BITS, WEAK_PARTS, generatePassword, passwordStrength, keyState, setup, unlockConsole, forget };
