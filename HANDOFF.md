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

## 7. Sunday apply, 20 December 2026 (one combined batch; folded by the docs run on 18 Dec)

Everything merged since the 2.20.0 apply, in one place. Prod (`student-hosting`, old account) runs **2.20.0**. `main` is at **v2.22.0** (2.21.0 and 2.22.0 released, not applied to prod). `develop` is at **2.23.0-dev**. Sections 7 to 22 of the old numbering were applied with 2.20.0 and now live in [docs/archive/handoff/2026-12-13-applied-2.20.0.md](docs/archive/handoff/2026-12-13-applied-2.20.0.md). The detail of each pull request follows this summary, under "Was section N" (the old numbers that the testing guides and the changelog still quote).

**Where this weekend sits in the move plan** ([docs/DEPLOY_CHECKLISTS.md](docs/DEPLOY_CHECKLISTS.md)): dev install 19 or 20 Dec (the dev portal already answers, so this is an apply to dev), rehearsal 21 to 23 Dec from `main`, the move on Sunday 27 Dec. **Recommended: no prod apply on the old account this Sunday.** The move installs prod fresh from `main` on 27 Dec, so applying 2.21 or 2.22 to the old account only adds risk in its last two weeks. Apply to **dev**, then merge the release pull request so `main` holds what the rehearsal and the move will run.

**What changed (pull requests, oldest first)**
- Released in **2.21.0** (14 Dec): kit versioning V1 (#61, #66), Studio books store-now (#62), site feedback form (#63), site template repo (#64), portal quick wins (#65), end user phase 1: delete my data, moderation, security policy (#67, #68, #70), two environments and per-stack names (#69, #71), deploy checklists and move-tool fixes (#72, #74), Studio chat on client sites (#73), app quality phase 1 (#75), teacher Inbox (#76), media folder M1 (#78), Windows test fixes (#77, #79).
- Released in **2.22.0** (15 Dec): custom domains with and without www (#84, #86), the promote tool (#85).
- On **develop** (2.23.0-dev, not released): versioned site template (#89), visitor-test fixes (#90), preview addresses, preview backend, Make live and Undo, kit deploys to the preview, teacher approval of Make live (#91 to #95, all behind `PreviewEnabled=false`), the feature list `FEATURES.md` (#96), the new portal app steps 1 to 8 (#97 to #102, #105; the classic pages stay the default), lead summaries (#103, `LeadsSummaryEnabled=false`), retries within their time limit (#104), Bedrock off by a setting (#106, `AiBedrockEnabled=false`), night runs (#108, a laptop tool).

**New AWS resources or permissions (what the dev plan should show)**
- **New stack parameters**, all defaulting to off: `AiBedrockEnabled`, `LeadsSummaryEnabled`, `PreviewEnabled`.
- **New resources:** `AsyncFailuresQueue` (encrypted SQS queue, 14 days, read by nothing) and the alarm `background-run-failed` (#104). `SiteChatApi` and `SiteChatFunction` **only if Chatwoot is on** in that stack (#73, was section 29).
- **IAM changes:** `StorageFunction` gets `LEADS_TABLE` and Scan, DeleteItem, PutItem on the leads table (only with lead analytics installed; was section 26). The Studio books function may read and write `emb#*`, the worker `consistchk#*` (#62). The deploy function may read and delete saved backend settings under its path (#74). Site chat: the narrow lines in "Was section 29". Preview: router, bucket policy and permission parts that do nothing while `PreviewEnabled` is false (#91 to #95).
- **Outside CloudFormation:** `custom-domains` publishes the two CloudFront functions again and adds the optional `canonical` tenant parameter (was section 31).
- Everything else is Lambda code, portal pages and the kit.

**Laptop steps (exact; never pipe `plan` through `head`)**
1. `git checkout develop && git pull`, then `node tests/run.mjs` passes.
2. `aws sts get-caller-identity --profile <new> --query Account --output text` names the new account.
3. `node setup.mjs plan --stack student-hosting-dev --profile <new> > plan-dev.txt`. Read it. Expect only the items in the list above plus code updates. **Stop and ask** if it removes or replaces anything that holds data, or shows anything not listed.
4. `node setup.mjs apply <plan id> --stack student-hosting-dev --profile <new>` (this also republishes the portal pages and the `2.23.0-dev` kit; the "DEVELOPMENT kit" note is expected).
5. `node setup.mjs custom-domains --stack student-hosting-dev --profile <new>` (was section 31).
6. `node setup.mjs verify --stack student-hosting-dev --profile <new>`: every line `ok`. One line in [docs/DEPLOY-LOG.md](docs/DEPLOY-LOG.md) (stack, commit, plan id, result).
7. If the checklist below passes on dev: merge the release pull request `develop` to `main` (`node tools/promote.mjs`), so the rehearsal on 21 to 23 Dec runs the same code. Releasing 2.23.0 and its tag only on your "release 2.23.0".
8. Old prod: nothing this week (see above). If you still choose to apply it, use `main` and the prod commands in [docs/DEPLOY_CHECKLISTS.md](docs/DEPLOY_CHECKLISTS.md) section 7 with `--profile <old>`, and apply **before** publishing the kit (was section 28: order matters for the security policy).

**Post-apply checklist on dev (one combined list; use `zz-` students only)**
- [ ] `verify` all `ok`; portal opens at `deploy.dev.<root>`; `kit-version.json` says `2.23.0-dev`.
- [ ] Site feedback form on a `zz-` site: window on desktop, sheet on phone, shows in Site feedback, drawer switch hides it (was 24; guide `docs/learning/testing/SITE_FEEDBACK_TESTING.md`).
- [ ] Security policy: a new-kit site keeps working with the lead card on; `npm run check` shows `security-ok` (was 28; `SECURITY_POLICY_TESTING.md`). Test on its own: it can hide the card if the order is wrong.
- [ ] Delete my data and moderation, parts 2 and 3 of `END_USER_PHASE1_TESTING.md` and `MODERATION_TESTING.md` (was 26, 27). **Test on its own** (visitor data).
- [ ] Teacher Inbox and portal quick wins: requests show once, Approve and Decline work (#65, #76).
- [ ] New portal app: open `<portal>/app/index.html`, sign in as teacher and as a `zz-` student; Home, Inbox, Projects, Leads, Insights load; **Classic page** goes back (#97 to #105).
- [ ] Media and the visit fix: a `zz-` site with `resources/` builds and shows `<Media>`; Enquire never sits on the Install bar (was 30, 33; `MEDIA_TESTING.md`).
- [ ] Custom domains: only if you have a spare test domain (was 31's list).
- [ ] Retries: CloudWatch shows the `background-run-failed` alarm in OK, and the queue exists, empty.
- [ ] The flags really are off: no Bedrock in the AI allowance dialog; no `preview.` address offered; `/api/admin/leads/summary` answers "not enabled".
- [ ] Site chat: skip unless dev has Chatwoot on (was 29: after the move).
- [ ] Site template and kit pin: steps in "Was section 32" (GitHub only, no AWS).

### Details by pull request (old section numbers)

### Was section 23: Built: kit versioning V1, honest version numbers (code and CI only, no AWS change, unreleased, 2026-12-13)

**Why.** During kit phase 2 the 2.20.0 hash was re-recorded about eight times before the tag, so "kit 2.20.0" meant several different kits (a real project says 2.20.0 but has no `LEVELS.md`). Plan: project files `plans/KIT_VERSIONING_PLAN.md` (owner agreed KV1 to KV9 on 2026-12-13: tags, not branches; V1 now, V2 to V5 after the move to the new AWS account, reminder set for 7 January 2027).

**What changed.**
- Version is now **`2.21.0-dev`** in the four version files and the spec; `tests/kit-versions.json` records it. `2.20.0` is frozen at its tag.
- `tests/test_kit.mjs`: every tagged version must keep the hash recorded at its tag (27 tags checked). `ci.yml` checks out with `fetch-depth: 0` so CI has the tags.
- `release.yml`: refuses to release a `-dev` version.
- `tools/update-notice.mjs` (kit) `compareVersions`: `2.21.0-dev` < `2.21.0`, > `2.20.0`. Tests updated where a version pattern assumed plain numbers (`test_mcp.mjs`, `test_signing.mjs`, `tests/dev_server.py` serving `class-platform-mcp-2.21.0-dev.tgz`).
- `starter/publish-files.mjs` `sourceInfo()` + `kit-version.json` field `source` (`gitCommit`, `dirty`, `tag`, `release`); `admin.mjs portal-publish` prints a "DEVELOPMENT kit" note when not publishing a clean tagged release. The teacher package (no git) publishes no `source` field, so its bytes still equal the repository's.
- Rules written in `CONTRIBUTING.md` (How releases are made) and section 3 step 2 above.

**AWS: none.** No template, Lambda or IAM change.

**Laptop steps.** `git checkout main && git pull`. Nothing to plan or apply for this section. Next time you run `plan`/`apply` (which republishes the kit), expect the note "publishing a DEVELOPMENT kit (2.21.0-dev, commit ...)": that is correct until the next release. Students' kits then show `2.21.0-dev`.

**Post-apply checklist (at the next Sunday apply).**
- [ ] The publish prints the DEVELOPMENT kit note with the commit you pulled.
- [ ] `<portal>/kit-version.json` has `"kitVersion": "2.21.0-dev"` and a `source` block with that commit and `"release": false`.
- [ ] In a test project, `npm run deploy` syncs to `2.21.0-dev` (see `platform.json`) and `node tools/platform.mjs status` shows both versions.
- [ ] When you next release: set `2.21.0` in the four files, record the hash, tag; the publish note disappears and `source.release` is `true`.

**Not built (after the AWS move):** V2 several kits on the portal (`kits/<version>/` + `latest`), V3 the portal records each project's kit version, V4 teacher pin / class default with a `minKit` floor, V5 no auto-sync across a major.


### Was section 24: Built: a proper Feedback form on every student site (kit and portal code, no new AWS resource or permission, unreleased, 2026-12-14)

**Why.** ani: the feedback on 2.20 sites is "absurd" (Spiti Valley Chronicles, Basera: bare text box and buttons inside the header, because the form's styles lived in the student's `styles.css`, which AI editors rewrite). Every site, new or synced, should have a strong structured form, and the teacher wants a per-project on/off switch, on by default. Guide: [docs/SITE_FEEDBACK.md](docs/SITE_FEEDBACK.md).

**What changed.**
- **Kit (2.21.0-dev, hash re-recorded):** `frontend/src/platform/SiteFeedback.tsx` (new platform file) + styles in `platform.css`: native `<dialog>` (top layer), phone bottom sheet, type / area / summary / details / page details, English or Hindi, honeypot. `src/FeedbackButton.tsx` is a three-line wrapper. `tools/platform.mjs` moves an unchanged old `FeedbackButton.tsx` once (backup in `.kit-backup/`); `tools/check.mjs` warns `feedback-old-form` and knows `/_feedback`; `tools/dev_server.py`/`.mjs` answer `/_feedback` locally; `vite.config.ts` defines `__KIT_VERSION__`; crash reports try `/app-feedback` then the platform; AGENTS.md "Help and feedback" rewritten.
- **Platform:** `lambda/site_feedback.py` (new); `lambda/gateway.py` answers `/_feedback` right after the body-size check, before the backend checks; `lambda/portal.py` routes `GET /api/admin/site-feedback`, `POST /api/admin/site-feedback/{id}/done`, `POST /api/admin/tokens/{id}/site-feedback`, `GET /api/student/site-feedback`, `POST /api/student/site-feedback/{id}/done`, and `site_feedback` in the token view.
- **Portal pages:** `web/site_feedback.js` (new): drawer switch "Feedback button", the Feedback tab's "Site feedback" section (filters, mark done, CSV), the student page card; `web/master_switch.js` includes it.

**AWS: none new.** Rows go in the existing tokens table (`afb#...`, TTL 180 days; counters `afbip#`, `afbday#`). The gateway already has `GetItem/PutItem/UpdateItem` on it, the portal already scans it. The gateway only exists when the backend feature is on (it is on `student-hosting`); without it the form falls back to the site's own `/app-feedback`.

**Laptop steps (Sunday apply).**
1. `git checkout main && git pull`
2. `node setup.mjs plan --profile default`: expect code updates to the gateway and portal functions, the portal pages and the kit; **no** new resource and **no** IAM change. Stop and ask if the plan shows anything else.
3. `node setup.mjs apply <plan id> --profile default`
4. Publish note "DEVELOPMENT kit 2.21.0-dev" is expected.

**Post-apply checklist.** Run [docs/learning/testing/SITE_FEEDBACK_TESTING.md](docs/learning/testing/SITE_FEEDBACK_TESTING.md) (about 20 minutes). Short version:
- [ ] A test site with no backend: Feedback opens a styled window, sends, shows Thank you.
- [ ] Phone: a bottom sheet; Hindi words when the page is in Hindi.
- [ ] Teacher Feedback tab shows it under Site feedback; filters, CSV and Mark done work.
- [ ] Drawer switch off hides the button within a minute; on brings it back.
- [ ] Gateway logs: `site_feedback saved` lines, no message text, no `AccessDenied`.

**Not built:** visitor screenshots (needs an S3 grant on the gateway), alerts for new feedback.


### Was section 25: Built: site template repo, token-free template + one copy per site (kit change, no AWS change, unreleased, 2026-12-14)

**Why.** ani (2026-12-14): "the kit is a template, it should not take a token; it should make a replica repo where I put the token." `margdarshak-sites/class-student-sites` was a single 8 Dec project at kit 2.17.0 whose only Action run failed with "No token found". Plan: project files `plans/SITE_TEMPLATE_PLAN.md` (T1 to T5; TD1 to TD6 on the recommended answers: rename to `class-site-template`, private copies in `margdarshak-sites`, template on released kits only, weekly Update kit PR, drop the 8 Dec content, Playground stays parked). Guide: `docs/STUDENT_KIT.md` section 1b.

**What changed (T1, this PR).**
- Kit `deploy.yml`: with no `PORTAL_TOKEN` secret the Deploy step prints a "Not deployed" notice and ends green (check and tests still run).
- New managed kit file `.github/workflows/kit-update.yml`: Monday 03:30 UTC and Run workflow; `node tools/platform.mjs sync`, then one pull request `kit-update/<version>` "Update kit to X.Y.Z" with only kit files, using the run's `GITHUB_TOKEN` (no secret). Workflow files are left out (GitHub refuses them from that token) and named in the PR.
- Rules (`starter/rules/AGENTS.md` and its copies): "From a template repository", "Keeping the kit current on GitHub", a "Not deployed" row in the failure table.
- `tests/test_site_template.mjs` (in `tests/run.mjs`): runs the real Deploy and PR scripts against a fake `gh` and a local bare repo. Kit `2.21.0-dev` hash re-recorded.

**AWS: none.** No template, Lambda or IAM change. The kit reaches students when you publish it (the next plan/apply republishes the kit).

**Laptop steps.**
1. `git checkout main && git pull`.
2. Release 2.21.0 (CONTRIBUTING.md "How releases are made"), so the template can be built from a released kit (TD3), then your usual Sunday `plan`, review, `apply` (it republishes the kit). Not ready to release yet? The template waits; nothing else depends on it.
3. In GitHub (needs your admin rights): `margdarshak-sites/class-student-sites` > Settings > General: rename to `class-site-template`, tick **Template repository**. Settings > Actions > General > Workflow permissions: tick **Allow GitHub Actions to create and approve pull requests** (better: the same at the `margdarshak-sites` organisation level, so every copy has it).
4. Tell the thread "released": Claude opens the T2 pull request on the template (clean starter at 2.21.0, the 8 Dec leftovers removed, a README with the three copy steps). Merge it.
5. First copy (T4): on the template press **Use this template** > owner `margdarshak-sites`, a site name, **Private**. In the new repo: Settings > Secrets and variables > Actions > New repository secret `PORTAL_TOKEN` = that project's token from the portal (never paste it in a chat). Make any small commit, or Actions > Deploy to class hosting > Run workflow.

**Post-apply checklist.**
- [ ] The template's own Actions run is green and says "Not deployed".
- [ ] `grep -r "mds_" .` in the template finds nothing but placeholders.
- [ ] The first copy's run is green, deploys, and the live URL answers.
- [ ] In the copy, Actions > Update kit > Run workflow: says "already the same" (or opens one PR with only kit files).
- [ ] After the next kit release: each copy gets one "Update kit to X.Y.Z" PR on Monday; merging it deploys green.


### Was section 26: Built: end user plan phase 1, EU3 delete my data (kit 2.21.0-dev and one IAM line, unreleased, 2026-12-14)

**Why.** ani (2026-12-14): "Start Phase 1" of `plans/END_USER_PLAN.md`, with the defaults ED1 to ED9 and the six picks agreed in the thread. EU3 is the first of four pull requests (EU3, EU4, EU16, then EU7 after PR 63).

**What changed.**
- Kit: public page `/account/delete-info` (`src/platform/account.tsx`, linked from My data and the Privacy page). `class_account` (py and mjs): `register()`, `configure(scan_collections=...)`, and "Delete my account" now also removes registered and older (scanned) feedback and form entries and the site's leads by e-mail; the answer gains `leads`. `class_forms` and the starter `feedback.py` / `feedback.mjs` register signed-in entries. `class_storage.forget_visitor_leads(email)`.
- Platform: `lambda/storage_api.py` route `POST /v1/visitor/forget-leads` (this site only, 20 a day, counter rows `vforget#<site>#<day>` in the tokens table). `lambda/leads.py` `forget_visitor()` and `removed_on_request()`; `gone#<site>#…` rows kept 180 days; the Leads tab shows **Deleted on request** (`web/leads_admin.js`).
- Docs: `docs/APP_BASELINE.md`, `docs/LEADS.md`, rules, CHANGELOG, `docs/learning/testing/END_USER_PHASE1_TESTING.md`. Kit `2.21.0-dev` hash re-recorded.

**AWS: one change, needs `apply`.** `template.yaml`, `StorageFunction`: environment `LEADS_TABLE` and an IAM statement allowing `dynamodb:Scan`, `DeleteItem`, `PutItem` on `LeadsTable` (both only when lead analytics is installed, `UseLeads`). No new resource. Before the apply the app's delete still works and answers `leads: null`.

**Laptop steps (Sunday).**
1. `git checkout main && git pull` (or `develop`, whichever this PR merged into).
2. Your usual `plan`, review that the only change is the `StorageFunction` environment and policy, then `apply`.

**Post-apply checklist.** `docs/learning/testing/END_USER_PHASE1_TESTING.md`, parts 2 and 3.


### Was section 27: Built: moderation for student apps and a takedown queue for site reports (end user plan EU4, kit change and portal code, no new AWS resource, unreleased, 2026-12-14)

**Why.** ani (2026-12-14): "Start Phase 1" of the end user plan, with the default picks. EU4 is the second of four pull requests (section 26, delete my data, is EU3's). Spec rows S9 to S12 and S15.

**What changed.**
- New kit helper `class_moderation` (`student/class_moderation.py` and `.mjs`, copied into the kit): rude-word check on save (English, Hindi, Hinglish, plus the owner's words), hide and block, approve-first on under-18 apps; owner page `/owner/moderation`. The starter configures it with empty lists, so existing apps do not change.
- Portal: report rows keep site, reason and status; the Feedback tab shows them as a queue with a confirmed **Take site offline…**; new route `POST /api/admin/feedback/{id}/status`.
- Tests: `tests/test_class_moderation.py` and `.mjs` (in `tests/run.mjs`), new asserts in `tests/test_site_baseline.py` and `tests/test_report_page.mjs`. Kit `2.21.0-dev` hash re-recorded.

**AWS: no new resource and no IAM change.** The portal function code changes, so it ships with your next usual Sunday `plan`, review, `apply`.

**Laptop steps.**
1. Merge the pull request into `develop` when you are happy with it.
2. Your next usual Sunday apply ships the portal part; publish the kit as usual.

**Post-apply checklist:** `docs/learning/testing/MODERATION_TESTING.md`.


### Was section 28: Built: end user plan phase 1, EU16 enforced security policy (kit 2.21.0-dev and portal function code, unreleased, 2026-12-14)

**Why.** ani (2026-12-14): "Start Phase 1" of `plans/END_USER_PLAN.md`, spec rows S13 and S14 agreed in the thread. EU16 is the third of four pull requests (EU3, EU4, EU16, then EU7 after PR 63). Section 27 is the moderation pull request (EU4).

**What changed.**
- Kit: `student/portal-deploy.mjs` adds `<meta http-equiv="Content-Security-Policy">` after the charset line of every built page of an app with `frontend/src/site.json` (`SECURITY_POLICY`, `policyBlockers`, `withPolicy`, `securityOverrides`). A page it would break is published without it, with a warning; `"strictSecurity": false` turns it off. `tools/check.mjs`: `security-ok`, `security-blocked`, `security-off` (warnings only). Rules: one bullet in the app baseline section of `AGENTS.md`.
- The policy is the report-only CloudFront text plus `https://fonts.googleapis.com` in `style-src`, `blob:` in `img-src`, and a new `media-src 'self' data: blob: https:` (pictures, audio and video from class storage links keep working).
- Platform: `lambda/leads.py` `inject()` adds the lead card's address to the page's `script-src` when it adds the card, and removes it when the card goes off or the page opts out.
- Not changed: the CloudFront `StudentSitesHeadersPolicy` stays report-only (`tests/test_report_page.mjs` still checks that), so hand-made sites and older kits behave as before.
- Tests: `tests/test_security_policy.mjs` (new step in `tests/run.mjs`), `test_check_baseline.mjs`, `test_leads.py`, `test_kit_e2e.mjs`. Kit `2.21.0-dev` hash re-recorded.

**AWS: no new resource, no IAM change.** The portal function's code changes (`leads.py`), so it needs the usual `apply`.

**Order matters: apply and publish the kit in the same session.** A student who deploys with the new kit before the platform is applied gets a policy that blocks the get-in-touch card on a site where the teacher has it on. Apply first, then publish the kit.

**Laptop steps (Sunday).**
1. `git checkout develop && git pull` (or `main`, whichever this PR merged into).
2. Your usual `plan`, check that the only change is the portal function code, then `apply`.
3. Publish the kit as usual.

**Post-apply checklist.** `docs/learning/testing/SECURITY_POLICY_TESTING.md`, parts 2 and 3.


### Was section 29: Built: Studio chat on client sites (new API and function, needs `plan` and `apply`, unreleased, 2026-12-14)

**Why.** ani (2026-12-14): build the Studio chat feature from `STUDIO_CHAT_BUILD_GUIDE.md` (decisions D1 to D8), Chatwoot stays on, the chat code in its own folder. Spec rows S1 to S11 agreed in the Claude Doc "Studio chat on client sites: spec". Design: `docs/SITE_CHAT.md`.

**What changed.**
- New folder `sitechat/` (its own Lambda code, imports nothing from `lambda/`): the public API and the bubble.
- Chatwoot worker kind `site`, the page as data in the prompt, `source: site` on traces; agent field `websites` and `site#<slug>` links (admin and purge).
- Portal: `lambda/site_chat_switch.py`, route `GET/POST /api/admin/tokens/{id}/studio-chat`, the bubble's script line at publish and at once on switch, the chat's address in the page's `script-src`; drawer card `web/site_chat.js`.
- Settings group `siteChat` (four limits). Studio: **Show on websites** card (separate pull request in `margdarshak-sites/Studio`).

**AWS: new resources and permissions.**
- New `SiteChatApi` (HTTP API, throttle 40 burst, 20 per second) and `SiteChatFunction` (Python 3.12, arm64, 256 MB, 29 s, code `sitechat/`), both only when Chatwoot is on. Output `SiteChatApiUrl`.
- `SiteChatFunction` may: GetItem on the tokens table; GetItem on the Chatwoot table for `site#*`; UpdateItem for `chatrate#*` and `chatday#*`; InvokeFunction on the Chatwoot worker.
- Portal function: env `SITE_CHAT_URL` and `CHATWOOT_TABLE`, and GetItem on the Chatwoot table for `site#*` only.
- Chatwoot admin function: `site#*` added to its GetItem/PutItem and DeleteItem lists. Purge function: `site#*` added to its GetItem and DeleteItem lists.

**Chatwoot must be on** in the stack you apply to (`ChatwootEnabled = true`); without it none of this is created and the drawer shows no card.

**Laptop steps (only after the 31 Dec AWS move, on a Sunday).**
1. `git checkout main && git pull` in both repos (after the release pull request has brought `develop` to `main`).
2. `node setup.mjs plan --profile <p> > plan.txt`. Expect only: the new API, the new function and its role and policy, the portal function's two env vars and one policy statement, the admin and purge functions' policy lines, the new output, and the usual code updates. Anything else: stop and ask.
3. `node setup.mjs apply <plan id> --profile <p>`.
4. Deploy Studio as usual so the **Show on websites** card appears.

**Post-apply checklist.** `docs/learning/testing/SITE_CHAT_TESTING.md`, parts 2 and 3.


### Was section 30: Built: student media resource folder, Phase M1 (kit only, no AWS change, 2.21.0-dev, 2026-12-13)

**What it is.** A `resources/` folder and `resources/catalog.json` in every student kit so students can drop their own photos, videos, audio and PDFs into the project, have the AI inspect and catalog them with student approval, and publish EXIF-stripped copies safely via `<Media id="..." />`. Plan: `docs/future/MEDIA_RESOURCE_PLAN.md`; guide: `docs/MEDIA.md`; testing: `docs/learning/testing/MEDIA_TESTING.md`.

**What changed in the kit.** `resources/catalog.json` and `resources/README.md`; `tools/media/catalog.schema.json` and `tools/media.mjs` (`npm run media`, `--dry-run`, `status`, `--prune`, `predev`/`prebuild` in root and `frontend/package.json`); `frontend/src/platform/Media.tsx` (`<Media>` and `media()`) + `frontend/src/media.gen.json`; `.gitignore` (`frontend/public/media/`, `resources/private/`) and `.syncignore` (`resources/private/`, `frontend/public/media/`); `tools/check.mjs` media rules (schema, missing/unscanned, unknown id, raw `/media/` path, missing `alt`, children/under-18 consent block, stock licence warn, 5 MB / 500 KB / 20 MB / 50 MB limits, unsafe files/SVGs); `MEDIA.md` (managed) + `AGENTS.md` + `INTERVIEW.md` + `PROMPTS.md`; MCP tools `media_status` and `media_scan` in `starter/mcp/server.mjs`. Tests: `tests/test_media.mjs`, updated `tests/test_mcp.mjs`, kit hash recorded for `2.21.0-dev` in `tests/kit-versions.json`. **No portal change, no AWS change.** M2a (Drive zip/CSV import) and M2b (linked Drive) are not built yet.


### Was section 31: Built: custom domains open with and without www (portal code + custom-domains refresh, no new AWS resource or permission, unreleased, 2026-12-15)

**Why.** ani (2026-12-15): every student's own domain must open both as `www.theirshop.com` and `theirshop.com`. Until now only one name per student (a CNAME, so in practice `www.`), and the bare name was refused. Plan: project files `plans/WWW_AND_BARE_DOMAIN_PLAN.md`. Platform addresses (`<name>.<root>`) stay without www (the wildcard certificate covers one level only).

**What changed.**
- `lambda/domains.py`: a bare name typed by the student means `www.<name>`; for a `www.` domain the bare name is locked too (`domain_alt`) and, after the www name is live, added to the same tenant with one new managed certificate for both names (`alt_state` waiting_dns -> issuing_certificate -> finishing -> live, `alt_error` = CloudFront's last refusal). The live www name is never re-checked and keeps its certificate until the new one is applied. The tenant parameter `canonical` = the www name. Removal disables and frees both names.
- `custom-domain/spa-fallback.js`: reads `canonical` (`cf.distributionTenant.parameters`) and answers the other name with a 301 to `https://<www name><path>?<query>`; no parameter, no redirect; SPA fallback unchanged.
- `installer/tenant.mjs`: new distributions get the optional `canonical` parameter; on an existing setup, `custom-domains` now runs `refreshCustomDomains`: publishes both functions again and adds the parameter to the multi-tenant distribution once (an `update-distribution` outside CloudFormation).
- Portal: `PUT /api/student/domain/bare` (for www domains set up before this), `custom_domain.bare` in the view; student card: "Also open <bare>" button and a record table (Cloudflare flattened CNAME on `@`, Route 53 A Alias, others ALIAS/ANAME, plus TXT `_cf-challenge` and `_`, or the host's forwarding).
- Tests: `tests/test_domains.py` (bare accepted and locked, two-step state machine, old domains, old distribution without the parameter), `tests/test_tenant.mjs` (refresh), `tests/run.mjs` (redirect function). Docs: TEACHER_SETUP 7.2, API_REFERENCE, TECHNICAL_SPECIFICATION 4.4.

**AWS.** No `template.yaml` change, no new resource, no new IAM permission (the portal already has Create/Get/UpdateDistributionTenant and GetManagedCertificateDetails). Outside CloudFormation: the two CloudFront functions are published again and the multi-tenant distribution gets one optional tenant parameter (`custom-domains`).

**To prove on dev first (facts the fakes cannot check).**
1. CloudFront accepts `update-distribution-tenant` with two Domains + `ManagedCertificateRequest` + the existing `Customizations` (keeps the www certificate), and the new certificate covers both names.
2. Which TXT name CloudFront accepts for a flattened apex (`_cf-challenge.<bare>` or `_.<bare>`; the card asks for both).
3. A non-required tenant parameter with no default: `get('canonical')` throws on tenants without it (the function catches it) and does not block creating a tenant without it.

**Laptop steps (dev first, then prod on the Sunday release).**
1. `git checkout develop && git pull`
2. `node setup.mjs plan --stack student-hosting-dev --profile <p> > plan-dev.txt`. Expect only the portal Lambda code update (and the usual code updates). Anything else: stop and ask. Then `node setup.mjs apply <plan id> --stack student-hosting-dev --profile <p>`.
3. `node setup.mjs custom-domains --stack student-hosting-dev --profile <p>`: prints "Custom domains are already set up. The functions were published again and the "canonical" parameter was added." (CloudFront takes several minutes.)
4. `node setup.mjs publish --stack student-hosting-dev --profile <p>` if the plan did not already publish the portal pages (the student card is in `web/student.js`).
5. Prod: the same three commands on `main` after the release pull request, without `--stack`.

**Post-apply checklist (dev, with a test domain at Cloudflare).**
- An existing live `www.` domain still serves, unchanged, and its card now shows "Also open <bare>".
- New domain typed bare (`test.com`): saved as `www.test.com`, goes live as before.
- Add the bare record (Cloudflare CNAME `@`, DNS only) + the two TXT records: the card moves to "Both names are live".
- `curl -sI https://<bare>/some/page?x=1` answers `301` with `location: https://www.<bare>/some/page?x=1`; `openssl s_client -servername <bare> -connect <bare>:443` shows a certificate that names both.
- Remove the domain: both names stop, both are free to claim again.

**Right now, by hand, for a live student domain at Cloudflare (no code needed):** in Cloudflare, either wait for this release and follow the card, or today add a proxied (orange) A record `@` -> `192.0.2.1` and a Redirect Rule "hostname equals <bare>" -> `https://www.<bare>${path}` (301, keep query). Leave the `www` CNAME DNS only (grey). Remove both before using the card's bare step later.


### Was section 32: Built: versioned site template (kit change + maintainer tools, no AWS change, unreleased, 2026-12-15)

**Why.** ani (2026-12-15): the template should keep saved versions; a new site should be able to start from any version (or the latest); one command should move a copy to a chosen version or the latest; a Git copy of the template should not go stale. Plan: project files `plans/TEMPLATE_VERSIONS_PLAN.md`. The saved versions are the git tags in this repository and the portal shelf (`kits/<version>/`, built in 2.21.0); the template repository is only the "latest" shortcut (GitHub's "Use this template" copies the current default branch and never tags).

**What changed.**
- **S2, kit (2.23.0-dev):** `tools/platform.mjs` accepts `--pin <2 | 2.21 | 2.21.0>` (or `KIT_PIN` in the environment): a plain update takes the newest released kit in that line, `status` shows it, `--to` always wins. `.github/workflows/kit-update.yml` has a `version` box on "Run workflow" (empty = newest release, or the newest in the pin) and reads the repository variable `KIT_PIN` for the Monday run. Tests: `test_kit_releases.mjs`, `test_site_template.mjs`.
- **S3, `node tools/template-release.mjs [version]`** (maintainer tool): checks and downloads the released kit from the portal shelf, rebuilds the template repository from it (README header names the version) as one pull request; after you merge it, `node tools/template-release.mjs --tag <version>` tags the template's main `v<version>` (refuses if main does not hold that kit yet).
- **S4, `node tools/new-site.mjs <name> [--kit 2.21.0]`** (maintainer tool): makes a private repository from one released kit with the portal key pinned, asks for the project's token hidden and puts it only into the repository secret `PORTAL_TOKEN`, then lets Actions open pull requests. `--dry-run` and `--no-secret` exist. Shared code: `tools/kit-fetch.mjs`. Tests: `tests/test_new_site.mjs` (fake portal, fake gh).
- Kit README: the old "keeps itself up to date" sentence is replaced by what `npm run kit` does now.
- Done on GitHub (not in this repository): PR "Template: rebuild from the released kit 2.21.0" in `class-student-template` and "Bring the kit to the released 2.21.0" in `shashi2` (both were still on a 2.21.0-dev kit from before `npm run kit`).

**AWS.** None. No `template.yaml`, IAM, Lambda or portal change. Republishing the kit to the portal (as for any kit change) happens only when 2.23.0 is released (2.22.0 carries the same kit as 2.21.0).

**Laptop steps.**
1. The template pull request and shashi2 #2 are merged. Also merge shashi2 #3 (the media starter files #2 missed; without it shashi2 does not build). Then `git pull` here (after this PR is merged) and `node tools/template-release.mjs --tag 2.21.0` (the cloud cannot create tags).
2. Check the portal shelf holds 2.21.0: open `<portal>/kits/index.json`. If it does not, from a clean checkout of the tag: `git fetch --tags && git switch --detach v2.21.0 && node admin.mjs portal-publish`, then `git switch develop`.
3. After each later release (`node tools/promote.mjs`, then `node admin.mjs portal-publish` from the tag): `node tools/template-release.mjs`, merge its pull request, then `node tools/template-release.mjs --tag <version>`.
4. A new site at an exact version: `node tools/new-site.mjs shop1 --kit 2.21.0` (needs `gh auth login`; the token is typed hidden).
5. To keep one site on a kit line: in that repository, Settings > Secrets and variables > Actions > Variables > `KIT_PIN` = `2.21`.

**Post-apply (post-merge) checklist.**
- The template repository shows tag `v2.21.0`, its README header says kit 2.21.0, and its Deploy run is green ("Not deployed").
- `shashi2` Deploy is green after the merge and `npm run kit` in it shows kit 2.21.0.
- `node tools/new-site.mjs zz-test --kit 2.21.0 --dry-run` prints kit 2.21.0 and creates nothing; a real run makes a private repo whose first Deploy is green.
- In a copy: Actions > Update kit > Run workflow with version `2.21.0` opens (or reports nothing to do) without error.


### Was section 33: Fix: Enquire over an older Install bar, and the media step in deploy (lead card script + kit 2.23.0-dev, no new AWS resource or permission, unreleased, 2026-12-15)

**Why.** ani asked for an independent visitor test of shashi2 (screenshot: Chat bottom-left, Enquire bottom-right). Tested a local copy of the live build with the platform's lead and chat scripts on desktop, Android and iPhone widths.

**What changed.**
- `lambda/lead_widget.js`: without the attention manager (kit before 2.21.0), the pill and card sit above an older `.install-bar` (its height + 24 px) while it shows; back to 16 px when it hides. With the manager nothing changes.
- `student/portal-deploy.mjs`: `buildFrontend` runs `node tools/media.mjs --build` first when the kit has it (the build runs inside `frontend/`, so the root `prebuild` never ran; an upgraded copy without `src/media.gen.json` failed to build).
- Tests: `tests/test_attention.mjs` (pill and card lift over an older bar), `tests/test_media.mjs` (deploy runs the media step; `--build` with no `resources/` writes `{}`). Kit hash for 2.23.0-dev re-recorded.

**AWS.** No `template.yaml` change. The lead card script ships with the next `apply` (gateway/leads function code).

**Laptop steps.** None of their own: join the Sunday train (`plan` on dev, review: only Lambda code updates, `apply`, publish the kit; then prod after the release PR).

**Post-apply checklist.**
- A site on an old kit with the Lead card on (shashi2 before its kit update, titrip): on Android Chrome after the browser offers install, "Install app" and Enquire are stacked, not on top of each other. On iPhone Safari, "Add to Home Screen" sits under Enquire.
- Tap Install's close/after install: Enquire drops back to the corner.
- A site on kit 2.21.0+: only one floating thing at a time, as before.
