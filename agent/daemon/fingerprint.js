/* Code fingerprint of the files a Warm Chrome daemon runs. The daemon records it at
   startup; daemon/ctl.js and run.js compare it with the files on disk, so a daemon left
   running across an update is restarted instead of serving runs with old code. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AGENT_DIR = path.join(__dirname, '..');
const FILES = ['daemon/server.js', 'vectorizer/job.js', 'core/lib.js', 'signin-check.js', 'vectorizer/export-options.js', 'package-lock.json'];

function codeFingerprint(dir = AGENT_DIR) {
  const hash = crypto.createHash('sha256');
  for (const f of FILES) {
    hash.update(f + '\0');
    try { hash.update(fs.readFileSync(path.join(dir, f))); } catch (e) { hash.update('missing'); }
    hash.update('\0');
  }
  return hash.digest('hex');
}

// A daemon from an older release reports no fingerprint: treat it as stale too.
function isStale(health, dir) {
  return !health || !!health.stale || !health.fingerprint || health.fingerprint !== codeFingerprint(dir);
}

module.exports = { codeFingerprint, isStale, FILES };
