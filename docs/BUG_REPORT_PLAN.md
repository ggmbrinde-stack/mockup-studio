# Bug reports (local feature implemented; remote sending disabled)

> **Decision 2026-12-07/08 (user):** reports go automatically to the Notion database "Mockup Studio · Bug reports"
> (Global System/Backend › Projects) through an insert-only Notion integration. The repo is public, so the key ships
> only encrypted: `agent/notion-report.enc.json` (AES-256-GCM, scrypt, committed). A 6-word team password unlocks it
> into `agent/notion-report.local.json` (gitignored; never in Git, the CMD, the update ZIP or a backup; updates,
> repair and restore keep it). Everything runs from the CMD menu, **Error reports**: Status, Unlock (team password),
> Admin: Set up team key (asks REPLACE if one exists; exports a copy to the repo's `agent/`), Forget key on this PC.
> The logic lives in `agent/bug-reports.js` (`--status`, `--unlock`, `--forget`, `--setup [--export <dir>]`); the
> panel can also unlock in Settings › Bug reports. A new setup means a new team password and a CMD rebuild.
> This replaces the endpoint/auth requirements below; redaction, the notice, rate limits and background-only
> sending still apply.

The React panel now shows **Bug reports** with an EN/PT notice, local list, details, delete control and saved preference. Host `reports.jsx` creates redacted reports after terminal vectorization or daemon failures and after cancellation, under `Documents\VectorizerBridge\bug-reports`. It writes a temporary file and renames it, retaining at most 20 reports or 30 days. The panel never reads artwork to prepare reports. The sender interface in `agent/bug-reports.js` is **not invoked by the installed runtime**, and the current preference cannot authorize a destination that has not been specified.

The disposable checker `node tools/test-bug-reports.cjs` runs the actual host report functions against a fake Illustrator/File API and exercises the Node sender against local mock responses. It tests consent, revoked/older reports, redaction, atomic writes, retention, cancellation codes, receipts, retries, endpoint allowlisting and size limits. `tools/test-vectorization.cjs` also asserts failure stage/code events without changing placement semantics. Neither checker is a real Illustrator or TLS endpoint test.

Before enabling remote delivery, provide the company-owned HTTPS URL, host allowlist, server idempotency contract (`Idempotency-Key` equals `reportId`), auth decision, approved EN/PT destination-specific notice, retention/deletion policy, and a separate approved test endpoint/account. After those are reviewed, implement endpoint-specific consent (`destination` and `noticeVersion: 1`), background scheduling after failure (never at startup), bounded retry delays and an end-to-end TLS/certificate test. Existing saved local-only preferences (`noticeVersion: 0`, empty destination) must require renewed consent. No endpoint or authentication method was invented in this checkout.

## Local report

On a terminal vectorization or daemon failure, write one JSON report atomically under `Documents\VectorizerBridge\bug-reports\`. This does not require network access or opt-in. Limit the folder to 20 reports or 30 days and provide a way to inspect/delete reports before any upload. A cancelled job records only the cancellation and daemon stop outcome. Never attach files.

Construct the report from an allowlist: schema version, random report ID, UTC time, extension version, optional commit SHA, Illustrator/Windows version, feature and stage, short error *code*, warm Chrome flag, worker count, daemon stop state, and elapsed time. No raw status JSON, free-text exception or stack, debug screenshot, path, filename, document name, artwork, exported PNG, SVG, browser profile, cookie, prompt, URL query, credential or user identifier. Tests must feed adversarial paths, cookies and tokens through the report source and assert they never reach the saved JSON. Do not rely on replacing sensitive strings in an unrestricted log.

## Sending after consent

Show the exact categories and destination in an EN/PT consent control. Save an explicit opt-in in local settings; allow the user to revoke it. Only reports created after opt-in may auto-send. A failed upload leaves the redacted local report for bounded retries; never send during Illustrator startup or block vectorization. Store a delivery receipt or state separately from report content to avoid duplicate uploads. No artwork or browser files are ever read by the sender.

The sender must have a **company-controlled HTTPS intake endpoint**. Use system TLS validation, a configured hostname allowlist, small request/response limits, timeout and bounded retries. No email SMTP credentials, long-lived API key or token in the extension, installer, repository or reports.

## Configuration needed before remote sending

1. The company endpoint URL and owning team, for example `https://reports.example-company.tld/v1/mockup-studio`, with a documented JSON schema and response/receipt contract. The example is not an actual endpoint.
2. The company's authentication choice. Prefer company SSO/OIDC with an approved public client ID, issuer and scope, with short-lived user tokens held in OS-protected storage. If the company instead permits unauthenticated intake, it must own rate limits and abuse controls; this requires a deliberate decision.
3. Server retention period, access permissions and deletion procedure for employee-submitted diagnostics, plus a notice/consent wording approved for the team.
4. A test endpoint and test account so opt-in, revoke, offline retry, duplicate handling and rejection can be verified without sending production reports.

Until those details exist, keep remote delivery disabled and local-only. Do not guess an endpoint or include a secret in the bundle.
