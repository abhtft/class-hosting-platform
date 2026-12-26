# Documentation map

Start here. Section 1 is a one-page overview of the project. Section 2 says which document to read for what. The documents are kept in **four zones**: **Reference** (what is true today), **Plans** (not finished), **Learning** (the owner's study guides and test checklists) and **Archive** (finished or dropped plans, with why). How they are kept tidy every week: [DOC_MAINTENANCE.md](DOC_MAINTENANCE.md).

## 1. The project in one page

**What it is.** A teacher installs a class hosting platform in **their own AWS account** with one command. Each student gets a **token** (not AWS access), publishes a website, and optionally a small backend, class AI, storage, books to answer from, background jobs, and sign-in with Google for their app.

**The parts**

| Part | What it is | Where it lives |
|---|---|---|
| **The platform** | What runs in the teacher's AWS account: student sites (S3 behind CloudFront), the web portal (teacher and student pages), the API functions (Lambda), data (DynamoDB), and the optional features | `template.yaml`, `lambda/`, `web/`, `config/settings.json` |
| **The teacher tooling** | What the teacher runs from a computer or AWS CloudShell: install, plan and apply, verify, export and import, destroy, the editor tools. Shipped as one package on GitHub Releases | `setup.mjs`, `installer/`, `teacher-mcp/` |
| **The student kit** | A starter project with rules for AI editors, a one-command deploy, helpers (class AI, storage, knowledge, agent, quality, sign-in, traces), add-ons and a small editor tool server. It comes from the teacher's portal and keeps itself in step with the teacher's version | `starter/`, `student/` |

**One version.** The platform, the student kit and the editor package share one number (`VERSION`) and one tag. The teacher's portal is the only authority on versions: students never choose one.

**Words you will meet**

| Word | Meaning |
|---|---|
| **Token** | A student's login (`mds_...`), shown once. Only its hash is stored. It expires; the student can ask for a new one |
| **Portal** | The web pages and API at the deploy address: the teacher page and the student page |
| **Slug** | A student's site name, giving `https://<slug>.<your domain>/` |
| **Stack** | The AWS resources the installer creates (one CloudFormation stack, `student-hosting` by default) |
| **Feature** | Backend, class AI, class storage, class knowledge, background jobs, custom domain, traces, sign-in. Installed once; **off for every student** until the teacher switches it on for that student. The server enforces it |
| **Plan and apply** | An update is first a plan (what would change; nothing changes), then an apply bound to that plan. A change that would replace or remove data is refused |
| **Kit and sync** | The kit's own files are brought in line with the teacher's portal before a deploy; the old copies go to `.kit-backup/`. The student's own code is never touched |
| **Export and import** | A backup of what a class made, and a restore into a freshly installed platform (books and projects included; traces are not) |

**How a deploy flows.** The student runs `npm run deploy`, or asks the editor. The project syncs its kit with the portal, signs in with its token, publishes the backend (if the teacher enabled it) and the website. The portal checks the files, uploads them to S3 and refreshes the CDN.

**Who can do what**

| | Teacher | Student |
|---|---|---|
| AWS access | full, in their own account | none |
| Can change | the platform, every student's features, caps and tokens | only their own site, backend and files |
| Cannot | (nothing is hidden from the teacher) | switch a feature on, see another student's data, hold an AWS key |
| AI editor can | check, plan and (with a yes) apply, publish | check, deploy (with a yes), read status |
| Terminal only | deleting the platform, passwords, AI keys, IAM | their token (`npm run login`) |

## 2. Which document for what

### 2.0 The zones

| Zone | Where | Rule |
|---|---|---|
| **Reference** | `docs/*.md` (this folder's top level), [../HANDOFF.md](../HANDOFF.md), [../CHANGELOG.md](../CHANGELOG.md) | Describes only what is **built and applied**, in the present tense. Updated when a feature merges (behaviour) and when it is applied (STATUS, tracker, deploy log) |
| **Plans** | [future/](future/README.md) (the class platform), [notes/](notes/README.md) (Chatwoot, Studio, the AWS move), [FUTURE.md](FUTURE.md) (the one list of unbuilt items), [plans/](plans/README.md) (night-run plans, one per feature label; they stay there after the build, with a "Checked" line) | Every plan has a one-line status header: Planned, Building, Built or Dropped. Built and Dropped plans leave for the archive |
| **Learning** | [learning/](learning/README.md), [learning/testing/](learning/testing/README.md) | Written for ani to study and to test with; never the source of truth |
| **Archive** | [archive/](archive/README.md) | Not a delete bin: full text plus a banner with why it was archived and where the truth lives today |

The project files folder (outside the repository) mirrors the zones; see section 2.6.

### 2.1 Reference: start here

| Document | Audience | What it is |
|---|---|---|
| [../README.md](../README.md) | everyone | What it is, the quickstart, known limitations |
| [TEACHER_SETUP.md](TEACHER_SETUP.md) | teachers | The complete guide: install, first class, features, alerts, updates, backups, destroy, troubleshooting |
| [../student/README.md](../student/README.md) | students | The student guide |
| [STATUS.md](STATUS.md) | everyone | **What is built**, by area and release, how well each part is proven, the current limits |
| [WORK_TRACKER.md](WORK_TRACKER.md) | the author | **What is in flight**: one table of plans and features, their PRs, state (Planned, Built, Merged, Applied, Tested) and the owner's next step |
| [ENVIRONMENTS.md](ENVIRONMENTS.md) | maintainers | **Branches and stacks**: `develop` and the dev stack, `main` and prod, the weekly release pull request, hotfix and rollback |
| [DEPLOY_CHECKLISTS.md](DEPLOY_CHECKLISTS.md) | the owner, maintainers | **Step-by-step checklists**: the new account, the dev install, the move rehearsal, the move to the new account (27 Dec), emptying the old account, the weekly dev and prod applies, and the known bottlenecks |
| [../HANDOFF.md](../HANDOFF.md) | maintainers | How to work on the project, the release procedure, gotchas, and the laptop steps for the weekly apply |
| [../CHANGELOG.md](../CHANGELOG.md) | teachers | Every release: what is new and what a teacher must do |
| [DEPLOY-LOG.md](DEPLOY-LOG.md) | the author | One line per apply of the live stack |
| [DOC_MAINTENANCE.md](DOC_MAINTENANCE.md) | the weekly night run, maintainers | How the documents are kept in their zones every week |

### 2.2 Reference: how it works

| Document | What it is |
|---|---|
| [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md) | The source of truth: architecture, data model, every feature, limits, security. Its numbers are checked against the code by the test suite |
| [API_REFERENCE.md](API_REFERENCE.md) | Every HTTP route, request, response and error code |
| [TEACHER_ARCHITECTURE.md](TEACHER_ARCHITECTURE.md) | How the teacher side is built: installer, plan and apply, verify, destroy, export and import, the editor tools |
| [STUDENT_KIT.md](STUDENT_KIT.md) | The kit in depth: the journey, enforcement layers, the checker, publishing, sync |
| [KIT_PHASE2.md](KIT_PHASE2.md) | What student kit phase 2 built (K1 to K6) |
| [MCP.md](MCP.md) | The student tool server and the `class-platform-mcp` package |
| [SETTINGS.md](SETTINGS.md) | Generated from `config/settings.json`: every platform limit, with its default, range, scope and risk |
| [ARCHITECTURE.md](ARCHITECTURE.md), [DECISIONS.md](DECISIONS.md), [RUNBOOK.md](RUNBOOK.md) | The Chatwoot agent platform part: what lives where, the decision log (newest first, all areas), how to run and debug |
| [AWS_LEARNINGS.md](AWS_LEARNINGS.md) | A learning guide to the AWS ideas in this project (listed under Learning too; its path is fixed by the diagrams test) |

### 2.3 Reference: built features

| Document | What it is |
|---|---|
| [AI_CONNECTOR.md](AI_CONNECTOR.md) | Class AI: setup, per-student keys, caps, threat model; Gemini; model keys, failover and Bedrock for the Chatwoot bot (section 13) |
| [STORAGE_CONNECTOR.md](STORAGE_CONNECTOR.md) | Class storage: isolation, caps, helpers |
| [KNOWLEDGE_CONNECTOR.md](KNOWLEDGE_CONNECTOR.md) | Class knowledge: books and a class library to answer from; limits, cost, permissions |
| [RAG_GUIDE.md](RAG_GUIDE.md) | How class knowledge works end to end in plain words, every setting, a tuning playbook |
| [CHATWOOT_ADAPTER.md](CHATWOOT_ADAPTER.md) | Chatwoot Agent Bot webhook: receive, verify, registry, de-duplicate, answer from the business's books with a spend cap, admin API for Studio |
| [CLAUDE_CONNECTOR.md](CLAUDE_CONNECTOR.md) | The portal as a Claude custom connector (proof: `site_status` only), off by default |
| [AGENT_GUIDE.md](AGENT_GUIDE.md) | The student agent: one run step by step, guardrails, approval, settings, cost |
| [BACKGROUND_JOBS.md](BACKGROUND_JOBS.md) | Work longer than a request: parts, states, limits, security, cost |
| [WORKFLOW_ENGINE.md](WORKFLOW_ENGINE.md) | Workflow engine beside Studio: jobs that can wait, run by n8n on the laptop from an SQS queue, signed results, deadlines with fallbacks on AWS, setup and testing guide |
| [TRACE_SCHEMA.md](TRACE_SCHEMA.md) | Traces: the format, privacy levels, retention, who sees what, the archive |
| [PROJECT_SYNC.md](PROJECT_SYNC.md) | Project sync: source files on the platform without GitHub accounts |
| [ADDONS.md](ADDONS.md) | Add-ons: teacher-approved skills and open-source packages; the safety rules |
| [BETA_ONBOARDING.md](BETA_ONBOARDING.md) | How a colleague gets from a request to a published site: the start-here panel, phone or computer |
| [ADMINS.md](ADMINS.md) | The owner and up to 5 admin e-mails who sign in to the teacher portal with Google (off by default) |
| [SIGN_IN.md](SIGN_IN.md) | Sign in with Google for the apps students build |
| [TEACHER_SIGNIN.md](TEACHER_SIGNIN.md) | What protects the teacher login (account slowdown, alert, origin secret, encrypted login) and the one-time `teacher-migrate` |
| [AUTH_PLAN.md](AUTH_PLAN.md) | Design and status record of sign in for student apps (built; the name is kept because code refers to it) |
| [MEDIA.md](MEDIA.md) | Student media resource folder (`resources/`): catalog, `<Media id="..." />`, EXIF stripping, consent and safety checks |
| [STUDENT_IDENTITY.md](STUDENT_IDENTITY.md) | Students signing in with Google: requests, their own project token, the teacher's modes |
| [PROJECT_HOME.md](PROJECT_HOME.md) | The project cards on the teacher and student homes, and people on a project by e-mail |
| [AWS_EXTRAS.md](AWS_EXTRAS.md) | Teacher-approved AWS extras for student apps (requests, schedule, queue, table, bucket, e-mail, caps) |
| [LEADS.md](LEADS.md) | Lead analytics: the lead card on student sites, consent, the Leads tab, spam limits |
| [SITE_CHAT.md](SITE_CHAT.md) | Studio chat on client sites: the bubble, the two switches (Studio and the teacher), limits, privacy, permissions |
| [EXPORTS.md](EXPORTS.md) | Teacher exports: sites status, short leads, leads per site |
| [STORE_LIST.md](STORE_LIST.md) | The project tag (test, template, client) and the public list a store site reads |
| [PUBLIC_NAME.md](PUBLIC_NAME.md) | A public name for a project: a second address for the same site |
| [MASTER_SWITCH.md](MASTER_SWITCH.md) | The "All features" master switch in the teacher drawer |
| [SITE_FEEDBACK.md](SITE_FEEDBACK.md) | The Feedback form on every student site, the teacher's switch and inbox |
| [PLAYGROUND.md](PLAYGROUND.md) | The Playground: one click from an approved project to a private GitHub repo that publishes itself (parked, off by default) |
| [APP_BASELINE.md](APP_BASELINE.md) | The standard frame every student app has and what `npm run check` requires |
| [BUILD_LEVELS.md](BUILD_LEVELS.md) | Build levels (Low, Medium, High, Critical): how much care the AI gives a student's app |
| [INSTALLABLE_PLAN.md](INSTALLABLE_PLAN.md) | Design and status record of installable sites (built; name kept because code refers to it) |
| [SETTINGS_PLAN.md](SETTINGS_PLAN.md) | Status record of the settings registry (S0, S1 built; S2 to S5 in FUTURE) |
| [COMPUTE_WORKER.md](COMPUTE_WORKER.md) | The optional teacher-only machine for heavy checks (no tasks yet) |

### 2.4 Plans (not finished)

| Document | What it is |
|---|---|
| [FUTURE.md](FUTURE.md) | **The one list of unbuilt work**, with what each item needs and when it is done |
| [future/README.md](future/README.md) | Every class-platform plan with its status (Planned or Building) and what is open; the status header convention; plans kept in the project files |
| [notes/README.md](notes/README.md) | The Chatwoot, Studio and AWS-move planning notes, which are open, and status lines that look out of date |

### 2.5 Learning and archive

| Document | What it is |
|---|---|
| [learning/README.md](learning/README.md) | ani's study guides: [learning/LEARNING.md](learning/LEARNING.md) (how the product was planned and decided), [learning/PLAYGROUND_LEARNING.md](learning/PLAYGROUND_LEARNING.md), and the security guide kept in the project files only |
| [learning/testing/README.md](learning/testing/README.md) | The real-AWS test checklists per feature and which are still to run |
| [archive/README.md](archive/README.md) | Finished or dropped plans, each with why and where the truth lives today |

### 2.6 The project files folder (outside the repository)

The project's shared files folder mirrors the zones. The repository copy is the master for every file that exists in both; the weekly run copies it over. Files that exist only there: the security learning guide (it lists open gaps, so it stays out of this public repository), plans not yet built (owner rule: a pull request only for built work), screenshots and the business review. Its own index is `README.md` at the top of that folder.

### 2.7 Background and project files

| Document | What it is |
|---|---|
| [../SECURITY.md](../SECURITY.md) | Reporting a problem and verifying a release |
| [CODEQL_TRIAGE.md](CODEQL_TRIAGE.md) | The code scanning alerts of 3.0.0 and the verdict on each |
| [../CONTRIBUTING.md](../CONTRIBUTING.md) | How to contribute |
| [../student/BACKEND.md](../student/BACKEND.md), [../student/CICD.md](../student/CICD.md) | Writing a student backend; deploying from GitHub |
| [../student/LEGACY_DEPLOY_KEY.md](../student/LEGACY_DEPLOY_KEY.md) | The old permanent-key deploy path (still shipped; to be deprecated and removed, see FUTURE.md O5) |

## 3. Suggested reading order

- **I am a teacher:** the README, then [TEACHER_SETUP.md](TEACHER_SETUP.md), then [../student/README.md](../student/README.md).
- **I want to understand how it works:** this page, then [STATUS.md](STATUS.md), then [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md) sections 1 to 4, then [TEACHER_ARCHITECTURE.md](TEACHER_ARCHITECTURE.md) and [STUDENT_KIT.md](STUDENT_KIT.md).
- **I want to contribute or maintain:** [../HANDOFF.md](../HANDOFF.md), [STATUS.md](STATUS.md), [FUTURE.md](FUTURE.md), [DOC_MAINTENANCE.md](DOC_MAINTENANCE.md), [../CONTRIBUTING.md](../CONTRIBUTING.md).
- **I want to know what comes next:** [FUTURE.md](FUTURE.md) and [future/README.md](future/README.md).
- **I want to learn why it is built this way:** [learning/README.md](learning/README.md).

## 4. Rules for these documents

- A reference document describes **built and applied** features in the present tense. Unbuilt work goes only in [FUTURE.md](FUTURE.md) or in a plan under `future/` or `notes/`, linked from it.
- Every plan's second line is its status header (Planned, Building, Built, Dropped); see [future/README.md](future/README.md).
- When every phase of a plan is built, its behaviour is written into a reference page and the plan moves to `archive/` with a one-line banner. A dropped plan moves there too. Nothing is deleted; git keeps the history.
- When a file moves, every link and path string in documents and tests is updated in the same change, and `tests/test_doc_links.py` must pass. If code (not tests) names the old path, leave a short **Moved** pointer there until the code is next touched.
- Each release updates [STATUS.md](STATUS.md), the changelog and, where a number changed, the specification. The test suite fails if a specification number disagrees with the code.
- Weekly upkeep follows [DOC_MAINTENANCE.md](DOC_MAINTENANCE.md).
