#!/usr/bin/env node
'use strict';
// This script must be checked out from protected main by commit-build-publish.yml.
// Never run a copy from the untrusted experimental artifact with release-write credentials.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

function command(exe, args, allow404 = false) {
  const r = spawnSync(exe, args, { encoding:'utf8', windowsHide:true, maxBuffer:8 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status === 0) return r.stdout;
  if (allow404 && /HTTP 404\b/.test(r.stderr || '')) return null;
  throw new Error(exe + ' ' + args.slice(0, 2).join(' ') + ' failed: ' + String(r.stderr || r.stdout).slice(0, 500));
}
const digestFile = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function validateTarget(item, directory) {
  if (!item || !/^[0-9a-f]{40}$/.test(item.sha || '') || !/^\d+\.\d+\.\d+$/.test(item.version || '') ||
      !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(item.date || '') ||
      !/^[0-9a-f]{64}$/.test(item.sha256 || '')) throw new Error('Invalid commit-build manifest entry.');
  const asset = 'mockup-studio-build-' + item.sha + '.zip';
  if (item.asset !== asset) throw new Error('Unexpected commit-build asset name.');
  const file = path.join(directory, asset);
  if (!fs.statSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw new Error('Build artifact must be a plain file.');
  if (digestFile(file) !== item.sha256) throw new Error('Downloaded Actions artifact digest mismatch: ' + item.sha);
  const info = JSON.parse(command('tar', ['-xOf', file, 'build-info.json']));
  if (info.commit !== item.sha || info.date !== item.date || info.format !== 1) throw new Error('Package commit metadata mismatch: ' + item.sha);
  const xml = command('tar', ['-xOf', file, 'CSXS/manifest.xml']);
  if (!xml.includes('ExtensionBundleVersion="' + item.version + '"')) throw new Error('Package manifest version mismatch: ' + item.sha);
  return { ...item, asset, file, tag:'build-' + item.sha };
}
function decideExisting(existing, target) {
  if (!existing) return 'create';
  if (existing.tag_name !== target.tag || existing.prerelease !== true || existing.draft === true ||
      existing.target_commitish !== target.sha) throw new Error('Existing release identity conflicts with ' + target.tag);
  const body = String(existing.body || '');
  if (!body.includes('ExtensionVersion: ' + target.version + '.') || !body.includes('BuildDate: ' + target.date + '.'))
    throw new Error('Existing release metadata conflicts with ' + target.tag);
  const assets = (existing.assets || []).filter(a => a.name === target.asset);
  if (assets.length > 1) throw new Error('Duplicate asset names on ' + target.tag);
  if (!assets.length) return 'upload';
  if (assets[0].state !== 'uploaded' || assets[0].digest !== 'sha256:' + target.sha256)
    throw new Error('Existing asset is incomplete or has a conflicting digest on ' + target.tag);
  return 'skip';
}
function publishTarget(target, api) {
  const decision = decideExisting(api.get(target.tag), target);
  if (decision === 'create') api.create(target);
  else if (decision === 'upload') api.upload(target);
  else return 'skip';
  // A create/upload is not complete until the published digest matches our package.
  if (decideExisting(api.get(target.tag), target) !== 'skip') throw new Error('Release asset is not ready: ' + target.tag);
  return decision;
}
function apiFor(repo) {
  return {
    get(tag) {
      const body = command('gh', ['api', 'repos/' + repo + '/releases/tags/' + tag], true);
      return body === null ? null : JSON.parse(body);
    },
    create(t) {
      command('gh', ['release','create',t.tag,t.file,'--prerelease','--target',t.sha,
        '--title','Commit ' + t.sha,
        '--notes','Mockup Studio commit build from experimental. ExtensionVersion: ' + t.version + '. BuildDate: ' + t.date + '.']);
    },
    upload(t) { command('gh', ['release','upload',t.tag,t.file]); },
  };
}
function pushedCommits(before, after) {
  if (!/^[0-9a-f]{40}$/.test(after) || !/^[0-9a-f]{40}$/.test(before)) throw new Error('Invalid push range.');
  const range = before === '0'.repeat(40) ? [after,'--not','origin/main'] : [before + '..' + after];
  return command('git', ['rev-list','--reverse',...range]).trim().split(/\s+/).filter(Boolean);
}
function validateProvenance(p, env) {
  if (!p || p.schema !== 1 || p.repository !== env.GITHUB_REPOSITORY ||
      p.repository !== env.UPSTREAM_REPOSITORY || p.branch !== 'experimental' ||
      p.branch !== env.UPSTREAM_BRANCH || p.event !== 'push' ||
      p.event !== env.UPSTREAM_EVENT || p.after !== env.UPSTREAM_SHA ||
      String(p.runId) !== env.UPSTREAM_RUN_ID ||
      !/^[0-9a-f]{40}$/.test(p.after || '') ||
      !/^[0-9a-f]{40}$/.test(p.before || '') ||
      !/^[1-9][0-9]*$/.test(String(p.runId || '')))
    throw new Error('Artifact does not match the successful experimental push run.');
  return p;
}
function main() {
  if (process.env.GITHUB_REF !== 'refs/heads/main' || process.env.GITHUB_EVENT_NAME !== 'workflow_run')
    throw new Error('Publishing must run from the trusted default-branch workflow.');
  const repo = process.env.GITHUB_REPOSITORY || '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Invalid repository identity.');
  const directory = path.resolve(process.argv[2] || '');
  const provenance = validateProvenance(
    JSON.parse(fs.readFileSync(path.join(directory, 'push.json'), 'utf8')), process.env);
  const list = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  if (provenance.before !== '0'.repeat(40))
    command('git', ['merge-base','--is-ancestor',provenance.before,provenance.after]);
  command('git', ['merge-base','--is-ancestor',provenance.after,'origin/experimental']);
  const commits = pushedCommits(provenance.before, provenance.after);
  if (!Array.isArray(list) || list.length !== commits.length ||
      list.some((entry, i) => entry.sha !== commits[i])) throw new Error('Artifact commits do not match the experimental push.');
  const targets = list.map(item => validateTarget(item, directory));
  for (const t of targets) {
    command('git', ['merge-base','--is-ancestor',t.sha,'origin/experimental']);
    console.log(t.sha + ': ' + publishTarget(t, apiFor(repo)));
  }
}
if (require.main === module) {
  try { main(); } catch (e) { console.error(e.message || e); process.exitCode = 1; }
}
module.exports = { validateTarget, decideExisting, publishTarget, pushedCommits, validateProvenance };
