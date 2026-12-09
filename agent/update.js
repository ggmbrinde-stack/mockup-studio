/* Safe self-updater for the Mockup Studio CEP extension.

   Design rules (deliberately conservative):
   - Never runs automatically. Only the panel's explicit "Update now" starts an apply.
   - HTTPS only, to an allowlist of GitHub hosts, with redirect and size limits.
   - The release asset must publish a SHA-256 digest; it is verified before anything is unpacked.
   - The archive is staged and validated (manifest version + required files) before the live
     install is touched, and the current install is backed up first.
   - The actual file swap runs in a separate PowerShell process that waits for this one to exit,
     so nothing rewrites the folder it is currently running from.
   - Any failure rolls the backup back and reports it in the status file.

   Usage:
     node update.js --action check   --work <bridgeDir> --install <extensionDir> --status <json>
     node update.js --action apply   --work <bridgeDir> --install <extensionDir> --status <json>
     node update.js --action restore --work <bridgeDir> --install <extensionDir> --status <json>
   Test/dev overrides (no network):
     --version 2.3.1 --zip <path.zip> --sha256 <hex>
*/
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a || a.charAt(0) !== '-') continue;
    const key = a.replace(/^-+/, '');
    const next = argv[i + 1];
    if (next && next.charAt(0) !== '-') { out[key] = next; i++; } else { out[key] = true; }
  }
  return out;
}

/* The repository is declared once, in js/admin-config.js, which ships with the panel and
   that the panel reads for its "View release notes" link. The literal is only a last
   resort for a tree where that file is missing. */
const FALLBACK_REPO = 'ggmbrinde-stack/mockup-studio';
function readAdminRepo() {
  try {
    const cfg = fs.readFileSync(path.join(__dirname, '..', 'js', 'admin-config.js'), 'utf8');
    const m = /updateRepo\s*:\s*"([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)"/.exec(cfg);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}
const DEFAULT_REPO = readAdminRepo() || FALLBACK_REPO;
const ALLOWED_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  // GitHub redirects release assets here; without it every download is refused.
  'release-assets.githubusercontent.com',
  'codeload.github.com',
  'raw.githubusercontent.com'
]);
const BACKUP_REQUIRED_FILES = ['index.html', 'dist/index.html', 'host/core.jsx', 'host/place.jsx', 'js/bridge/host.js', 'agent/run.js'];
const CORE_RUNTIME_FILES = [...BACKUP_REQUIRED_FILES,
  ...['json', 'batch', 'export', 'agent'].map(name => `host/${name}.jsx`),
  ...['login.js', 'update.js', 'lib.js', 'job.js', 'daemon.js', 'daemon-ctl.js', 'core/lib.js',
    'vectorizer/job.js', 'daemon/server.js', 'daemon/ctl.js', 'package.json', 'package-lock.json'].map(name => `agent/${name}`)];
// Capabilities introduced after the first React releases. An older archive may
// omit them when its own panel/host/agent code does not use them.
const RUNTIME_FEATURES = [
  ['panel', '/host/import.jsx', 'host/import.jsx'],
  ['panel', '/host/watch.jsx', 'host/watch.jsx'],
  ['panel', '/host/magnific.jsx', 'host/magnific.jsx', 'agent/magnific.js', 'agent/magnific/client.js', 'agent/magnific/self-test.js'],
  ['panel', '/host/reports.jsx', 'host/reports.jsx', 'agent/bug-reports.js'],
  ['host/agent.jsx', 'autologin.js', 'agent/autologin.js'],
  ['host/agent.jsx', 'hidden-launcher.exe', 'agent/hidden-launcher.exe'],
  ['agent/update.js', 'update-applier.ps1', 'agent/update-applier.ps1'],
  ['agent/update.js', 'update-request-lock.ps1', 'agent/update-request-lock.ps1'],
  ['agent/vectorizer/job.js', './export-options', 'agent/vectorizer/export-options.js'],
  ['agent/daemon/server.js', '../signin-check', 'agent/signin-check.js'],
  ['agent/daemon/server.js', './fingerprint', 'agent/daemon/fingerprint.js'],
];
const REQUIRED_FILES = [...CORE_RUNTIME_FILES, 'dist/csinterface.js', 'js/admin-config.js', 'js/whats-new.js',
  ...RUNTIME_FEATURES.flatMap(([, , ...files]) => files)];
const MAX_BYTES = 80 * 1024 * 1024;
const BUILD_INFO = 'build-info.json';

const APPLIER = fs.readFileSync(path.join(__dirname, 'update-applier.ps1'), 'utf8');

function writeStatus(file, obj) {
  try {
    const payload = Object.assign({ time: Date.now() }, obj);
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) { }
}

function get(url, redirects) {
  redirects = redirects || 0;
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error('Invalid update URL.')); }
    if (u.protocol !== 'https:') return reject(new Error('Refusing a non-HTTPS update URL.'));
    if (!ALLOWED_HOSTS.has(u.hostname)) return reject(new Error('Refusing an unexpected update host: ' + u.hostname));
    const req = https.get(u, {
      headers: { 'User-Agent': 'MockupStudio-Updater', 'Accept': 'application/vnd.github+json' },
      timeout: 30000
    }, res => {
      if ([301, 302, 303, 307, 308].indexOf(res.statusCode) >= 0) {
        res.resume();
        if (redirects >= 4) return reject(new Error('Too many redirects while downloading the update.'));
        const loc = res.headers.location;
        if (!loc) return reject(new Error('Redirect without a target while downloading the update.'));
        return resolve(get(new URL(loc, u).href, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('GitHub returned HTTP ' + res.statusCode + '. Try again later.'));
      }
      const chunks = [];
      let size = 0;
      res.on('data', c => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(); reject(new Error('The update download is unexpectedly large; refusing it.')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('The update download timed out.')));
    req.on('error', e => reject(new Error(e && e.code === 'ENOTFOUND' ? 'Could not reach GitHub (no internet connection).' : (e.message || String(e)))));
  });
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readManifestVersion(manifestPath) {
  try {
    const text = fs.readFileSync(manifestPath, 'utf8');
    const m = text.match(/ExtensionBundleVersion="([^"]+)"/);
    return m ? String(m[1]) : '';
  } catch (e) { return ''; }
}

function readInstalledVersion(installDir) {
  const v = readManifestVersion(path.join(installDir, 'CSXS', 'manifest.xml'));
  if (!v) throw new Error('Cannot read the installed version (CSXS/manifest.xml).');
  return v;
}
function readBuildInfo(root) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(root, BUILD_INFO), 'utf8'));
    if (info.format === 1 && /^[0-9a-f]{40}$/.test(info.commit) && Number.isFinite(Date.parse(info.date))) return info;
  } catch (e) { }
  return null;
}
function installedIdentity(root) {
  const version = readInstalledVersion(root);
  const build = readBuildInfo(root);
  return { version, commit: build ? build.commit : '', date: build ? build.date : '' };
}

function parseVersion(v) {
  const m = String(v || '').match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)] : null;
}

function compareVersions(a, b) {
  const A = parseVersion(a), B = parseVersion(b);
  if (!A || !B) return null;
  for (let i = 0; i < 3; i++) { if (A[i] !== B[i]) return A[i] - B[i]; }
  return 0;
}

function stamp() { return new Date().toISOString().replace(/[:.]/g, '-'); }

function catalogFromReleases(releases, channel) {
  if (!Array.isArray(releases)) throw new Error('Invalid GitHub release list.');
  return releases.filter(r => r && !r.draft).map(r => {
    const tag = String(r.tag_name || '');
    const sha = /^build-([0-9a-f]{40})$/.exec(tag);
    if (channel === 'commits' ? (!r.prerelease || !sha) : (r.prerelease || !parseVersion(tag.replace(/^v/, '')))) return null;
    const name = sha ? 'mockup-studio-build-' + sha[1] + '.zip' : '';
    const asset = (r.assets || []).find(a => a && a.state === 'uploaded' && /\.zip$/i.test(a.name || '') && (!name || a.name === name));
    if (!asset) return null;
    const digest = String(asset.digest || '');
    if (!/^sha256:[0-9a-f]{64}$/i.test(digest)) return null;
    const body = String(r.body || '');
    const commitVersion = /ExtensionVersion: (\d+\.\d+\.\d+)\./.exec(body);
    const commitDate = /BuildDate: (\d{4}-\d\d-\d\dT[\d:.]+Z)\./.exec(body);
    if (sha && (!commitVersion || !commitDate || !Number.isFinite(Date.parse(commitDate[1])))) return null;
    return {
      id: sha ? 'commit:' + sha[1] : 'stable:' + tag,
      channel: sha ? 'commits' : 'stable', version: sha ? commitVersion[1] : tag.replace(/^v/, ''),
      commit: sha ? sha[1] : '', date: sha ? commitDate[1] : '',
      url: asset.browser_download_url, sha256: digest.slice(7).toLowerCase(),
      notes: String(r.body || r.name || '').slice(0, 2000),
    };
  }).filter(Boolean);
}

async function listTargets(opts) {
  if (opts.catalog) return catalogFromReleases(JSON.parse(fs.readFileSync(opts.catalog, 'utf8')), opts.channel);
  const repo = String(opts.repo || DEFAULT_REPO);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Invalid repository name for updates.');
  const raw = await get('https://api.github.com/repos/' + repo + '/releases?per_page=100');
  return catalogFromReleases(JSON.parse(raw.toString('utf8')), opts.channel);
}

async function resolveRelease(opts, status) {
  // Offline/test release: an explicit version + zip + sha256 skips GitHub entirely.
  if (opts.version && opts.zip) {
    if (!fs.existsSync(opts.zip)) throw new Error('Test archive not found: ' + opts.zip);
    return { version: String(opts.version).replace(/^v/, ''), file: opts.zip, sha256: String(opts.sha256 || '').toLowerCase() };
  }
  const repo = String(opts.repo || DEFAULT_REPO);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Invalid repository name for updates.');
  writeStatus(status, { state: 'checking' });
  let raw;
  try {
    raw = await get('https://api.github.com/repos/' + repo + '/releases/latest');
  } catch (e) {
    if (/HTTP 404/.test(e.message)) throw new Error('No published update yet: this repository has no GitHub release.');
    if (/HTTP 403/.test(e.message)) throw new Error('GitHub rate limit reached. Try again in a few minutes.');
    throw e;
  }
  const body = JSON.parse(raw.toString('utf8'));
  if (body && body.message) throw new Error('GitHub: ' + body.message);
  const tag = String(body.tag_name || '').replace(/^v/, '');
  if (!parseVersion(tag)) throw new Error('The latest release tag ("' + tag + '") is not a plain x.y.z version.');
  const asset = (body.assets || []).filter(a => a && /\.zip$/i.test(a.name || ''))[0];
  if (!asset) throw new Error('The latest release has no .zip asset to install.');
  const digest = String(asset.digest || '');
  if (!/^sha256:[0-9a-f]{64}$/i.test(digest)) throw new Error('The release asset has no SHA-256 digest; publish one before updating.');
  // Release notes double as the changelog shown in the panel's Updates section.
  // Prefer the release body (what changed) and fall back to its title.
  const noteBody = String(body.body || '').trim();
  const notes = noteBody ? noteBody.slice(0, 2000) : String(body.name || '').trim();
  return { version: tag, url: asset.browser_download_url, sha256: digest.slice(7).toLowerCase(), notes: notes };
}

function extract(zipPath, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const listing = spawnSync('tar', ['-tf', zipPath], { encoding: 'utf8', windowsHide: true });
  if (listing.status !== 0) throw new Error('Malformed update archive.');
  for (const name of String(listing.stdout || '').split(/\r?\n/).filter(Boolean)) {
    const parts = name.replace(/\\/g, '/').split('/');
    if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || parts.includes('..')) throw new Error('Unsafe archive path.');
  }
  let r = spawnSync('tar', ['-xf', zipPath, '-C', dest], { windowsHide: true });
  if (r.status === 0) return;
  const q = s => "'" + String(s).replace(/'/g, "''") + "'";
  r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
    'Expand-Archive -LiteralPath ' + q(zipPath) + ' -DestinationPath ' + q(dest) + ' -Force'], { windowsHide: true });
  if (r.status !== 0) throw new Error('Could not unpack the update archive.');
}

function findStagedRoot(dir) {
  if (fs.existsSync(path.join(dir, 'CSXS', 'manifest.xml'))) return dir;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return null; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const cand = path.join(dir, entry.name);
    if (fs.existsSync(path.join(cand, 'CSXS', 'manifest.xml'))) return cand;
  }
  return null;
}
function validateStaged(root, target) {
  function rejectLinks(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Archive contains a link.');
      if (entry.isDirectory()) rejectLinks(file);
    }
  }
  rejectLinks(root);
  const version = readInstalledVersion(root);
  if (version !== target.version) throw new Error('Archive manifest version does not match the selected build.');
  function requireFile(rel) {
    if (!fs.statSync(path.join(root, rel), { throwIfNoEntry: false })?.isFile()) throw new Error('Archive is missing ' + rel + '.');
  }
  CORE_RUNTIME_FILES.forEach(requireFile);
  const html = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
  const scripts = [];
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    if (/^(https?:|data:|#)/i.test(match[1])) continue;
    const file = path.resolve(root, 'dist', match[1]);
    if (!file.startsWith(path.resolve(root) + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('Archive has a missing or unsafe panel asset.');
    if (/\.js$/i.test(file)) scripts.push(fs.readFileSync(file, 'utf8'));
  }
  for (const [source, reference, ...files] of RUNTIME_FEATURES) {
    const usesFeature = source === 'panel' ? scripts.some(script => script.includes(reference))
      : fs.readFileSync(path.join(root, source), 'utf8').includes(reference);
    if (usesFeature) files.forEach(requireFile);
  }
  if (target.commit) {
    const info = readBuildInfo(root);
    if (!info || info.commit !== target.commit || info.date !== target.date) throw new Error('Archive commit metadata does not match the selected build.');
  }
}

function validateBackup(root) {
  const meta = JSON.parse(fs.readFileSync(path.join(root, 'updater-backup.json'), 'utf8'));
  if (meta.format !== 1 || meta.version !== readInstalledVersion(root)) throw new Error('Backup identity mismatch.');
  // Per-PC credentials are never restored from a backup; older updaters (3.0.8 and earlier) listed them.
  const expected = Object.fromEntries(Object.entries(meta.files || {}).filter(([rel]) => !/(^|\/)[^/]*\.local\.json$/i.test(rel)));
  for (const rel of BACKUP_REQUIRED_FILES) if (!expected[rel]) throw new Error('Backup missing ' + rel);
  const actual = {};
  function walk(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (/(^|\/)(node_modules|agent-downloads|agent-debug|vectorizer-profile|\.git)(\/|$)/.test(rel) ||
          /(^|\/)(updater-backup\.json|agent-status[^/]*\.json|agent-daemon\.json|agent-log\.txt|log\.txt|[^/]*\.local\.json)$/.test(rel) || /\.zip$/.test(rel)) continue;
      const full = path.join(dir, entry.name);
      if (fs.lstatSync(full).isSymbolicLink()) throw new Error('Backup contains a link.');
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) actual[rel] = sha256File(full);
    }
  }
  walk(root, '');
  if (Object.keys(actual).length !== Object.keys(expected).length ||
      Object.keys(actual).some(rel => actual[rel] !== expected[rel])) throw new Error('Backup file integrity mismatch.');
  const info = readBuildInfo(root);
  return { version: meta.version, commit: info ? info.commit : '', date: info ? info.date : '' };
}
function listBackups(work) {
  const base = path.join(work, 'backups');
  try {
    return fs.readdirSync(base).filter(name => !name.endsWith('.partial') && /^[0-9A-Za-z_.-]+$/.test(name))
      .sort().reverse().map(id => {
        const full = path.join(base, id);
        try {
          if (!fs.lstatSync(full).isDirectory()) return null;
          return { id, valid: true, ...validateBackup(full) };
        } catch (e) { return { id, valid: false, reason: e.message }; }
      }).filter(Boolean);
  } catch (e) { return []; }
}

function runApplier(args) {
  // Runs to completion so the status file is written before this process exits.
  // Replacing our own .js here is safe: Node already loaded the module.
  const applier = path.join(os.tmpdir(), 'mockup-update-' + crypto.randomUUID() + '.ps1');
  fs.writeFileSync(applier, APPLIER, 'utf8');
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', applier].concat(args), {
    windowsHide: true, encoding: 'utf8'
  });
  try { fs.unlinkSync(applier); } catch (e) { }
  if (r.error) throw new Error('Could not start the update helper: ' + r.error.message);
  const detail = String(r.stderr || r.stdout || '').trim();
  if (r.status !== 0) {
    const error = new Error('The update helper failed' + (detail ? ': ' + detail.slice(0, 400) : ' (exit ' + r.status + ')'));
    try { error.reported = JSON.parse(fs.readFileSync(args[args.indexOf('-Status') + 1], 'utf8')).state === 'error'; } catch (e) { }
    throw error;
  }
}

const BUSY_MESSAGE = 'Vectorizing is in progress, so nothing was changed. Try the update when it finishes.';
const ACTIVE_JOB_STATES = new Set(['starting', 'launching', 'loading', 'uploading', 'vectorizing', 'result', 'downloading']);
const JOB_STATUS_FRESH_MS = 30 * 60 * 1000;

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } // signal 0 only probes
}

// Refuse before any download or file change while a one-shot run or the warm daemon has jobs in flight.
function assertNotVectorizing(opts) {
  let names = [];
  try { names = fs.readdirSync(opts.work); } catch (e) { }
  for (const name of names) {
    if (!/^agent-status.*\.json$/.test(name)) continue;
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(opts.work, name), 'utf8')); } catch (e) { continue; }
    const pid = Number(s && s.pid), age = Date.now() - Number(s && s.time);
    // The host writes a pid-less 'starting' marker just before it launches run.js.
    if (s && s.state === 'starting' && !(pid > 0) && age >= 0 && age < 15000) throw new Error(BUSY_MESSAGE);
    if (ACTIVE_JOB_STATES.has(s.state) && Date.now() - Number(s.time) < JOB_STATUS_FRESH_MS &&
        Number.isSafeInteger(pid) && pid > 0 && pidAlive(pid)) throw new Error(BUSY_MESSAGE);
  }
  if (!fs.existsSync(path.join(opts.work, 'agent-daemon.json'))) return;
  const r = spawnSync(process.execPath, [path.join(opts.install, 'agent', 'daemon', 'ctl.js'), 'status', '--work', opts.work],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  let health = null;
  try { health = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch (e) { }
  if (health && Number(health.active) > 0) throw new Error(BUSY_MESSAGE);
}

// A running warm daemon keeps the old agent code in memory, so stop it through its own
// control script before any file changes. Never kill its PID or delete its control file here.
function stopWarmAgent(opts) {
  if (!fs.existsSync(path.join(opts.work, 'agent-daemon.json'))) return;
  // --result makes ctl refuse (profile-busy) instead of stopping a daemon with jobs in flight.
  const result = path.join(os.tmpdir(), 'mockup-ctl-stop-' + crypto.randomUUID() + '.json');
  let r, state = '';
  try {
    r = spawnSync(process.execPath, [path.join(opts.install, 'agent', 'daemon', 'ctl.js'), 'stop', '--work', opts.work, '--result', result],
      { windowsHide: true, encoding: 'utf8', timeout: 60000 });
    try { state = String(JSON.parse(fs.readFileSync(result, 'utf8')).state || ''); } catch (e) { }
  } finally {
    try { fs.unlinkSync(result); } catch (e) { }
  }
  if (state === 'profile-busy') throw new Error(BUSY_MESSAGE);
  if (r.error || r.status !== 0) {
    const detail = String(r.stdout || r.stderr || (r.error && r.error.message) || '').trim().slice(0, 200);
    throw new Error('The warm agent could not be stopped, so nothing was changed. Stop it and try again.' + (detail ? ' (' + detail + ')' : ''));
  }
}

function leaseArgs(opts) {
  return opts.requestLock ? ['-RequestLock', opts.requestLock, '-RequestOwner', String(process.pid)] : [];
}

async function check(opts, status) {
  const installed = installedIdentity(opts.install);
  writeStatus(status, { state: 'checking', current: installed.version, channel: opts.channel });
  const targets = await listTargets(opts);
  const backups = listBackups(opts.work);
  const selected = opts.channel === 'stable'
    ? targets.filter(t => compareVersions(t.version, installed.version) > 0).sort((a, b) => compareVersions(b.version, a.version))[0]
    : targets[0];
  const different = !!selected && (selected.channel === 'commits'
    ? selected.commit !== installed.commit : selected.version !== installed.version || !!installed.commit);
  writeStatus(status, { state: !targets.length ? 'noBuilds' : different ? 'available' : 'uptodate', current: installed.version,
    installed, channel: opts.channel, latest: selected ? selected.version : installed.version,
    selectedId: selected ? selected.id : '', targets: targets.map(({ url, sha256, ...display }) => display),
    notes: selected ? selected.notes : '', backups });
}

function verifiedDependencyLock(install, target) {
  const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const liveAgent = path.join(install, 'agent');
  const targetAgent = path.join(target, 'agent');
  const installedFile = path.join(liveAgent, 'node_modules', '.package-lock.json');
  try {
    const installedBytes = fs.readFileSync(installedFile);
    const installed = JSON.parse(installedBytes).packages;
    const wanted = readJson(path.join(targetAgent, 'package-lock.json')).packages;
    const { dependencies } = readJson(path.join(targetAgent, 'package.json'));
    if (!installed || !wanted?.[''] || !dependencies) throw new Error('missing lock metadata');
    for (const [name, range] of Object.entries(dependencies)) {
      if (wanted[''].dependencies?.[name] !== range || !wanted[`node_modules/${name}`]) throw new Error(`unlocked dependency ${name}`);
    }
    for (const [rel, entry] of Object.entries(wanted)) {
      if (!rel || entry.dev) continue;
      if (!/^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+)(?:\/node_modules\/(?:@[\w.-]+\/)?[\w.-]+)*$/.test(rel) ||
          rel.split('/').some(part => part === '.' || part === '..') || entry.link) throw new Error(`unsupported dependency ${rel}`);
      const actual = installed[rel];
      if (entry.optional && !actual && !fs.existsSync(path.join(liveAgent, rel))) continue;
      if (!actual || actual.version !== entry.version || actual.integrity !== entry.integrity ||
          readJson(path.join(liveAgent, rel, 'package.json')).version !== entry.version) throw new Error(`dependency mismatch ${rel}`);
    }
    return crypto.createHash('sha256').update(installedBytes).digest('hex');
  } catch (e) {
    throw new Error('Installed agent dependencies could not be verified against this target. Use an installer for the target version. ' + e.message);
  }
}

async function apply(opts, status) {
  const installed = installedIdentity(opts.install);
  const targets = await listTargets(opts);
  const rel = targets.find(t => t.id === opts.target);
  if (!rel) throw new Error('Selected build is no longer published. Check again.');
  if (!rel.sha256 || !/^[0-9a-f]{64}$/.test(rel.sha256)) throw new Error('Selected build has no valid SHA-256 digest.');
  if (rel.channel === 'commits' ? rel.commit === installed.commit : rel.version === installed.version && !installed.commit) {
    writeStatus(status, { state: 'uptodate', current: installed.version, latest: rel.version, channel: opts.channel }); return;
  }
  if (rel.channel === 'stable' && compareVersions(rel.version, installed.version) < 0) {
    throw new Error("This is an older version. Use Restore previous, or that version's installer.");
  }
  assertNotVectorizing(opts);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup-update-'));
  try {
  const zipPath = opts.zip || path.join(tmp, 'release.zip');
  if (!opts.zip) {
    writeStatus(status, { state: 'downloading', current: installed.version, latest: rel.version, targetId: rel.id });
    fs.writeFileSync(zipPath, await get(rel.url));
  }
  const digest = sha256File(zipPath);
  if (digest !== rel.sha256) throw new Error('Checksum mismatch (expected ' + rel.sha256.slice(0, 12) + '..., got ' + digest.slice(0, 12) + '...). The download was corrupted; nothing was changed.');

  const staging = path.join(tmp, 'staged');
  extract(zipPath, staging);
  const root = findStagedRoot(staging);
  if (!root) throw new Error('The archive does not contain CSXS/manifest.xml.');
  validateStaged(root, rel);
  const dependencyLock = verifiedDependencyLock(opts.install, root);
  const backup = path.join(opts.work, 'backups', installed.version + '-' + stamp());
  stopWarmAgent(opts);
  writeStatus(status, { state: 'installing', current: installed.version, latest: rel.version, backup, targetId: rel.id });
  runApplier(['-Mode', 'apply', '-Source', root, '-Dest', opts.install, '-Backup', backup, '-Status', status,
    '-Version', rel.version, '-Previous', installed.version, '-TargetId', rel.id, '-Commit', rel.commit || '',
    '-ExpectedCurrent', installed.version, '-ExpectedCommit', installed.commit, '-ExpectedDependencyLock', dependencyLock,
    ...leaseArgs(opts)]);
  } finally {
    const tempRoot = path.resolve(os.tmpdir()) + path.sep;
    if (path.resolve(tmp).startsWith(tempRoot)) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
  }
}

function restore(opts, status) {
  const selected = listBackups(opts.work).find(b => b.id === opts.backup && b.valid);
  if (!selected) throw new Error('Selected backup is invalid or missing.');
  const installed = installedIdentity(opts.install);
  const src = path.join(opts.work, 'backups', selected.id);
  assertNotVectorizing(opts);
  const dependencyLock = verifiedDependencyLock(opts.install, src);
  const backup = path.join(opts.work, 'backups', installed.version + '-before-restore-' + stamp());
  stopWarmAgent(opts);
  writeStatus(status, { state: 'installing', restoring: true, version: selected.version, targetId: selected.id });
  runApplier(['-Mode', 'restore', '-Source', src, '-Dest', opts.install, '-Backup', backup, '-Status', status,
    '-Version', selected.version, '-Previous', installed.version, '-TargetId', selected.id,
    '-Commit', selected.commit || '', '-ExpectedCurrent', installed.version, '-ExpectedCommit', installed.commit,
    '-ExpectedDependencyLock', dependencyLock, ...leaseArgs(opts)]);
}

async function main() {
  const args = parseArgs(process.argv);
  const action = String(args.action || '').toLowerCase();
  if (['check', 'apply', 'restore'].indexOf(action) < 0) throw new Error('Usage: node update.js --action check|apply|restore --work <dir> --install <dir> --status <file>');
  const work = args.work || '';
  const install = args.install || path.resolve(__dirname, '..');
  const status = args.status || (work ? path.join(work, 'agent-update.json') : '');
  if (!work || !status) throw new Error('Missing --work/--status.');
  const channel = String(args.channel || 'stable');
  if (!['stable', 'commits'].includes(channel)) throw new Error('Invalid update channel.');
  const opts = { action, work, install, status, repo: args.repo, channel, catalog: args.catalog, zip: args.zip,
    target: args.target, backup: args.backup };

  if (args['start-before'] && !(Date.now() <= Number(args['start-before']))) throw new Error('Update request expired before the worker started. Try again.');
  const lock = path.join(work, 'agent-update.lock');
  const acquired = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'update-request-lock.ps1'), '-Work', work, '-Status', status, '-OwnerPid', String(process.pid)],
  { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  if (acquired.error || acquired.status !== 0) {
    const error = new Error(String(acquired.stderr || acquired.error?.message || 'Could not reserve the update request.').trim());
    try { error.reported = path.resolve(JSON.parse(fs.readFileSync(lock, 'utf8')).status) === path.resolve(status); }
    catch (e) { }
    throw error;
  }
  opts.requestLock = lock;
  // The panel fails a request with no status after 20 s, and the catalog and busy checks can take longer.
  // 'installing' is what the panel already shows for apply/restore and keeps polling on.
  if (action !== 'check') writeStatus(status, { state: 'installing', restoring: action === 'restore' });
  try {
    if (action === 'check') return await check(opts, status);
    if (action === 'apply') return await apply(opts, status);
    return restore(opts, status);
  } finally {
    fs.unlinkSync(lock);
  }
}

if (require.main === module) {
  main().catch(e => {
    const msg = e && e.message ? e.message : String(e);
    let args = {};
    try { args = parseArgs(process.argv); } catch (x) { }
    const work = args.work || '';
    const status = args.status || (work ? path.join(work, 'agent-update.json') : '');
    if (status && !e.reported) writeStatus(status, { state: 'error', message: msg });
    try { console.error('update failed: ' + msg); } catch (x) { }
    process.exit(1);
  });
}

module.exports = { compareVersions, parseVersion, readManifestVersion, readBuildInfo, installedIdentity,
  catalogFromReleases, validateStaged, validateBackup, listBackups, check, apply, restore, REQUIRED_FILES, APPLIER };
