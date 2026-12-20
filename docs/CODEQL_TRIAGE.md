# Code scanning triage after release 3.0.0

Done on 20 December 2026, on the open alerts of `main`, `develop` and pull request #146. Line numbers are those of each alert's last analysis.

**Result:** 35 CodeQL alerts: **1 real (#75, fixed)**, 34 false alarms. 10 OpenSSF Scorecard alerts are about the repository's practices, not flaws in the code.

No alert has been dismissed on GitHub. That is the owner's decision; this table gives the reason to write for each.

CodeQL runs on `main` (pushes and pull requests to it) and weekly, so #75 closes only after this fix reaches `main`, and the alert list shown for `develop` is from an old commit.

## CodeQL alerts

| # | Rule | Where | Verdict | Reason |
|---|---|---|---|---|
| 1 | `py/incomplete-url-substring-sanitization` | `tests/test_domains.py:92` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 2 | `py/incomplete-url-substring-sanitization` | `tests/test_domains.py:97` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 3 | `py/incomplete-url-substring-sanitization` | `tests/test_template_backend.py:30` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 4 | `py/incomplete-url-substring-sanitization` | `tests/test_template_ops.py:33` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 5 | `py/http-response-splitting` | `tests/dev_server.py:240` | False alarm | Local demo server bound to 127.0.0.1, never deployed. The content type comes from constants and `mimetypes`, not from the request. |
| 6 | `js/incomplete-sanitization` | `tests/test_mcp_package.mjs:204` | False alarm | Test code building a regex from a version number; it holds no backslashes. |
| 31 | `py/weak-cryptographic-algorithm` | `lambda/vendor/pypdf/_crypt_providers/_pycryptodome.py:98` | False alarm | Vendored pypdf 6.21.4, unchanged (hash manifest test). The PDF specification itself requires these algorithms to open encrypted PDFs; the platform only reads PDFs, it never encrypts or stores a password with them. |
| 32 | `py/weak-cryptographic-algorithm` | `lambda/vendor/pypdf/_crypt_providers/_pycryptodome.py:102` | False alarm | Vendored pypdf 6.21.4, unchanged (hash manifest test). The PDF specification itself requires these algorithms to open encrypted PDFs; the platform only reads PDFs, it never encrypts or stores a password with them. |
| 33 | `py/weak-sensitive-data-hashing` | `lambda/vendor/pypdf/_encryption.py:214` | False alarm | Vendored pypdf 6.21.4, unchanged (hash manifest test). The PDF specification itself requires these algorithms to open encrypted PDFs; the platform only reads PDFs, it never encrypts or stores a password with them. |
| 34 | `py/weak-sensitive-data-hashing` | `lambda/vendor/pypdf/_encryption.py:215` | False alarm | Vendored pypdf 6.21.4, unchanged (hash manifest test). The PDF specification itself requires these algorithms to open encrypted PDFs; the platform only reads PDFs, it never encrypts or stores a password with them. |
| 35 | `py/weak-sensitive-data-hashing` | `lambda/vendor/pypdf/_encryption.py:270` | False alarm | Vendored pypdf 6.21.4, unchanged (hash manifest test). The PDF specification itself requires these algorithms to open encrypted PDFs; the platform only reads PDFs, it never encrypts or stores a password with them. |
| 36 | `py/weak-sensitive-data-hashing` | `lambda/vendor/pypdf/_encryption.py:595` | False alarm | Vendored pypdf 6.21.4, unchanged (hash manifest test). The PDF specification itself requires these algorithms to open encrypted PDFs; the platform only reads PDFs, it never encrypts or stores a password with them. |
| 37 | `py/weak-sensitive-data-hashing` | `lambda/vendor/pypdf/_encryption.py:1043` | False alarm | Vendored pypdf 6.21.4, unchanged (hash manifest test). The PDF specification itself requires these algorithms to open encrypted PDFs; the platform only reads PDFs, it never encrypts or stores a password with them. |
| 42 | `py/incomplete-url-substring-sanitization` | `tests/test_google_sheets_auth.py:42` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 43 | `py/incomplete-url-substring-sanitization` | `tests/test_connector.py:181` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 45 | `py/incomplete-url-substring-sanitization` | `tests/test_template_backend.py:51` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 53 | `js/incomplete-url-substring-sanitization` | `starter/template/frontend/src/platform/AppShell.tsx:17` | False alarm | `includes('example.edu')` only detects the unconfigured placeholder, to hide the Report link. The address comes from the app's own build settings. |
| 54 | `py/clear-text-logging-sensitive-data` | `lambda/site_reports.py:65` | False alarm | The line logs a random report id and a reason that must be one of a fixed list (`REASONS`). CodeQL's flow reaches it from unrelated secrets through shared request dictionaries. |
| 59 | `js/incomplete-url-substring-sanitization` | `tests/test_check_baseline.mjs:166` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 60 | `js/bad-tag-filter` | `student/portal-deploy.mjs:448` | False alarm | `policyBlockers` only decides whether the content security policy can be added; its output never reaches a page. A missed `</script >` means the browser blocks that script (fails closed), not that it runs. |
| 61 | `js/incomplete-sanitization` | `tests/test_check_baseline.mjs:169` | False alarm | Test code; the fixture has one `{` that is meant to be replaced. |
| 62 | `js/incomplete-multi-character-sanitization` | `student/portal-deploy.mjs:447` | False alarm | Comments are removed only before looking for blockers; the stripped text is never written to a page. |
| 63 | `py/weak-sensitive-data-hashing` | `lambda/access.py:865` | False alarm | Hashes identifiers, invite addresses and tokens derived with HMAC from the platform secret. No user-chosen password goes through it. |
| 64 | `py/weak-sensitive-data-hashing` | `lambda/jwtcheck.py:58` | False alarm | RS256 signature verification: SHA-256 is what the JWT standard requires. Not password storage. |
| 65 | `py/weak-sensitive-data-hashing` | `lambda/leads.py:290` | False alarm | A 16-character key used to spot duplicate enquiries. The enquiry it stands for holds the same phone and e-mail, so the hash protects nothing extra. |
| 66 | `py/weak-sensitive-data-hashing` | `lambda/portal.py:419` | False alarm | Hashes random access tokens (128 bits or more), which cannot be guessed. Passwords use scrypt (`portal.scrypt_hash`). |
| 67 | `py/weak-sensitive-data-hashing` | `lambda/staff.py:72` | False alarm | A short pseudonym for an e-mail address in logs, not a password. Someone with log access could test a guessed address; that is accepted by design. |
| 68 | `py/weak-sensitive-data-hashing` | `tests/test_playground.py:235` | False alarm | A fake GitHub in a test computing a blob id from file content. |
| 69 | `py/incomplete-url-substring-sanitization` | `tests/test_connector_site.py:118` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 70 | `py/incomplete-url-substring-sanitization` | `tests/test_connector_site.py:168` | False alarm | A test assertion that a fixed text is present. No URL is trusted or allowed because of this check. |
| 71 | `py/clear-text-logging-sensitive-data` | `lambda/ai_health.py:67` | False alarm | The line logs the route name `provider:model` and two counts. No API key is part of the route name. Same over-tainting as #54. |
| 72 | `js/xss-through-dom` | `portal/src/components/shell/FeedbackDialog.tsx:122` | False alarm | `preview` is a `blob:` address made by `URL.createObjectURL` and used only as an image source; no text is parsed as HTML. |
| 73 | `js/xss-through-dom` | `portal/src/pages/student/publish/StartHere.tsx:101` | False alarm | The link is built from `parseRepo`, which accepts only `github.com/<owner>/<repo>` with a strict character set and always starts it with `https://github.com/`. |
| 74 | `js/xss-through-dom` | `portal/src/pages/student/publish/StartHere.tsx:102` | False alarm | Same as #73. |
| 75 | `js/incomplete-sanitization` | `tools/night.mjs:292` | **Real, fixed** | The escaping was also wrong for `cmd.exe`: on Windows a PR title (model text) or a Plan cell (sheet text) containing `"` and `&` could run another command. `git` and `gh` now start without a shell; the `cmd.exe` quoting refuses quotes, `%` and line breaks. Test in `tests/test_night.mjs`. |

## Scorecard alerts

| # | Rule | Where | Verdict | Reason |
|---|---|---|---|---|
| 7 | `BranchProtectionID` | repository | Outdated | Scorecard reading from 14 December. `main` and `develop` now have active rulesets (checked 20 December). |
| 24 | `PinnedDependenciesID` | `.github/workflows/ci.yml:33` | Valid advice, not fixed | CI installs tools with `pip` without hashes. Fixing needs a hash-locked requirements file; a separate decision. |
| 25 | `PinnedDependenciesID` | `.github/workflows/release.yml:38` | Valid advice, not fixed | CI installs tools with `pip` without hashes. Fixing needs a hash-locked requirements file; a separate decision. |
| 27 | `FuzzingID` | repository | Informational | No fuzzing is set up. |
| 28 | `MaintainedID` | repository | Informational | The repository is younger than 90 days. |
| 29 | `CodeReviewID` | repository | Informational | Some earlier changes were merged without an approving review. |
| 30 | `CIIBestPracticesID` | repository | Informational | No OpenSSF badge. |
| 38 | `PinnedDependenciesID` | `.github/workflows/ci.yml:27` | Valid advice, not fixed | CI installs tools with `pip` without hashes. Fixing needs a hash-locked requirements file; a separate decision. |
| 44 | `CITestsID` | repository | Informational | Score 9 of 10: one merged PR without a CI run. |
| 49 | `SASTID` | repository | Informational | Score 9 of 10: two commits without a code scan. |
