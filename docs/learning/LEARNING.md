# Learning guide: how this product was planned, decided and built

> **What this is.** A learning document for the owner. It retells how the class hosting platform grew, from the first public release (2026-10-26) to kit phase 2 (2026-12-12): what was planned, how it was meant to work, **why** that way, **when**, and where a plan changed from A to B. It ends with a decision log and a question bank to test yourself.
>
> **What it is not.** It is not an operating guide (that is [../TEACHER_SETUP.md](../TEACHER_SETUP.md) and [../../HANDOFF.md](../../HANDOFF.md)) and not the source of truth for behaviour (that is [../TECHNICAL_SPECIFICATION.md](../TECHNICAL_SPECIFICATION.md)). If this file and those disagree, they win.
>
> **How it was written (2026-12-12).** Every fact comes from the repository: `git log` of `main`, the pull requests #1 to #46, [../DECISIONS.md](../DECISIONS.md), [../FUTURE.md](../FUTURE.md), the plans in [../future/](../future/) and [../notes/](../notes/), `CHANGELOG.md` and `HANDOFF.md`. Where a sentence is my reading of the history rather than something written down, it is marked **(inferred)**. Dates are calendar days; pull request times are UTC.
>
> **Honest status line.** Everything built from 2026-12-09 onwards (AWS extras, master token, Playground, leads, app baseline, update bar, kit phase 2) is **merged on `main` but not yet applied or tested on the live platform**. The laptop steps are in the archived HANDOFF section 14 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`). Nothing in this document says a feature is tested unless the repository says so.

## Contents

1. [The product in one page](#1-the-product-in-one-page)
2. [How the work is done (the working model)](#2-how-the-work-is-done-the-working-model)
3. [Timeline: from the first release to kit phase 2](#3-timeline-from-the-first-release-to-kit-phase-2)
4. [Plan A to plan B: every switch, with its time frame](#4-plan-a-to-plan-b-every-switch-with-its-time-frame)
5. [Architecture: the main building blocks](#5-architecture-the-main-building-blocks)
6. [How conflicts were resolved](#6-how-conflicts-were-resolved)
7. [Decision log (owner decisions and defaults used)](#7-decision-log-owner-decisions-and-defaults-used)
8. [Patterns worth reusing in future products](#8-patterns-worth-reusing-in-future-products)
9. [Question bank (100 questions with answers)](#9-question-bank-100-questions-with-answers)
10. [Where to read more](#10-where-to-read-more)

---

## 1. The product in one page

**The problem.** A teacher wants many students to publish real web projects (a site, a small backend, AI features) without each student needing an AWS account, a credit card or deep cloud knowledge, and without the teacher losing control of access, cost and the shared AWS account. Hosted platforms (Vercel, Railway) do not give per-student expiry, hard usage caps or a teacher-owned off switch (specification section 1.1).

**The answer, in three parts.**

| Part | What it is | Where it lives |
|---|---|---|
| **The platform** | What runs in the teacher's own AWS account: student sites (S3 behind CloudFront), the portal (teacher and student pages), the API functions (Lambda), data (DynamoDB), optional features | `template.yaml`, `lambda/`, `web/`, `config/settings.json` |
| **The teacher tooling** | Install, plan and apply, verify, export and import, destroy, editor tools. Shipped as one package on GitHub Releases, run with `npx` | `setup.mjs`, `installer/`, `teacher-mcp/` |
| **The student kit** | A starter project with rules for AI editors, a one-command deploy, helpers (class AI, storage, knowledge, agent, sign-in), add-ons and a small editor tool server. It keeps itself in step with the teacher's portal | `starter/`, `student/` |

A fourth part grew alongside from 2026-11-19: the **Chatwoot agent platform** (WhatsApp-style business bots answering from a business's books, managed from a separate "Studio" app). It shares the AWS stack and many helpers but serves businesses, not students. This guide covers it briefly; its own story is in [../ARCHITECTURE.md](../ARCHITECTURE.md) and [../CHATWOOT_ADAPTER.md](../CHATWOOT_ADAPTER.md).

**Who can do what.** The teacher has full AWS access in their own account. A student has **no AWS access at all**: only a token (`mds_...`). Every feature is installed once and is **off for every student** until the teacher switches it on for that student; the server enforces it.

**One version.** Since 2.0.0 (2026-10-28) the platform, the kit and the editor package share one number (`VERSION`, now `2.20.0`, unreleased). The teacher's portal is the only authority on versions: students never choose one.

---

## 2. How the work is done (the working model)

This is as much a part of the architecture as any AWS resource, because it decides what can go wrong.

| Rule | Why it exists | Where written |
|---|---|---|
| Build, test and open PRs in the cloud (Claude sessions); **never run AWS `plan` or `apply` from the cloud** | The cloud has no access to the owner's production account, and should not: a mistake there takes every student site down | Project instructions; `HANDOFF.md` section 4 |
| The owner runs `plan`, reviews it, then `apply` on the laptop | A change set is shown first; `apply` is bound to that exact plan id. A plan that would replace or remove data is refused | `TEACHER_ARCHITECTURE.md` section 4 |
| After each batch: PRs merged **in order** with CI green, and `HANDOFF.md` updated with what changed, new AWS resources or permissions, the exact laptop steps and a post-apply checklist | Stacked PRs merged out of order once left work on side branches (see section 4, switch 19) | Project instructions |
| A plan document first for anything non-trivial, with numbered **decisions for the owner** and a **recommended** answer each | The owner can be away for hours; work continues on the recommended answer, and only real choices wait | Every file in `docs/future/` |
| New features are **add-ons, off by default**, and never remove an older feature | Old students' apps must keep working; the owner said "don't delete older features, ask before anything conflicting" (2026-12-10) | `PLAYGROUND_PLAN.md`, `APP_BASELINE_PLAN.md` |
| No keys, account numbers, domains, e-mail addresses or tokens in the repository | The repository is public; tests enforce the shapes they can (`tests/test_no_identifiers.py`) | `HANDOFF.md` section 4 |
| A teacher's platform never updates by itself | A bad release must not hit a live class | `HANDOFF.md` section 4 |

**The rhythm you can see in the history (inferred):** owner asks a question in the project chat, a thread writes a plan with research and decisions (one PR, "plan only"), the owner answers one or two decisions and says "proceed", the thread builds in small PRs (one per phase), and a final PR updates `HANDOFF.md`. Examples: Playground (#21), leads (#22), app baseline (#23 to #30), update strategy (#34 then #37), kit phase 2 (#39 then #40 to #46).

---

## 3. Timeline: from the first release to kit phase 2

The history has six eras. The first four are before the project threads; the last two are the work discussed in this project, so they get the most detail.

### Era 0. The MVP baseline (before 2026-10-26)

- The technical specification records a **1.0 (MVP) baseline on 2026-10-23**: teacher and student sign-in, expiring tokens, static sites, one custom domain, one backend function per student behind a gateway, a capped AI key per student, GitHub deploys, operations (alarms, versioning, backups). Goals G1 to G8 in specification section 1.2.
- **Why serverless (inferred from the spec and `AWS_LEARNINGS.md`):** a class is idle most of the day. CloudFront + S3 + Lambda + DynamoDB on demand cost almost nothing at rest, and each student's backend is its own Lambda function (`sd-<slug>`) with a logs-only role, so one student cannot reach another.

### Era 1. Public release and the teacher tooling (2026-10-26 to 2026-10-31)

| Date | What happened | The thinking |
|---|---|---|
| 2026-10-26 | Release 1.0.0 to 1.2.1 in one day: guided install that lists AWS profiles and confirms the account before creating anything, CloudShell-ready resumable install, `verify` with a sample site, `destroy` that cleans completely, custom domains as part of install | A teacher is not an AWS expert. Every step must say what it is about to do, be resumable, and be provable from the outside (`verify` publishes a throwaway site) |
| 2026-10-26 | "Every feature installed by default (off per student)" | Plan A was "install only what you use". Plan B: install everything, switch per student. One stack shape for every teacher is easier to update and test (inferred) |
| 2026-10-27 | "Kit follows the teacher's platform automatically; token only in the project" | Students should never manage versions. The kit syncs its own files from the portal before each deploy, and the old copies go to `.kit-backup/` |
| 2026-10-28 | **Release 2.0.0: one version for the platform, the kit and the editor package** | Separate version numbers (kit 1.7.0, MCP 1.0.1, platform 1.2.x) created "which kit goes with which platform" confusion. One number removes the question |
| 2026-10-30 | Security: checkov, CodeQL, Scorecard, Dependabot; actions pinned to commit SHAs; releases signed with Sigstore | A teacher runs this code with admin rights in their own account, so the supply chain is the biggest risk |
| 2026-10-31 | Functions can no longer write `portal/`; the student kit is **signed with a KMS key** (F1); signed manifest of every published file | A student's backend must never be able to change the kit every other student downloads |
| 2026-10-31 | Cache rule: a stale site lives at most a day; a failed invalidation warns instead of failing the publish | Availability beats perfect freshness; a publish should not fail because of a CDN hiccup |

### Era 2. Student features (2026-11-01 to 2026-11-19)

| Date | What happened | The thinking |
|---|---|---|
| 2026-11-01 | **Background jobs** (a second function for work longer than a request), proven on real AWS the same day | A web request has a 29 s ceiling; students need longer work without servers |
| 2026-11-01 to 11-03 | **Class knowledge** (books a student's app answers from): page-aware chunking, BM25 plus float16 vectors (hybrid search), PDF reading with a vendored, hash-checked `pypdf`; release 2.2.0 | Build the core ourselves with the standard library so the teacher installs nothing; learn from a real NCERT PDF (page breaks, roman numerals) |
| 2026-11-02 | AI patterns in the kit: `class_agent` (budgets, guardrails, trace, human approval), `class_quality` (answer cache, feedback, evaluate) | Students' AI editors copy patterns. Give them safe patterns to copy |
| 2026-11-06 to 11-07 | **Traces** T0 to T7: a step-by-step record of every answer, numbers only by default, 90-day retention, a Traces tab, daily numbers | You cannot improve AI answers you cannot see; but students may be minors, so privacy levels come first |
| 2026-11-07 | **Compute worker**: one optional EC2 machine for the teacher's heavy checks. Built W1 to W4 (per-student access levels and a job queue), then **removed W3/W4 the same day** | See section 4, switch 3: over-engineering caught early |
| 2026-11-08 | Docs overhaul: nine obsolete documents removed (about 300 KB) | Documentation that disagrees with the code is worse than none |
| 2026-11-09 | Alert e-mail and monthly budget asked at install; backups include knowledge; **backend capacity follows the account's Lambda limit**; **project sync** (students keep source files on the platform, team projects); add-ons (2.4.0); one **settings registry** (2.5.0) | Operations and cost safety became part of install, not an afterthought |
| 2026-11-10 to 11-11 | Backend limits raised to AWS ceilings (27 s, 3008 MB); installable sites (2.6.0, 2.7.0) | |
| 2026-11-13 | **Sign in with Google for student apps** (2.8.0 to 2.10.0): one class Cognito pool, one client per app | Tested live with a real Google account. Found: creating the pool with tags needs a permission the deploy role lacks, so create without tags |
| 2026-11-18 to 11-19 | Students sign in with Google to the portal, project cards, people on a project by e-mail (2.11.0) | Moving from "a token per student" towards "people and projects" |

### Era 3. The agent platform for businesses (2026-11-19 to 2026-12-07)

This era built the Chatwoot adapter (receive a signed webhook, answer from a business's books, hand over to a person), Studio's admin API, test suites, a central safety suite with a "Make live" gate, conversation memory, media library, extras (client corrections), orchestrator (one number, several departments), traces for businesses, Google Sheets and Drive tools, lead and intent counters, and releases 2.12.0 to 2.17.0. Key lessons are in section 4 (switches 5 to 10) and in `DECISIONS.md`. Two ideas from here came back later for students: **leads** and **built-in Help and Feedback** (2026-12-07, release 2.17.0).

### Era 4. Students without a laptop (2026-12-02 to 2026-12-08)

| Date | What happened | The thinking |
|---|---|---|
| 2026-12-02 to 12-04 | Student page rework; **a person's own token copied from the project card**; students see the teacher's settings and **ask** for changes (never change them) | Fewer steps for a student; the teacher stays the only one who changes limits |
| 2026-12-05 | Teacher's **student view** (the real student page, new tab, one-hour session) | The teacher must see exactly what a student sees to support them |
| 2026-12-08 | "One-repo student site" plan: the owner changed S1/S2 so **student sites live in a separate repo**, not the platform repo. Proof: push to `main` deploys with the repo secret `PORTAL_TOKEN`; environment secrets do not work | Keep student code out of the platform repository (security scans, history) |
| 2026-12-08 | "New student site" button plan, then **put on hold**; owner chose the **Claude connector** for students instead (P1 built and proven 2026-12-09: a test student signed in from claude.ai with the class token and saw the site status) | A student needs only Claude and their token: no GitHub, no laptop |
| 2026-12-08 | Portals become installable as **one app**, phone layout, **no service worker** | Private pages and tokens must never be cached on a phone |

### Era 5. Project threads, part 1: control and growth features (2026-12-09 to 2026-12-10)

From here the work happened in project threads, each with a plan and owner decisions.

| Date (UTC) | Plan / build | PRs | What and why |
|---|---|---|---|
| 2026-12-09 | **Teacher-approved AWS extras** ("user apps vs admin apps") | #9 plan, #10 R1, #11 R2, #16 R3+R4 (merged 2026-12-10) | A student's AI drafts a request for more platform (a schedule, a queue, later a table, bucket, e-mail); the **server** validates it against a catalogue, renders the CloudFormation itself, shows a plan, and the teacher approves **by plan id**. The app's extras live in their **own small stack** (`<stack>-app-*`), not in the platform stack. Owner decision D1: **catalogue plus proposals** |
| 2026-12-09 | **Master token** shown to the teacher | #13 plan+build, #17 | Owner D1: **derive** the token (`HMAC` of a nonce with a key from the signing secret) rather than KMS-encrypt it. Same pattern as the card token, no new AWS resource |
| 2026-12-09 | Every new app gets its own **logo** (kit 2.19.0), optional logo ideas from a vector model (off) | #12, #14, #19 | The student's AI editor draws SVG and checks it on a contact sheet (16 px, dark, round mask). An SVG with a script is an error |
| 2026-12-10 | **Playground**: one click from an approved project to a ready private GitHub repo | #21 (plan and build together) | A teacher-owned GitHub App creates the repo, commits the kit, binds the repo id to the project and invites members. Owner D1: deploy with **GitHub OIDC**, no token stored in GitHub. Replaces the "New student site" button plan |
| 2026-12-10 | **Lead analytics**: lead card on student sites, one Leads tab for the teacher | #22 (plan + L1) | Owner's idea was a timed popup; the plan improved it: also capture the site's **own forms**, record **where the lead came from** (UTM, `fbclid`, `gclid`), and decide **whose lead it is** before collecting a phone number. Off by default, per project |
| 2026-12-10 | **App baseline**: standard features every student app should have | #23 plan, #24 to #30 phases A to G | A kit-managed shell (`frontend/src/platform/`), 404, crash screen, legal pages, share tags, account pages, forms helper. Owner D1: block a short core list, warn for the rest. D2: profile and settings in class storage with a `localStorage` fallback |
| 2026-12-10 | **Google Play** feasibility | #31 (plan only) | Yes, as a TWA (Trusted Web Activity) wrapping the site. The hard part is not technical: account type, D-U-N-S, content policy, children's rules. Recommended one **organisation** account for the institute |
| 2026-12-10 | **Beta readiness**, ranked Critical / Medium / Low | #32 (plan only) | "The platform has more features than it has proof." The top items are apply-and-test, cost brake, Lambda limit, leaving the Free plan, restore drill, privacy for minors, abuse path, teacher lockout |

### Era 6. Project threads, part 2: updates, Playground modes and kit phase 2 (2026-12-12)

| Time (UTC) | Plan / build | PRs | What and why |
|---|---|---|---|
| 04:10 | Playground: **make the student side visible**, add a testing guide | #33 | The owner switched it on and saw almost nothing as a student. Cause: the only row was on the Google "Your projects" page, one grey line until the App was stored; the token page had nothing. Fixed with a project-page card, hints and a drawer warning |
| 04:13 to 04:32 | **Update strategy** for installed apps (PWA now, Play later), then U1 and U2 built | #34 plan, #37 build | Fact found: there is no service worker, HTML is `max-age=0, must-revalidate`, and publish invalidates CloudFront, so an installed app already loads the newest deploy **when opened**. The gap is an app left open. U1: `version.json` plus a "new version, tap to refresh" bar. U2: an API rule (expand, then contract) and a `minVersion` switch |
| 04:14 | Studio books keep their original file | #35 | |
| 04:28 | **Playground AWS mode** (save in AWS instead of GitHub) | #36 (plan only) | Storage is already solved by project sync. What GitHub gives that AWS does not is a browser editor, a build runner and an AI agent. Cloud9 and CodeCatalyst are closed to new customers; WebContainers needs a paid licence. So phase A = a mode toggle plus desktop editors, phase B/C after beta |
| 05:52 | Kit build fix: declare `process` in `vite.config.ts` | #38 | The kit build type-checks without `@types/node` |
| 06:17 | **Kit phase 2** plan with research and **one merged priority list** of every plan | #39 | The kit's weak spots were not missing libraries: ad-hoc CSS, no single data shape, no student tests, no backend route table, a toolchain one major version behind |
| 06:35 to 09:24 | Kit phase 2A built: K1 toolchain, K2 design system, K3+K4 schemas and data hook, K5 backend route table and JSON logs, K6 `npm test`, then HANDOFF | #40, #41, #43, #44, #45, #46 | Owner: "proceed with the plan implementation step by step with PRs". K7 (AI rules as skills) and 2B (K8 to K12) are not built |

---

## 4. Plan A to plan B: every switch, with its time frame

A switch is not a failure. Most of these happened because something was **measured** or **found live**, which is the point of building in small steps.

| # | When | Plan A | Plan B (what was done) | What triggered the switch |
|---|---|---|---|---|
| 1 | 2026-10-26 | Install only the features a teacher picks | Install every feature, **off per student** | One stack shape is easier to update and test; switching a student on needs no AWS change (inferred from the commit and `TEACHER_ARCHITECTURE.md` section 12) |
| 2 | 2026-10-27 to 10-28 | Separate versions for platform, kit and editor package | **One version for all three** (2.0.0) | Version mismatch confusion; a guard against "unbumped kit changes" was already needed |
| 3 | 2026-11-07 (same day) | Compute worker with four per-student access levels and a job queue (W3, W4 built) | **Removed**: teacher-only machine, no student access, no task mechanism until a task exists | Students already had Background Jobs; untrusted code next to class tools is a real risk; "building the mechanism first would repeat the over-engineering" (`COMPUTE_WORKER.md`) |
| 4 | 2026-11-07 | Default worker machine `c7g.xlarge` | `m7i-flex.large` | The AWS **Free plan** account may use only free-tier instance types (found live) |
| 5 | 2026-11-13 | Create the Cognito pool with tags | Create it **without tags** | Tagging needs a permission the deploy role does not have (found live) |
| 6 | 2026-11-20 to 11-21 | Bedrock (Claude, Nova) as a main model provider | **Bedrock parked**; Gemini stays live, Bedrock code kept as a selectable provider with fallback | Measured: every call failed with "Operation not allowed" or "account being verified", quotas were 0 on the Free-plan account |
| 7 | 2026-11-21 | Put every extra (client correction) in every prompt | **Retrieve extras by meaning**, newest first, above the books | The live suite fell from 32/32 to 28/32 (welcome, off-topic, stuck hand-over broke); after the change it went to 30/32 |
| 8 | 2026-11-24 | Knowledge quality: Docling first | Model reads the document natively; then **document mode** (send the whole PDF for small shelves) first; Docling became phase 8 | Simpler and cheaper for small documents; Docling kept as the fallback path |
| 9 | 2026-11-27 | A "conversation" is the whole chat; a time note for the model | **Time handled in code first** (30-minute follow-up window, greeting rule), the model only gets a note | Found live: a "Hi" 20 hours after a fees question was searched as "fees ... Hi" and got the wrong answer. The search query is built by code before any model runs |
| 10 | 2026-11-21 | Use an agent framework or all-in-one platform | **Build the agent core ourselves**, buy only commodity parts | Frameworks do not give multi-business isolation, immutable versions, client teaching or regression suites |
| 11 | 2026-12-08 | Student sites in the platform repo (one-repo plan S1/S2) | **Separate repo** for student sites | Owner's change: the platform repo keeps no student code |
| 12 | 2026-12-08 | "New student site" button for students | **Claude connector** for self-service (button kept as a GitHub-user option, later replaced by Playground) | A student needs only Claude and a token: no GitHub, no laptop |
| 13 | 2026-12-08 | Claude connector as a new Lambda function | Served by the **existing portal function** | The portal function already reads tokens and publishes; a new function would need a copy of its permissions |
| 14 | 2026-12-09 | Master token: KMS-encrypt (B) | **Derive it** (A) | No new AWS resource or permission; a stolen signing secret already means full teacher access either way |
| 15 | 2026-12-09 | AWS extras: catalogue only, or free-form AI-written infrastructure | **Catalogue plus proposals** (D1) | The server must decide, not the AI; proposals are free text, never planned, so new needs are visible without being executable |
| 16 | 2026-12-10 | Playground deploys with the student's token as repo secret `PORTAL_TOKEN` (what worked on 2026-12-08) | **GitHub OIDC** trade for a 30-minute `mdg_` token (D1) | A repo secret is readable by any collaborator through a workflow, needs libsodium to write, and must be rewritten on every new token or member change |
| 17 | 2026-12-10 | Playground needs a kit change and version bump | **No kit change**: leave the kit's `deploy.yml` out of Playground repos and add `playground-deploy.yml` | The kit's sync leaves a deleted file deleted, so the old students see no change |
| 18 | 2026-12-10 | Lead capture as a timed popup | Corner card **plus** `data-lead` on the site's own forms, with source tracking and consent text stored per lead | Real marketing data and consent; minors as site owners see masked contacts |
| 19 | 2026-12-10 | Stacked PRs (each phase on the previous branch) | Merged by hand into `main`, then the rule **"merge in order, CI green"** and a single `HANDOFF` sequence | #25 and #30 were merged into their stacked branches, not into `main`, and the owner had to merge remote branches by hand (`BETA_READINESS_PLAN.md` section 2) |
| 20 | 2026-12-08 then 2026-12-12 | No service worker anywhere | Still none now; a **safe network-first service worker** (U3) only with the Play work | The update plan found apps already fetch fresh HTML on open; a service worker adds offline but also stale-app risk |
| 21 | 2026-12-12 | Playground "save in AWS" with a browser editor like Cloud9 | Phase A: **mode toggle + desktop editors + project sync**; browser editor and build runner decided after beta | Cloud9 and CodeCatalyst closed to new customers; WebContainers needs a paid licence |
| 22 | 2026-12-12 | Accept Dependabot's jump (PR #1, then #42: TypeScript 7) | **Hand-made K1**: React 19, Vite 8, TypeScript stays 5.9 for a term (K-D4, K-D9) | Four majors at once is hard to review; TS7 held back one term |
| 23 | 2026-12-12 | Owner: "kit phase 2 first, Play and infra a week later"; Critical = student facing | Agreed, with two changes: owner-side items (apply, Lambda limit, Free plan, branch protection) run **in parallel**; Critical = "who is hurt if it is missing at beta" | Lambda limit and the first live apply have lead time; infra failures land on students |

---

## 5. Architecture: the main building blocks

### 5.1 The AWS stack (the platform)

```
                 visitors                          teacher / students                       GitHub Actions
                    |                                     |                                       |
       <slug>.<domain>   custom domain          deploy.<domain> (portal)                         |
                    |          |                          |                                       |
   CloudFront: sites   multi-tenant           CloudFront: portal  ------------------------------- +
   + RouterFunction    distribution                 |        \
        |      \            |                   portal/ in S3   /api/*  -> DeployApi -> DeployFunction (lambda/app.py)
   sites/ in S3  /api/* -> BackendApi -> GatewayFunction -> sd-<slug> (one function per student backend)
                                               |                              |
                                          TokensTable (DynamoDB)     S3, SSM, Secrets Manager
   Optional, each behind a switch: StorageApi + StudentDataTable, knowledge, jobs, traces, leads,
   compute worker, Chatwoot adapter. Daily SweeperFunction; CloudWatch alarms -> SNS e-mail.
```

**Why it is shaped this way:**

- **One CloudFront for all student sites** with a wildcard host and a small function that maps `<slug>.<domain>` to `sites/<slug>/`. Adding a student is a database row and a folder, not an AWS resource.
- **The gateway is the only door to student code.** `GatewayFunction` runs nine checks (switch on, not expired, run allowance, in-flight limiter...) before invoking `sd-<slug>`. A student function has a logs-only role (`StudentSandboxRole`).
- **One DynamoDB table (`TokensTable`)** with prefixed keys (`tok#`, `cred#`, `card#`, `rr#`, `ra#`, `fb#`...). On demand, point-in-time recovery on. New features usually add an item type, not a table.
- **Features are CloudFormation parameters that default to off** (`StorageEnabled`, `KnowledgeEnabled`, `ChatwootEnabled`...). Absent from the stack until switched on.
- **The account's Lambda concurrency limit is 10** today, which means about 3 backend requests at once. This is the top capacity risk for a class (Beta C3).

### 5.2 The teacher tooling

One **engine** (`installer/engine.mjs`) and several thin front ends (terminal `setup.mjs`, teacher MCP for editors, `npx` entry). It shells out to the AWS CLI instead of the SDK, so the package has **zero dependencies** (about 650 KB). Updates are **plan, then apply bound to the plan id**. Deleting the platform is terminal-only with a typed phrase, never an editor tool, because a hidden instruction could trigger it. The local state is a cache that can be rebuilt from the live stack; if a plan lists removing a live feature, the local state is stale (`HANDOFF.md` gotchas). Full story: [../TEACHER_ARCHITECTURE.md](../TEACHER_ARCHITECTURE.md).

### 5.3 The student kit

A React + Vite frontend and an optional Python or Node backend, plus `AGENTS.md` rules for AI editors, `npm run check` (the checker that blocks a deploy on errors), `npm run deploy`, helpers and add-ons. Layers of enforcement: rules the AI reads, the checker, the server's own checks.

- **Kit-managed vs student-owned.** Kit files are hash-checked and replaced on sync (old copies to `.kit-backup/`); student files are never overwritten. The app baseline (2026-12-10) put the shell in a managed folder `frontend/src/platform/` so **one kit update improves every app**, while `site.json` and legal pages stay the student's.
- **Kit phase 2A (2026-12-12)** strengthened the backbone with **almost no new packages**: React 19 + Vite 8 under a supply-chain guard (`.npmrc` with install scripts off and exact versions, Dependabot waits 3 days), design tokens and 19 accessible components, one JSON schema per data shape shared by page and backend, a tiny data hook with an API address check, a backend route table (`class_app`) and JSON logs (`class_log`) in the standard library, and `npm test`. Popular heavier choices (Tailwind + shadcn, Zod, TanStack Query, Playwright) are planned as **add-ons**, not defaults.
- **Why few packages:** a small, hash-checked kit that an AI editor cannot break by "upgrading" a dependency; supply-chain attacks on npm are a security issue, not taste (`KIT_PHASE2_PLAN.md` section 3.7).

### 5.4 The portal (teacher and student pages)

Plain HTML and JavaScript in `web/`, served from S3 by CloudFront, talking to `DeployFunction`. The teacher page has tabs (tokens and projects, Requests, Usage, Traces, Leads, Student view) and a project drawer. The student page is reached by token or by Google sign-in ("Your projects"). Both install as **one** PWA with a shared phone layout and **no service worker**.

### 5.5 Class storage, knowledge, jobs, AI

| Block | One-line idea | Why this design |
|---|---|---|
| **Class AI** | One capped key per student (OpenRouter or Gemini), switched on per student | The teacher controls spend per student; the key never reaches the browser |
| **Class storage** | Capped per-student data and files through `StorageApi` | Students get a database without an AWS account; isolation by key prefix and caps |
| **Class knowledge** | Books (PDF, text) a student's app answers from, hybrid search with page and source, a teacher-built class library | Answers with citations; built in the standard library so the teacher installs nothing |
| **Background jobs** | A second function for work longer than a request | 29 s request ceiling |
| **Project sync** | Students keep their source files on the platform (`npm run push / pull`), team projects | The "AWS repo"; later the base of Playground AWS mode |

### 5.6 Identity and tokens

- **Teacher:** username and password (salted scrypt hash in SSM).
- **Student master token** `mds_...`: only its hash is stored. Since 2026-12-09 new tokens are **derived** (`mds_` + `HMAC-SHA256(K, nonce)[:16]`) so the teacher can show them again; older projects say "not stored".
- **Person tokens** `mdp_...` (a member's own token, copied from the project card) and **card tokens**, also derived from a nonce.
- **Playground deploy token** `mdg_...`: 30 minutes, given in exchange for GitHub's OIDC token.
- **Sign in with Google** both for the portal (students see their projects) and, separately, for the apps students build (one class Cognito pool, one client per app).

### 5.7 Teacher-approved AWS extras (user apps vs admin apps)

```
student's AI drafts infra/requests/x.json  ->  portal validates against the catalogue (server decides)
  -> renders the app's own CloudFormation  ->  change set = plan with a plan id
  -> teacher sees the plan in the Requests tab  ->  approves BY PLAN ID  ->  execute only that plan
  -> daily: measure spend, warn at 80 %, pause at the cap (resource stays, use goes), remove 30 days after expiry
```

Key ideas: the AI's text is shown to the teacher as **quoted student text, never as instructions**; the portal may only touch `<stack>-app-*` stacks; tables and buckets have `DeletionPolicy: Retain` (data leaves the stack, never the account). Default caps: 5 USD per app, 50 USD per class (D6). **Risk noted:** keep admin apps off until R3 (caps) is live-tested.

### 5.8 Playground (GitHub mode, and the planned AWS mode)

Deep dive (theory, the real GitHub calls, lessons, exercises): [PLAYGROUND_LEARNING.md](PLAYGROUND_LEARNING.md).

- **GitHub mode (built, #21, #33):** teacher-owned GitHub App -> private repo in the class org named after the site -> kit committed -> members invited -> the repo's workflow trades GitHub's OIDC token at `POST /api/student/github-deploy` for a 30-minute `mdg_` token and runs the unchanged `portal-deploy.mjs`. Hand-over only unbinds (a GitHub App cannot transfer repos). Not yet tried on real GitHub and AWS.
- **AWS mode (plan only, #36):** per-project toggle "save in GitHub or AWS"; phase A = project sync + `npm run login` / `pull` + desktop editors, no AWS change. GitHub mode is never removed.

### 5.9 Leads

A lead card (corner card on scroll, time or exit intent; never full-screen on phones) and `data-lead` on existing forms, injected **at publish** when the teacher's per-project switch is on (no student setup). Stored in a new `LeadsTable` behind its own function and API throttle, with consent text versioned per lead, 180-day retention, spam layers, and a teacher **Leads** tab (inbox, status, notes, CSV). Students see counts and masked contacts. Where it meets your marketing work: tag each campaign link with UTM; the tab records `utm_source`, `utm_campaign`, `fbclid` and `gclid`, so you can see which Meta or Google ad produced real admissions.

### 5.10 Update strategy

| Layer | How an installed app gets new code |
|---|---|
| Today (no service worker) | HTML is `max-age=0, must-revalidate`; publish invalidates CloudFront; opening the app loads the newest deploy |
| U1 (built) | `version.json` checked when the app returns to the foreground; a "new version, tap to refresh" bar (tap, not auto reload, so a half-filled form is never lost) |
| U2 (built) | API rule: expand first, contract after 7 days; `minVersion` is the only forced reload |
| U3 (with Play) | Safe network-first service worker: offline page only, versioned caches, a `sw-reset.js` kill switch, 7-day grace for old hashed files |
| U4 (with Play) | Play shell routine: `versionCode`, yearly target SDK, staged rollout, `assetlinks.json` check |

### 5.11 Google Play (plan only)

TWA with Bubblewrap; one **organisation** account for the institute (no 12-tester rule, students under 18 can be published because the institute is the developer); `assetlinks.json` written at publish; a site with an Android record is **never archived** by the sweeper; build pipeline in a private `android-apps` repo started through the Playground App. Phase 0 (D-U-N-S, Play account) is the owner's and has weeks of waiting.

---

## 6. How conflicts were resolved

These are the recurring tensions and the rule that settled each.

| Tension | How it was settled | Example |
|---|---|---|
| **New feature vs old students' apps** | Add-on, off by default, keyed on a marker; never delete older features | App baseline keys on `appBaseline` or share tags; Playground left the kit untouched |
| **AI convenience vs safety** | The AI drafts, the **server decides**, a human approves the exact plan | AWS extras approved by plan id; deleting the platform is terminal-only |
| **Teacher control vs student freedom** | Students see settings and **ask**; only the teacher changes | My settings requests (2026-12-04); extras requests |
| **Security vs ease of setup** | Prefer short-lived, derived or federated credentials over stored secrets | Playground OIDC over `PORTAL_TOKEN`; master token derived, no KMS |
| **Cost vs capability** | Caps everywhere, measured daily, pause keeps the resource and removes the use | R3 caps; class AI dollar caps; compute worker monthly hours cap |
| **Popular library vs tiny core** | Core stays tiny and hash-checked; popular choices become add-ons | K-D1 (own components core, Tailwind add-on), K-D3 (JSON Schema core, Zod add-on) |
| **Freshness vs offline** | Network-first; no cached private pages | No service worker on portals; U3 only offline page |
| **Speed of building vs proof** | Build in small PRs, but apply and live-test before stacking more | Beta C1; kit phase 2 opinion "apply 2.20.0 before stacking 2.21.0" |
| **Owner's idea vs a better variant** | The plan says honestly what to change, then builds the owner's goal | Leads (popup to consent-aware capture); kit phase 2 sequencing (agree with two changes) |
| **Real-world measure vs theory** | Measure live, write the number down, keep the decision | `extrasMinScore` stays 0.6 (measured: 0.61 to 0.87 for real matches) |
| **Plan conflicting with existing code** | Ask before anything conflicting (owner's rule 2026-12-10); otherwise build on the recommended default and say so | Playground D2 to D9; update UD2 to UD4 |

---

## 7. Decision log (owner decisions and defaults used)

"Owner" = decided by the owner in the thread. "Default" = the plan's recommended answer used because the owner said to proceed on defaults or had not answered yet. "Open" = still waiting.

| Date | Area | Decision | Who |
|---|---|---|---|
| 2026-10-28 | Versions | One version for platform, kit and editor package | Owner (release 2.0.0) |
| 2026-11-06 | Traces | 90 days retention for everything; teacher reminders and one download | Owner |
| 2026-11-07 | Compute worker | Remove per-student access and job queue; teacher-only | Owner and Claude (commit) |
| 2026-11-21 | Agents | Build the agent core ourselves; extras by meaning; `extrasMinScore` 0.6; Bedrock parked | Owner approved plan (D1, D2 = A) |
| 2026-12-03 | People | Add a person by e-mail, they copy a token from the card | Owner approved with recommendations |
| 2026-12-06 | Drive media | Photos only, videos refused for now; catalog photos through the media library (option A) | Owner |
| 2026-12-07 | Help and feedback | D1 to D5 for docs and feedback | Owner |
| 2026-12-08 | Student sites | Separate repo for student sites (S1, S2 changed) | Owner |
| 2026-12-08 | Students | Claude connector, option A; C1 to C4 on recommendations | Owner |
| 2026-12-08 | Portals | One install app, no offline, reuse kit icon | Owner |
| 2026-12-09 | AWS extras | D1 catalogue plus proposals | Owner |
| 2026-12-09 | AWS extras | D2 Adjust applies at once; D3 teacher's apps still get a plan; D4 grant = token end date; D5 no approval from teacher MCP; D6 5 USD app / 50 USD class; D7 `schedule` and `queue` first; D8 requests committed to `infra/requests/` | Default |
| 2026-12-09 | Master token | D1 derive (option A) | Owner |
| 2026-12-09 | Master token | D2 to D7: masked by default, log line per reveal, rotate = revoke and remake, no password re-entry, no members' card tokens, nothing for revoked | Default (owner asked for recommended) |
| 2026-12-10 | Playground | D1 GitHub OIDC; "everything as an add-on, don't delete older features, ask before anything conflicting" | Owner |
| 2026-12-10 | Playground | D2 existing org; D3 GitHub App; D4 private repos, $0-stop Actions budget; D5 site name then `-2`; D6 archive, hand-over by request; D7 `main` only; D8 teacher switch; D9 Claude Code web, Codespaces, github.dev | Default |
| 2026-12-10 | Leads | Build behind a per-project teacher switch | Owner |
| 2026-12-10 | Leads | D1 lead belongs to the site and the institute named in the notice; D2 students see counts and masked contacts; D3 script added at publish; D4 to D9 (trigger, fields, 180 days, own table, daily digest, spam layers) | Default, **D1 still open** (Beta C6) |
| 2026-12-10 | App baseline | D1 block a core list of five, warn for the rest; D2 class storage with `localStorage` fallback | Owner |
| 2026-12-10 | App baseline | D3 managed core; D4 no e-mail in beta; D5 visit counts from CloudFront logs; D6 platform legal template; D7 CSP report-only for a term | Default |
| 2026-12-10 | Google Play | P1 organisation account; P2 TWA with Bubblewrap; P3 18+ or 13+; P4 teacher picks a pilot app; P5 private `android-apps` repo; P6 `org.<institute>.apps.<slug>` | **Open** (recommended) |
| 2026-12-10 | Beta | B1 own institute first; B2 13+ with parent notice; B3 2FA optional; B4 automatic brake for extras and worker, button for backends and AI; B5 staging in a second account | **Open** (recommended) |
| 2026-12-12 | Updates | UD1 build U1 and U2 now | Owner ("proceed U1 and U2") |
| 2026-12-12 | Updates | UD2 tap to refresh; UD3 7 days old files; UD4 7 days before removing an API field | Default |
| 2026-12-12 | Playground AWS mode | D1 to D5 (phase A now, default mode, phase B after beta, no auto copy, zip download) | **Open** (recommended) |
| 2026-12-12 | Kit phase 2 | "Proceed with the plan step by step with PRs"; K-D1 to K-D9 on recommended defaults | Owner + Default |
| 2026-12-12 | Playground | Parked after a live test: token paste stays the main way; Playground kept but off, on per project only when useful (no revert). Token vs tokenless flows: `docs/archive/plans/PLAYGROUND_PLAN.md` section 0 | Owner |

---

## 8. Patterns worth reusing in future products

1. **One engine, thin front ends.** Put all behaviour in functions that take a context and return plain data. Terminal, editor tools and tests are just callers.
2. **Plan, then apply bound to the plan id.** Whoever approves sees exactly what will run, and nothing else can run.
3. **Off by default, on per user.** Install once, switch per person. The server, not the client, enforces it.
4. **The server decides, the AI drafts.** Treat AI text as quoted user input. Re-validate every id against a catalogue.
5. **Derive instead of store** where you can (HMAC of a nonce), and **federate instead of share** secrets (OIDC).
6. **Managed core, user-owned content.** Hash-check what you manage; never overwrite what the user owns. One update then fixes everyone.
7. **Caps, measured, with a pause that keeps data.** A budget e-mail is a warning, not a brake.
8. **Measure live, write the number down.** Decisions like `extrasMinScore = 0.6` carry the measurement with them.
9. **Plan documents with numbered decisions and a recommended answer.** Work never stalls on a person who is away.
10. **Honest status words.** Built, merged, applied, live-tested are four different states. Most bugs were found at "applied".
11. **Simplify when the need is already met.** The compute worker removal is the model: delete what a simpler existing feature already covers.
12. **Ask "who is hurt, and how badly, if it is missing" to rank work**, not "which side of the code is it on".

---

## 9. Question bank (100 questions with answers)

Each answer names the time frame and where it came from. Try to answer before reading.

### 9.1 Product and scope

**Q1. What problem does the platform solve, in one sentence?**
A teacher lets many students publish real web projects without AWS accounts, while keeping control of access, cost and the AWS account. (Spec 1.1, baseline 2026-10-23.)

**Q2. Why not just give students Vercel or Railway?**
They do not offer per-student expiry, hard usage caps or a teacher-owned off switch. (Spec 1.1.)

**Q3. What are the three parts of the product?**
The platform (AWS stack), the teacher tooling (installer, plan/apply, MCP) and the student kit. (`docs/README.md` section 1.)

**Q4. Whose AWS account does the platform run in?**
The teacher's own. Each teacher gets their own copy. (`TEACHER_ARCHITECTURE.md` section 1.)

**Q5. What does a student hold instead of AWS credentials?**
A token (`mds_...`, or a person token `mdp_...`). Only its hash is stored, and it expires. (`docs/README.md`.)

**Q6. What is the fourth, separate product that grew in the same repository?**
The Chatwoot agent platform for businesses (WhatsApp-style bots managed from Studio), from 2026-11-19. (`docs/ARCHITECTURE.md`.)

**Q7. What is listed as a non-goal of the platform?**
SQL databases for students, server-side rendering, long-running processes, websockets, several teacher accounts, student self-registration, billing, among others. (Spec 1.3.)

**Q8. What is the current version, and is it released?**
2.20.0 in the repository, unreleased. The last release in `CHANGELOG.md` is 2.17.0 (2026-12-07). (`VERSION`, `CHANGELOG.md`, 2026-12-12.)

### 9.2 Working model

**Q9. Why are AWS `plan` and `apply` never run from cloud sessions?**
Cloud sessions have no access to the production account and must not: a mistake there takes every student site down. The owner runs them on the laptop after review. (Project instructions; `HANDOFF.md` section 4.)

**Q10. What must happen after each batch of work?**
PRs merged in order with CI green, and `HANDOFF.md` updated with what changed, new AWS resources or permissions, the laptop steps and a post-apply checklist. (Project instructions.)

**Q11. Why does every plan end with "decisions for the owner" and a recommended answer?**
So work continues on the recommended answer while the owner is away, and only real choices wait. (Pattern across `docs/future/`, 2026-12-09 onwards.)

**Q12. What did the owner say on 2026-12-10 that became a standing rule?**
"Proceed with all of the plan as an add-on, don't delete older features, ask before anything conflicting." (Playground memory, 2026-12-10.)

**Q13. Why are private facts (account numbers, domains) kept out of the repo, and how is that enforced?**
The repository is public. `tests/test_no_identifiers.py` and `test_template_ops.py` reject account-number, domain and e-mail shapes. (`HANDOFF.md` sections 4 to 6.)

**Q14. Why should a teacher's platform never update by itself?**
A bad release must not hit a live class; updates need broad rights in the teacher's account. Plan and apply by a human instead. (`TEACHER_ARCHITECTURE.md` section 12.)

**Q15. What is the difference between "merged", "applied" and "live-tested"?**
Merged = on `main`. Applied = the owner ran `apply` so AWS runs it. Live-tested = proven on real AWS with the test guides. Everything since 2026-12-09 is merged but not applied. (`KIT_PHASE2_PLAN.md` 8.4, 2026-12-12.)

**Q16. What went wrong with stacked PRs on 2026-12-10, and what is the lesson?**
#25 and #30 were merged into their stacked branches, not into `main`, so the owner merged branches by hand. Lesson: merge in order into `main`, CI green, one HANDOFF sequence. (`BETA_READINESS_PLAN.md` section 2.)

### 9.3 AWS architecture

**Q17. Why one CloudFront distribution for all student sites?**
A wildcard host plus a router function maps `<slug>.<domain>` to `sites/<slug>/`, so a new student is a row and a folder, not a new AWS resource. (Spec 2.2, 2.3.)

**Q18. What is the only door to a student's backend code?**
`GatewayFunction` behind `BackendApi`, which runs its checks before invoking `sd-<slug>`. (Spec 2.3, F7.)

**Q19. What can a student's backend function do in AWS?**
Only write logs (`StudentSandboxRole`), unless the teacher approves AWS extras for that app. (Spec 2.3; `ARCHITECTURE.md` R2.)

**Q20. Why a single DynamoDB table with prefixed keys?**
On demand billing, point-in-time recovery, one place to back up; new features add item types (`rr#`, `ra#`, `fb#`) instead of tables. Some features still get their own table when they need their own throttle or lifecycle (leads, student data). (Spec 2.3; leads plan D7.) **(The "why" is inferred.)**

**Q21. How is an optional feature added to the stack?**
A CloudFormation parameter that defaults to off, added to `FEATURES` in the engine; plan/apply, verify and the feature switch handle the rest. (`TEACHER_ARCHITECTURE.md` section 13.)

**Q22. What is the Lambda concurrency problem?**
The account limit is 10, about 3 backend requests at once. A class of 30 would see "busy" errors. Raise the limit and load test (Beta C3). (2026-12-10.)

**Q23. Why must the live account leave the AWS Free plan?**
When credits end the account can stop and take every student site with it; the Free plan also refuses non-free-tier instance types. (Beta C4; compute worker switch 2026-11-07.)

**Q24. What happens when a CloudFront invalidation fails during publish?**
It warns instead of failing the publish; a stale site lives at most a day. (2026-10-31.)

**Q25. How long does CloudFront take to create or delete, and why does it matter?**
About 15 minutes to create, 15 to 25 to delete. Plans and tests must allow for it. (`HANDOFF.md` gotchas.)

**Q26. Why are custom domains a "known gap" in the architecture?**
The multi-tenant distribution, its functions and connection group are created by the installer by hand, not in CloudFormation. (Spec 2.3, FUTURE O9.)

### 9.4 Teacher tooling

**Q27. Why does the installer shell out to the AWS CLI instead of using the SDK?**
Zero dependencies (about 650 KB package), and CloudShell already has the CLI signed in. The engine wraps it once (`awsCall`). (`TEACHER_ARCHITECTURE.md` section 1.)

**Q28. What does `verify` prove?**
That the platform works from the outside: a throwaway student publishes a sample site. (`TEACHER_ARCHITECTURE.md` section 5.)

**Q29. Why is `destroy` terminal-only?**
A hidden instruction in an editor could trigger it; it needs a typed phrase and the teacher login. (`TEACHER_ARCHITECTURE.md` section 12.)

**Q30. If a `plan` lists removing a live feature, what should you do?**
Stop: the local install state is stale. `plan` trusts the live stack. (`HANDOFF.md` gotchas, 2026-10-31.)

**Q31. Why does `apply` take the plan id as an argument?**
So only the plan you reviewed can run. Never pipe `plan` through `head`; redirect it to a file. (`HANDOFF.md` gotchas.)

**Q32. How does a teacher get the code without git?**
A release file on GitHub, run with `npx`. Releases are signed with Sigstore. (2026-10-26, 2026-10-30.)

### 9.5 Student kit

**Q33. What does the kit sync, and what does it never touch?**
It replaces its own hash-checked files from the portal (old copies to `.kit-backup/`); it never overwrites the student's own code. (`docs/README.md`.)

**Q34. Why does the app baseline put the shell in `frontend/src/platform/`?**
A managed folder means one kit update improves every app; `site.json` and legal pages stay student-owned. (App baseline D3, 2026-12-10.)

**Q35. Which five things block a deploy under the app baseline?**
Shell present, a not-found page, title and description, `lang`, and a linked privacy page. The rest warn. (App baseline D1, owner, 2026-12-10.)

**Q36. Why does a student site still answer 200 for an unknown address?**
A real 404 needs CloudFront to know each site's pages (a KeyValueStore written at publish, or a file per page that breaks older sites). Neither can be proven without real AWS, so it waits. (`DECISIONS.md` 2026-12-10.)

**Q37. What were the kit's weakest points before phase 2?**
Ad-hoc CSS (AI editors invent a new look each time), no single data shape, no student tests, no backend route table or structured logs, a toolchain one major behind. (`KIT_PHASE2_PLAN.md` section 1, 2026-12-12.)

**Q38. Why keep the core with almost no packages?**
A small hash-checked kit cannot be broken by an AI "upgrading" a dependency, and fewer packages means less supply-chain risk. (`KIT_PHASE2_PLAN.md` sections 3.7 and 4.)

**Q39. What did K1 change, and what did it hold back?**
React 19, Vite 8, `@vitejs/plugin-react` 6, `.npmrc` with install scripts off and exact versions, Dependabot waits 3 days. TypeScript stays 5.9 for one term (K-D4). (PR #40, 2026-12-12.)

**Q40. What problem does "one schema per data shape" (K3) solve?**
The page and the backend disagreed silently about data. Now `backend/schemas/` is checked with the same rules by the page and the backend, and one shared test runs every case through all three implementations. (PR #43, 2026-12-12.)

**Q41. What is `class_app`?**
A backend route table helper (Python and Node, standard library): `@app.post("/notes", schema="note", status=201)`, `{id}` parts, sign-in-only routes, one error shape. (K5, PR #44.)

**Q42. Do failing student tests block a deploy?**
Not during the beta: they warn (the CI step is `continue-on-error`); they block after (K-D5). (K6, PR #45.)

**Q43. What is K7 and is it built?**
Splitting `AGENTS.md` into smaller skills the AI loads when needed, plus an eval re-run. Not built. (the archived HANDOFF section 13 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`).)

**Q44. Why was Dependabot PR #1 (and later #42) closed instead of merged?**
It jumped four majors at once and TypeScript to 7, which K-D4 holds back; a hand-made K1 replaced it (K-D9). (2026-12-12.)

**Q45. Why does every new app get a logo made by the student's AI editor and not by an image model?**
Logos are simple geometry; SVG scales and stays editable; the class AI is text-only; an image model needs a new paid endpoint. The contact sheet gives the editor visual feedback. (`DECISIONS.md` 2026-12-09.)

**Q46. Why is an SVG with a script an error but a missing icon only a warning?**
A script in an SVG runs on the student's address when opened (security). A missing icon never blocks an app. (`DECISIONS.md` 2026-12-09.)

### 9.6 Identity and tokens

**Q47. How is a new master token kept so the teacher can show it again?**
It is derived: `mds_` + `HMAC-SHA256(K, nonce)[:16]` with a key from the signing secret; the project keeps the nonce; the hash is still the id. (Master token D1, 2026-12-09.)

**Q48. Why derive instead of KMS-encrypt?**
Same pattern as the card token, no new AWS resource or permission, and a stolen signing secret already means full teacher access either way. KMS would cost about 1 USD a month and add audit. (`MASTER_TOKEN_PLAN.md` section 3.)

**Q49. What is the cost of that choice?**
Whoever holds the signing secret and the table can derive every new token; if the secret changes, tokens work but cannot be shown; older projects say "not stored". (`DECISIONS.md` 2026-12-09.)

**Q50. Why is there no token-reveal tool in the teacher MCP?**
So tokens never land in an AI transcript. (`DECISIONS.md` 2026-12-09.)

**Q51. What limits a stolen teacher session from copying all tokens?**
A cap of `tokens.revealsPerHour` (100) per teacher per clock hour, and a log line per reveal. (Master token as built.)

**Q52. What is the weakest point of the teacher login today?**
Lockout is per address, so one student on the school network can lock the teacher out. Plan: lockout per username plus optional 2FA. (Beta C8.)

### 9.7 AWS extras (admin approval)

**Q53. What is the difference between a "user app" and an "admin app"?**
A user app lives within fixed platform features (numbers can be raised through My settings). An admin app gets AWS extras (schedule, queue, table, bucket, e-mail) proposed by the AI and approved by the teacher. (`ADMIN_APPROVAL_PLAN.md` section 2, 2026-12-09.)

**Q54. Why does the server render the CloudFormation instead of the AI?**
The server decides, not the AI. It re-validates ids against the catalogue, recomputes cost, renders the template; the AI's text is only a justification shown as quoted student text. (Plan section 6.)

**Q55. Why "catalogue plus proposals" (D1)?**
The catalogue keeps everything executable bounded; proposals let a student express a need the catalogue lacks, but are never planned or executed. (Owner, 2026-12-09.)

**Q56. Why put extras in their own stack and not the platform stack?**
A student's request must never redeploy the whole platform; the portal may only touch `<stack>-app-*` stacks. (Plan section 10.)

**Q57. What does a pause do to a resource?**
The resource stays, the use goes (role and variables removed through an `UpdateStack`), no new plan needed because it only reduces access. (R3, `ARCHITECTURE.md`.)

**Q58. Why `DeletionPolicy: Retain` on tables and buckets?**
Data leaves the stack, never the account; the provision role cannot delete a table or a bucket. The teacher deletes them from the terminal. (R4.)

**Q59. How quickly can a fast burst pass a cap?**
Up to a day, because spend is measured once a day at list prices without free tiers. (R3 as built.)

**Q60. Why does the beta plan say to keep admin apps off for now?**
R2 (provisioning) reached `main` before R3 (caps), and none of it is live-tested. (Beta C2, 2026-12-10.)

### 9.8 Playground

**Q61. What does the Playground give a student?**
One click from an approved project to a private GitHub repo with the kit, wired to deploy, with members invited, ready for an online AI editor. (PR #21, 2026-12-10.)

**Q62. Why GitHub OIDC instead of a `PORTAL_TOKEN` repo secret?**
A repo secret is readable by any collaborator through a workflow, needs libsodium to write, and must be rewritten on every new token or member change. OIDC gives a 30-minute `mdg_` token per run. (Playground D1, owner.)

**Q63. How did the Playground avoid a kit release?**
Playground repos omit the kit's `deploy.yml` (sync leaves a deleted file deleted) and get `playground-deploy.yml`, which runs the unchanged `portal-deploy.mjs`. (`DECISIONS.md` 2026-12-10.)

**Q64. Why can't "Hand over" transfer the repo to the student?**
GitHub Apps cannot transfer repositories; hand-over only unbinds, and the teacher transfers by hand. (Playground memory.)

**Q65. Why did students see almost nothing after the owner switched Playground on?**
The only row was on the Google "Your projects" page, a grey line until the App was stored; the token page had nothing. Fixed in #33 with a project-page card and hints. (2026-12-12.)

**Q66. What does the Playground need from AWS before it works?**
A parameter, an env var, one `ssm:GetParameter` resource and an output (laptop apply), then the owner makes the GitHub App and runs `node admin.mjs github-setup`. (the archived HANDOFF section 7 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`).)

**Q67. Why is Playground AWS mode phase A "desktop editors" and not a browser editor?**
AWS's browser IDEs (Cloud9, CodeCatalyst) are closed to new customers and WebContainers needs a paid commercial licence. Storage is already solved by project sync. (`PLAYGROUND_AWS_MODE_PLAN.md`, 2026-12-12.)

**Q68. What is the gap between GitHub mode and AWS mode?**
A browser editor, a build runner (Actions) and an AI agent. The kit builds on the student's PC today. (Same plan.)

### 9.9 Leads and marketing

**Q69. How did the plan change the owner's popup idea?**
Also capture the site's own forms (`data-lead`), record where the lead came from (campaign, page, site, click ids), and decide whose lead it is before collecting contact details. (`LEAD_ANALYTICS_PLAN.md` section 2, 2026-12-10.)

**Q70. How do leads connect to Meta and Google ads work?**
Tag each campaign link with UTM; the Leads tab shows leads by `utm_source` / `utm_campaign`, referrer and click id (`fbclid`, `gclid`), so you see which ad produced real admissions, not just clicks. Meta Conversions API and Google Sheets are later (L3). (Leads plan sections 7 and 10.)

**Q71. Why do students see only masked contacts?**
Site owners may be minors; full contact details are for the teacher, who can unmask per project. (D2.)

**Q72. Why is the consent text stored with each lead?**
So the teacher can prove what the visitor agreed to (consent version). (Leads plan section 6.)

**Q73. Which leads decision is still open and why does it matter?**
D1, whose leads they are. It decides the consent text and the privacy duties; Beta C6 lists it. (2026-12-10, still open.)

**Q74. How does a site get the lead card without the student doing anything?**
The platform injects the script at publish when the teacher's switch is on, and the switch also rewrites live pages at once. (D3; leads as built.)

**Q75. Why does the leads function have no reserved concurrency?**
The account limit is 10; reserving some would starve others. The API throttle is the wall. (Leads as built.)

### 9.10 Updates, PWA and Play

**Q76. How does an installed app get a new version today, with no service worker?**
HTML is `max-age=0, must-revalidate` and publish invalidates CloudFront, so opening the app loads the newest deploy. (`UPDATE_STRATEGY_PLAN.md`, 2026-12-12.)

**Q77. So what gap does U1 fix?**
An app left open in the background. `version.json` is checked on return and a "tap to refresh" bar appears. (U1, PR #37.)

**Q78. Why tap to refresh instead of automatic reload?**
So a half-filled form is never lost; `minVersion` is the only forced reload. (UD2.)

**Q79. What is the expand-then-contract API rule?**
Add the new field first, keep the old one for at least 7 days while installed apps catch up, then remove it. (U2, UD4.)

**Q80. Why did the portals ship with no service worker on 2026-12-08?**
Private pages and tokens must never be stored on a phone. (`DECISIONS.md` 2026-12-08.)

**Q81. What makes the planned service worker (U3) "safe"?**
Network-first, caches only an offline page, versioned caches, a `sw-reset.js` kill switch, 7-day grace for old hashed files. (Update plan.)

**Q82. What is a TWA?**
A Trusted Web Activity: an Android app that opens the website full-screen, proven to belong to the same owner by Digital Asset Links (`assetlinks.json`). (Play plan sections 2 and 4.)

**Q83. Why one organisation Play account for the institute?**
No 12-tester rule per app, one D-U-N-S and payment, the teacher controls every app, and students under 18 can be published because the institute is the developer. (Play P1, recommended.)

**Q84. What part of Play cannot be done by Claude?**
Creating the developer account, the D-U-N-S number, accepting agreements, creating each app's entry the first time and answering declarations. (Play plan section 1.)

**Q85. Why must a site with an Android record never be archived by the sweeper?**
The Play app would point to a dead site; the record moves to `needs_owner` and the teacher decides. (Play plan 6.4.)

### 9.11 Beta, priorities and decision making

**Q86. What is the one-line summary of the beta readiness plan?**
"The platform has more features than it has proof." The most important beta work is apply, live-test and make safe, not new features. (2026-12-10.)

**Q87. What are the three things that hurt a beta most, according to that plan?**
A surprise AWS bill, a child's data handled badly, and a bad public site nobody can take down. (Beta section 1.)

**Q88. What test was proposed for "Critical"?**
"Who is hurt, and how badly, if it is missing at beta", not "which side of the code is it on". (`KIT_PHASE2_PLAN.md` section 9, 2026-12-12.)

**Q89. Why did the kit phase 2 plan say "apply 2.20.0 before stacking 2.21.0"?**
Five features were merged but untested live; a bug found later could be in either layer. (Same section.)

**Q90. Which owner-side items should run in parallel with kit work, and why?**
The laptop apply of merged work, the Lambda limit request, leaving the Free plan, branch protection. They have lead time and do not collide with kit PRs. (Same section.)

**Q91. Why are DPDP duties mentioned?**
Students are often minors and India's DPDP rules (notified November 2025) become binding around May 2027; the plan needs `PRIVACY.md`, a parent notice, "Erase this student" and leads retention. (Beta C6.)

**Q92. Why is there no staging environment, and what is recommended?**
There is one production stack only. Recommended: staging in a second AWS account (B5), which the clean-room install needs anyway. (Beta section 2, B5.)

### 9.12 Agents and lessons from live tests

**Q93. Why was "every extra in every prompt" replaced?**
It made every message "confident"; the live suite fell from 32/32 to 28/32. Retrieval by meaning brought it to 30/32. (2026-11-21.)

**Q94. Why was Bedrock parked?**
Measured: calls failed with "Operation not allowed" or "account being verified", quotas were 0 on the Free-plan account. Gemini stayed live; Bedrock code kept with fallback. (2026-11-21.)

**Q95. Why is time handled in code before the model?**
A "Hi" 20 hours after a fees question was searched as one query; the query is built by code before any model, so a model note alone could not fix it. (2026-11-27.)

**Q96. Why "build the agent core ourselves, buy commodity parts"?**
Frameworks lack multi-business isolation, immutable versions, client teaching and regression suites; search sits behind one function so it can be swapped. (2026-11-21.)

**Q97. Why was the compute worker's student access removed?**
Students already had Background Jobs, untrusted code next to class tools is a risk, and there were no tasks yet. (2026-11-07.)

### 9.13 Navigation for better products

**Q98. If you start a new feature tomorrow, what is the first file you write?**
A plan in `docs/future/` with the short answer, what exists today (checked in the repo), phases, AWS changes for the laptop, risks and numbered decisions with recommended answers. (Pattern since 2026-12-09.)

**Q99. A new idea conflicts with an older feature. What do you do?**
Make it an add-on that leaves the older feature working; if it truly conflicts, ask the owner before building. (Owner rule, 2026-12-10.)

**Q100. What is the single biggest lesson of this history?**
Real AWS found a bug in nearly every feature (Beta C1). Small PRs, honest status words, and applying and testing before stacking the next layer matter more than the next feature. **(Wording is my summary; the fact is from Beta C1 and the "found live" commits.)**

---

## 10. Where to read more

| To understand | Read |
|---|---|
| The whole system, exact numbers | [../TECHNICAL_SPECIFICATION.md](../TECHNICAL_SPECIFICATION.md) |
| The teacher tooling as a learning guide | [../TEACHER_ARCHITECTURE.md](../TEACHER_ARCHITECTURE.md) |
| The AWS ideas behind it | [../AWS_LEARNINGS.md](../AWS_LEARNINGS.md) and [../../study-guide/](../../study-guide/) |
| Every decision with dates | [../DECISIONS.md](../DECISIONS.md) |
| What is not built yet | [../FUTURE.md](../FUTURE.md), [../future/KIT_PHASE2_PLAN.md](../future/KIT_PHASE2_PLAN.md) section 8 (merged priority list) |
| What to do on the laptop next | [../../HANDOFF.md](../../HANDOFF.md) section 14 |
| Each plan in this project | [../future/](../future/) (admin approval, master token, Playground, leads, app baseline, Play, beta, updates, Playground AWS mode, kit phase 2) |
