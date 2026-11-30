'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { build } = require('./make-release-zip.cjs');
const { validateTarget, decideExisting, publishTarget } = require('./publish-commit-builds.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-commit-publish-'));
const sha = 'a'.repeat(40), version = '3.0.7', date = '2026-11-30T12:00:00.000Z';
const asset = 'mockup-studio-build-' + sha + '.zip';
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
try {
  const file = path.join(base, asset);
  build(file, { commit:sha, date });
  const first = hash(file);
  build(file, { commit:sha, date });
  assert.equal(hash(file), first, 'repeat package for one commit is byte-identical');
  const target = validateTarget({ sha, version, date, asset, sha256:first }, base);
  assert.throws(() => validateTarget({ sha, version, date, asset, sha256:'0'.repeat(64) }, base), /digest mismatch/);
  console.log('ok deterministic exact-SHA package and artifact digest validation');

  let current = null, created = 0, uploaded = 0;
  const release = () => ({
    tag_name:target.tag, prerelease:true, draft:false, target_commitish:sha,
    body:'Mockup Studio commit build from develop. ExtensionVersion: ' + version + '. BuildDate: ' + date + '.',
    assets:[],
  });
  const api = {
    get: () => current,
    create: () => { created++; current = release(); current.assets.push({ name:asset, state:'uploaded', digest:'sha256:' + first }); },
    upload: () => { uploaded++; current.assets.push({ name:asset, state:'uploaded', digest:'sha256:' + first }); },
  };
  assert.equal(publishTarget(target, api), 'create');
  assert.equal(publishTarget(target, api), 'skip');
  assert.equal(created, 1); assert.equal(uploaded, 0);
  console.log('ok first publish followed by successful no-write rerun');

  current = release();
  assert.equal(publishTarget(target, api), 'upload');
  assert.equal(uploaded, 1);
  assert.equal(publishTarget(target, api), 'skip');
  console.log('ok incomplete matching release resumes a missing asset');

  for (const changed of [
    { assets:[{ name:asset, state:'uploaded', digest:'sha256:' + 'f'.repeat(64) }] },
    { assets:[{ name:asset, state:'starter', digest:null }] },
    { target_commitish:'b'.repeat(40) },
    { body:'conflicting version' },
  ]) {
    current = { ...release(), ...changed };
    const before = [created, uploaded];
    assert.throws(() => publishTarget(target, api), /conflict|incomplete/i);
    assert.deepEqual([created, uploaded], before, 'conflict must not mutate a valid release');
  }
  console.log('ok conflicting digest, incomplete asset, wrong SHA and metadata fail without deleting assets');

  const yaml = fs.readFileSync(path.join(__dirname, '../.github/workflows/commit-build.yml'), 'utf8');
  const [buildJob, publishJob] = yaml.split(/^  publish:\s*$/m);
  assert(buildJob && publishJob);
  assert(!buildJob.includes('GH_TOKEN') && !buildJob.includes('contents: write'), 'build/test cannot receive release token');
  assert(publishJob.includes('needs: build') && publishJob.includes('contents: write'));
  assert(!publishJob.includes('if: always()'), 'failed build cannot trigger cleanup');
  assert.match(yaml, /branches: \[develop\]/);
  console.log('ok workflow separates read-only build from conditional release-write publish and cleanup');
} finally {
  const target = path.resolve(base);
  if (target.startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(target, { recursive:true, force:true });
}
