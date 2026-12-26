# Handoff: how to work on this project

For a new session or a new maintainer. Read this first, then [docs/STATUS.md](docs/STATUS.md) (what is built and how well it is proven), [docs/FUTURE.md](docs/FUTURE.md) (what is not built yet, the only list of unbuilt work), [docs/README.md](docs/README.md) (map of all documents), the top of `CHANGELOG.md` and `docs/TECHNICAL_SPECIFICATION.md`. No account numbers, domains or keys are in this repository on purpose; the owner keeps them in a private, git-ignored file (section 6).

## 1. Where things are

- **Repository:** `github.com/abhtft/class-hosting-platform` (public), local clone `D:\Github_Codes\class-hosting-platform-github`. **Branches (2026-12-14):** every pull request targets `develop` (the default branch), which is applied to the dev stack `student-hosting-dev`; `main` changes only in the Sunday release pull request from `develop` or an emergency `hotfix/<name>`, and only `main` is applied to prod. Full rules: [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md). **Before any AWS step** (the dev install, the move to the new account before 31 Dec 2026, a weekly apply), follow the checklists in [docs/DEPLOY_CHECKLISTS.md](docs/DEPLOY_CHECKLISTS.md); its section 1 lists the known bottlenecks.
- **Release:** see `VERSION` and the Releases page. Each release has `class-platform-teacher-<version>.tgz`, the alias `class-platform-teacher.tgz`, `sha256sums.txt` and Sigstore signatures (how to verify: `SECURITY.md`). One number covers the platform, the student kit and the editor package.
- **Layout:** `template.yaml` and `lambda/` (the platform), `web/` (portal pages), `starter/` and `student/` (the student kit and helpers), `setup.mjs` and `installer/` (teacher tooling), `teacher-mcp/` (teacher editor tools), `worker/` (compute worker runner), `custom-domain/`, `tests/`, `docs/`.
- **Decisions that shape the code:** the student token lives only in the project's `.env.local` (no computer-wide file); the teacher's portal is the only authority on versions (the kit syncs itself to the teacher's version, replaced files go to `.kit-backup/`); every feature is installed once and **off per student** until the teacher switches it on, enforced on the server.
- **Documents are kept in four zones (2026-12-13, docs only, nothing to apply):** **Reference** = `docs/*.md` top level plus this file and the changelog, describing only what is built and applied; **Plans** = `docs/future/` (class platform) and `docs/notes/` (Chatwoot, Studio, AWS move), each plan with a one-line `**Status:**` header (Planned, Building, Built, Dropped), and `docs/FUTURE.md` as the one list of unbuilt items; **Learning** = `docs/learning/` (ani's guides) and `docs/learning/testing/` (the real-AWS checklists); **Archive** = `docs/archive/` (built or dropped plans, full text with a banner saying why). Map: [docs/README.md](docs/README.md). `tests/test_doc_links.py` fails on a broken link, a plan without its header or an archived file without its banner.
- **Weekly upkeep:** [docs/DOC_MAINTENANCE.md](docs/DOC_MAINTENANCE.md) is the runbook of the Thursday 1:30 AM IST night run: archive built or dropped plans, update the tracker, STATUS and FUTURE from what merged, list (never silently delete) duplicates, stale lines and broken links, fold this file's batch sections into one "Sunday apply" section, sync the project files copies, and leave ani a one-screen report. Docs only; it never runs AWS plan or apply.
- **Work tracker:** [docs/WORK_TRACKER.md](docs/WORK_TRACKER.md) is one table of every plan and feature in flight (date, PRs, state, the owner's next step) plus a "waiting on the owner" list. Update its row after each batch of work (also the copy in the project files, `plans/WORK_TRACKER.md`).
- **Learning guide:** [docs/learning/LEARNING.md](docs/learning/LEARNING.md) retells how the product was planned and decided. Keep it in step when a plan changes direction: add the switch to its section 4 and the decision to section 7. The security learning guide is kept only in the project files (it lists open gaps; this repository is public).

## 2. How to work

```bash
node tests/run.mjs            # the whole suite, no AWS needed; Node 20+ and Python 3.12 with boto3
node tests/test_<name>.mjs    # one file (Python tests: python tests/test_<name>.py)
```

CI (`.github/workflows/ci.yml`) runs the suite, `cfn-lint -i W1030 W2506 -t template.yaml` and checkov on Ubuntu.

**Every behaviour change updates the documentation.** The specification's facts are machine-checked (`tests/test_spec.py`): changing a count (test steps, tools, alarms) needs the spec updated.

**A real-AWS check** (a throwaway account, never production, always `--profile`): `node setup.mjs install --profile <test>`, set a login with `TEACHER_PASSWORD=... node setup.mjs teacher <name> --profile <test>`, `node setup.mjs verify --user <name> --profile <test>`, then `node setup.mjs destroy --everything --yes --profile <test>` and list what is left. Do it before each release.

**Testing a change on the live platform.** The owner's own platform (the default AWS profile) holds only the owner's test students, and `test_claude` (a project folder outside this repository) is the real-AWS test bed. In-memory fakes have missed a bug in nearly every feature (DynamoDB `Decimal` numbers, instance types a Free plan refuses, wrongful refusals visible only in real traces), so after the suite passes: `node setup.mjs plan --profile default`, show the plan to the owner, `node setup.mjs apply <plan id> --profile default` only after the owner approves **that plan**, then exercise the feature as `test_claude` and read the function logs for `AccessDenied` and errors. Never `destroy`, and never edit the live portal's kit files, without the owner's explicit yes.

## 3. Release procedure (only on the owner's explicit "release X")

1. Change the version in **four files together**: `VERSION`, `teacher-mcp/package.json`, `starter/mcp/package.json` and `starter/template/platform.json` (`kitVersion`); a test fails if they differ. Add a `## X.Y.Z` section at the top of `CHANGELOG.md` (what is new, and what a teacher must do); update the pinned example version in `docs/TEACHER_SETUP.md`, the version facts in `docs/TECHNICAL_SPECIFICATION.md` (document control, the `spec-facts` block) and the release line in `docs/STATUS.md`. Move any item that the release completes from `docs/FUTURE.md` to `docs/STATUS.md`.
2. If the student kit changed (`starter/`, `student/portal-deploy.mjs`, the rules or helpers), record the kit's content hash for the new version in `tests/kit-versions.json` (the failing test prints the line). **Since kit versioning V1 (2.21.0-dev):** work between releases is recorded under `X.Y.Z-dev`; a released (tagged) version is frozen and a test fails if its hash changes; the release turns `-dev` into the plain number (the Release workflow refuses a `-dev` version). Rules in `CONTRIBUTING.md`, plan in the project files `plans/KIT_VERSIONING_PLAN.md`.
3. `node tests/run.mjs` passes. The version change goes to `develop` in a pull request and reaches `main` in the release pull request. Then, on `main`: `git pull`, `git tag vX.Y.Z`, `git push origin vX.Y.Z` (the Release workflow refuses a tag whose commit is not on `main`).
4. The workflow takes about ten minutes. Confirm CI, Release, CodeQL and Scorecard succeed and the release page has the `.tgz`, `sha256sums.txt` and the `.sigstore.json` files.
5. A teacher updates with `plan` and `apply`; students' projects follow on their next command. To go back, publish the previous release.

## 4. Rules the owner set (keep following them)

- Public actions need an explicit go-ahead: pushing a tag or creating a release, publishing to npm, creating repositories, changing repository settings.
- Never touch the owner's **production** AWS account without an explicit instruction. Every AWS `plan` is shown and approved before its `apply`; every `publish` needs approval; destructive or secret actions are terminal-only.
- No keys, passwords, account numbers, domains, e-mail addresses or tokens in the repository (a test enforces the shapes it can; build addresses in tests from parts).
- A teacher's platform never updates by itself.
- Commits end with the co-author line.

## 5. Gotchas that cost time

- **`apply` takes the plan id as an argument** (`apply <id> --profile <p>`, not `--plan`), and it must be the plan most recently shown by a `plan` run that was not cut short. Never pipe `plan` through `head`; redirect it to a file. `apply` also republishes the portal pages, the kit and the editor package.
- **`npx` caches a downloaded address.** Use a pinned address in tests and the `?v=<time>` form for "newest".
- **Profiles:** the AWS CLI's own hints do not include `--profile`; always pass it and check `aws sts get-caller-identity`.
- **Windows:** a shell heredoc with backslashes mangles code (`\n` becomes a newline, `\b` a control character). Write files with the editor tools, and keep apostrophes out of single-quoted JavaScript strings. Files are CRLF in the working copy and LF in the repository.
- **Git Bash:** `export MSYS_NO_PATHCONV=1` before commands with `/aws/...` names.
- **Tests that mention a 12-digit account number or a real-looking domain or an e-mail address** trip `tests/test_no_identifiers.py` and `test_template_ops.py`.
- **`git ls-files` drives the package contents**; a deleted-but-not-committed file breaks `test_no_identifiers.py` until it is staged.
- **npm drops files named `.gitignore`**: the starter keeps its ignore file as `gitignore.txt` and the build renames it.
- **Real runtimes differ from the fakes:** DynamoDB returns `Decimal` numbers; a Lambda timeout is logged only as `REPORT ... Status: timeout`; AWS refuses CloudFront resources on a new account until it is verified (support case); a **Free plan** account may only use free-tier EC2 types.
- **The local install state** (`~/.class-platform-teacher/install.json`, or `.class-platform/` in a clone) is keyed by stack name; `plan` trusts the live stack when it disagrees. If a plan lists the removal of a live feature, STOP: it is a stale local state.
- CloudFront takes 15 to 25 minutes to delete and about 15 to create.

## 6. Private facts (not in this repository)

The owner's AWS account numbers, profile names, domains and DNS records, and the state of the test accounts, are in a git-ignored file in the owner's private repository (`D:\Github_Codes\student-deploy\handoff.local`). Passwords and keys are recorded nowhere: they live in AWS Secrets Manager and in the owner's head.

## 7. Sunday 27 December 2026: the account move (one combined batch; folded by the docs run on 25 Dec)

The old AWS account ends on **31 Dec 2026**. This Sunday is the move, not a normal weekly apply. The batch before (old sections 23 to 33, applied with 3.0.1 on 20 Dec) is in [docs/archive/handoff/2026-12-20-applied-3.0.1.md](docs/archive/handoff/2026-12-20-applied-3.0.1.md).

**Where things stand (25 Dec)**
- **Prod** `student-hosting`, old account: **3.0.1**, applied 20 Dec, with `StaffEnabled`, `LeadsSummaryEnabled` and `AiRouterEnabled` switched on by hand that evening ([docs/DEPLOY-LOG.md](docs/DEPLOY-LOG.md)).
- **`main`:** release **v3.1.0** (PR 182, 24 Dec). Not applied to prod.
- **`develop`:** **3.2.0-dev**. The dev stack (new account) was last applied at `cdee6b2` on 24 Dec. Not on dev yet: #187 (Google sign-in on a public name), #188, #189 and #191 (preview addresses `<slug>-preview.<domain>`, on by default, seeded from live). Section 8 covers #194 if it merges.

**Recommendation.** Do not apply 3.1.0 to the old account first. `transfer` installs `main` (3.1.0) in the new account and copies the data, so an apply in the old account would be thrown away three days later. The 3.1.0 steps under "Was section 7" below still hold for the parts `transfer` does not do (the client app files, Studio's release, the checks).

**What changed**
- Prod goes from 3.0.1 to 3.1.0 by the move: every item in the `3.1.0` section of [CHANGELOG.md](CHANGELOG.md) (#151 to #181).
- Dev gets #187, #188, #189 and #191 at its next apply (the "Unreleased (3.2.0-dev)" section of the changelog). They reach prod with 3.2.0, after the move.

**New AWS resources or permissions**
- **The new account gets the whole platform** (the `transfer` install), with 3.1.0's additions: `PortalHeadersPolicy`, `LeadsErrorsAlarm` and, where the feature is installed, `SiteChatErrorsAlarm`, `AiProxyErrorsAlarm`, `WorkflowEngineErrorsAlarm`. New parameters off by default: `CopyToPortal`, `CopyFromPortals`, `LeadsFollowupEnabled`, `LeadsMetaEnabled`.
- **Dev (develop):** no new resource or parameter. `PreviewEnabled` now defaults to on where a domain is set, and the preview alias moves from `*.preview.<domain>` to the existing `*.<domain>`. The changelog says `plan --enable preview` (or `--disable preview` to keep it off).

**Laptop steps**
1. **The move (Sunday):** [docs/DEPLOY_CHECKLISTS.md](docs/DEPLOY_CHECKLISTS.md) section 5, every box, from `main` at v3.1.0. If the rehearsal (section 4) was not done, do it first or move the date: the old account stays live until DNS changes.
2. **Switches:** `transfer` copies every parameter that is not an install feature (`carriedParameters` in `installer/transfer.mjs`), so `StaffEnabled`, `LeadsSummaryEnabled` and `AiRouterEnabled` should come across. Check them in the new stack's parameters before you tell anyone the move is done.
3. **After the move, the 3.1.0 extras:** steps 5 to 7 of "Was section 7" below (client app files, `verify`, Studio's release; Studio's release needs the live platform on 3.1, which the move gives).
4. **Dev, any day after the move:** `git checkout develop && git pull`, `node setup.mjs plan --stack student-hosting-dev --profile <new> > plan-dev.txt` (add `--enable preview` or `--disable preview`), read it, `node setup.mjs apply <plan id> --stack student-hosting-dev --profile <new>`, `node setup.mjs verify --stack student-hosting-dev --profile <new>`.
5. **By 30 Dec:** [docs/DEPLOY_CHECKLISTS.md](docs/DEPLOY_CHECKLISTS.md) section 6 (empty the old account, revoke its key). Keep anything you need from the old account's logs first: they are not copied.
6. One line per step in [docs/DEPLOY-LOG.md](docs/DEPLOY-LOG.md).

**Post-move checklist** (one list; items marked *on its own* are token, login, IAM or money checks)
- [ ] `verify --profile <new>` all `ok`; the portal's `version.json` says `3.1.0`.
- [ ] Teacher sign-in on the new portal works. *On its own.* Then decide whether `node admin.mjs teacher-migrate` is still needed (it was never run on the old prod).
- [ ] The three switches above are on; admins sign in with Google. *On its own.*
- [ ] Students: one test student runs `npm run trust`, publishes, and the site answers on its usual address. *On its own* (new kit-signing key).
- [ ] Google sign-in on a student app (the new return address is in Google's console). *On its own.*
- [ ] Alerts: the alert e-mail is confirmed and only one budget is left. *On its own (money).*
- [ ] The 3.1.0 checklist under "Was section 7" below, on the new prod.

### Details by section (old section numbers)

### Was section 7: Release 3.1.0 (prepared 24 Dec 2026)

Everything merged to `develop` since 3.0.1. The batch before this one (old sections 23 to 33) is in [docs/archive/handoff/2026-12-20-applied-3.0.1.md](docs/archive/handoff/2026-12-20-applied-3.0.1.md).

**What changed.** The `3.1.0` section of [CHANGELOG.md](CHANGELOG.md) has every item: the client app and lead levels, lead clients, versions of Make live with Bring back, Copy to dev, project tags and the store list, New token, backend keys as JSON, Studio's built-in tools and books check, and the portal clean-up. The student kit's code did not change, only its version number.

**New AWS resources (template, compared with `v3.0.1`)**
- Added: `PortalHeadersPolicy` (report-only security policy), `LeadsErrorsAlarm`, and, where that feature is installed, `SiteChatErrorsAlarm`, `AiProxyErrorsAlarm` and `WorkflowEngineErrorsAlarm`. About $0.40 a month for the four alarms.
- New parameters, all off or empty by default: `CopyToPortal`, `CopyFromPortals`, `LeadsFollowupEnabled` (adds `LeadsFollowupFunction`), `LeadsMetaEnabled`.
- The rest is Lambda code, narrow permission lines and portal pages.

**Order: platform first, then Studio.** Studio's release stops unless the live platform already runs 3.1.

1. **Platform to `main`:** `node tools/promote.mjs` from a clean, up-to-date `develop`. It sets 3.1.0 everywhere, opens and merges the release pull request, tags `v3.1.0` and starts `3.2.0-dev`. Do not change version numbers by hand.
2. **Log retention:** the first nightly clean-up after the apply keeps platform logs for 90 days, and AWS deletes older lines. To keep them, set `alerts.platformLogDays` to 0 before the apply.
3. **Prod plan:** `git checkout main && git pull`, then `node setup.mjs plan --profile <prod> > plan-prod.txt`. Read it. **Stop** if it removes or replaces anything that holds data, or shows anything not listed above.
4. **Prod apply:** `node setup.mjs apply <plan id> --profile <prod>`, then publish the released kit from the tag: `git switch --detach v3.1.0`, `node admin.mjs portal-publish`, `git switch develop`.
5. **Client app:** publish `web/leads.html` (as `index.html`), `web/leads-app.js` and `web/leads-app.css` together to the `leads` project ([docs/LEADS.md](docs/LEADS.md)).
6. **Verify:** `node setup.mjs verify --profile <prod>`, and one line in [docs/DEPLOY-LOG.md](docs/DEPLOY-LOG.md).
7. **Studio:** GitHub, Studio, Actions, **Release Studio (live)**, mode **release**. It takes the 3.1.0 kit, tests, deploys, moves Studio's `main` and tags `v3.1.0`. **Do not merge Studio's `develop` into `main` by hand:** a merge commit on `main` makes this workflow stop.

**Check after the apply**
- [ ] `verify` is all `ok`; the portal's `version.json` says `3.1.0`.
- [ ] Access tab: New token on a test project. The old token is refused and the new one signs in. **Test on its own.**
- [ ] Two user views opened one after the other each show the right project.
- [ ] Projects: change a tag, filter by it. `/api/store-list` holds only ticked projects.
- [ ] Leads: level, channel and Needs reply show. The export holds every lead. An admin cannot export or delete.
- [ ] **I am a client** on the start page opens the client app. A client sees only its own sites' leads. **Test on its own.**
- [ ] Leads, Clients: a business made earlier with two owners, or a site on two businesses, is put right.
- [ ] The media clean-up's first log: it may delete files that no version or library lists.
- [ ] Studio: Media opens, a bot answers from its corrections, Publish and Make live work, What's new says 3.1.0.

## 8. F-lead-capture (built 25 Dec 2026, for the 3.2.0 batch)

Every enquiry reaches the Leads tab, or is counted as a tap: CP1 to CP3 of [docs/plans/F-lead-capture.md](docs/plans/F-lead-capture.md). Not in it: P4 (real caller numbers), Meta's coexistence setup, switching anything on in a live project, an import of real data.

**New AWS resources:** none. **New permission:** `StorageFunction` may call `lambda:InvokeFunction` on `LeadsFunction`, that one function only, and only with lead analytics on. **Also new in the plan:** the environment variable `LEADS_FUNCTION` on `StorageFunction` and the output `LeadsFunctionName`. No new parameter.

**Laptop steps, dev first**
1. `git switch develop && git pull`
2. `node setup.mjs plan --profile <dev> > plan-dev.txt` and read it. **Stop** if it removes or replaces anything that holds data, or shows a permission other than the one above for this feature.
3. `node setup.mjs apply <plan id> --profile <dev>`, which also publishes the portal pages and the kit. `clients.<domain>` follows with it; a project named `leads` needs its three `web/leads*` files published by hand, as before.
4. Prod later, with the 3.2.0 release.

**Check after the apply**
- [ ] A site with the card on: tap **Call**, cancel, come back. Taps go up by one, and the card asks once.
- [ ] Leads, **Coverage**: a client site with the card off and contact links shows the warning (publish the site once first).
- [ ] The Contact form of a kit site with the new kit and class storage on: one lead, channel site form.
- [ ] `STACK_NAME=<stack> node admin.mjs leads-import <file> --site <zz site>` without `--write`: counts only, and nothing new in Leads.
- [ ] An admin (not the owner) gets a refusal when saving **Outside sites**.
- [ ] Then the full test: [docs/learning/testing/LEAD_CAPTURE_TESTING.md](docs/learning/testing/LEAD_CAPTURE_TESTING.md). Its WhatsApp rows need a connected number on the same platform.
