# Updating Mockup Studio

The Updates panel defaults to **Stable releases**. It checks GitHub when opened, but downloads and installs only after you choose a target and confirm the action. The installed extension version comes from the live `CSXS/manifest.xml`; the build date and commit identity are shown separately. An older installation without `build-info.json` displays **Commit: unknown**.

## Select and install

1. Choose **Stable releases** or **Commit builds** and press **Check for updates**. Stable checks recommend only a newer version. Use the version selector to choose an older release or to switch from a commit build to a stable release at the same version. The panel shows the extension version, short commit SHA (for commit builds), and build date.
2. Press **Update now**, then **Confirm update?** within eight seconds. This can also install an older published target. Commit builds are compared by full SHA, not by extension version.
3. Wait for the completed status, then restart Illustrator so the new host scripts and panel load. A saved status from a previous session does not count as a fresh check.

For Restore, select a validated restore point and confirm twice. Unusable backups are labeled and disabled; an older valid backup remains available when a newer one is corrupt. Restart Illustrator after Restore. If rollback fails, the status reports the failure and the verified backup's location for manual recovery.

User settings, SVG history and downloads in `Documents\VectorizerBridge`, browser profiles, and agent `node_modules` follow the existing retention policy.

## Commit builds

Once explicitly enabled, the read-only workflow `.github/workflows/commit-build.yml` packages one prerelease asset for **each pushed commit on `develop`**. Local-only commits cannot appear in the updater. It runs updater, panel and vectorization checks, builds the React panel, and packages runtime files as `mockup-studio-build-<full SHA>.zip`. Its `build-info.json` records the full commit SHA and UTC commit timestamp as a reproducible build date, separately from the numeric CEP extension version. The ZIP and panel build use that same timestamp so a rerun of the same commit can be compared by SHA-256. Failed checks prevent publication and cleanup.

The workflow retains the **newest 20** commit-build prereleases and deletes older commit-build releases and their tags. It leaves stable releases alone. A build is selectable only while its release asset remains available. To return to stable, choose **Stable releases**, select a release and confirm its install; a same-version stable release can replace a commit build.

The release-write token is available only to `.github/workflows/commit-build-publish.yml`, which must run from protected default-branch `main` after a successful `develop` build. Its trusted publisher checks upstream run identity, commit list, package and digest again. A rerun skips an existing matching asset, uploads a missing asset to a matching incomplete release, and refuses conflicting metadata or digests without deleting a valid build. The publisher remains disabled until `COMMIT_BUILD_PUBLISH_ENABLED=true` is deliberately configured. The exact `main`/`develop` protection, `commit-build-publish` environment approval (**allow `main`, not `develop`**), independent reviewer and activation steps are in [docs/PUBLISHING_SECURITY.md](docs/PUBLISHING_SECURITY.md). The workflow cannot establish those settings by itself. It is currently source code only: no local build or commit is an updater release until pushed and published by Actions.

## Validation and recovery

The updater retrieves the selected release identifier again on apply, requires an HTTPS URL on its host allowlist, limits redirects and downloads to four redirects and 80 MB, and compares the archive SHA-256 to the published asset digest. Before touching the install it validates the staged manifest, panel assets, host and agent files required by the target, dependency manifests, and commit/date metadata. An older archive can omit features it predates. A package that predates the React panel or lacks a dependency lockfile needs its own installer. GitHub source ZIPs are rejected.

Apply and Restore retain the installed agent dependencies only when their installed versions and lock metadata match the target. Use the target version's installer if the updater reports a dependency mismatch. The updater does not download dependencies during Apply or Restore.

Only one update request can run at a time. If progress times out, the worker may still be active. A retry can recover an interrupted request after its worker exits and the installer lock is free. An invalid request record still needs manual recovery after confirming the updater and installer have exited.

The PowerShell helper shares an exclusive lock with the installer. It copies the current install into a temporary backup, compares file hashes, writes and validates the backup integrity manifest, and only then changes the live install. Under that lock it removes only this attempt's safe `.partial` backup after an interrupted copy, so the same update can be retried; a linked or otherwise unsafe partial is left for manual review. An incomplete backup is never used for rollback. An apply or Restore failure attempts to restore the verified backup and reports `rolledBack: true` only after hash verification succeeds. A failed Restore first saves a verified copy of the current install so it can return to that state. If recovery fails, the backup path stays in the error status.

Backups are in `Documents\VectorizerBridge\backups`. Do not remove a backup referenced by an error until recovery is complete. No update is applied automatically at panel startup.

## Stable release maintenance

For a stable release, keep the tag and `CSXS/manifest.xml` at a plain numeric `x.y.z`, build `modern-ui/dist`, then package runtime files using `node tools/make-release-zip.cjs <out.zip>` and attach the ZIP to a published GitHub release. The asset must expose a SHA-256 digest. Update `CHANGELOG.md` and `README.md` when cutting a release. Test check, apply, Illustrator restart, vectorization, and Restore on a clean installation before distributing it.

The updater needs Node.js and outbound HTTPS to GitHub. It cannot prove CEP behavior without a real Illustrator session.
