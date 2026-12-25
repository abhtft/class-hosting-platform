# Project status (release 3.1.0)

> This document says **what is built** and **how well each part is proven**. What is not built yet is in [FUTURE.md](FUTURE.md). The release-by-release record is [CHANGELOG.md](../CHANGELOG.md); the exact facts are in [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md). Updated at every release.

## 1. Summary

- **Version 3.1.0**, public beta. Prod was last applied at 3.0.1 (20 Dec 2026) and dev at `3.1.0-dev` (24 Dec 2026): [DEPLOY-LOG.md](DEPLOY-LOG.md) says what each stack runs now. One version number covers the platform, the student kit and the editor package (`VERSION`).
- **Built and released:** the install and update tooling, student sites with custom domains, student backends, class AI, class storage, class knowledge (books), background jobs, traces, project sync, add-ons, sign in with Google for student apps, the settings registry, the optional compute worker, the signed student kit that keeps itself in step with the teacher's version, teacher-approved AWS extras (R1–R4), Playground, lead analytics (L1), app baseline (A–G), student kit phase 2 (K1–K6), public project names, structured feedback, master switch, teacher exports (X1), build levels (L1–L3), two-environment dev/prod workflow & per-stack names, upgraded `transfer` move tool, kit versioning V1 & `npm run kit update`, token-free site template repos, Teacher Inbox, site feedback (`/api/_feedback`), EU3 delete-my-data, EU4 moderation, EU16 strict CSP, Student Media Phase M1, app quality visit test & attention manager, Studio books store/read & cost caches, and Studio chat on client sites. **3.0.0** brought the Margdarshak Apps name, the new portal in place of the classic pages, and Owner, Admin and User. **3.1.0** brings the client app and lead levels, versions of Make live, Copy to dev, project tags and the New token button.
- **Proven:** the author installed, updated, deployed and used the `2.20.0` platform on a real AWS account (`node setup.mjs verify --user abhishek --profile default` passed end-to-end against `2.20.0`; the public checks of `verify` passed against `3.0.1` on prod), and the test suite (`node tests/run.mjs`) runs without AWS and passes on Windows and Linux. The live smoke test (`tests/live_smoke.py`) covers sites, backends, storage and the portal, but **not yet** knowledge, traces, jobs or the compute worker.
- **Not proven:** use by anyone other than the author, classes of more than a few dozen students, regions other than `us-east-1`, a clean install of the current version on a new account, and moving a class to another account.

## 2. What is built, by area

| Area | What it does | Where it is documented | Released in |
|---|---|---|---|
| **Install and update** | One command installs the platform in the teacher's AWS account; `plan` and `apply` update it; `verify` checks it from outside; `destroy` removes it. The install asks for an alert e-mail and a monthly budget and sets the capacity caps from the account's Lambda limit | [TEACHER_SETUP.md](TEACHER_SETUP.md), [TEACHER_ARCHITECTURE.md](TEACHER_ARCHITECTURE.md) | 1.0 to 2.3.2 |
| **Backup and move** | `export` and `import` (including books and projects; not traces), `transfer` between accounts (rehearsed with simulated accounts only), point-in-time recovery for stored student data | [TEACHER_SETUP.md](TEACHER_SETUP.md) | 1.1, 2.3.2 |
| **Teacher portal** | Tokens, extend, take a site offline, feature switches per student, Usage, Requests, Feedback, Leads, Exports, Library, Traces, Projects, Worker; "All features" master switch, public project names, and build-level limits in the drawer | [TEACHER_SETUP.md](TEACHER_SETUP.md), [API_REFERENCE.md](API_REFERENCE.md) | 1.0 to 2.20.0 |
| **Student sites** | Publish a site to `https://<name>.<domain>/` or a `cloudfront.net` address; security headers; install as an app (add to home screen); app baseline shell and standard pages | [STUDENT_KIT.md](STUDENT_KIT.md), [APP_BASELINE.md](APP_BASELINE.md) | 1.0, 2.0.0, 2.6.0, 2.20.0 |
| **Custom domains** | A student's own domain, switched on per student; since 2.22.0 it opens with and without `www.` (the bare name answers with a 301 to the `www.` name) | [TEACHER_SETUP.md](TEACHER_SETUP.md) | 1.2.1, 2.22.0 |
| **Student backends** | One Python or Node function per student behind `/api/...`; 27 s per request, 3,008 MB memory, 50 MB zipped; monthly run allowance; logs | [STUDENT_KIT.md](STUDENT_KIT.md), [../student/BACKEND.md](../student/BACKEND.md) | 1.0, 2.5.2 |
| **Class AI** | A capped, revocable AI key per student (OpenRouter or Google Gemini); the teacher sets the dollar cap | [AI_CONNECTOR.md](AI_CONNECTOR.md) | 1.0, 1.1 |
| **Class storage** | Capped records and files per student, reached through one helper | [STORAGE_CONNECTOR.md](STORAGE_CONNECTOR.md) | 1.x (live 2026-10-24) |
| **Class knowledge** | Books (PDF, text, Markdown, HTML) a student's app answers from, with page and source; "The books do not say." when unsure; a class library; a class-wide monthly ceiling | [KNOWLEDGE_CONNECTOR.md](KNOWLEDGE_CONNECTOR.md), [RAG_GUIDE.md](RAG_GUIDE.md) | 2.2.0 |
| **Agent and quality helpers** | `class_agent` (budgeted, guarded, human approval for sensitive tools), `class_quality` (answer cache, feedback, evaluation), `PATTERNS.md` | [AGENT_GUIDE.md](AGENT_GUIDE.md) | 2.2.0 |
| **Background jobs** | Work longer than a request (up to 15 minutes), a second function per student, off by default | [BACKGROUND_JOBS.md](BACKGROUND_JOBS.md) | 2.1.2 |
| **Traces** | A step-by-step record of each answer (model calls, passages, cost). Numbers only by default; masked or full text per student; retention 30, 60 or 90 days; Traces tab; daily summaries and e-mail alerts; archive download; student view with `npm run traces` | [TRACE_SCHEMA.md](TRACE_SCHEMA.md) | 2.3.1 |
| **Compute worker** (optional) | One small teacher-only EC2 machine, off until started, monthly hour cap, watchdog. **No tasks yet** | [COMPUTE_WORKER.md](COMPUTE_WORKER.md) | 2.3.1 |
| **Project sync** | `npm run push`, `pull`, `project`; team projects made by the teacher; automatic saving; content-addressed storage with checksums | [PROJECT_SYNC.md](PROJECT_SYNC.md) | 2.3.2 |
| **Add-ons** (phase 1) | Six skills and six modules from a teacher-approved catalogue, pinned and checked; `add` and `remove` with the AI's confirm-first rule | [ADDONS.md](ADDONS.md) | 2.4.0 |
| **Requests for more of the platform** (phases R1 to R4) | A student's AI editor checks what the teacher can switch on (`check_capabilities`), drafts a request with a justification in `infra/requests/`, sends it after the student's yes; the teacher gets an e-mail and approves, adjusts, asks for changes or declines in the Requests tab; approval runs the features' own save functions and marks the app `admin`. Plus (phase R2) AWS extras in an app's own stack: `schedule` (EventBridge Scheduler calls the backend every N hours) and `queue` (one SQS queue); the teacher approves the exact CloudFormation plan by its id, the app then runs as its own bounded role `sd-<slug>-app` with `CLASS_RES_*` variables. Plus (phase R3) monthly caps per app ($5) and class ($50): warn at 80%, pause at 100% until the new month; pause at expiry, removal 30 days later or at revoke; teacher pause / resume / revoke / cap / move back to user in the Requests tab, with a history. Plus (phase R4) `table`, `bucket` and `email` (off until the teacher sets a verified SES sender), proposals for services not in the catalogue, and extras the teacher adds to a project themselves | [AWS_EXTRAS.md](AWS_EXTRAS.md), [API_REFERENCE.md](API_REFERENCE.md) | 2.20.0 |
| **Playground** (an add-on, off by default) | On a project the teacher switched it on for, a Google-signed-in student connects GitHub and presses one button: a private repo in the class org with the current kit, bound to the project, members invited with write access; the repo's own workflow deploys with GitHub's OIDC token (no token in GitHub); the teacher archives, hands over or deletes it. Off until a GitHub App is stored | [PLAYGROUND.md](PLAYGROUND.md), [archive/plans/PLAYGROUND_PLAN.md](archive/plans/PLAYGROUND_PLAN.md), [learning/testing/PLAYGROUND_TESTING.md](learning/testing/PLAYGROUND_TESTING.md) | 2.20.0 |
| **Lead analytics** (an add-on, phase L1) | On a project the teacher switched it on for, a small enquiry card on the site (and `data-lead` forms) with a plain notice, an age line and an optional unticked marketing box; leads go to their own table with their source (UTM, Meta or Google click); the teacher's **Leads** tab lists every site's leads with status, tags, notes, CSV export and delete-a-person; the student sees their own numbers with masked contacts. Spam: hidden field, timing, origin, rate limits. **Built, not applied yet (F-lead-capture):** taps on call, WhatsApp and e-mail links, the card that asks on return, Coverage, leads from a site's own forms, the import of old enquiries, outside sites, and the page and campaign on WhatsApp chats | [LEADS.md](LEADS.md), [future/LEAD_ANALYTICS_PLAN.md](future/LEAD_ANALYTICS_PLAN.md) | 2.20.0 |
| **Studio chat on client sites** (only on a stack with Chatwoot on) | A chat bubble on a client's site answered by the business's Studio agent from its live version and books; the lead form or a contact line when it cannot answer. Studio picks the sites, the teacher switches each on; refused for sites marked under 18. Nothing visitors write is kept; its own API, function and limits | [SITE_CHAT.md](SITE_CHAT.md) | 2.21.0 |
| **The teacher can show a master token again** | New projects' `mds_` tokens are derived from a stored nonce and the signing secret; the card and drawer show them masked with Show and Copy (`POST /api/admin/tokens/{id}/token`, logged, hourly cap). Older projects say "not stored" | [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md) (tokens), design record [archive/plans/MASTER_TOKEN_PLAN.md](archive/plans/MASTER_TOKEN_PLAN.md), [learning/testing/MASTER_TOKEN_TESTING.md](learning/testing/MASTER_TOKEN_TESTING.md) | 2.20.0 |
| **App baseline & student kit phase 2** (A to G, K1 to K6, U1–U2) | App shell, standard pages, account area, forms/notices, React 19 + Vite 8 toolchain, design tokens and 19 accessible components, shared schemas, backend route/log helpers, `npm test` examples, new-version bar | [APP_BASELINE.md](APP_BASELINE.md), [KIT_PHASE2.md](KIT_PHASE2.md) | 2.20.0 |
| **Teacher portal exports** (phase X1) | **Exports** tab with sites-status (with live check), short-leads, and per-site-leads CSV downloads plus Leads tab CSV buttons | [EXPORTS.md](EXPORTS.md), [future/EXPORTS_PLAN.md](future/EXPORTS_PLAN.md) | 2.20.0 |
| **Build levels** (phases L1 to L3) | Low, Medium, High, Critical levels with per-editor suggestions (`npm run level`, `build_level` tool), level gates in `npm run check`, class/project floor and ceiling in the portal, and deploy reports | [BUILD_LEVELS.md](BUILD_LEVELS.md), [learning/testing/BUILD_LEVELS_TESTING.md](learning/testing/BUILD_LEVELS_TESTING.md) | 2.20.0 |
| **Settings registry** (steps S0 and S1) | About 170 platform limits in one file, `config/settings.json`, read through one loader; `docs/SETTINGS.md` is generated from it | [SETTINGS.md](SETTINGS.md), [SETTINGS_PLAN.md](SETTINGS_PLAN.md) | 2.5.0 |
| **Terminal setup** | `npx <package> init` sets up a class project without an AI editor | [STUDENT_KIT.md](STUDENT_KIT.md) | 2.5.1 |
| **Sign in with Google for student apps** | One Cognito user pool for the class, one app client per student app (PKCE, no secret in the app), the student's switch, a helper, page parts, checks, and an add-on for apps made before 2.9.0 | [SIGN_IN.md](SIGN_IN.md), [AUTH_PLAN.md](AUTH_PLAN.md) | 2.8.0, 2.9.0, 2.10.0 |
| **Kit signing and released kits** | The kit is signed with a KMS key; students' projects accept only signed, not older kits; `npm run kit update` takes the newest released kit (or an exact one), never a development kit; a deploy never changes the kit; the teacher sees each project's kit version; replaced files go to `.kit-backup/` | [TEACHER_SETUP.md](TEACHER_SETUP.md), [STUDENT_KIT.md](STUDENT_KIT.md) | 2.0.0, 2.1.0, 2.21.0 |
| **Site feedback & Teacher Inbox** | Structured `<dialog>` feedback form on every student site (`POST /api/_feedback`, zero backend cost, teacher switch on by default, CSV export), plus unified Teacher **Inbox** tab merging all 5 pending queues and replies to student feedback | [SITE_FEEDBACK.md](SITE_FEEDBACK.md) | 2.21.0 |
| **End-user safety & privacy** (EU3, EU4, EU16) | Public `/account/delete-info` and lead/feedback erasure on account delete; `class_moderation` helper, `/owner/moderation` and teacher takedown queue; enforced `<meta http-equiv="Content-Security-Policy">` on built kit apps | [APP_BASELINE.md](APP_BASELINE.md) | 2.21.0 |
| **Student media folder & app quality** (M1, Visit test, Attention manager) | `resources/` catalog + `npm run media` with EXIF/GPS stripping and `<Media id>`; `npm run check:visit` (Playwright/axe/Lighthouse, warn-only); `kind` + design brief; `attention.ts` one-floating-thing manager + lead card handover | [MEDIA.md](MEDIA.md), [LEADS.md](LEADS.md) | 2.21.0 |
| **Environments & account move** | Two-environment flow (`develop` -> dev stack, `main` -> prod on Sunday), per-stack SSM/secret isolation, and upgraded `transfer` carrying Chatwoot data/secrets and backend settings | [ENVIRONMENTS.md](ENVIRONMENTS.md), [DEPLOY_CHECKLISTS.md](DEPLOY_CHECKLISTS.md) | 2.21.0 |
| **New portal, Owner, Admin and User** | One portal app at the portal address in place of the classic pages, up to five admins with their own Google sign-in, an activity record of what they do, and the user guide in English and Hindi | [ADMINS.md](ADMINS.md), [PORTAL_APP.md](PORTAL_APP.md) | 3.0.0 |
| **Client app and lead levels** | A business signs in at `leads.<domain>` and sees only its own leads: Home, Leads and Insights, its own team, leads added by hand; every lead has a level, a channel and a Needs reply mark. Optional and off by default: the morning follow-up e-mail, Meta lead ads, leads to the workflow engine | [LEADS.md](LEADS.md) | 3.1.0 |
| **Versions of Make live** (only with previews on, off by default) | The last 10 live versions with date and name, and Bring back; with previews on, a live site changes only by Make live | [PREVIEW.md](PREVIEW.md) | 3.1.0 |
| **Copy to dev** (off until both addresses are set) | A live project copied to the dev platform as `zz-<name>` for 7 days, without customer data | [COPY_TO_DEV.md](COPY_TO_DEV.md) | 3.1.0 |
| **Project tags, store list and New token** | Test, Template or Client on every project; the owner picks what a store site may show; a new master token that ends the old one at once | [STORE_LIST.md](STORE_LIST.md) | 3.1.0 |
| **Operations** | Alarms and an AWS Budget (alerts e-mail), `verify` that checks every published file, daily sweeper, S3 versioning (30 days) | [TEACHER_SETUP.md](TEACHER_SETUP.md) | 1.1, 2.1.0, 2.3.2 |
| **Release and supply chain** | Versions in one place, signed releases (Sigstore), CodeQL, Scorecard, checkov, Dependabot | [../SECURITY.md](../SECURITY.md) | 2.0.3 |

## 3. How well each part is proven

"Live" means exercised on the author's real AWS account, not only by tests with fake AWS.

| Part | Test suite (no AWS) | Live smoke test | Known gap |
|---|---|---|---|
| Install, update, verify, destroy | yes | yes (upgrade in place) | **A clean install of the current version has not been run** on a new account |
| Student sites and portal | yes | yes | Capacity for many simultaneous visitors not measured |
| Custom domains | yes | yes (real domain) | Partly outside CloudFormation |
| Student backends and gateway | yes | yes | Capacity follows the account's Lambda limit (see section 5) |
| Class AI | yes | yes | Model names and prices are hard-coded |
| Class storage | yes | yes (section J) | Throttle not load-tested |
| Class knowledge | yes | **no** | No benchmark: answer quality is not measured |
| Traces | yes | **no** | The student web page panel is not built |
| Background jobs | yes | **no** (checked by hand, 2.1.2) | Few concurrent jobs by design |
| Project homes and people by e-mail ([PROJECT_HOME.md](PROJECT_HOME.md)) | yes | yes (2.11.0: owner checked cards, invites, pairing, removal, pull on a fresh kit) | Catalogue, direct request, Reveal and pull-and-merge are in FUTURE section 14 |
| Sign in for student apps | yes | yes (2.9.0: real Google sign-in, sign-out, second account, private route) | Teacher view of monthly users per app not built |
| Project sync | yes | push and pull exercised by the author | Team projects need more real use |
| Add-ons | yes | each module built in a fresh kit with real npm (2.4.0) | Teacher tab not built |
| Compute worker | yes | partly (boot, install, watchdog) | No tasks; Start and Stop from the page not yet tried by a person |
| Teacher editor tools (VS Code, Antigravity) | yes | confirmed by the owner | Depends on each editor's own behaviour |

## 4. What a class experiences today

- **Teacher:** installs in about 15 minutes (days if AWS must verify a new account first); creates tokens one at a time; switches features on per student; watches the Usage, Traces and Projects tabs. There are no class-wide defaults.
- **Student:** gets a token, runs one command that connects an AI editor and sets up a project, asks the editor to build and publish. Needs Node 22, git and an AI editor. Projects stay in step with the teacher's kit automatically.
- **Everyone at once:** a new AWS account allows 10 concurrent Lambda executions, so about 3 backend requests run at once. After the teacher asks AWS for a higher limit (free, usually within a day) and runs `plan` and `apply`, the installer sets the caps from the limit (for example 247 requests at once for a limit of 1,000, 8 per student). `verify` warns until the account can serve a class of 30.

## 5. Current limits (the defaults; the teacher can change most in the portal or `config/settings.json`)

| What | Default | Where to change |
|---|---|---|
| Student backend request time | 27 seconds (the AWS front door ends every request at 30) | `backend.timeoutSeconds` |
| Student backend memory | 3,008 MB | `backend.memoryMB` |
| Background job time | 5 minutes (at most 15) | per student, `jobs.minutes` |
| Requests in flight, whole platform / per student | 3 / 2 for a new account; set from the Lambda limit after an install | `gateway.inflightGlobal`, `gateway.inflightPerStudent`, install |
| Files in storage | 5 MB a file, 100 files, 50 MB in total | per student; `storage.*` |
| Books | 50 MB a file on the platform (25 MB per student by default), 1,500 pages, class-wide ceiling 3 dollars a month | per student and `knowledge.*` |
| Traces | kept 90 days (30, 60 or 90 per student); a daily limit per student (default 2,000 traces) | per student; `traces.*` |
| Sign-in session | 7 days (`auth.sessionDays`) | `auth.sessionDays` |
| Teacher login | 8 hours; locked for 15 minutes after 5 wrong passwords from one address | `sessions.*` |

## 6. Decided on purpose (do not reopen without a reason)

| Decision | Why |
|---|---|
| One install per organisation, in the teacher's own AWS account | Ownership, cost and privacy stay with the teacher |
| Students never hold AWS credentials; the teacher's portal is the only version authority | Safety and one consistent kit |
| Every feature is installed once and off per student until switched on | Cost and risk stay under the teacher's control |
| Student code runs only in the student's own function; no worker access and no job queue for students | Untrusted code stays in the sandbox that already exists |
| Plain HTML, JavaScript and standard-library Python | Few dependencies, easy to audit |
| DynamoDB and S3 for students, no SQL database | On-demand, near-zero idle cost |
| The student's token lives only in the project (`.env.local`) | Two editor windows on one computer must not share one student |
| Traces store numbers only by default | Cheap, private, and the teacher chooses what text is kept |

## 7. Known limitations (current)

- **Built for classes of a few dozen.** Tokens are created one at a time; features are switched on per student; there are no class-wide defaults.
- **One owner** per platform, with up to five admins once admin sign-in is switched on ([ADMINS.md](ADMINS.md)). Without it there is one login and no activity record.
- **One class per platform.** Do not import a backup into a platform that already has students.
- **Backups leave out traces** by design (download an archive from the Traces tab to keep them).
- **`transfer`** (moving a class to another AWS account) was only rehearsed with simulated accounts.
- **Student backends:** one function, standard library only, no SQL database.
- **Projects are whole files, not Git:** a file two people changed is never overwritten silently, but there is no merge.
- **No third-party security review** has been done. The portal's Content-Security-Policy only reports; it blocks nothing yet.
- **Regions:** only `us-east-1` is tested.

Everything still to build, and the order it is in, is in [FUTURE.md](FUTURE.md).

## 8. Documents that describe this release

- [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md): the source of truth; its numbers are checked against the code by the test suite.
- [CHANGELOG.md](../CHANGELOG.md): what changed in each release and what a teacher must do.
- [FUTURE.md](FUTURE.md): what is not built yet.
