# Teacher sign-in hardening

What protects the teacher login, what changed in this version, and the one command to run after the first update. Plan and decisions: the Claude Doc "Teacher sign-in gap: status, decisions and build order" (all 13 picks taken, 17 Dec 2026).

## What was weak before

| Gap | Why it mattered |
|---|---|
| The lock after wrong passwords was **per network address** only | Someone guessing from many addresses (a botnet, a phone network) was never slowed down |
| The secret header CloudFront sends to the API (`x-origin-secret`) was **part of the stack id** | Anyone who saw one AWS resource ARN could read it, then fake the visitor address the API trusts, and so dodge the per-address lock |
| The teacher API answered on its own **execute-api address** too | Calls could skip CloudFront entirely |
| The teacher login (username, password hash, session signing secret) sat in a **plain SSM String** parameter | Anyone with read access to SSM in the account could copy the signing secret and make teacher sessions |
| Three functions each had **their own copy** of the "trust the visitor address" check | One could drift from the others |

## What protects it now

1. **One trusted address helper** (`lambda/trusted_ip.py`). The portal, the student backend gateway and the Claude connector use it. It trusts `x-viewer-ip` only when the request carries the origin secret, compares in constant time, and accepts the previous secret too while CloudFront switches over. Logs show a short hash of the address, never the address.
2. **A random origin secret.** The installer makes 32 random bytes once, keeps them in an encrypted SSM parameter beside the teacher login (`/student-deploy/origin-secret`, or `/student-deploy-<name>/origin-secret` for another stack such as dev) and passes them as the NoEcho stack parameter `OriginSecret` on the install and on every `plan`. Other deploys leave it out, so CloudFormation keeps the value. The old stack-id value is still accepted as the previous secret for this release, so no request is refused during the switch. A later release removes it (checkpoint CP4).
3. **Teacher routes answer only through CloudFront.** `/api/teacher/*` without the secret answers 403 "Open the teacher page through the portal's own address." Student routes are unchanged.
4. **Per-account slowdown, beside the per-address lock.** After five wrong passwords in a row, from any networks, each new try waits: 1 minute, then 2, 4, 8, up to 15 minutes. The right password, after the wait, clears it. `teacher-setup` clears every wait too. Settings: `sessions.accountFreeFailures`, `sessions.accountFirstWaitSeconds`, `sessions.accountMaxWaitMinutes`.
5. **An alert e-mail** to the alert address when the wait starts, at most one an hour (`sessions.loginAlertMinutes`). It needs the alert e-mail, like the alarms.
6. **The teacher login is encrypted** in the SecureString parameter `<TeacherParameterName>-secure` (for example `/student-deploy/teacher-secure`). The portal reads it first. It reads the old plain parameter only while the encrypted one does not exist yet, so an update never locks you out.

The custom-domain distribution (made by the installer, not the template) sends the same secret: `apply` brings its `/api` origin up to date after each update.

## What you do after the first update with this version

1. `plan`, then `apply` as usual. The installer makes the origin secret on that plan.
2. Move the login into the encrypted parameter, once:

   ```bash
   node admin.mjs teacher-migrate
   ```

   It copies the login, gives it a **new signing secret**, and empties the plain parameter. Within a minute every teacher session ends: sign in again with the **same** username and password. Running it again is safe.
3. Check: the teacher page signs in, students sign in and publish, custom domains (if any) still answer `/api` calls, and the Claude connector still signs students in.

`node admin.mjs teacher-setup <username>` (or `<package> teacher <name>`) now always writes the encrypted parameter, keeps its signing secret (sessions survive a password change) and clears any wrong-password wait.

## Backups and moves

`export` writes the encrypted login into the backup folder (decrypted, like the plain one before: keep the folder private). `import` and `transfer` write it back **encrypted**; an older backup's plain login is encrypted on the way in. A move to another account makes a new origin secret there; it is never copied.

## Not in this change

Two-step sign-in, log retention, a content security policy for the teacher page, and the security headers on student custom domains are separate tasks. Removing the old plain parameter from the template (`TeacherAccount`, kept with `DeletionPolicy: Retain` for now) and the old stack-id secret is the later checkpoint CP4.

## Tests

`tests/test_teacher_signin.py` (helper, 403 without the secret, slowdown, alert, encrypted read), `tests/test_template_backend.py` (template), `tests/test_installer.mjs`, `tests/test_tenant.mjs` and `tests/test_data.mjs` (origin secret, custom-domain refresh, backups).
