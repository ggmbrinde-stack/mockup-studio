'use strict';
// Integrity manifest for local installer backups. No network, no CEP writes on verify.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.resolve(process.argv[3] || '');
const metadata = path.join(root, 'installer-backup.json');
const required = ['CSXS/manifest.xml', 'dist/index.html', 'host/core.jsx', 'host/place.jsx',
  'js/bridge/host.js', 'agent/run.js', 'agent/package.json', 'agent/node_modules/puppeteer-core/package.json'];
// Per-PC credentials (e.g. agent/notion-report.local.json) are not part of any build or backup.
const isLocal = rel => /\.local\.json$/i.test(rel);
function digest(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    for (;;) {
      const size = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!size) break;
      h.update(buffer.subarray(0, size));
    }
    return h.digest('hex');
  } finally { fs.closeSync(fd); }
}
function collect(dir, relative = '', out = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'installer-backup.json' && !relative) continue;
    const rel = relative ? relative + '/' + entry.name : entry.name;
    const absolute = path.join(dir, entry.name);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error('Backup contains a link: ' + rel);
    if (stat.isDirectory()) collect(absolute, rel, out);
    else if (stat.isFile()) { if (!isLocal(rel)) out[rel] = digest(absolute); }
    else throw new Error('Unsupported backup entry: ' + rel);
  }
  return out;
}
function runtimeFiles(dir) {
  const out = {};
  function visit(absolute, rel) {
    const st = fs.lstatSync(absolute);
    if (st.isSymbolicLink()) throw new Error('Runtime contains a link: ' + rel);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(absolute)) {
        if (['node_modules', 'agent-downloads', 'agent-debug', 'vectorizer-profile'].includes(name)) continue;
        visit(path.join(absolute, name), rel ? rel + '/' + name : name);
      }
    } else if (st.isFile() && !isLocal(rel)) out[rel] = digest(absolute);
  }
  for (const rel of ['CSXS','dist','css','host','js','modules','agent','index.html']) {
    if (fs.existsSync(path.join(dir, rel))) visit(path.join(dir, rel), rel);
  }
  return out;
}
function identity(files) {
  for (const rel of required) if (!files[rel]) throw new Error('Missing required backup file: ' + rel);
  const xml = fs.readFileSync(path.join(root, 'CSXS', 'manifest.xml'), 'utf8');
  const version = /ExtensionBundleVersion="([0-9]+(?:\.[0-9]+){0,3})"/.exec(xml)?.[1];
  if (!version) throw new Error('Invalid backup manifest version.');
  const html = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
  const assets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map(m => m[1]).filter(ref => !/^(?:https?:|data:|#)/i.test(ref))
    .map(ref => path.posix.normalize(path.posix.join('dist', ref)));
  for (const asset of assets) if (!files[asset]) throw new Error('Missing panel asset: ' + asset);
  const jsAsset = assets.find(p => /^dist\/assets\/.*\.js$/.test(p));
  const script = jsAsset ? fs.readFileSync(path.join(root, ...jsAsset.split('/')), 'utf8') : '';
  const build = /id:`versionText`[\s\S]{0,400}?`(20\d{11})`/.exec(script)?.[1]
    || (jsAsset ? files[jsAsset].slice(0, 12) : files['dist/index.html'].slice(0, 12));
  try { require(path.join(root, 'agent', 'node_modules', 'puppeteer-core')); }
  catch (e) { throw new Error('Puppeteer in backup cannot load: ' + e.message); }
  return { version, build };
}
try {
  const action = process.argv[2];
  if (!['create', 'verify', 'compare'].includes(action) || !process.argv[3]) throw new Error('Usage: node backup-manifest.cjs create|verify <folder> | compare <bundle> <installed>');
  if (action === 'compare') {
    if (!process.argv[4]) throw new Error('Missing installed folder for comparison.');
    const bundled = runtimeFiles(root);
    const installed = runtimeFiles(path.resolve(process.argv[4]));
    const differences = [...new Set([...Object.keys(bundled), ...Object.keys(installed)])].sort()
      .filter(rel => bundled[rel] !== installed[rel]);
    for (const rel of differences.slice(0, 30)) console.log('PROBLEM: Runtime file missing, added or corrupt: ' + rel);
    if (differences.length > 30) console.log('PROBLEM: ' + (differences.length - 30) + ' more runtime differences.');
    if (differences.length) process.exitCode = 1;
    else console.log('All bundled runtime files match.');
    return;
  }
  const files = collect(root);
  const id = identity(files);
  if (action === 'create') {
    if (fs.existsSync(metadata)) throw new Error('Backup metadata already exists.');
    const sourceTrust = ['bundled', 'matching', 'snapshot'].includes(process.argv[4]) ? process.argv[4] : 'snapshot';
    const data = { format: 1, ...id, created: new Date().toISOString(), sourceTrust, files };
    fs.writeFileSync(metadata, JSON.stringify(data, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ version: data.version, build: data.build, count: Object.keys(files).length }));
  } else {
    const data = JSON.parse(fs.readFileSync(metadata, 'utf8'));
    if (data.format !== 1 || data.version !== id.version || data.build !== id.build) throw new Error('Backup metadata or identity does not match.');
    const expected = data.files || {};
    const current = Object.keys(files).sort();
    // Older backups may list a local credential; it is no longer part of the comparison.
    if (JSON.stringify(current) !== JSON.stringify(Object.keys(expected).filter(rel => !isLocal(rel)).sort())) throw new Error('Backup file list changed.');
    for (const rel of current) if (files[rel] !== expected[rel]) throw new Error('Backup file is corrupt: ' + rel);
    console.log(JSON.stringify({ version: id.version, build: id.build, count: current.length }));
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
