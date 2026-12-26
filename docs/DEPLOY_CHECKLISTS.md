# Deploy checklists: the dev stack, the account move and the weekly applies

> **Zone: Reference** (how the project is deployed). Written 2026-12-14 for the move to the new AWS account before the old one ends on **31 Dec 2026**. The rules behind it are in [ENVIRONMENTS.md](ENVIRONMENTS.md); the commands are explained in [TEACHER_SETUP.md](TEACHER_SETUP.md). Tick each box in your own copy; this file is the template.

Placeholders: `<old>` and `<new>` are the AWS profiles of the old and the new account, `<root>` is the class domain, `<you>` is the teacher login name. The real values live only in the owner's private, git-ignored notes, never in this repository.

## 0. Ground rules (for the owner and for any AI session helping)

- **The owner runs every AWS command, on the laptop.** An AI session may read this file, the code and command output the owner pastes, and may prepare pull requests. It never runs `plan`, `apply`, `install`, `transfer`, `import`, `destroy` or any other `setup.mjs` command against an account, and never asks for a password, key or token.
- **Always pass `--profile`.** Before any command that changes AWS, check the account: `aws sts get-caller-identity --profile <name> --query Account --output text`.
- **Always pass `--stack student-hosting-dev`** for anything meant for dev. A command without `--stack` acts on prod (`student-hosting`).
- **Read every plan before its apply.** `apply` runs only the plan id that was shown.
- **Dev site names start with `zz-`.** Both stacks share the account's `sd-<site>` backend names, so a dev site with a live name would overwrite that student's backend.
- After each apply, one line in [DEPLOY-LOG.md](DEPLOY-LOG.md).

## 1. Known bottlenecks, and how this plan avoids them

| # | Bottleneck | What to do |
|---|---|---|
| B1 | `transfer` did not carry the Chatwoot adapter, its data and secrets, the sign-in state or students' backend variables (gaps G1 to G3, G5, G6, G9, G10 in [notes/MIGRATION-AUDIT.md](notes/MIGRATION-AUDIT.md)). | **Fixed in code** (pull request 74, on `develop`): `transfer` now carries them, leaves sign-in state behind on purpose, and ends with a short list of what people still do (section 5). The rehearsal (section 4) proves it. |
| B2 | `transfer` always installs a **new** stack; it refuses a stack that already exists. So it cannot copy a site into the running dev stack. | Rehearse into its own stack, `student-hosting-rehearsal`, and remove it afterwards. Dev holds only fresh `zz-` test sites. |
| B3 | `transfer` keeps its progress in `.class-platform/transfer/` (by account pair, not by stack). After the rehearsal, the real move would resume from the rehearsal's last step and skip the install. | Delete `.class-platform/transfer/` after the rehearsal (section 4, last step). |
| B4 | New account limits: CloudFront verification can take days; Lambda concurrency may start at 10. | Check both on day one (section 2). |
| B5 | The certificate for `*.<root>` needs a DNS record in the new account. | Add it during the rehearsal; the real move finds the same certificate by name. |
| B6 | `transfer` installs prod **without** the alert e-mail. And `install --alert-email` and `alerts` each make a budget named after **their stack**, though every budget counts the whole account. | Dev installs with `--alert-email` and a $15 budget on day one, which covers the account. Prod gets its alert e-mail with `alerts` after the move; then delete one of the two budgets (section 5). |
| B7 | The laptop's saved state `.class-platform/install.json` belongs to the **old** prod. | Right after the move, rename it (section 5). The next `plan --profile <new>` rebuilds the state from the live stack. |
| B8 | A new account means a new kit-signing key. Students' projects refuse the new kit until they trust it. | One message to students: run `npm run trust` (section 5). |
| B9 | The Google sign-in client and students' backend functions are not copied (AI keys and backend settings are). | The Google parameter and "publish again" are on the checklists. |

## 2. One-time: get the new account ready (by 16 Dec)

- [ ] A profile for the new account on the laptop (`aws configure --profile <new>`, an IAM user with AdministratorAccess and MFA). Check: `aws sts get-caller-identity --profile <new>`.
- [ ] CloudFront verified for the account (if unsure, open an AWS Support case, "Account and billing", and ask).
- [ ] Lambda concurrency: `aws lambda get-account-settings --profile <new> --query AccountLimit.ConcurrentExecutions`. If it is below 1000, request 1000 in Service Quotas (AWS Lambda, Concurrent executions).
- [ ] Pick the alert e-mail address. The budget comes with the dev install (section 3).
- [ ] A dev OpenRouter key capped at $2 (in OpenRouter's dashboard), kept in your private notes.
- [ ] Optional, only if dev will test sign-in: a separate Google OAuth client for dev ([SIGN_IN.md](SIGN_IN.md)).
- [ ] The protection rules on GitHub: `main` and `develop` require the `test` check; `develop` requires a pull request ([ENVIRONMENTS.md](ENVIRONMENTS.md) section 1).

## 3. One-time: install the dev stack (19 or 20 Dec)

From the laptop clone, on `develop`:

- [ ] `git checkout develop && git pull`, then `node tests/run.mjs` passes.
- [ ] Choose the features: `node setup.mjs status --profile <old>` lists prod's. Use the same list, without `worker`.
- [ ] `node setup.mjs install --stack student-hosting-dev --profile <new> --domain dev.<root> --features <list> --alert-email <your address> --budget 15`
- [ ] Confirm the e-mail AWS sends for the budget, or no alert is delivered.
- [ ] It prints the certificate record for `*.dev.<root>` and stops. Add it at the DNS host (Cloudflare: DNS only), wait a few minutes, run the same command again.
- [ ] The build takes 10 to 15 minutes, then prints two records: `*.dev.<root>` and `deploy.dev.<root>`. Add both.
- [ ] `node setup.mjs finish-domain --stack student-hosting-dev --profile <new>`
- [ ] `node setup.mjs teacher <you> --stack student-hosting-dev --profile <new>` (a different password from prod).
- [ ] `node setup.mjs secrets --stack student-hosting-dev --profile <new>` with the $2 key. It saves into `openrouter-dev`, not prod's secret.
- [ ] Only if testing sign-in: put the dev Google client in Parameter Store as `/student-deploy-dev/auth-google` (SecureString).
- [ ] `node setup.mjs verify --stack student-hosting-dev --profile <new>`: every line `ok`.
- [ ] `node setup.mjs status --stack student-hosting-dev --profile <new>` shows the `-dev` version.
- [ ] On `https://deploy.dev.<root>/` (admin console), create test students named `zz-e2e` and any other `zz-` names.
- [ ] One line in DEPLOY-LOG.md (stack `student-hosting-dev`, commit, result).

Done when: dev answers on `deploy.dev.<root>`, `verify` passes, and the laptop has `.class-platform/install-student-hosting-dev.json`.

## 4. Before the move: rehearse (21 to 23 Dec)

**Rehearsal** (from `main`, the code prod will run; nothing changes in the old account):
- [ ] `git checkout main && git pull`
- [ ] `node setup.mjs transfer --from <old> --to <new> --target-stack student-hosting-rehearsal`. Type both account numbers and the teacher login when asked.
- [ ] The first run stops at the certificate record for `*.<root>`. Add it (it stays for the real move), wait, run the same command again.
- [ ] It installs, copies and runs `verify` on the rehearsal stack, and writes `class-transfer-dns.csv`. **Do not** change DNS and **do not** run `--finish`.
- [ ] The rehearsal is built **without** `deploy.<root>` and `*.<root>`: the old account still holds them. Its check reads the sample site through the new `cloudfront.net` address. Moving the names is the one step a rehearsal cannot try.
- [ ] Open the rehearsal portal at its `cloudfront.net` address (printed at the end), sign in as teacher, check the students, sites and books are there.
- [ ] Check the list printed at the end (what people still do after a move) and the Chatwoot bot rows in `class-transfer-dns.csv`. Open a Studio business's agent on the rehearsal portal to see that agents and versions came across.
- [ ] Remove the rehearsal: `node setup.mjs destroy --everything --stack student-hosting-rehearsal --profile <new>` (it removes only that stack's own `sd-` functions).
- [ ] **Delete the folder `.class-platform/transfer/`** (B3), so the real move starts from the beginning.

## 5. The move: prod to the new account (Sunday 27 Dec)

Before: the release pull request from `develop` to `main` is merged (it carries the B1 fixes), and students and clients were told publishing pauses for the day.

- [ ] Ask students to stop publishing. Anything published after the copy is not moved.
- [ ] Safety backup of the old account: `node setup.mjs export <private folder> --profile <old>` (keep it private; it holds student keys).
- [ ] `git checkout main && git pull`, then `node tests/run.mjs` passes.
- [ ] `aws --version`, and update the AWS CLI if `aws cloudfront update-domain-association help` says the command is unknown.
- [ ] `node setup.mjs transfer --from <old> --to <new>` (prod keeps the stack name `student-hosting`). Type both account numbers and the teacher login. It builds the new platform without your two domain names.
- [ ] `verify` inside the transfer passes. If it fails, stop here: the old platform is untouched and still live.
- [ ] Open `class-transfer-dns.csv`. Switch `deploy.<root>` and `*.<root>` to the new values at the same time (Cloudflare: **DNS only**, no proxy). The old platform keeps answering: CloudFront still holds the names there.
- [ ] After DNS has spread (a few minutes): `node setup.mjs transfer --from <old> --to <new> --finish`. It moves the two names to the new account (`aws cloudfront update-domain-association`), attaches them and publishes the portal again. If CloudFront refuses, the message names the record to add; run the same command again.
- [ ] If CloudFront refuses a name and the message is about another distribution still using an overlapping name (the old dev stack holds `*.dev.<root>`), remove the old dev stack (`node setup.mjs destroy --stack student-hosting-dev --profile <old>`) and run `--finish` again. Not tried on real AWS.
- [ ] Undo, only if the new platform fails after the move: point both DNS records back to the old values, then move each name back with `aws cloudfront update-domain-association --domain <name> --target-resource DistributionId=<old id> --if-match <old ETag> --profile <old>`.
- [ ] `node setup.mjs alerts --email <your address> --budget 15 --profile <new>`, then `plan` and `apply <plan id>` to switch prod's alarms on. It makes a second budget for the same account: delete one of the two in Billing, Budgets.
- [ ] Google sign-in: put the client in `/student-deploy/auth-google` in the new account and add the new return address in Google's console ([SIGN_IN.md](SIGN_IN.md)).
- [ ] The list printed at the end of `transfer`: students with a backend publish again (their settings come back by themselves), apps with sign-in run `npm run signin -- on`, sites with the get-in-touch card or Studio chat publish again, and each Chatwoot business pastes its new bot address from the CSV.
- [ ] Rename the old saved state (B7): `.class-platform/install.json` becomes `.class-platform/install-old-account.json`.
- [ ] `node setup.mjs status --profile <new>` and `node setup.mjs verify --profile <new>` both good.
- [ ] Message to students: "The class moved. In each project run `npm run trust` once, then publish again. If you had your own domain, register it again on your page." (B8, B9)
- [ ] One line in DEPLOY-LOG.md: the move, the commit, the result.

**Shashi2 and dev:** dev never holds a live site's name in this plan (B2), so there is nothing to clean up in dev before the move.

## 6. After the move: empty the old account (by 30 Dec)

- [ ] Wait until the students' sites and the teacher page work on the new account for at least two days.
- [ ] `node setup.mjs destroy --profile <old>` (typed confirmation, teacher login). Add `--everything` only once you are sure nothing in the old account is still needed. Then list what is left (other apps, buckets, secrets) and remove those by hand.
- [ ] Revoke the old IAM access key.

## 7. Every week after the move

**Dev, any day a batch is ready (owner, laptop):**
- [ ] `git checkout develop && git pull`
- [ ] `node setup.mjs plan --stack student-hosting-dev --profile <new> > plan-dev.txt`, read it.
- [ ] `node setup.mjs apply <plan id> --stack student-hosting-dev --profile <new>`
- [ ] `node setup.mjs verify --stack student-hosting-dev --profile <new>`, and the week's live checklist on dev with `zz-` students.

**Sunday release (gate):** the release pull request from `develop` to `main` merges only if CI is green, dev was applied from `develop` after its last merge, `verify` passed on dev, and the week's checklist passed on dev.

**Sunday prod apply (owner, laptop):**
- [ ] `git checkout main && git pull`
- [ ] `node setup.mjs plan --profile <new> > plan-prod.txt`, read it (a **Blocked** plan changes nothing; stop and ask).
- [ ] `node setup.mjs apply <plan id> --profile <new>`
- [ ] `node setup.mjs verify --profile <new>`, one line in DEPLOY-LOG.md. A tag follows only on "release X".

**Hotfix and rollback:** [ENVIRONMENTS.md](ENVIRONMENTS.md) section 3, steps 5 and 6.
