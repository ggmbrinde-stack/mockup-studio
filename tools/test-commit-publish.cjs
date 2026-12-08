'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { build } = require('./make-release-zip.cjs');
const { validateTarget, decideExisting, publishTarget, validateProvenance } = require('./publish-commit-builds.cjs');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-commit-publish-'));
// The package embeds the live manifest, so a hardcoded version breaks on every release bump.
const version = fs.readFileSync(path.join(__dirname, '../CSXS/manifest.xml'), 'utf8').match(/ExtensionBundleVersion="([^"]+)"/)[1];
const sha = 'a'.repeat(40), date = '2026-11-30T12:00:00.000Z';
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
    body:'Mockup Studio commit build from experimental. ExtensionVersion: ' + version + '. BuildDate: ' + date + '.',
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

  const env = {
    GITHUB_REPOSITORY:'ggmbrinde-stack/mockup-studio', UPSTREAM_REPOSITORY:'ggmbrinde-stack/mockup-studio',
    UPSTREAM_BRANCH:'experimental', UPSTREAM_EVENT:'push', UPSTREAM_SHA:sha, UPSTREAM_RUN_ID:'12345',
  };
  const provenance = {
    schema:1, repository:env.GITHUB_REPOSITORY, branch:'experimental', event:'push',
    before:'b'.repeat(40), after:sha, runId:'12345',
  };
  assert.equal(validateProvenance(provenance, env), provenance);
  for (const changed of [
    { after:'c'.repeat(40) }, { before:'oops' }, { runId:'999' },
    { branch:'main' }, { repository:'other/repo' }, { event:'pull_request' },
  ]) assert.throws(() => validateProvenance({ ...provenance, ...changed }, env), /does not match/);
  console.log('ok artifact provenance binds exact head SHA, run, branch and repository');

  const buildYaml = fs.readFileSync(path.join(__dirname, '../.github/workflows/commit-build.yml'), 'utf8');
  const prYaml = fs.readFileSync(path.join(__dirname, '../.github/workflows/commit-build-pr.yml'), 'utf8');
  const publishYaml = fs.readFileSync(path.join(__dirname, '../.github/workflows/commit-build-publish.yml'), 'utf8');
  for (const [name, yaml] of [['push build',buildYaml],['PR validation',prYaml]]) {
    assert.match(yaml, /contents: read/, name + ' must be read only');
    assert.doesNotMatch(yaml, /contents: write|GH_TOKEN|GITHUB_TOKEN|github\.token|^  publish:/m,
      name + ' must not expose a release-write token to install, test or build scripts');
    assert.match(yaml, /persist-credentials: false/);
  }
  assert.match(buildYaml, /branches: \[experimental\]/);
  assert.match(buildYaml, /push\.json/);
  assert.match(prYaml, /pull_request:/);
  assert.match(prYaml, /branches: \[main, experimental\]/);
  assert.match(prYaml, /node tools\/test-commit-publish\.cjs/);
  assert.match(publishYaml, /workflow_run:/);
  assert.match(publishYaml, /vars\.COMMIT_BUILD_PUBLISH_ENABLED == 'true'/,
    'publisher must be disabled until manual protections are configured');
  assert.match(publishYaml, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(publishYaml, /github\.event\.workflow_run\.event == 'push'/);
  assert.match(publishYaml, /github\.event\.workflow_run\.head_branch == 'experimental'/);
  assert.match(publishYaml, /head_repository\.id == github\.event\.repository\.id/);
  assert.match(publishYaml, /github\.ref == 'refs\/heads\/main'/);
  assert.match(publishYaml, /ref: \$\{\{ github\.sha \}\}/, 'publisher must use the default branch commit');
  assert.doesNotMatch(publishYaml, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.match(publishYaml, /run-id: \$\{\{ github\.event\.workflow_run\.id \}\}/);
  assert.match(publishYaml, /contents: write/);
  assert.match(publishYaml, /environment: commit-build-publish/);
  assert.doesNotMatch(publishYaml, /npm (ci|install|run)|if: always\(\)/,
    'publisher must not run dependency, test or build scripts or cleanup after failure');
  assert.match(publishYaml, /node tools\/publish-commit-builds\.cjs/);
  assert.match(publishYaml, /Retain newest 20 commit builds/);
  console.log('ok untrusted build and PR scripts have read-only access; trusted workflow_run publishes only successful experimental pushes');
} finally {
  const target = path.resolve(base);
  if (target.startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(target, { recursive:true, force:true });
}
