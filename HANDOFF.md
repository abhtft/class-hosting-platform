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

## 7. Waiting for the laptop: the Playground (unreleased, 2026-12-10)

**What changed.** An add-on, off by default: the Playground (`lambda/playground.py`, `lambda/github_app.py`, `web/playground.js`, `web/playground_admin.js`, `web/github.html`, `web/github_return.js`; guide `docs/PLAYGROUND.md`). A student on a project you switched it on for connects GitHub and presses one button; the platform makes a private repo in your class org with the current kit, invites the project's people, and the repo deploys with GitHub's OIDC token (no token in GitHub). Tokens, the kit, its `deploy.yml` and every other feature are unchanged; **no kit version change**.

**Follow-up (2026-12-12): the student side made easier to find.** The owner saw the switch in the teacher drawer but almost nothing on the student side. Reason: the student's Playground row only appears on "Your projects" (Google sign-in), and until the GitHub App is stored it is one grey line. Added, nothing removed: a **Playground** card on the project page (token sign-in or **Open**), a one-line "off" hint on project cards once the App is stored, "GitHub: connected as …" with **Use another account**, a toast after connecting, and a yellow note in the drawer for a project nobody signed in to with Google (`playground.google_people` in token views). No AWS change beyond what is listed below; the code rides along with the same apply. **How to test: `docs/learning/testing/PLAYGROUND_TESTING.md`** (also in the project files under `testing/`).

Also in this follow-up: three settings for the plan's D5, D8 and D9 (`playground.repoPrefix`, `playground.autoOn`, `playground.editors`; runtime settings, no AWS change, defaults unchanged). Still not built: Actions use per repo on the teacher page.

**New in AWS.** One template parameter `GitHubParameterName` (default `/student-deploy/github-app`), the environment variable `GITHUB_PARAM` on the portal function, that parameter added to the portal function's existing `ssm:GetParameter` statement, and the output `GitHubParameterName`. No new function, table, bucket, key or role. The SecureString itself is written by you (step 6), not by the stack.

**Laptop steps.**

1. `git pull` on `main` (after the Playground PR is merged).
2. `node tests/run.mjs` (optional; CI already ran it).
3. `node setup.mjs plan --profile default > plan.txt` (redirect to a file; never pipe through `head`). Read it. Expect: the portal function's environment and policy change, a new parameter and output. **If it lists the removal of any live feature, stop** (stale local state, section 5).
4. `node setup.mjs apply <plan id> --profile default` (this also republishes the portal pages, which now include `github.html`).
5. In GitHub (browser): the org settings, the GitHub App and its installation, exactly as in `docs/PLAYGROUND.md`, "Set it up", steps 1 to 3 and 5. The App's callback URL is `https://<portal address>/github.html`.
6. `node admin.mjs github-setup <org> <app-id> <client-id> path/to/key.pem`, then `node admin.mjs github-check`. Like the other `admin.mjs` commands it uses your default AWS profile (set `AWS_PROFILE` to choose another). Delete or lock away the `.pem` file.

**Post-apply checklist** (full steps and a "what to check if it fails" table: `docs/learning/testing/PLAYGROUND_TESTING.md`).

- [ ] `node setup.mjs verify --user <name> --profile default` passes.
- [ ] Before the App is stored: a Google-made project with the switch on shows the student "the class GitHub App is not connected to the platform yet"; its project page (**Open**) shows the Playground card.
- [ ] Teacher page, a Google-made test project's drawer: the **Playground** section says "GitHub organisation …" with the right callback URL.
- [ ] Switch it on for the test project. As `test_claude` (signed in with Google): **Connect GitHub**, **Make my playground**, **Accept the invitation**.
- [ ] The repo is private, named after the site, has `PLAYGROUND.md`, `.github/workflows/playground-deploy.yml` and no `deploy.yml`; it has no Actions secret.
- [ ] Open it in a Codespace and in Claude Code on the web; make a small change on a branch, merge it into `main`: the Actions run is green, its log says "Signed in for <site>", and the site shows the change.
- [ ] A run on another branch (workflow_dispatch on a branch) is refused with "Only the main branch publishes".
- [ ] **Archive** in the drawer: the next run is refused; **Unarchive**: it works again.
- [ ] Portal function logs: `playground_` lines present, no `AccessDenied`, no `github_config_unreadable`.

## 8. Waiting for the laptop: lead analytics, phase L1 (unreleased, 2026-12-10)

**What changed.** An add-on, off by default: a lead card on the sites of projects the teacher switches it on for, and a **Leads** tab with every site's leads (`lambda/leads.py`, `lambda/leads_api.py`, `lambda/lead_widget.js`, the publish hook in `lambda/app.py`, `web/leads_admin.js`, `web/leads_student.js`; guide `docs/LEADS.md`, design `docs/future/LEAD_ANALYTICS_PLAN.md`). Every other feature, the kit and publishing for projects with the card off are unchanged; **no kit version change**.

**New in AWS (only with `--enable leads`).** Parameter `LeadsEnabled` (default `false`) and condition `UseLeads`; `LeadsTable` (DynamoDB, on demand, TTL, point-in-time recovery, retained on delete); `LeadsApi` (HTTP API, throttle 20/40) and `LeadsFunction` (256 MB, 10 s; `GetItem` on the tokens table, `GetItem`/`PutItem`/`UpdateItem` on the leads table); on the portal function the variables `LEADS_TABLE` and `LEADS_URL` and one statement (`GetItem`, `UpdateItem`, `DeleteItem`, `Scan` on the leads table); output `LeadsApiUrl`. No change to the sites distribution, the tokens table or any other resource.

**Laptop steps.**

1. `git pull` on `main` (after the lead analytics PR is merged).
2. `node tests/run.mjs` (optional; CI already ran it).
3. `node setup.mjs plan --enable leads --profile default > plan.txt` (redirect to a file; never pipe through `head`). Read it. Expect: the new table, API, function, role and permission, the portal function's environment and policy, a new output. **If it lists the removal of any live feature, stop** (stale local state, section 5).
4. `node setup.mjs apply <plan id> --profile default` (this also republishes the portal pages, which now include the Leads tab).

**Post-apply checklist.**

- [ ] `node setup.mjs verify --user <name> --profile default` passes.
- [ ] Teacher page: a **Leads** tab; **Edit the notice…** saves the institute's name.
- [ ] A test project's drawer: **Lead card** switch; on says "N pages updated"; the live page source has one `class-platform-leads` block before `</body>`.
- [ ] On the test site (a private window): the card opens half-way down or after 20 s; sending without the age box is refused; a real send shows "Thank you!" and appears in the Leads tab within seconds, with `utm_source` when the page was opened with `?utm_source=test`.
- [ ] Status, tags, notes, **Export CSV** and **Delete a person…** work; the student page (Student view) shows **Leads from your site** with masked contacts.
- [ ] Switch off: the block is gone from the live page and the card no longer opens.
- [ ] Function logs (`LeadsFunction`, portal): `lead_form` and `leads_settings` lines, no names or phone numbers, no `AccessDenied`.

## 9. Waiting for the laptop: the app baseline (kit 2.20.0, unreleased, 2026-12-10)

**What changed.** Phases A to G of `docs/future/APP_BASELINE_PLAN.md` are built as seven stacked pull requests (24 to 29 and this one): a shell for every new app (header, footer, router, "page not found", crash screen, toasts, theme), About, Privacy, Terms and Contact pages from `site.json`, share tags, a Report link, publish-time `robots.txt` and `sitemap.xml`, an account area (Profile, Notices, Settings, My data, sign out everywhere, delete my account) over class storage, a public form helper with an owner page, speed warnings and a score in `npm run check`, and five optional guides. Guide: `docs/APP_BASELINE.md`. How to test it: `docs/learning/testing/APP_BASELINE_TESTING.md`. Not built, on purpose: a real 404 status, visit counts, automatic front-end error reports, the score on the project card (reasons in `docs/APP_BASELINE.md` and `docs/DECISIONS.md`).

**Merge order.** The pull requests are stacked: 23 (plan), 24 (A), 25 (B), 26 (C), 27 (D), 28 (E), 29 (F and G), 30 (testing doc and this section). Merge them in that order, each into `main` once the one before is in (GitHub then retargets the next one), with CI green each time. Nothing here is released: no tag, no kit publish. The kit version is 2.20.0 in the code but no release has been made; the recorded hash in `tests/kit-versions.json` is the unreleased content.

**New in AWS.** One change, from phase C: the `StudentSitesHeadersPolicy` response headers policy in `template.yaml` gains a `CustomHeadersConfig` with `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups` and a **report-only** `Content-Security-Policy`, all with `Override: false` (a student's own header still wins). No new resources, no new permissions, no new parameters, no new outputs. The Lambda code changes (publish hook, the public `POST /api/site-report`) ride along with the normal apply. The new public route `/api/site-report` is limited to 5 reports an hour per address and needs no new IAM permission (it uses the portal function's existing DynamoDB table and SNS alert topic).

**Laptop steps.**

1. `git pull` on `main` (after the pull requests are merged).
2. `node tests/run.mjs` (optional; CI already ran it).
3. `node setup.mjs plan --profile default > plan.txt` (redirect to a file; never pipe through `head`). Read it. Expect: the headers policy gains custom headers, the portal and publish functions get new code, the portal pages are republished (`report.html`, `report.js`). **If it lists the removal of any live feature, stop** and tell the thread.
4. `node setup.mjs apply <plan id> --profile default`.
5. No new variables or secrets. Nothing to do on GitHub, Google or Cognito.

**Post-apply checklist** (the full version is in `docs/learning/testing/APP_BASELINE_TESTING.md`, section 3).

- [ ] `node setup.mjs verify --user <name> --profile default` passes.
- [ ] `curl -sI https://<a student site>/` shows `permissions-policy`, `cross-origin-opener-policy` and `content-security-policy-report-only` (not an enforced `content-security-policy`), and the old security headers are still present.
- [ ] An existing student site still loads and works.
- [ ] A new app made from a fresh kit (`node starter/build-kit.mjs <dir>`, then deploy it to a test project): `/robots.txt` and `/sitemap.xml` exist and the home page has an absolute `og:image`.
- [ ] The footer **Report this site** opens the report page; a test report shows up in the teacher's Feedback tab.
- [ ] A test app with sign-in and class storage on: Account, Notices, Settings, My data, Download, Delete, Sign out everywhere all work.
- [ ] Portal function logs: no `AccessDenied`.

**Open choices for you** (all on the recommended answer for now; tell the thread to change any): D3 managed shell, D4 no e-mail to visitors in beta, D5 visit counts later, D6 content security policy stays report-only, D7 legal wording is a plain template (not legal advice; have the institute read it before a public launch).

## 10. Waiting for the laptop: the new-version bar (U1 and U2, kit 2.20.0, unreleased, 2026-12-12)

**What changed (PR 34).** Every new app build and the two portal pages show "A new version is ready. Refresh" to a visitor who returns to an open app. `version.json` is written by the kit build (Vite plugin in `vite.config.ts`) and by the portal publish (`starter/publish-files.mjs`, listed in the signed file hashes). `FORCE_REFRESH=1` (site build) or `PORTAL_FORCE_REFRESH=1` (portal publish) shows a blocking "This app was updated" screen on older copies. The Lambda serves any `version.json` as `no-store`. The API rule (add first, remove after 7 days) is in the kit `AGENTS.md` and `docs/API_REFERENCE.md` section 11. Design: `docs/future/UPDATE_STRATEGY_PLAN.md` (U3 service worker and U4 Play routine are not built).

**New AWS resources or permissions:** none.

**Laptop steps.**
1. `git pull`, then `node setup.mjs plan --profile default`. Expect only the Lambda code change (`cache_control`), no template change. Review it.
2. `node setup.mjs apply <plan id> --profile default` (this also republishes the portal pages and the kit, including `app-update.js` and `version.json`).
3. Kit 2.20.0 is still unreleased, so its hash in `tests/kit-versions.json` was re-recorded; if 2.20.0 was already published, bump the kit version instead.

**After apply, check.**
- [ ] `https://<portal>/version.json` answers with a version and `cache-control: no-cache` (portal) and a published site's `/version.json` with `no-store`.
- [ ] Open the teacher page installed on a phone, publish again, come back to the app: the bar appears, a tap shows the new version.
- [ ] Optional: publish with `PORTAL_FORCE_REFRESH=1` once and see the "This app was updated" screen, then publish normally.

## 11. Fix: kit build failed on `process` in `vite.config.ts` (kit 2.20.0, unreleased, 2026-12-12)

**What changed.** The new-version bar (section 10) read `process.env.FORCE_REFRESH` in the kit's `vite.config.ts`, but the kit has no `@types/node`, so `tsc --noEmit` in `npm run build` failed with "Cannot find name 'process'" and CI on main went red (student kit end-to-end test). The config now declares the one piece of `process` it reads. Behaviour is unchanged: `FORCE_REFRESH=1` still sets `minVersion` in `version.json`. The kit 2.20.0 hash in `tests/kit-versions.json` was re-recorded.

**New AWS resources or permissions:** none.

**Laptop steps.** Nothing extra: this rides with section 10. `git pull`, `node setup.mjs plan --profile default`, review (Lambda code change only), `node setup.mjs apply <plan id> --profile default` republishes the fixed kit.

**After apply, check.**
- [ ] In a freshly downloaded kit, `npm run build` in `frontend/` passes, and `FORCE_REFRESH=1 npm run build` writes a `dist/version.json` whose `minVersion` equals `version`.

## 12. Plan only: student kit phase 2 and the merged priority list (2026-12-12)

**What changed.** A plan, no code: [docs/future/KIT_PHASE2_PLAN.md](docs/future/KIT_PHASE2_PLAN.md) (copy in the project files, `plans/KIT_PHASE2_PLAN.md`) and FUTURE.md section 23. It researches current open-source tools for student sites, proposes kit phase 2A (K1 to K7, kit 2.21.0) and 2B (K8 to K12), and merges every earlier plan into one Critical, Medium, Low list (section 8). Decisions K-D1 to K-D9 are open with recommended answers.

**New AWS resources or permissions:** none (2A and 2B need no AWS change).

**Laptop steps.** Nothing for this plan. The plan recommends doing the waiting laptop work first, before kit phase 2 lands: `git pull`, `node setup.mjs plan --profile default`, review, `node setup.mjs apply <plan id> --profile default` for sections 7 to 11, then the test guides. In parallel (owner, console): ask AWS to raise the Lambda concurrency limit, move the account off the Free plan, turn on branch protection and secret scanning.

**After reading, check.**
- [x] K-D1 to K-D9: the owner said "proceed" on 2026-12-12, so the recommended defaults apply (section 13).
- [ ] Sections 7 to 11 applied and their checklists ticked before the first kit 2.21.0 PR is merged.

## 13. Built: student kit phase 2A, K1 to K6 (kit 2.20.0, unreleased, 2026-12-12)

**What changed.** Pull requests 40 (K1), 41 (K2), 43 (K3 and K4), 44 (K5), 45 (K6), merged in that order. Guide: `docs/KIT_PHASE2.md`; CHANGELOG "Student kit phase 2". Every change is in the student kit; older apps keep working and take the new parts at their next kit sync.

- **K1 toolchain:** React 19.3, Vite 8, `@vitejs/plugin-react` 6, TypeScript 5.9; a kit-managed `frontend/.npmrc` (no install scripts, exact versions); `npm run check` warns about React 18 and removed React APIs. Dependabot PR 1 is replaced by this (K-D9).
- **K2 design system:** `src/platform/tokens.css` (light and dark) and 19 accessible components in `src/platform/components/`; `/_kit` gallery in `npm run dev`.
- **K3 and K4 data:** one JSON schema per data shape in `backend/schemas/`, checked the same way by the page and the backend (`class_schema`); `useApi`, `useSend`, `useForm`; `npm run types`; check stops a bad schema and warns about an `/api` address no route answers.
- **K5 backend:** `class_app` route table (decorators, `{id}`, schema on the route, one error shape, request id) and `class_log` (JSON log lines, secrets hidden).
- **K6 tests:** `npm test` (unittest or node --test, Vitest) with starter examples; the GitHub Action and the Playground workflow show failures without blocking (K-D5).

**Not built yet:** K7 (AI rules split into skills, eval re-run) and 2B (K8 to K12). Kit version stays 2.20.0 until you say "release"; its hash in `tests/kit-versions.json` is re-recorded on each change.

**New AWS resources or permissions:** none. The apply republishes the kit; `lambda/playground.py` gets one more workflow step (only new Playground repos get it).

**Laptop steps:** in section 14 (one sequence for everything waiting).

## 14. One laptop sequence for everything waiting (sections 7 to 13, 2026-12-12)

Do this once; it replaces the separate laptop steps in sections 7 to 13. Nothing from this list has been applied yet.

**What the plan should show (and nothing else):**
- Template: the parameter `GitHubParameterName`, its output, the env var `GITHUB_PARAM` and one more resource in the portal function's `ssm:GetParameter` (Playground, section 7); with `--enable leads`: `LeadsTable`, `LeadsApi`, `LeadsFunction` and its role, `LEADS_TABLE` and `LEADS_URL` on the portal function, one policy statement, output `LeadsApiUrl` (section 8); `StudentSitesHeadersPolicy` gains three custom headers, report-only CSP (section 9).
- Code only: the portal, publish and Playground functions (`site-report`, `version.json` no-store, the Playground workflow step).
- Republished: the portal pages (`github.html`, Leads tab, `report.html`, `app-update.js`, `version.json`) and the kit (2.20.0 with K1 to K6).
- **Stop if the plan removes any live resource** (stale local state, section 5).

**Steps.**
1. `git checkout main && git pull`.
2. Optional: `node tests/run.mjs` (CI already ran it; on a laptop the end-to-end steps work, unlike in cloud sessions).
3. `node setup.mjs plan --enable leads --profile default > plan.txt` (leave out `--enable leads` to keep lead analytics off for now). Never pipe it through `head`. Read `plan.txt` against the list above.
4. `node setup.mjs apply <plan id> --profile default`.
5. Playground only, in the browser and terminal: section 7, steps 5 and 6 (GitHub org and App, then `node admin.mjs github-setup ...` and `node admin.mjs github-check`).
6. Close Dependabot PR 1 on GitHub if it is still open (K1 replaced it).

**Combined post-apply and testing checklist** (details in the guides named).
- [ ] `node setup.mjs verify --user <name> --profile default` passes; portal and publish function logs show no `AccessDenied`.
- [ ] Old sites: an existing student site still loads; `curl -sI https://<site>/` shows `permissions-policy`, `cross-origin-opener-policy`, `content-security-policy-report-only` (section 9).
- [ ] New kit (download it from the portal, or `node starter/build-kit.mjs <dir>`): `npm ci` in `frontend/`, then `npm run check`, `npm test` (backend and Vitest pass), `npm run build` (no warnings about JSON imports), `npm run dev`: the home page shows "Save a note"; an empty save shows "Note is required." under the field; `/_kit` shows the components in light and dark.
- [ ] Deploy that kit to a test project: `/robots.txt`, `/sitemap.xml`, `/version.json` (`no-store`) exist; `/api/health` answers with an `x-request-id` header; `/api/notes` works with class storage on (503 with a friendly message when off); `npm run logs` shows the `note saved` JSON line.
- [ ] App baseline (`docs/learning/testing/APP_BASELINE_TESTING.md`): Report link reaches the Feedback tab; Account, Notices, Settings, My data, Delete, Sign out everywhere work with sign-in and storage on.
- [ ] New-version bar (section 10): publish twice; a reopened app (also installed on a phone) shows the bar; a tap loads the new version.
- [ ] Leads (if enabled, section 8): card on a switched-on test site, a send appears in the Leads tab, CSV export, switch off removes it.
- [ ] Playground (`docs/learning/testing/PLAYGROUND_TESTING.md`): make a playground, merge a change on `main`, the Actions run shows a "Tests" step and a green deploy, the site shows the change.
- [ ] Tell the thread what failed (copy the red message); fixes come as new PRs.

## 15. Fix: Playground "Open" gave 404 / "could not read Username" (code only, unreleased, 2026-12-12)

**What was seen.** repo2's card showed the open buttons and "connected as abhtft", but a Claude chat trying `margdarshak-sites/repo2` got "could not read Username" and a 404.

**Cause.** The Playground repo is **private** by design. A normal Claude chat (claude.ai, not claude.ai/code) has no GitHub sign-in, so GitHub answers 404 for any private repo. The card never said the repo is private, which account it opens for, or that only Claude Code (with the Claude GitHub App on the org) can open it. If the card shows the buttons, the platform had already given `abhtft` access (GitHub answered "has access").

**What changed (no AWS change, no template change, no kit change).**
- Student card (`web/playground.js`): under the open buttons it now says the repo is private and opens only for the connected GitHub account; to use Claude Code, not a normal chat; and if the repo is missing from Claude Code's list, the teacher adds the Claude GitHub App to the org. New **Check my access** button.
- New route `POST /api/student/google/sites/{id}/playground/check` (`lambda/playground.py` `check_access`): finds the repo by its GitHub id (so a renamed repo is followed and its name fixed), checks the student is a collaborator and re-invites if not, and says plainly when the repo was deleted or moved. Logs `access_checked` with `result` (`ok`, `reinvited`, `repo_missing`).
- Project page help text and `docs/learning/testing/PLAYGROUND_TESTING.md` troubleshooting rows updated. Tests added; `node tests/run.mjs` passes.

**One-time owner step (browser, no plan needed).** Make sure the Claude GitHub App is installed on the `margdarshak-sites` org for **All repositories**: https://github.com/apps/claude/installations/select_target, then pick the org. Without it, repo2 never shows in claude.ai/code.

**Laptop steps.**
1. `git checkout main && git pull`.
2. `node setup.mjs plan --profile default > plan.txt` (add `--enable leads` if you use section 14's lead analytics). The plan should show code updates only for the portal function and republished portal pages (`playground.js`); **no** new resource, permission or parameter. Stop if it removes anything.
3. `node setup.mjs apply <plan id> --profile default`.

**Post-apply checklist.**
- [ ] student.html, repo2 card: the new text ("The repo margdarshak-sites/repo2 is private...") and **Check my access** show.
- [ ] Press **Check my access**: a green toast "Your access is fine..." (or a new invitation to accept).
- [ ] Open https://github.com/margdarshak-sites/repo2 in a browser signed in to GitHub as `abhtft`: it opens (not 404).
- [ ] **Open in Claude Code** -> claude.ai/code, signed in with GitHub as `abhtft`: `margdarshak-sites/repo2` is in the repo list; ask for a small change, merge the PR, the site updates.

## 16. Docs only: token way vs Playground way explained (2026-12-12)

`docs/archive/plans/PLAYGROUND_PLAN.md` gains section 0 with a side-by-side table and two diagrams (token paste vs the tokenless Playground), and notes the owner's decision: Playground **parked** (built, switched off, on per project only when useful), token paste is the main way. Decision log row added in `docs/learning/LEARNING.md` section 7. **No AWS change, no plan or apply needed.**

## 17. Waiting for the laptop: the structured feedback form (unreleased, 2026-12-12)

**What changed.** The portal's **Feedback** button (student, teacher and help pages, and the Google home) opens a **Send feedback** form instead of one text box: Type (Bug, Idea, UX, Other; Bug first), Area (defaults to the screen in view: the teacher's tab or the student/help section), Summary (required, 140), Details (optional, 2,000), a screenshot (PNG, JPEG or WebP up to 5 MB; choose, drop or paste; signed-in people only) and **Include current screen details** (project, screen, window size; on by default). An **Inbox (n)** button shows the teacher's open feedback (and opens the Feedback tab) or the student's own sent items. The teacher's Feedback tab shows type, summary, area, details, screen details and the screenshot. Code: `web/feedback.js` (new), `web/common.js` (re-export), `web/teacher.js`, `web/student.js`, `web/shared.css`, `lambda/feedback.py`, `lambda/portal.py`. PRs 52 (backend) and 54 (form); merge in that order.

**Old data.** Nothing stored is changed or deleted. Old items have only `message`; they show as type **Other** with the message as summary. New items still write `message` (= the summary). The old `{page, message}` request is still accepted, so a cached old page keeps working.

**New in AWS (template).** No new resource or parameter. Two edits to existing resources:
- `SitesBucket`: lifecycle rule `ExpireFeedbackImages` (prefix `feedback/`, 180 days, same as the feedback rows).
- Portal function role (`DeployFunction`): `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `${SitesBucket}/feedback/*` only. Screenshots go from the browser straight to S3 with a 5-minute upload form; the teacher sees them through 15-minute links. Until this is applied, everything works except attaching a screenshot (the form says it did not upload).
- New routes (code only): `GET /api/student/feedback`, `POST /api/student/feedback/upload`, `POST /api/feedback/upload`.

**Laptop steps.**
1. `git checkout main && git pull` (after PRs 52 and 54 are merged).
2. Optional: `node tests/run.mjs`.
3. `node setup.mjs plan --profile default > plan.txt` (add `--enable leads` if lead analytics is on, section 14). Never pipe it through `head`. Expect: `SitesBucket` modified (lifecycle rule), the portal function's role policy modified (one statement), portal function code updated, portal pages republished (`feedback.js`, `common.js`, `teacher.js`, `student.js`, `shared.css`). **Stop if it removes any live resource** (section 5).
4. `node setup.mjs apply <plan id> --profile default`.

**Post-apply checklist.**
- [ ] Hard-refresh the portal (Ctrl+F5) so the new `feedback.js` loads.
- [ ] Student page (a test token): **Feedback** opens **Send feedback**; Area shows Overview at the top of the page; the screen-details line reads `Project: <slug> · Screen: student#status · <width>×<height>`.
- [ ] Send a Bug with a summary, two lines of details and a pasted screenshot (Ctrl/⌘+V): toast "Feedback sent", **Inbox (1)** on the next open lists it as Open.
- [ ] Try a 6 MB image or a GIF: refused in the form before upload.
- [ ] Teacher page: **Feedback** → **Inbox (n)** opens the Feedback tab; the item shows the Bug label, summary, area, details, screen details and the screenshot (click opens it full size). **Mark done**; the student's Inbox shows it as Done.
- [ ] Untick **Include current screen details** and send: no screen line on that item.
- [ ] An old feedback item from before the change still shows (as Other).
- [ ] Help page signed out: the form works without a screenshot ("Sign in to attach a screenshot").
- [ ] Portal function logs: `upload_form` and `saved` lines with `type`, no feedback text, no `AccessDenied`.
- [ ] Tell the thread what failed (copy the red message); fixes come as new PRs.

## 18. Built: a public name for a project (code only, unreleased, 2026-12-12)

**What it is.** The teacher can give a project a second, public address (a student started as `claude1`, the site is `basera`). The real name never changes; the site's files are copied to `sites/<public name>/` and kept in step. Both addresses work. Guide: `docs/PUBLIC_NAME.md`. Chosen over a CloudFront KeyValueStore because the functions cannot write one (see `docs/DECISIONS.md`, the real 404 entry) and a router change would touch every student site.

**What changed (no new AWS resource, permission, parameter or template change).** `lambda/alias.py` (new), `lambda/app.py` (copy on set, publish, leads change, offline, online), `lambda/portal.py` (route `POST /api/admin/tokens/{id}/public-name`, `url`, `alias` and `original_url` in the project view), `lambda/gateway.py` (counters under the real name), `lambda/leads.py` and `lambda/connector.py` and `lambda/playground.py` (public address shown), `web/public_name.js` and `web/teacher.js` (drawer section). Tests: `tests/test_alias.py`, `tests/test_public_name_page.mjs`.

**Laptop steps (join them to section 14 if it is not applied yet).**
1. `git checkout main && git pull`.
2. `node setup.mjs plan --profile default > plan.txt` (add `--enable leads` if you use it). The plan should show **code updates only**: the portal and publish function and the gateway, plus republished portal pages (`public_name.js`, `teacher.js`). **No** new resource, permission or parameter. Stop if it shows anything else.
3. `node setup.mjs apply <plan id> --profile default`.

**Post-apply checklist.**
- [ ] Teacher page, a test project's drawer: the **Public address** section shows the real address.
- [ ] **Set public name…** `basera` (or any free name). A few seconds later `https://basera.<your domain>/` shows the same site as `https://claude1.<your domain>/` (hard refresh if CloudFront still shows the old page).
- [ ] The student's page and card now show the public address; the old address still works.
- [ ] If the site has a backend: `https://basera.<your domain>/api/...` answers like the old address, and the run counter in the drawer goes up by one per call on either address.
- [ ] The student publishes again: both addresses show the new version.
- [ ] If lead analytics is on: the lead card shows on the public address and a send reaches the Leads tab.
- [ ] **Take offline…** then **Bring online**: the public address stops, then works again.
- [ ] **Remove public name…**: the public address stops (404), the real address still works.
- [ ] Try a name that is taken or reserved (`api`, another project's name): the teacher page shows the reason and nothing changes.

## 19. Plan only: Docker export of a student app (2026-12-12)

New `docs/future/DOCKER_EXPORT_PLAN.md` (linked from `docs/README.md` and `docs/FUTURE.md` section 24). Answers "does Docker export exist?" (no; what exists is listed in section 2 of the plan) and plans it in phases E1 to E5 with decisions X1 to X10. **No code change, no AWS change, no plan or apply needed.** Phase E1 (kit only) would also need no AWS change; E2 and E3 would each need a laptop plan and apply, described in the plan.

## 20. Built: "All features" master switch in the teacher drawer (code only, unreleased, 2026-12-12)

**What it is.** One switch at the top of **Features** in a project's drawer. Off or mixed: switches the rest of the project's feature switches on. All on: switches them all off. Shows on, off or mixed (amber) and "n of m on". A dialog lists what will change first. Guide: `docs/MASTER_SWITCH.md`. It covers only the ordinary teacher switches the drawer shows (Custom domain, Backend, Background jobs, Class AI, Class storage, Class knowledge, Traces, Playground, Lead card), never teacher-approved AWS extras or Logo ideas.

**What changed (no new AWS resource, permission, parameter, route or template change).** `web/master_switch.js` (new; calls the existing per-feature routes one by one), `web/teacher.js` (one line in the drawer), `web/shared.css` (mixed look). Tests: `tests/test_master_switch_page.mjs`, step in `tests/run.mjs`. Not a kit change, so no kit version bump.

**Laptop steps (join them to sections 14, 17 and 18 if not applied yet; one apply covers all).**
1. `git checkout main && git pull`.
2. `node setup.mjs plan --profile default > plan.txt` (add `--enable leads` if you use it). Expect **portal pages republished only** for this change (`master_switch.js`, `teacher.js`, `shared.css`). Stop if it adds, removes or changes any resource or permission because of this.
3. `node setup.mjs apply <plan id> --profile default`.

**Post-apply checklist.**
- [ ] Hard-refresh the teacher page (Ctrl+F5).
- [ ] Open a test project with some features off: **All features** is amber (mixed) and says "n of m on".
- [ ] Click it: the dialog lists only the features that are off. **Switch all on**: the toast lists them, every feature switch is green, the master is green.
- [ ] Switch one feature off by hand: the master goes back to amber.
- [ ] With all on, click it: **Switch all off** lists them all; afterwards all are grey and the student's data is still there when switched on again.
- [ ] A revoked project: the master switch is greyed out.
- [ ] If a feature fails (for example Playground before the GitHub App is stored), the toast names it with the reason and the others still switch.

## 21. Built: teacher portal exports, phase X1 (code only, unreleased, 2026-12-12)

Owner said "execute plan" on [PR 55](https://github.com/abhtft/class-hosting-platform/pull/55) (plan `docs/future/EXPORTS_PLAN.md`, guide `docs/EXPORTS.md`), so decisions D1 to D7 use the recommended defaults. New **Exports** tab with three CSV files: **sites status** (Working / Working, attention / Not working / Not published / Offline (expected) with the reason, from the record, the bucket and one live request per site), **short leads** (9 columns) and **leads per site**; plus **Short CSV** and **Per-site CSV** buttons in the Leads tab. Code: `lambda/exports.py`, `web/exports.js`, route `GET /api/admin/exports[/{name}]`, four settings (group "Teacher exports"). Tests: `tests/test_exports.py`, `tests/test_exports_page.mjs`. X2 (usage, feedback, requests, people, workbook, nightly check) and X3 are not built.

**AWS: no new resource and no new permission.** The portal function already reads `sites/*` (the `index.html` check), the tokens table and the leads table. The only change is the portal function code and the portal pages (`exports.js`, `teacher.js`, `teacher.html`, `leads_admin.js`) and the new settings in the generated settings file.

**Laptop steps.**
1. `git checkout main && git pull` (after PR 55 is merged, in order with the others in section 14).
2. Optional: `node tests/run.mjs`.
3. `node setup.mjs plan --profile default > plan.txt` (add `--enable leads` if lead analytics is on). Never pipe it through `head`. Expect: portal function code updated, portal pages republished. **Stop if it removes any live resource** (section 5).
4. `node setup.mjs apply <plan id> --profile default`.

**Post-apply checklist.**
- [ ] Hard-refresh the teacher page (Ctrl+F5): an **Exports** tab appears after Usage.
- [ ] **Sites status → Download CSV**: opens in Excel or Google Sheets without garbled characters; a site you know is live says **Working** with HTTP code 200 and a response time; a token that was never deployed says **Not published**; a revoked one says **Offline (expected)**.
- [ ] Break one test site on purpose (delete its `sites/<name>/index.html` copy or use a throwaway project that failed to deploy): it says **Not working** with the reason. Restore it.
- [ ] **Without the live check** downloads fast and the reason column says "Not checked".
- [ ] Leads tab: **Short CSV** has 9 columns and follows the filters; **Per-site CSV** has counts only.
- [ ] The Exports tab shows "Last downloaded" under each file after the first download.
- [ ] Portal function logs: `"portal": "export"` lines with `name`, `rows`, `total`, no names or phones, no `AccessDenied`.
- [ ] Tell the thread what failed (copy the red message); fixes come as new PRs.

## 22. Built: build levels, phases L1, L2 and L3 (kit 2.20.0 and portal code, no new AWS resource, unreleased, 2026-12-12)

**What it is.** Every project can have a build level (Low, Medium, High, Critical) that decides how many questions the AI asks, how much it reads, whether it plans, which tests and reviews it does and how long it takes (about 10, 30, 90, 180 minutes). The **student chooses** at the start of a new app from a table that also says which model, setting and mode to pick in **their own editor** (Antigravity, Cursor, Claude Code, Copilot, Gemini CLI, others); the kit sets no editor setting and forces no model. Guide: `docs/BUILD_LEVELS.md`; plan: `docs/future/CRITICALITY_LEVELS_PLAN.md`; testing: `docs/learning/testing/BUILD_LEVELS_TESTING.md`.

**What changed in the kit.** New kit files `LEVELS.md`, `tools/build-levels.json`, `tools/level.mjs` (`npm run level`); `AGENTS.md`, `INTERVIEW.md` and `PROMPTS.md` send the AI to the level questions first; `tools/check.mjs` reads `build-state.json` and shows what the level still asks for (warnings only: `gates.mode` is `warn`); `tools/eval.mjs` refuses a live-site run below High and caps it at 5 (High) and 20 (Critical) cases; the `build_level` editor tool (`starter/mcp/server.mjs`); `portal-deploy.mjs status` prints one build level line; project sync skips `.build-limits.json`. `platform.json` gets `buildLevels: true` (new apps) and `LEVELS.md` joins `managed`. An older app sees nothing new until it chooses a level. Kit 2.20.0 is still unreleased, so its hash in `tests/kit-versions.json` was re-recorded.

**What changed in the portal (L3, code only).** New `lambda/build_levels.py` and three routes in `lambda/portal.py`: `POST /api/admin/tokens/{id}/build-levels`, `GET|POST /api/admin/build-levels`, `POST /api/student/build-level`; the token view gains `build_levels`; the teacher drawer gets a **Build level** section (`web/build_levels.js`). Data lives in the existing tokens table (`buildlevels#class`, `build_floor`, `build_ceiling`, `build_report` on a token). **No new AWS resource, parameter, permission or template change.** `portal-deploy.mjs` writes `.build-limits.json` after every sign-in and reports the level after a deploy (best effort).

**Laptop steps.** `git pull`, then the same `plan`, review and `apply` as section 14 (it republishes the kit and the portal functions and pages). The plan should show **only** the changed portal/publish function code, the republished portal pages and the kit; if it shows a new resource, a changed role or a changed table, stop and tell the thread. No other command. Then build a test kit (`node starter/build-kit.mjs <dir>`) or download it from the portal and follow `docs/learning/testing/BUILD_LEVELS_TESTING.md`.

**Post-apply checklist.**
- [ ] `npm run level` in a downloaded kit prints "No level chosen yet" and the table; `npm run level -- table --editor cursor` shows a model, setting and mode per level.
- [ ] In each editor you use, "Start a new app..." makes the AI show the table, ask the editor and level, advise, and set the level before the interview (testing guide section 2).
- [ ] One build per level lands near 10, 30, 90 and 180 minutes; note the real minutes (testing guide section 3).
- [ ] `npm run check` in a High or Critical project lists what is missing and still passes (warn mode).
- [ ] Model names in `tools/build-levels.json` match what each editor offers today; report any that do not.
- [ ] The teacher drawer of a project shows a **Build level** section; class and project limits save, and `npm run level -- set` in a student's kit refuses a level outside them (testing guide section 7).
- [ ] After a deploy the drawer's "Last deploy" shows the level, editor and minutes.

**Not built.** The gate summary in the deploy report and a Sites-table column (small L3 follow-ups), L4 (teacher approves the first public deploy of a Critical app; gates warn to block), one eval scenario per level. Open decisions in the plan: CL-D2 (default level), CL-D3 (warn then block), CL-D4, CL-D6 to CL-D9; all on their recommended defaults.

## 23. Built: kit versioning V1, honest version numbers (code and CI only, no AWS change, unreleased, 2026-12-13)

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

## 24. Built: a proper Feedback form on every student site (kit and portal code, no new AWS resource or permission, unreleased, 2026-12-14)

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

## 25. Built: site template repo, token-free template + one copy per site (kit change, no AWS change, unreleased, 2026-12-14)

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

## 26. Built: end user plan phase 1, EU3 delete my data (kit 2.21.0-dev and one IAM line, unreleased, 2026-12-14)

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

## 27. Built: moderation for student apps and a takedown queue for site reports (end user plan EU4, kit change and portal code, no new AWS resource, unreleased, 2026-12-14)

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

## 28. Built: end user plan phase 1, EU16 enforced security policy (kit 2.21.0-dev and portal function code, unreleased, 2026-12-14)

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

## 29. Built: Studio chat on client sites (new API and function, needs `plan` and `apply`, unreleased, 2026-12-14)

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

## 30. Built: student media resource folder, Phase M1 (kit only, no AWS change, 2.21.0-dev, 2026-12-13)

**What it is.** A `resources/` folder and `resources/catalog.json` in every student kit so students can drop their own photos, videos, audio and PDFs into the project, have the AI inspect and catalog them with student approval, and publish EXIF-stripped copies safely via `<Media id="..." />`. Plan: `docs/future/MEDIA_RESOURCE_PLAN.md`; guide: `docs/MEDIA.md`; testing: `docs/learning/testing/MEDIA_TESTING.md`.

**What changed in the kit.** `resources/catalog.json` and `resources/README.md`; `tools/media/catalog.schema.json` and `tools/media.mjs` (`npm run media`, `--dry-run`, `status`, `--prune`, `predev`/`prebuild` in root and `frontend/package.json`); `frontend/src/platform/Media.tsx` (`<Media>` and `media()`) + `frontend/src/media.gen.json`; `.gitignore` (`frontend/public/media/`, `resources/private/`) and `.syncignore` (`resources/private/`, `frontend/public/media/`); `tools/check.mjs` media rules (schema, missing/unscanned, unknown id, raw `/media/` path, missing `alt`, children/under-18 consent block, stock licence warn, 5 MB / 500 KB / 20 MB / 50 MB limits, unsafe files/SVGs); `MEDIA.md` (managed) + `AGENTS.md` + `INTERVIEW.md` + `PROMPTS.md`; MCP tools `media_status` and `media_scan` in `starter/mcp/server.mjs`. Tests: `tests/test_media.mjs`, updated `tests/test_mcp.mjs`, kit hash recorded for `2.21.0-dev` in `tests/kit-versions.json`. **No portal change, no AWS change.** M2a (Drive zip/CSV import) and M2b (linked Drive) are not built yet.

## 31. Built: custom domains open with and without www (portal code + custom-domains refresh, no new AWS resource or permission, unreleased, 2026-12-15)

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

## 32. Built: versioned site template (kit change + maintainer tools, no AWS change, unreleased, 2026-12-15)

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

## 33. Fix: Enquire over an older Install bar, and the media step in deploy (lead card script + kit 2.23.0-dev, no new AWS resource or permission, unreleased, 2026-12-15)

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
