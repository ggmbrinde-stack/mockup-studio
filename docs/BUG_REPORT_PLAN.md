# Bug-report plan (not implemented)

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

Until those details exist, keep remote sending unimplemented and local-only. Do not guess an endpoint or include a secret in the bundle.
