# Teacher sign-in gap: status, decisions and build order

> **Checked 25 Dec 2026 (weekly docs run):** built in #115 (origin secret, account slowdown, encrypted login), released in 3.0.0 and live on prod since 20 Dec. `node admin.mjs teacher-migrate` was not run on prod as of 20 Dec. The text below says "nothing has landed": that was true on 17 Dec only.

Exported from the plan doc on 17 Dec 2026 for night runs.

A plan for Claude Code. No code, branch or PR has been made for it. Checked against `develop` at commit 9e9823a (the PR 106 merge, 17 Dec).

## 1. Where the gap stands today

**Still open. Nothing has landed.** None of the last 50 pull requests touches the teacher login, the origin secret or the teacher record, so released 2.22.0 has the same code (inferred from the PR list; main itself was not read).

What the code does now:

- **Lockout counts per address only.** `teacher_login` in `lambda/portal.py` keys failures on `fail#<visitor address>`. After 5 wrong tries from one address, that address waits 15 minutes (`sessions.maxFailedLogins`, `sessions.lockoutMinutes`). Nothing counts failures against the teacher account itself.
- **The visitor address can be faked by anyone who knows the stack id.** `client_ip()` trusts the `x-viewer-ip` header whenever the request also carries `x-origin-secret`. That secret is the last part of the CloudFormation stack id (`!Select [2, !Split ['/', !Ref 'AWS::StackId']]`). With it, a caller can send a new made-up address on every try, so the lockout never fires.
- **The portal API can be called directly, past CloudFront.** The portal’s HTTP API keeps its public execute-api address and does not demand the origin secret. Without the secret the lockout falls back to the real network address, which still gives someone with many addresses (an IPv6 range or a proxy pool) 5 tries per address every 15 minutes. The API’s own throttle (20 requests a second) is the only overall limit, which allows well over a million guesses a day.
- **Failed logins leave no trace.** They are neither logged nor alerted, so an attack would go unnoticed.
- **The teacher record is plain text.** `TeacherAccount` is a plain SSM String holding the username, password hash and the session signing secret. Anyone with SSM read access can mint teacher sessions without the password.
- **The same secret guards other doors.** The student backend gateway, custom domains (`installer/tenant.mjs`, `custom-domain/apply-tenant-api-route.py`), the Claude connector’s token sign-in, the Google sign-in rate limit, feedback and site reports all rely on it or on `client_ip()`.

What holds up well: passwords are at least 10 characters and hashed with scrypt, comparisons are constant time, and CloudFront always overwrites a visitor-sent `x-viewer-ip`.

The 14 Dec readiness review asked 14 questions about this and never got answers. The one change since then was to upgrade the current stack in place (question 8 became B). This doc replaces those questions.

## 2. Decisions

All 13 decisions were agreed on 17 Dec, with the proposed answer on each. Architecture-changing decisions come first.

| # | Decision point | Options | Proposed answer | User’s answer | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | What the lockout counts | A: per-account slowdown plus the per-address lock. B: hard account lock after 10 failures. C: per-address only, with a trusted address. | **A.** An attacker can’t get past it by changing address, and can’t lock you out for long. B lets anyone keep you locked out. | A (17 Dec) | Agreed |
| 2 | Where the trusted visitor address comes from | A: a new random origin secret made by the installer, passed as a hidden (NoEcho) stack parameter and kept in the install state; `x-viewer-ip` trusted only with it. B: CloudFormation makes it in Secrets Manager and functions read it there (about $0.40 a month). C: keep the stack-id secret. | **A.** Same pattern as the GitHub and Google settings, no running cost. | A (17 Dec) | Agreed |
| 3 | Calls that skip CloudFront | A: teacher routes (`/api/teacher/*`) refuse a request without the origin secret; other routes unchanged. B: every portal API route refuses it. C: leave it open. | **A.** Closes the direct path for the teacher login. B would break the older `student/deploy.mjs`, which calls the API address directly. | A (17 Dec) | Agreed |
| 4 | Where the teacher record lives | A: encrypted SSM SecureString written by `admin.mjs teacher-setup`; CloudFormation stops managing it. B: Secrets Manager secret made by CloudFormation. C: keep it plain, move only the signing secret. | **A.** Matches the GitHub and Google settings. | A (17 Dec) | Agreed |
| 5 | Which stacks | A: upgrade the current stack in place and work on fresh installs. B: fresh installs only. | **A.** Your 14 Dec choice. Needs the rollover steps in section 3. | A (17 Dec) | Agreed |
| 6 | Other users of the visitor address | A: connector token sign-in, Google sign-in limit, feedback, site reports and the gateway all use one shared trusted helper. B: teacher login only. | **A.** Each of them can be fooled the same way today. | A (17 Dec) | Agreed |
| 7 | Lockout numbers | A: after 5 account failures wait 1 minute, doubling to at most 15; per-address stays 5 tries per 15 minutes; all in platform settings. B: 10 failures then 15 minutes. C: keep today’s numbers. | **A.** | A (17 Dec) | Agreed |
| 8 | How a lock ends | A: a correct login clears both counters, and `admin.mjs teacher-setup` clears them too, so you can never be stuck. B: waiting only. | **A.** | A (17 Dec) | Agreed |
| 9 | Alerts | A: a log line for every failed or slowed login (address hashed, never the password), and one e-mail through the existing alerts topic when the account slowdown starts, at most one an hour. B: log only. C: e-mail on every failure. | **A.** | A (17 Dec) | Agreed |
| 10 | Teacher sessions when the signing secret moves | A: you sign in again once. B: keep old sessions working. | **A.** Simpler and safer. | A (17 Dec) | Agreed |
| 11 | If the encrypted record can’t be read | A: login refused with a message naming the command to run. B: fall back to the plain record. | **A.** A fallback would keep the old weakness. | A (17 Dec) | Agreed |
| 12 | Moving to another AWS account | A: transfer and export carry the encrypted record and the new origin secret, and the transfer test proves it. B: set them again after a move. | **A.** | A (17 Dec) | Agreed |
| 13 | What else goes in this build | A: sign-in only (items 1 to 12); the second factor, log retention and the portal security policy stay separate. B: add log retention. C: add all three. | **A.** Keeps the change small enough to test before colleagues join. | A (17 Dec) | Agreed |

## 3. Boundary for Claude Code

**Hard constraints**

- Branch from `develop`; pull requests go to `develop`; Ani merges. Claude Code runs no plan or apply.
- Feature label `F-teacher-signin` with a new row in FEATURES.md, as AGENTS.md asks.
- Students see no change: the kit, `deploy.yml`, student sign-in and student pages stay as they are.
- Never log or store the password, the origin secret or a full visitor address. Log a short hash of the address.
- The in-place upgrade must not drop the teacher record or cut the portal off. Copy the record before CloudFormation lets go of it (`DeletionPolicy: Retain` first), and accept the old and new origin secret together for one release.
- Chatwoot stays on. Only its use of the shared address helper changes.
- The full offline test suite passes after every step.

**Out of scope:** the second factor, log retention, the portal’s content security policy, student sites on their own domain, and the custom-domain security headers gap.

## 4. Build order

1. **CP0, your picks.** Passed 17 Dec: you took all 13 picks.
2. **One trusted address helper.** Move `client_ip()` into one shared helper and point every caller from decision 6 at it. Tests: a made-up `x-viewer-ip` without the secret is ignored; with the secret it is used.
3. **Random origin secret with a rollover.** The installer makes the secret, passes it as a NoEcho parameter and keeps it in the install state. The template uses it for every `x-origin-secret` header and the `ORIGIN_SECRET` setting. `tenant.mjs` and `apply-tenant-api-route.py` read it from the install state, not the stack id. Functions also accept the old stack-id value through `ORIGIN_SECRET_PREVIOUS` for one release.
4. **CP1, dev test.** You plan and apply dev. Check the portal, a student backend, a custom domain and the connector sign-in all work.
5. **Teacher routes demand the secret** (decision 3), with a test for a direct call.
6. **Account slowdown and resets** (decisions 1, 7 and 8), with the numbers in platform settings.
7. **Logs and the alert e-mail** (decision 9).
8. **CP2, dev test.** Five wrong passwords from two networks slow the account; a correct login clears it; one alert e-mail arrives.
9. **Encrypted teacher record** (decisions 4, 10 and 11): set `DeletionPolicy: Retain`, add a migrate command that copies the plain record into the SecureString, switch the functions to read it, then remove the CloudFormation resource in a later step.
10. **Transfer and export** carry the new values (decision 12), with the transfer test extended.
11. **CP3, dev test.** Run the migrate command, sign in again, confirm old sessions ended and the plain record is gone after the last step.
12. **Docs:** SECURITY.md, the teacher setup guide and CHANGELOG.
13. **CP4, after prod is applied.** A small follow-up PR removes the old stack-id secret.
