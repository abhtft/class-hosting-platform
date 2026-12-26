# Class Hosting Platform: Technical Specification

> **This is the main technical source of truth for the platform.** It was written as the Release 1.0 (MVP) baseline and is kept current: the version table below and the change rule say what the current release is. If another document, a comment or a message disagrees with it, this document wins and the other one is wrong and must be fixed. The companion documents ([API_REFERENCE.md](API_REFERENCE.md), [AI_CONNECTOR.md](AI_CONNECTOR.md), [STUDENT_KIT.md](STUDENT_KIT.md), [STORAGE_CONNECTOR.md](STORAGE_CONNECTOR.md), [MCP.md](MCP.md), [TEACHER_SETUP.md](TEACHER_SETUP.md), [TEACHER_ARCHITECTURE.md](TEACHER_ARCHITECTURE.md) (how the teacher tooling is built, a learning document), [AWS_LEARNINGS.md](AWS_LEARNINGS.md) (a learning guide, not an operating document), [KNOWLEDGE_CONNECTOR.md](KNOWLEDGE_CONNECTOR.md), [BACKGROUND_JOBS.md](BACKGROUND_JOBS.md), [TRACE_SCHEMA.md](TRACE_SCHEMA.md), [COMPUTE_WORKER.md](COMPUTE_WORKER.md)) go deeper on one area each. Numbers in section 14 are **machine-checked** against the code by `tests/test_spec.py` on every test run.

## 0. Document control

| | |
|---|---|
| Release | first baseline 1.0 (MVP), 2026-10-23; the current release is in the `VERSION` file (2.21.0). Sections still say "Release 1.0" where they describe what the baseline contained; what changed since is in `CHANGELOG.md` |
| Product | Class Hosting Platform: a controlled place where a teacher gives students expiring tokens, and students publish a website, a small backend and (optionally) an AI key, mostly by pushing to GitHub |
| Code base | this repository, branch `main` (releases are tags `vX.Y.Z`; the baseline was the commit that first added this document) |
| Production | AWS account of the owner, region `us-east-1`, CloudFormation stack `student-hosting` (status `UPDATE_COMPLETE`), portal `https://deploy.example.edu`, student sites `https://<name>.example.edu` |
| Student kit | version `2.21.0` in the repository (one number for the platform, the kit and the editor package: `VERSION`) (`starter/template/platform.json`); the portal serves what `node admin.mjs portal-publish` last published (the kit zip and `kit-version.json`, the MCP package `class-platform-mcp-<version>.tgz`, the alias `class-platform-mcp.tgz` and `mcp-version.json`). MCP package version `2.21.0` (`starter/mcp/package.json`). The portal serves the kit and package of the last `publish` (`upgrade` or `publish`) |
| Audience | the owner/operator, future maintainers, anyone reviewing the design or the security |
| Change rule | any change to behaviour, limits, resources or flows updates this document **in the same commit**; the machine-checked block (section 14) fails the test run if a number drifts |
| Changes since the baseline | See `CHANGELOG.md` (every release), the feature table in 1.5 (F1 to F25). Added after the baseline: the student kit and editor tools, class AI (OpenRouter and Gemini), class storage, background jobs, class knowledge, the agent and quality helpers, traces, the optional compute worker, project sync, add-ons, the settings registry, installable sites, sign in with Google for student apps, and the kit's signed self-sync |
| Verification state | `node tests/run.mjs` runs every local test group (the count is machine-checked in section 14) and passes; GitHub CI is green; the live smoke test (`python tests/live_smoke.py`) covers sites, backends, storage and the portal against production but **not yet** knowledge, traces, jobs, sign-in or the compute worker (see `docs/FUTURE.md`); the author tested the student journey end to end |

### How to read this document

Sections 1 to 3 explain what the system is and how it is built. Section 4 specifies each feature with its flow, rules and errors. Sections 5 to 8 cover APIs, data, limits and configuration. Sections 9 to 11 cover security, quality and operations. Section 12 records decisions and limits of the design, section 13 traces every requirement to code and tests, section 14 holds the machine-checked facts, and the appendices are catalogues.

---

## 1. Product definition

### 1.1 Problem

A teacher wants many students to publish real web projects (a site, a backend, AI features) without each student needing an AWS account, a credit card or deep cloud knowledge, and without the teacher losing control of access, cost and the shared AWS account. Hosted platforms (Vercel, Railway) do not offer per-student expiry, hard usage caps or a teacher-owned off switch.

### 1.2 Goals (MVP)

| # | Goal |
|---|---|
| G1 | A teacher issues **expiring tokens** (1 to 365 days) and can extend, revoke, take a site offline, and approve or deny regeneration requests |
| G2 | A student with a token publishes a **static website** to `https://<name>.example.edu` without any cloud account |
| G3 | A student can have one **custom domain**, only when the teacher allows it |
| G4 | A student can run **one backend function** (Python 3.12 or Node 22) reached at `/api/...` on their own address, with a teacher on/off switch and a **run allowance** |
| G5 | The teacher can give a student's backend an **AI key** with a dollar cap, switched on per student |
| G6 | A student can **push to GitHub and have everything deploy automatically**, using the same token |
| G7 | A **student kit** makes an AI code editor build inside the platform's architecture, checked by tooling before every deploy |
| G8 | The shared AWS account stays safe: protections against runaway use, alarms to the owner, recoverable files, hashed secrets |

### 1.3 Non-goals (not part of the platform; [FUTURE.md](FUTURE.md) section 13 lists the ones set aside)

SQL or server databases for students (RDS), server-side rendering, long-running processes, websockets, several teacher accounts, student self-registration, billing, a hard model allow-list for AI, AI streaming, a deploy-activity history, key rotation by button, infrastructure for custom domains inside CloudFormation. Items still open are in [FUTURE.md](FUTURE.md).

### 1.4 Roles

| Role | How they sign in | Can |
|---|---|---|
| **Teacher** | username and password (one account, stored as a salted scrypt hash in SSM) | everything in section 4 on the admin side: tokens, switches, caps, requests |
| **Student** | the token itself | publish, manage their own backend, custom domain, request regeneration, read their AI usage |
| **Visitor** | none | open student sites and call `/api/...` on them |
| **Operator** (the owner) | AWS credentials | deploy the stack, publish the pages, read alarms and logs |
| **GitHub Action** | the student's token stored as the repository secret `PORTAL_TOKEN` | act as that student for deploys only |

### 1.5 Release scope: features and their state

| ID | Feature | State at baseline | Verified by |
|---|---|---|---|
| F1 | Teacher and student sign-in, signed sessions | live | `test_portal.py`, live smoke |
| F2 | Token lifecycle (create, extend, revoke, offline, regenerate, daily sweeper) | live | `test_portal.py`, `test_portal_deploy.py` |
| F3 | Frontend publishing (portal upload and legacy CLI) | live | `test_lambda.py`, e2e steps, live smoke |
| F4 | Static hosting and routing (CloudFront, SPA fallback, wildcard host) | live | router function tests, e2e |
| F5 | Custom domains (CloudFront multi-tenant) | live | `test_domains.py`, `test_tenant.mjs`, live test with a real domain |
| F6 | Student backends (deploy, environment variables, logs, removal) | live | `test_backend.py`, live smoke |
| F7 | Backend gateway (nine checks, response shaping) | live | `test_backend.py`, live smoke |
| F8 | Run allowance and in-flight limiter | live | `test_backend.py` (60 parallel callers), live smoke |
| F9 | Class AI connector (capped per-student keys) | live | `test_ai.py`, `test_template_ai.py`, live smoke section H |
| F10 | GitHub deploy (`portal-deploy.mjs`, workflow templates) | live | `test_portal_cli.mjs`, owner's end-to-end test |
| F11 | Student kit, checker, local dev tools, update command, AI helper | live | `test_kit*.mjs`, `test_class_ai.*`, live smoke section I, AI evaluation |
| F12 | Operations: alarms, versioning, backups | live | `test_template_ops.py`, live alarm test |
| F13 | Portal user interface (teacher and student pages) | live | `test_web.mjs`, browser checks |
| F15 | Student deploy from the computer without GitHub: `npm run login`, `npm run deploy`, an MCP server for AI editors, and the `class-platform-mcp` package (one `npx` command, no kit download) | **live** in kit 1.3.1 and later; the MCP server is tested by a protocol script, **not yet run inside VS Code or Antigravity by the owner** | `test_portal_cli.mjs`, `test_mcp.mjs`, `test_mcp_package.mjs`, `test_kit.mjs` |
| F14 | Class storage connector (capped per-student data and files) | **live** (deployed 2026-10-24; off per student until the teacher switches it on) | `test_storage.py`, `test_class_storage.*`, `test_kit_e2e.mjs`, `test_template_ops.py` |
| F18 | AI pattern helpers in the kit: `class_agent` (budgeted, guarded, traced, human-approved tool use), `class_quality` (answer cache, feedback, evaluation) and `PATTERNS.md` | **proven on a real account with the live class AI (Gemini)** (2.2.0; kit files only, no AWS change) | `test_class_agent.*`, `test_class_quality.*`, `test_ai_patterns_e2e.mjs`, `test_kit.mjs` |
| F19 | Compute worker (optional, off by default): one small EC2 machine (`m7i-flex.large`, 30 GB encrypted disk, us-east-1) for the teacher's own heavy checks; started and stopped only from the teacher page or an optional daily schedule, a 15-minute watchdog stops it past its time limit, a monthly cap on machine hours, no inbound access, a role that reaches only the `worker/` folder, no student access (`docs/COMPUTE_WORKER.md`, `lambda/worker.py`, `worker/runner.py`) |
| F20 | Traces: a step-by-step record of every answer, numbers only by default, retention, Traces tab, daily summaries and alerts, archive (`docs/TRACE_SCHEMA.md`) | released 2.3.1; the platform steps are exercised by the author; not in the live smoke test | `test_traces*`, `test_trace_*`, `test_template_traces.py` |
| F21 | Project sync: source files on the platform, team projects, automatic saving (`docs/PROJECT_SYNC.md`) | released 2.3.2 | `test_project_sync.mjs`, `test_projects.py` |
| F22 | Add-ons: approved skills and pinned open-source modules the AI can add, with confirm-first (`docs/ADDONS.md`) | released 2.4.0 (phase 1) | `test_addons.mjs` |
| F23 | Settings registry: every platform limit in `config/settings.json`, read through one loader (`docs/SETTINGS.md`) | released 2.5.0 (steps S0 and S1) | `test_settings.py` |
| F24 | Installable sites and the add-on for older projects (`docs/INSTALLABLE_PLAN.md`) | released 2.6.0 and 2.7.0 (real-device check open) | `test_installable.mjs` |
| F25 | Sign in with Google for student apps: one class pool, one client per app, the student's switch, helper, checks and add-on (`docs/SIGN_IN.md`, `docs/AUTH_PLAN.md`) | released 2.8.0 to 2.10.0; tested live on a real platform with a real Google account | `test_auth.py`, `test_signin_command.mjs`, `test_addons.mjs` |
| F17 | Class knowledge connector (books a student's app answers from: PDF and text reading, search with page and source, a teacher-built class library, caps and a class-wide monthly ceiling) | **released in 2.2.0**; exercised by the author on real PDFs; off per student until the teacher switches it on, absent from the stack until `KnowledgeEnabled=true`; not in the live smoke test | `test_knowledge_core.py`, `test_embeddings.py`, `test_knowledge_store.py`, `test_knowledge_ingest.py`, `test_knowledge.py`, `test_template_knowledge.py`, `test_class_knowledge.*` |
| F26 | Chatwoot Agent Bot adapter, steps T1 to T4 of 6 (receive a signed webhook, serve only registered agents (a business, one Chatwoot account, its inboxes), ignore repeats and the bot's own messages, answer 200 at once, hand the message and the customer's words to a worker that answers from the business's own book shelves (one model call, or a budgeted agent loop when the books are not sure), posts the answer to Chatwoot and records numbers only; a monthly spend cap per business; a Studio-facing admin API with per-business service keys and immutable agent versions, and the teacher's local command (tenants, keys, caps, book folder sync, eval); own API, table and three functions; `docs/CHATWOOT_ADAPTER.md`) | **built locally, not yet deployed or released**; off unless `ChatwootEnabled=true` | `test_chatwoot_runtime.py`, `test_chatwoot_agent.py`, `test_chatwoot_memory.py`, `test_chatwoot_handover.py`, `test_chatwoot_sweeper.py`, `test_chatwoot_registry.py`, `test_chatwoot_admin.py`, `test_chatwoot_ctl.py`, `test_chatwoot_core.py`, `test_chatwoot_api.py`, `test_chatwoot_http.py`, `test_template_chatwoot.py` |

---

## 2. System architecture

### 2.1 Context

<!-- diagram:1725a57b -->
![Diagram: 2.1 Context](diagrams/technical-specification/01-2-1-context.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart LR
  T["Teacher"] -->|"tokens, switches, caps"| P["Class platform on AWS"]
  S["Student"] -->|"sign in, publish, backend, AI usage"| P
  S -->|"push code"| GH["GitHub"]
  GH -->|"Action runs portal-deploy.mjs"| P
  V["Visitors"] -->|"open sites, call /api"| P
  P -->|"one capped key per student"| OR["OpenRouter"]
  S -->|"builds with"| IDE["AI code editor"]
  K["Student kit"] -->|"rules, checker, helper"| IDE
  P -->|"serves starter-kit.zip"| K
```

</details>
<!-- /diagram -->

### 2.2 Topology (what runs where)

<!-- diagram:86b4fb82 -->
![Diagram: 2.2 Topology (what runs where)](diagrams/technical-specification/02-2-2-topology-what-runs-where.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart TB
  subgraph Edge["Edge: CloudFront"]
    CF1["Distribution: student sites, wildcard host"]
    CF2["PortalDistribution: deploy host"]
    CFT["Multi-tenant distribution: custom domains"]
  end
  subgraph Api["API Gateway HTTP APIs"]
    DA["DeployApi"]
    BA["BackendApi"]
  end
  subgraph Compute["Lambda, python3.12, arm64"]
    DF["DeployFunction"]
    GF["GatewayFunction"]
    SF["SweeperFunction"]
    SD["sd-slug: one function per student backend"]
  end
  subgraph Data["State and secrets"]
    S3[("S3 SitesBucket")]
    DDB[("DynamoDB TokensTable")]
    SSM[("SSM parameters")]
    SM[("Secrets Manager: openrouter")]
  end
  subgraph Ops["Operations"]
    EB["EventBridge, daily"]
    CW["CloudWatch alarms"]
    SNS["SNS topic, email"]
  end
  CF1 -->|"sites/ via origin access control"| S3
  CF1 -->|"/api/* rewritten to /b/slug/*"| BA
  CF2 -->|"portal/"| S3
  CF2 -->|"/api/*"| DA
  CFT --> S3
  CFT -->|"/api/*"| BA
  DA --> DF
  BA --> GF
  GF -->|"invoke"| SD
  GF --> DDB
  DF --> S3
  DF --> DDB
  DF --> SSM
  DF --> SM
  DF -->|"create, update, delete sd-*"| SD
  EB --> SF
  SF --> DDB
  SF --> S3
  SF --> SM
  CW --> SNS
```

</details>
<!-- /diagram -->

### 2.3 Components (all defined in `template.yaml` unless noted)

| Component | Logical name | Responsibility |
|---|---|---|
| Student-site CDN | `Distribution` + `RouterFunction` | serves `sites/<slug>/` for `<slug>.<RootDomain>`; SPA fallback; `/api/*` to the backend with `BackendRouteFunction` (host to `/b/<slug>/...`, real viewer IP) |
| Portal CDN | `PortalDistribution` + `PortalFunction` | serves `portal/` (pages and downloads) at `deploy.<RootDomain>`; `/api/*` to `DeployApi`; clean URLs (`/teacher` to `teacher.html`) |
| Custom-domain CDN | created by hand: multi-tenant distribution `<TENANT_DISTRIBUTION_ID>`, functions `student-hosting-spa-fallback` and `student-hosting-tenant-api`, origin access control, connection group (see [FUTURE.md](FUTURE.md) item O9) | one *distribution tenant* per student domain; **not in CloudFormation** (known gap) |
| Storage | `SitesBucket` (+ policy, origin access control `SitesOAC`) | `sites/`, `uploads/`, `archive/`, `portal/`; versioning on; lifecycle rules |
| Token store | `TokensTable` | the single DynamoDB table (key `pk`), on demand, point-in-time recovery on |
| Portal and CLI API | `DeployApi` + `DeployFunction` (`lambda/app.py`, 1024 MB, 29 s) | all `/api/...` portal routes, the legacy CLI routes, frontend publishing, backends control plane, AI control plane |
| Backend API | `BackendApi` + `GatewayFunction` (`lambda/gateway.py`, 1024 MB, 29 s) | the only door to student functions: `ANY /b/{slug}/{proxy+}` |
| Student functions | `sd-<slug>` (created at runtime) | the student's code; role `StudentSandboxRole` (logs only), 3,008 MB, 27 s (the same with AI) |
| Daily job | `SweeperFunction` (`app.sweep`, 512 MB, 300 s) + `SweeperFunctionDaily` (cron 03:00 UTC) | archive expired sites, finish domain removals, sync AI keys |
| Configuration | SSM parameters `StudentKeys`, `TeacherAccount`, `/student-deploy/alert-email` | legacy keys map, teacher account, alert address |
| Secret | Secrets Manager `openrouter` (outside the stack) | the OpenRouter management key (JSON, `OPENROUTER_MANAGEMENT_KEY`) |
| Class storage | `StorageApi` + `StorageFunction` (`lambda/storage_api.py`, 1024 MB, 10 s), `StudentDataTable` (all only with `StorageEnabled=true`) | the capped data and file connector (section 4.14) |
| Alerts | `AlertsTopic`, `AlertsEmail`, six alarms (seven with storage) | see section 11.2 |

### 2.4 Code layout

| Path | Contents |
|---|---|
| `template.yaml`, `samconfig.toml` | all AWS resources managed by CloudFormation; the deployed parameter values |
| `lambda/` | `app.py` (entry, legacy CLI, publish, archive/restore, sweeper), `portal.py` (tokens, sessions, routing for `/api/...`), `backends.py` (student functions), `gateway.py`, `domains.py`, `ai.py`, `openrouter.py` Class storage: `storage.py` (rules and the API's logic) and `storage_api.py` (its Lambda handler). |
| `web/` | portal pages (`index`, `teacher`, `student`, `help`) and modules (`teacher.js`, `student.js`, `help.js`, `backend.js`, `github.js`, `common.js`, `check.js`, `backend-check.js`, `zip.js`), `shared.css` |
| `student/` | files students and the kit use: `portal-deploy.mjs`, `class_ai.py/.mjs`, workflow templates, guides, starter backend templates, legacy `deploy.mjs`; `class_storage.py/.mjs` (the storage helpers) |
| `starter/` | the student kit: `template/`, `rules/AGENTS.md`, `build-kit.mjs`, `zip.mjs`, `eval/` (AI evaluation); the MCP package: `mcp/` (server, setup, jsonc reader, package.json), `build-mcp-package.mjs` (deterministic tarball), `publish-files.mjs` (everything `portal-publish` uploads and the dev portal serves) |
| `admin.mjs` | operator CLI: legacy students, `teacher-setup`, `teacher-migrate`, `portal-publish`, `verify-cleanup` |
| `setup.mjs`, `installer/` | the teacher's installer and updater (section 4.16): `engine.mjs` (install, plan/apply, destroy), `verify.mjs`, `data.mjs`, `transfer.mjs`, `credentials.mjs`, `prompts.mjs` |
| `teacher-mcp/`, `teacher-package/`, `build-teacher-package.mjs` | the teacher's editor tools (MCP), the npm/GitHub package entry point and its builder |
| `VERSION`, `CHANGELOG.md` | the single version number and what each version means for a teacher |
| `custom-domain/` | the hand-made CloudFront pieces: scripts and reference files |
| `tests/` | all tests, fakes, the local portal `dev_server.py`, `live_smoke.py` |
| `docs/` | this specification and the companion documents |

---

## 3. Data and state

### 3.1 DynamoDB (one table, string key `pk`)

<!-- diagram:6ebff16b -->
![Diagram: 3.1 DynamoDB (one table, string key pk)](diagrams/technical-specification/03-3-1-dynamodb-one-table-string-key-pk.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
erDiagram
  TOKEN ||--|| SLUG_LOCK : "reserves a site name"
  TOKEN ||--o| DOMAIN_LOCK : "owns one custom domain"
  TOKEN ||--o{ RUN_COUNTER : "counts runs per period"
  TOKEN ||--o{ IP_COUNTER : "counts requests per visitor minute"
  TOKEN ||--o| INFLIGHT : "counts requests running now"
  TOKEN {
    string table_key "pk: tok# plus sha256 of the token"
    string id "the sha256, also the API id"
    string slug "site name"
    string student_name
    string hint "last 4 characters of the token"
    string token_nonce "random nonce the master token is derived from (absent on projects made before tokens were kept)"
    int token_v "derivation version, 1"
    int token_shown_at "when the teacher last showed the token"
    int created_at
    int expires_at
    bool revoked
    json regen "state, requested_at, note, resolved_at, days, reason"
    int last_deploy_at
    bool archived
    int archived_at
    json backend "enabled, runs_limit, runs_period, state, runtime, function_name, env_names"
    json ai "enabled, hash, key, limit_micro, period, model, used_micro, key_disabled"
    string domain "plus domain_enabled, domain_state, tenant_id, domain_removing, domain_alt, alt_state, alt_error"
  }
  SLUG_LOCK {
    string table_key "pk: slug# plus the name"
    string token "the owning token id"
  }
  DOMAIN_LOCK {
    string table_key "pk: domain# plus the name"
  }
  RUN_COUNTER {
    string table_key "pk: runs# slug and period id"
    int count
    int ttl
  }
  IP_COUNTER {
    string table_key "pk: ip# slug, hashed ip, minute"
    int count
    int ttl
  }
  INFLIGHT {
    string table_key "pk: inflight#global or inflight# slug"
    int count
    int updated_at
  }
  LOGIN_FAILURE {
    string table_key "pk: fail# plus the client ip"
    int count
    int locked_until
    int ttl
  }
```

</details>
<!-- /diagram -->

New token (`lambda/master_token.py`): a project whose master token was replaced also has `token_hash` (SHA-256 of its token now) and `token_renewed_at` on its item, and one record `mtok#<first 32 characters of that hash>` `{hash, site_id, created_at}` through which the new token finds the project. The item's key stays the hash of the first token.

Rules: counters change only through atomic conditional updates (`counter_add` / `counter_sub`), so a limit is exact even with parallel callers. Counter items carry a DynamoDB TTL where they are temporary. Money is stored as whole micro-dollars because DynamoDB has no floats. The plain token is **never** stored: only its SHA-256. A master token made since tokens are kept is `mds_` + the first 16 bytes of `HMAC-SHA256(K, nonce)` with `K = HMAC(signing secret, "master-token-session")` (`master_token.py`); the item keeps the nonce, so the teacher can show it again (`POST /api/admin/tokens/{id}/token`, checked against the id, logged, at most `tokens.revealsPerHour` an hour). Projects made before that have no nonce and say "not stored".

### 3.2 S3 (`SitesBucket`, private, versioned)

| Prefix | Content | Lifecycle |
|---|---|---|
| `sites/<slug>/` | the student's published site | old versions expire after 30 days |
| `uploads/` | temporary zips (`<slug>.zip`, `<slug>-backend.zip`) | deleted after 1 day, with their old versions |
| `archive/<slug>/` | sites taken offline (moved, never deleted automatically) | kept; restorable |
| `previews/<slug>/` | the project's preview (only with `PreviewEnabled`; [PREVIEW.md](PREVIEW.md)) | old versions expire after 30 days |
| `archive/_previews/<slug>/` | the preview of a site taken offline (moves with the site; `_` never starts a slug) | kept; restorable |
| `portal/` | the portal pages and downloads (written by `admin.mjs portal-publish` with the teacher's own credentials; no platform function can write there) | replaced on publish |
| `userdata/<slug>/` | a student's files (class storage only; never served by CloudFront) | kept; old versions expire after 30 days; the bucket allows browser POST and GET only through presigned links |

Versioning makes an overwritten or deleted file recoverable for 30 days (runbook in [TEACHER_SETUP.md](TEACHER_SETUP.md), recovering a file). CloudFront reads only `sites/*` (and `portal/*` for the portal, and `previews/*` on the main distribution only when `PreviewEnabled`) through origin access control; the bucket blocks all public access.

### 3.3 State machines

**Token status is derived from time and two flags; it is never stored** (so nothing can get out of sync):

<!-- diagram:7e152d05 -->
![Diagram: 3.3 State machines](diagrams/technical-specification/04-3-3-state-machines.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
stateDiagram-v2
  [*] --> active: created
  active --> expired: expires_at passes
  expired --> offline: grace days pass
  active --> offline: teacher takes offline
  expired --> active: teacher extends or approves
  offline --> active: teacher extends or approves
  active --> revoked: teacher revokes
  expired --> revoked: teacher revokes
  offline --> revoked: teacher revokes
  revoked --> [*]
```

</details>
<!-- /diagram -->

Precedence in `status_of`: `revoked`, then `offline` (archived flag), then `active` (now before `expires_at`), then `expired` (within `OFFLINE_GRACE_DAYS`, default 3), otherwise `offline`. `expired` is read-only for the student; `offline` means the site is archived by the sweeper or by the teacher.

**Regeneration request:** `none` to `pending` (allowed only in the last 3 days before expiry or after it, one at a time) to `approved` (new duration counted from now, brings an archived site back) or `denied` (with a reason).

**Backend:** `none` to `creating` (after publish) to `ready` or `failed`, advanced one step per student poll (`GET /api/student/backend`). The teacher's `enabled` flag is independent of this state. Removal returns the state to `none` and keeps the teacher's settings.

**Custom domain:** `none`, `waiting_dns`, `issuing_certificate`, `finishing`, `live`, and `removing`; advanced one step per poll (`GET /api/student/domain/status`).

<!-- diagram:91126943 -->
![Diagram: 3.3 State machines](diagrams/technical-specification/05-3-3-state-machines.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
stateDiagram-v2
  [*] --> none
  none --> waiting_dns: student enters a domain, teacher allowed it
  waiting_dns --> issuing_certificate: CNAME visible
  issuing_certificate --> finishing: certificate issued
  finishing --> live: tenant deployed
  live --> removing: student removes
  waiting_dns --> removing: student removes
  removing --> none: sweeper or next poll finishes
```

</details>
<!-- /diagram -->

**AI key:** works only while the teacher's `enabled` is on **and** the token is `active`.

<!-- diagram:8715e790 -->
![Diagram: 3.3 State machines](diagrams/technical-specification/06-3-3-state-machines.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
stateDiagram-v2
  [*] --> NoKey
  NoKey --> Active: AI on and token active
  NoKey --> Disabled: AI on and token not active
  Active --> Disabled: AI off, revoke, offline, expiry
  Disabled --> Active: AI on again, extend or approve
```

</details>
<!-- /diagram -->

---

## 4. Functional specification

Each feature lists its purpose, the main flow, the rules, the failure behaviour and the tests that prove it.

### 4.1 Authentication and sessions (F1)

- **Teacher login** `POST /api/teacher/login {username, password}`: the password is checked with scrypt (N=16384, r=8, p=1, 32 bytes) against the account in the SSM parameter (`TEACHER_PARAM`, JSON with `username`, `salt`, `hash`, `secret`). The hash is computed even for a wrong username (no timing leak). **Five** failures from one address lock it for **15 minutes** (`fail#<ip>` items with a TTL).
- **Owner and admins** (`lambda/staff.py`, off by default, `StaffEnabled`): the password login is the owner; the owner may add up to 5 admin e-mails (`staff#<email>` items in the tokens table) and an owner e-mail (`staffcfg#owner`). Admins sign in with Google (`POST /api/teacher/google/login`, the portal's Cognito client) and get an `admin` session (own signing key, `sessions.adminHours`); every admin request re-reads the list, and owner-only routes answer 403. Each list change needs a one-use, 5-minute password pass (`staffpass#`) that counts toward the login lockout. Successful changes on admin routes are kept as `act#` items for `staff.activityDays`. See `docs/ADMINS.md`.
- **Student login** `POST /api/student/login {token}`: hashes the token and looks up `tok#<sha256>`; a revoked or unknown token is refused (`401`). A token in its read-only or offline period still signs in so the student can request regeneration.
- **Sessions** are HMAC-signed payloads `{r: role, s: subject, e: expiry}`: **8 hours** for teachers, **12 hours** for students, signed with **different keys** derived from the account secret (`teacher-session` and `student-session`), so a student session can never pass a teacher check and vice versa. The browser keeps the session in `sessionStorage`.
- **Real client address** behind CloudFront: the CloudFront function sets `x-viewer-ip`, and the API trusts it only together with the secret `x-origin-secret` header (derived from the stack id); direct calls to the API URL cannot forge it.

### 4.2 Token lifecycle (F2)

<!-- diagram:fc48097e -->
![Diagram: 4.2 Token lifecycle (F2)](diagrams/technical-specification/07-4-2-token-lifecycle-f2.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant T as Teacher page
  participant P as Portal API
  participant D as DynamoDB
  participant St as Student
  T->>P: POST /api/admin/tokens {days, student_name?, slug?}
  P->>P: random nonce, token = mds_ + HMAC(K, nonce)[:16], sha256, claim slug
  P->>D: put tok#sha256 and slug#name (conditional: name must be free)
  P-->>T: 201 plaintext token, plus the token view (Show/Copy on the card later)
  T-->>St: hands over the token (outside the platform)
  St->>P: POST /api/student/login {token}
  P-->>St: session and token view
```

</details>
<!-- /diagram -->

- **Slug** (site name): teacher-set, else derived from the student name, else random (`s-` plus 6 hex); 1 to 30 characters of `a-z0-9-`, not reserved (`sites uploads archive deploy www api admin mail ftp app apps static assets bs lenden preview previews clients leads chat`), not used by a legacy CLI student, unique through the `slug#` lock.
- **Teacher actions** (`POST /api/admin/tokens/{id}/...`): `revoke` (student cannot sign in or deploy; the live site is unchanged), `extend {days}` (adds to the current expiry, or counts from now if lapsed, and restores an archived site; refused if revoked), `offline` (archives the site now), `approve {days}` and `deny {reason}` for regeneration requests, plus the switches in 4.5 to 4.8. Revoke, extend, approve and offline also **sync the student's AI key** (4.9).
- **Daily sweeper** (`cron(0 3 * * ? *)` UTC): archives the site of every token past expiry plus grace (moves `sites/<slug>/` to `archive/<slug>/`, never deletes), finishes pending custom-domain removals, and corrects any AI key whose state does not match the token (`ai_keys_changed`). One bad record never stops the rest; a failure raises an error that trips the sweeper alarm, and everything is retried the next day.

### 4.3 Frontend publishing (F3, F4)

<!-- diagram:451b556c -->
![Diagram: 4.3 Frontend publishing (F3, F4)](diagrams/technical-specification/08-4-3-frontend-publishing-f3-f4.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant S as Student page or CLI
  participant P as Portal API
  participant B as S3
  participant C as CloudFront
  S->>P: POST /api/student/upload-url (session)
  P-->>S: presigned PUT URL for uploads/slug.zip (SigV4, 10 minutes)
  S->>B: PUT the zip (browser or CLI, straight to S3)
  S->>P: POST /api/student/publish (session)
  P->>B: read uploads/slug.zip
  P->>P: validate: safe paths, limits, index.html at the top (or one folder deep)
  P->>B: put every file with content type and cache headers (16 in parallel)
  P->>B: delete files no longer in the zip
  P->>C: invalidate /sites/slug/* and /slug/* (and the custom domain tenant)
  P->>B: delete uploads/slug.zip
  P-->>S: url, files, removed, warning if the site uses an absolute base path
```

</details>
<!-- /diagram -->

- **Limits:** zip at most 50 MB, unzipped at most 200 MB, at most 2,000 files; names with `__MACOSX/`, `.DS_Store`, `Thumbs.db` are ignored; absolute or `..` paths are refused; `index.html` must be at the top of the zip (a zip of the build folder itself is accepted: one top folder is stripped).
- **Headers:** HTML gets `public, max-age=0, must-revalidate, s-maxage=86400`; other files `public, max-age=300, s-maxage=86400`. A publish invalidates the site's CloudFront copies (and the custom domain's) at once; if an invalidation fails the publish still succeeds, the answer carries a warning, and an old copy can live at most a day.
- **Requires an active token** (`403` otherwise); success records `last_deploy_at`.
- **Presigned URLs** must use a SigV4 client (virtual addressing); a legacy signature fails with `SignatureDoesNotMatch` as soon as the browser adds a `Content-Type` (found in testing, pinned by a test).
- **Legacy CLI** (`x-deploy-key: <name>.<secret>`, keys in the SSM map managed with `admin.mjs add|remove|list`): routes `POST /upload-url` and `POST /publish` on `DeployApi`, same publish code. Refused with 403 while `PreviewEnabled` is on (a key has no project, so no preview and no Make live).
- **Serving** (`RouterFunction`): the host `<slug>.<RootDomain>` selects `sites/<slug>/`; a last path segment without a dot is a client-side route and becomes `/index.html` (SPA fallback); names failing the slug pattern get 404. Without a `RootDomain` the path form `/<slug>/...` is used.
- **Preview side** (only with `PreviewEnabled`, which needs a `RootDomain`; [PREVIEW.md](PREVIEW.md)): `POST /api/student/preview/upload-url` and `.../preview/publish` take the same session and the same checks, read `uploads/preview/<slug>.zip` and write `previews/<slug>/`; they never touch `sites/<slug>/`, add no lead card, chat bubble, share tags, robots.txt or sitemap, copy nothing to a public name and clear only `/previews/<slug>/*` (never a custom-domain tenant). Every page gets a marked `noindex` line in `<head>` and a small Preview label before `</body>` (`preview.mark`). The host `<slug>-preview.<RootDomain>` selects `previews/<slug>/`, and `/robots.txt` there is answered by the router with `Disallow: /`. Success records `last_preview_at`. When the site goes offline the preview moves to `archive/_previews/<slug>/` and comes back with it. Off, the routes answer 404 and the preview host is a 404 like any name that fails the slug pattern. Make live comes in a later step.
- **Preview backend** (same switch; `lambda/preview_backend.py`): `POST /api/student/backend/preview/upload-url` and `.../preview/publish` read `uploads/<slug>-backend-preview.zip` and create or update the function `sd-<slug>_preview` (an underscore never occurs in a slug) with the plain sandbox role, so no AWS extras; `GET /api/student/backend/preview` advances its state and `DELETE` removes it. It sits under the live backend's teacher switch, run allowance and in-flight limits, and is removed with the live backend. Its variables, written on every preview publish: the student's own variables copied from the live function, class AI and class knowledge as on the live side, class storage with its own key `cs_<slug>_p.<secret>` (data and files under the namespace `<slug>_p`, a space of the same size, the operations allowance shared; a teacher clear empties both), and sign-in with the preview host's return addresses added to the same app client. The backend route function sets `x-class-side` (`preview` on `<slug>-preview.<RootDomain>`, else `live`, always overwriting the client's value); the gateway trusts it only with the origin secret, strips it before the student function, sends `preview` requests to the preview function and answers `/_jobs` and `/_feedback` on a preview with `404 live_only`.
- **Make live, versions and Bring back** (same switch; `lambda/releases.py`): every preview publish also copies its zip to the private `releases/<slug>/candidate/site.zip` or `.../backend.zip` (never read by the CDN) and marks that part fresh. With `PreviewEnabled` the code of every live site changes only through Make live: the token's live website publish and upload, and the live backend's upload, publish and removal, answer 403 for every project, and a legacy deploy key answers 403 on both its routes. "Preview first" is therefore always on (`release.preview_first` is always true in the view); the three `release-mode` routes stay for kits from 2.23.0, take `true` as a no-op and answer 403 to `false`, whoever asks. Make live (`POST .../live {confirm: true}` on the same two bases, never reachable with the token) copies the fresh parts into `releases/<slug>/<n>/` (a full set per version), publishes the backend first through the normal live backend publish, then the website through the normal live publish (lead card, chat bubble, public name, share tags; the preview markers are never in the stored zip), and keeps the last 10 versions. Bring back (`POST .../live/bring-back {version: <id>, confirm: true}`) publishes every stored part of that version (the backend only while Backend is on) as a new version with `from`, and deletes nothing newer. `POST .../live/save` keeps what is live now as a version (`saved: true`) without publishing: `app.pack_site` zips `sites/<slug>/` (or `archive/<slug>/`) without the platform's script lines and its own robots.txt and sitemap.xml, and the backend's package comes from `lambda:GetFunction`. `releases.unsaved(item)` says when that is needed: `last_deploy_at` is later than `release.last_live_at`, or the live backend's code is not `release.live_mark`; Make live, Approve and Bring back answer 409 until it is saved, and the portal calls `live/save` on the same press. For every project at once, `node setup.mjs save-live [list]` calls the deploy function directly with `{"releases": {"action": "list" | "save", "slug"}}` (AWS credentials only, never over HTTP; refused while previews are off). The project view has a `release` block (`available`, `preview_first`, `preview_url`, `has_live`, `has_preview`, `preview_is_newer`, `can_make_live`, `save_first`, `keeps`, `history`: `id`, `version`, `at`, `who`, `approved_by`, `parts`, `live`, `from`, `saved`; names only, never an account id). `save_live` also seeds an empty preview (`previews/<slug>/` and active `sd-<slug>_preview`) from the saved live site without marking `preview_is_newer`; clicking the Preview link in the portal when `has_live && !has_preview` calls `POST .../live/save` first before opening `preview_url`.
- **Copy to dev** (`lambda/copies.py`; [COPY_TO_DEV.md](COPY_TO_DEV.md)): with `CopyToPortal` set, an owner or admin packs a project's live code into `uploads/copy/` and gets a one-time code (`copy#<sha256 of the code>` in the tokens table, 10 minutes; its use counted once each in `copy#…#files` and `copy#…#keys`). The platform named there, whose `CopyFromPortals` lists this one, fetches the package server to server and makes `zz-<slug>` (`copy_of` on the token item: `slug`, `from`, `at`, `by`, `keys`) with a 7-day token. The project view has a `copy` block (`can_send`, and on a copy `of`: `slug`, `at`, `missing`).
- **Project tag and store list** (`lambda/store_list.py`; [STORE_LIST.md](STORE_LIST.md)): every project is a `test` (the default), a `template` or a `client`. `POST /api/admin/tokens/<id>/store` (owner only) saves `store` on the token item: `tag`, `show`, `agreed`, `card`. The ids of the shown projects are kept in `storelist#index` (with a version number, so two changes at once both count), and the public `GET /api/store-list` reads that record and those projects, never the whole table, and answers from memory for `store.cacheSeconds`. A changed tag always takes a project off the list. A project that is offline, revoked, not published yet or made by Copy to dev is left out whatever its tick says. The view carries the `store` block only in answers to the owner and admins.
- **The kit deploys to the preview** (kit 2.23.0; `student/portal-deploy.mjs`): when the signed-in view has `release.available`, a deploy publishes the backend through `/api/student/backend/preview/*` (polling `token.backend.preview.state`) and the site through `/api/student/preview/*`, prints `Frontend preview at <url>` and that the live site has not changed, and against a platform from before the live rule, where `release.preview_first` can be off, first calls `POST /api/student/release-mode {preview_first: true}` once. Without `release.available` it publishes live as before. `status` prints a line about the preview. The rules for AI editors and the editor tool's `deploy` description say that only the student makes a preview live, in the portal.
- **Teacher approval of Make live** (same switch; `releases.set_approval`, `approve`, `decline`): `POST /api/admin/tokens/<id>/release-approval {required: bool}` sets `release.approval`. With it on, a member's Make live copies the fresh candidate parts to `releases/<slug>/request/` and saves `release.request` ({at, by, parts}) instead of publishing, answering `published: {requested: true}`; a preview published afterwards is noted so it stays fresh after approval. `POST .../live/approve {confirm: true}` (teacher only) publishes the request copy through the same release path (the version shows `who` asked and `approved_by`); `POST .../live/decline {note?}` (string, at most 300 characters) clears the request and saves `release.declined`. Both answer 409 when nothing waits. The teacher's own Make live clears a waiting request; a member's Bring back does not wait. The view adds `approval_required`, `request` and `declined`, and the teacher Inbox lists a waiting request as kind `live`.

### 4.4 Custom domains (F5)

<!-- diagram:4b390b9e -->
![Diagram: 4.4 Custom domains (F5)](diagrams/technical-specification/09-4-4-custom-domains-f5.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant T as Teacher
  participant S as Student
  participant P as Portal API
  participant CF as CloudFront multi-tenant
  participant DNS as Student DNS host
  T->>P: POST /api/admin/tokens/id/domain-access {enabled: true}
  S->>P: PUT /api/student/domain {domain: www.example.com}
  P-->>S: state waiting_dns and the CNAME target
  S->>DNS: adds a CNAME to the routing endpoint
  loop every few seconds
    S->>P: GET /api/student/domain/status
    P->>CF: advance one step (certificate request, tenant creation)
    P-->>S: state and message
  end
  P-->>S: live
```

</details>
<!-- /diagram -->

Rules: needs `domain_enabled` set by the teacher, an active token and no existing domain; one domain per student; refused names: the platform's own and AWS addresses; unique through `domain#<name>` locks. A bare name (`example.com`) means `www.example.com`.

**With and without www.** For a `www.` domain the bare name is locked too (`domain_alt`) and, once the www name is `live`, added to the same tenant as a second step that never touches the live name: `alt_state` `waiting_dns` (CloudFront refuses the bare name until it points at the routing endpoint through an ALIAS / CNAME flattening; the refusal is kept in `alt_error` for the page) -> `issuing_certificate` (one new managed certificate for both names, requested with the tenant update; the www name keeps its certificate meanwhile) -> `finishing` (the new certificate applied) -> `live`. The update sets the tenant parameter `canonical` to the www name, and `custom-domain/spa-fallback.js` answers the other name with a 301 to it (path and query kept). A tenant without the parameter is never redirected; a distribution made before the parameter existed gets it from `custom-domains` (`refreshCustomDomains`), and until then the bare name is added without the redirect. `PUT /api/student/domain/bare` asks for the bare name of a www domain set up before this existed. The custom domain card answers carry `custom_domain.bare: {possible, domain, state, message, error}`. CloudFront refuses to create the tenant until the CNAME is visible, so the first step simply retries. Removal (`DELETE /api/student/domain`) starts `removing`; the next poll or the daily sweeper completes it. Teacher switch off stops *adding*; a live domain keeps working. The multi-tenant distribution is not in CloudFormation yet: see [FUTURE.md](FUTURE.md) item O9.

**DNS hint.** While the state is `waiting_dns`, the `PUT` and `GET .../status` answers carry a `dns` object: `{state: ok | missing | wrong, found, target, message}`. The portal asks a public resolver over HTTPS (`lookup_cname` in `domains.py`, two seconds at most) for the student's CNAME and compares it with the routing endpoint, so the student page can say "your CNAME points at X, but it must point at Y" (the usual mistake is the platform's site address). When the lookup cannot answer, `dns` is `null` and nothing is invented.

### 4.5 Student backends (F6)

<!-- diagram:59dc968c -->
![Diagram: 4.5 Student backends (F6)](diagrams/technical-specification/10-4-5-student-backends-f6.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant S as Student page or CLI
  participant P as Portal API
  participant B as S3
  participant L as Lambda control plane
  S->>P: POST /api/student/backend/upload-url
  P-->>S: presigned PUT URL for uploads/slug-backend.zip
  S->>B: PUT the zip
  S->>P: POST /api/student/backend/publish
  P->>B: read and inspect the zip (nothing is executed)
  P->>L: create sd-slug, or update its code
  P-->>S: state creating
  loop poll
    S->>P: GET /api/student/backend
    P->>L: get_function: Active and update successful?
    P-->>S: creating, then ready (or failed with a reason)
  end
```

</details>
<!-- /diagram -->

- **Preconditions:** the teacher turned **Backend on**, the token is active (`403 Owner not enabled for you. Please contact site owner.` otherwise).
- **Package rules:** zip at most 5 MB, 50 MB unzipped, 500 files; exactly one entry file at the top: `index.mjs` or `index.js` (Node 22, handler `index.handler`) or `app.py` (Python 3.12, handler `app.handler`); no `.env*` file, no symlink, no unsafe path; a runtime switch requires removing the backend first.
- **Function:** name `sd-<slug>`, role `StudentSandboxRole` (may only write its own logs, bounded by `StudentSandboxBoundary`), 3,008 MB, **27 s** (the same while AI is on), log group with **7-day** retention, tags `managed-by` and `slug`. Never deleted automatically.
- **Environment variables:** `PUT /api/student/backend/env {name, value}` and `DELETE .../env/<NAME>`; at most 50 variables and 4,096 bytes; name pattern `^[A-Za-z][A-Za-z0-9_]{0,63}$`, not starting with `AWS_`, `LAMBDA_` or `_`, not `TZ`; value at most 1,024 characters. **Values** are stored only inside the function's configuration, never in DynamoDB. The token view lists names only (`env_names`, and `platform_env_names` for the names the platform owns). The keys editor (F-env-json, 3.1.0) reads them with `GET /api/student/backend/env` (or `/api/admin/tokens/{id}/backend/env` for the owner and admins): the user's own keys with values, the platform's by name only, never cached (`cache-control: no-store`). `PUT .../backend/env/all {variables}` makes the user's own keys exactly that flat object of text values; any problem (a platform key, a bad name, a value that is not text or is over 1,024 characters, too many keys or bytes counting the platform's) refuses the whole save with `problems` and writes nothing. A platform key's value is never returned by any route. While the class AI is on, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `AI_MODEL` and `AI_FALLBACK_MODELS` (set only for an OpenRouter student while the AI router is on) are reserved.
- **Logs:** `GET /api/student/backend/logs` returns up to 50 lines of the last hour from the function's log group.
- **Removal:** `DELETE /api/student/backend` deletes the function and its log group and keeps the teacher's settings.
- **Teacher switch** `POST /api/admin/tokens/{id}/backend {enabled?, runs_limit?, runs_period?}`: OFF makes the gateway answer `503 backend_off` within about 10 seconds and, as a second safeguard, sets the function's reserved concurrency to 0 (best effort); the first time ON sets the allowance to 5,000 per month.

### 4.6 Backend gateway (F7)

Every call to a student backend passes through the gateway:

<!-- diagram:f29f3dec -->
![Diagram: 4.6 Backend gateway (F7)](diagrams/technical-specification/11-4-6-backend-gateway-f7.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart TD
  A["Request: /api/... on the student's address"] --> B["CloudFront: rewrite to /b/slug/..., add x-viewer-ip and origin secret"]
  B --> C{"1 origin secret valid?"}
  C -->|no| E1["403 forbidden"]
  C -->|yes| D{"2 path matches /b/slug/ ?"}
  D -->|no| E2["404 not_found"]
  D -->|yes| F{"3 body at most 1 MB?"}
  F -->|no| E3["413 payload_too_large"]
  F -->|yes| G{"4 backend ready, token lifecycle ok?"}
  G -->|"no backend"| E4["404 no_backend"]
  G -->|"revoked"| E5["403 forbidden"]
  G -->|"offline"| E6["503 site_offline"]
  G -->|"expired"| E7["403 token_expired"]
  G -->|ok| H{"5 teacher switch on?"}
  H -->|no| E8["503 backend_off"]
  H -->|yes| I{"6 visitor under 120 per minute?"}
  I -->|no| E9["429 too_many_requests"]
  I -->|yes| J{"7 in-flight slot: 3 total, 2 per student"}
  J -->|no| E10["429 busy"]
  J -->|yes| K{"8 run allowance left? atomic"}
  K -->|no| E11["429 allowance_exhausted"]
  K -->|yes| L["9 invoke sd-slug, then shape the response, release slots"]
```

</details>
<!-- /diagram -->

- A **run is counted only at step 8**; slots are released in a `finally` block. A slot counter stuck above zero for 60 seconds (a crash between increment and decrement) heals itself.
- **Settings cache:** a site with a ready backend is cached for 10 s (teacher changes take effect within about 10 s); a site without one, or with one being updated, for 2 s (a fresh deploy is served within about 2 s).
- **A backend being updated is served.** A publish saves the state `creating`, and only a status check moves it to `ready`. The gateway does not wait for that: AWS keeps running the old code until the new code is in place, and refuses a function that is still being made (`ResourceConflictException`), which the gateway answers as `503 backend_starting`. The gateway only reads the record, it never changes it.
- **Request to the function:** an API Gateway HTTP API payload v2 event, with `x-origin-secret`, `x-viewer-ip` and `x-class-side` removed from the headers.
- **Response shaping:** the function's return value becomes an HTTP response as API Gateway would: a dict with `statusCode` (100 to 599), string headers, string `body` (a non-string body is serialized as JSON), optional `isBase64Encoded` and `cookies`; a plain value becomes `200`. Hop-by-hop headers are dropped; `x-content-type-options: nosniff` and `cache-control: no-store` are added if missing; a response over 1 MB is refused (`502 response_too_large`).
- **Function failures:** a timeout is `504 function_timeout`; a crash is `502 function_error` (the details stay in the student's own logs, never in the response or platform logs); an unreadable reply is `502 bad_response`; AWS throttling is `429 busy`; any other invoke failure is `502 backend_unavailable`.
- **Same-origin `/api`:** CloudFront routes `<slug>.<RootDomain>/api/*` (and custom domains through a tenant function) to the gateway, so the browser sees one origin: no CORS.

### 4.6b Background jobs (F6b)

For work that takes longer than a request (a web request stops at 27 s, the same with the class AI). **Off by default per student**; the teacher switches it on in the student's panel and sets three limits: jobs per day (default 20, at most 1,000), jobs at the same time (default 1, at most 5) and minutes per job (default 5, at most 15, which is Lambda's own ceiling). Input at most 64 KB, result at most 100 KB, a finished job is kept one day (a database expiry).

- **Second function.** The same zip is also deployed as `sd-<slug>_job` (the underscore cannot occur in a slug, so it never collides with another student's web function) with the longer time limit and a copy of the web function's environment variables (the class AI and class storage settings, the student's own variables). The web function keeps its 10 s (25 s) limit. Created or updated when the teacher switches jobs on and on every publish; AWS is told to refuse it when jobs are switched off; deleted with the backend.
- **Routes.** The gateway answers the reserved path `/b/<slug>/_jobs...` itself (never the student's function): `POST .../_jobs/<name>` starts a job (202), `GET .../_jobs/<id>` reads it, `GET .../_jobs` lists the latest 20. The job id is 128 random bits and is the only key to it.
- **Runner.** A platform function (`JobRunnerFunction`, 15 minutes, 128 MB, asynchronous retries OFF so a job never runs twice) calls the job function and waits for it, then records `done` with the result or `failed` with a plain message. The student's role is logs-only, so the student's code cannot store its own result. The student's error text is **never** passed on (it may hold a secret): the page sees "the job raised an error", the details are in the logs (`npm run logs` merges the job function's group, lines marked `[job]`).
- **Limits and protection.** A daily counter, a per-student and a platform-wide slot count (default 2 jobs at once in total, because a new AWS account may allow only 10 concurrent Lambda executions); a slot a crashed runner leaked heals after the job's own time limit plus two minutes; a job nobody finished is shown as failed. The gateway and runner roles read, write and update single items only (no table scan or query: a scan would read every token), and the runner may invoke only functions named `sd-*_job`.
- **Local.** `npm run dev` emulates the same routes in the Python and Node dev servers (one job at a time, no daily limit, a crash's details in the terminal).

### 4.7 Run allowance and in-flight limiter (F8)

- **Allowance:** `runs_limit` (0 to 1,000,000) per `runs_period` (`day`, `month`, `total`; UTC), counted in `runs#<slug>#<period id>` with a TTL a week after the period ends. Exact under parallel load (tested with 60 callers). The student page shows a meter; the teacher edits the number or adds 1,000.
- **In-flight limiter:** 3 requests in flight for all students together, 2 per student, so one student cannot consume the account's Lambda concurrency. **These are the defaults for a new account (limit 10 concurrent executions). Since 2.3.2 the installer reads the account's Lambda limit and sets both caps from it (for example 247 requests at once and 8 per student for a limit of 1,000); `verify` warns until the account can serve a class of 30.**
- **Per-visitor limit:** 120 requests per minute per visitor address and student.
- API throttles: `BackendApi` 10 requests per second (burst 20), `DeployApi` 20 per second (burst 50).

### 4.8 Teacher controls summary

| Control | Route | Effect |
|---|---|---|
| Create token | `POST /api/admin/tokens` | section 4.2 |
| Revoke, extend, offline | `POST .../revoke`, `.../extend`, `.../offline` | section 4.2 |
| Approve, deny regeneration | `POST .../approve`, `.../deny`, `GET /api/admin/requests` | section 4.2 |
| Domain on/off | `POST .../domain-access` | section 4.4 |
| Backend on/off, allowance | `POST .../backend` | sections 4.5 and 4.7 |
| AI on/off, cap, period, model | `POST .../ai` | section 4.9 |

### 4.9 Class AI connector (F9)

Full detail, diagrams and the threat model are in [AI_CONNECTOR.md](AI_CONNECTOR.md); the binding rules are:

<!-- diagram:50ae43e1 -->
![Diagram: 4.9 Class AI connector (F9)](diagrams/technical-specification/12-4-9-class-ai-connector-f9.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant T as Teacher page
  participant P as Portal API
  participant O as OpenRouter
  participant D as DynamoDB
  participant F as Student function
  T->>P: POST /api/admin/tokens/id/ai {enabled: true}
  P->>O: create key "student:slug" with a dollar limit and period (management key from Secrets Manager)
  P->>D: store hash, key, limit in micro-dollars
  P->>F: set OPENAI_API_KEY, OPENAI_BASE_URL, AI_MODEL, timeout 27 s
  F->>O: chat completions with the student key
  O-->>F: answer, or 403 when the cap is used, or 401 when disabled
```

</details>
<!-- /diagram -->

- **One management key** in Secrets Manager (`openrouter`, JSON key `OPENROUTER_MANAGEMENT_KEY`), readable only by `DeployFunction` and `SweeperFunction` (one named-secret IAM statement, pinned by a test). It can create and disable keys but cannot make model calls. It is never returned, logged or given to a student's function.
- **Per student:** their own OpenRouter key with a dollar `limit` (0.01 to 20, default 0.25) and `limit_reset` (`day`, `month`, or none for `total`); the provider enforces the cap. Default model `anthropic/claude-haiku-5.5` (parameter `AiDefaultModel`, per-student override by the teacher).
- **Order of operations:** switch-off disables the key *before* anything else; switch-on stores the key *before* updating the function; a failure between steps is retried with the same key (no second key). A function that is mid-update answers `409` and the same request is repeated.
- **Lifecycle:** the key is enabled only while AI is on **and** the token is active; revoke, offline, extend and approve sync it immediately; the daily sweeper catches silent expiry; a provider outage never blocks the teacher's own action.
- **Usage:** read from OpenRouter by `GET /api/student/ai` (cached 20 s; the student page asks once a minute). The provider counts usage **late** (seconds to about half a minute), so a cap can be overshot slightly and meters lag.
- **Known measured behaviour:** a capped-out key answers HTTP 403 "Key limit exceeded"; a disabled key 401; the free `:free` models returned 429 in every test, so the paid model is the default; the key can call **any** OpenRouter model (the cap, not a model list, is the control).

### 4.10 GitHub deploy (F10)

<!-- diagram:c276a5ae -->
![Diagram: 4.10 GitHub deploy (F10)](diagrams/technical-specification/13-4-10-github-deploy-f10.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant Dev as Student
  participant GH as GitHub
  participant A as Action runner
  participant P as Portal API
  Dev->>GH: git push to main
  GH->>A: workflow deploy.yml
  A->>A: node tools/check.mjs (platform check)
  A->>A: npm ci in frontend/
  A->>P: portal-deploy.mjs signs in with secret PORTAL_TOKEN
  A->>P: backend: upload-url, PUT zip, publish, poll until ready
  A->>P: frontend: npm run build, upload-url, PUT zip, publish
  P-->>A: site live, backend ready
  A-->>GH: green run
```

</details>
<!-- /diagram -->

`student/portal-deploy.mjs` (single dependency-free file) does exactly the portal's flow with the token: sign in, refuse a token that cannot deploy (with the status), deploy `backend/` first (waits until `ready`, up to 120 s), then `frontend/` (runs `npm run build`, finds `dist/`, `build/` or `out/`). Layout options: `--frontend <dir>` (use `.` for an app at the repo root), `--backend <dir>`, `--only`, `--skip-build`. Safety: the repo root is never published as-is, `.env*` and `node_modules` are never included in the frontend zip, `.env*` in the backend is refused before any upload. The token comes from `PORTAL_TOKEN` (environment, `.env.local` or `.env`). `node portal-deploy.mjs login` (kit: `npm run login`) asks for it with masked input (raw keys: the first 4 characters, `mds_`, then one `*` per character; Backspace, Enter and Ctrl+C work; piped input is read as one line), checks it with the portal, and writes only the `PORTAL_TOKEN` line of `.env.local`, keeping other lines; it refuses when `git check-ignore` says `.env.local` is not ignored, never prints the token, and `deploy` offers the same prompt when no token is found in a terminal. A token the portal rejects (401/403/404) gets one message: run `npm run login` with the current token. The kit checker skips `.env.local` in its secret scan and still errors if git tracks it. `portal-deploy.mjs status` signs in and reports the token's validity without deploying. **MCP server** (`tools/mcp.mjs`, kit 1.3.0): newline-delimited JSON-RPC over stdio, tools `check_project`, `deploy` (`confirm` must be `true`; runs the check first and stops on errors; optional `only`) and `status`, each running the project's own scripts with stdin closed and a timeout; output has ANSI codes removed and any `mds_` token masked, and is capped at 8,000 characters. `.vscode/mcp.json` ships in the kit; for Antigravity `--print-config` prints the entry with absolute paths. No token is stored in editor settings. It exits by itself (no `process.exit` after network use). Workflow templates: `student/portal-deploy.yml` (app in `frontend/`) and `student/portal-deploy-root.yml` (app at the repo root).

**Playground repos (unreleased, an add-on; [PLAYGROUND.md](PLAYGROUND.md)).** A repo the platform made for a project (`lambda/playground.py`, private, in the class org, through the teacher's GitHub App in `lambda/github_app.py`) carries `.github/workflows/playground-deploy.yml` instead of the kit's `deploy.yml`. It has `permissions: id-token: write`, asks GitHub Actions for an OIDC token with the portal address as audience, and trades it at `POST /api/student/github-deploy` for a deploy token `mdg_…` (30 minutes, `playground.deployTokenMinutes`; only its hash is stored, as `ghc#<id>`). The portal checks RS256 against GitHub's published keys, issuer, audience, time, the owner (the class org), the binding `ghrepo#<numeric repo id>` to an active project with the Playground on, and `ref` = `refs/heads/main`. The workflow masks the token and runs the kit's unchanged `portal-deploy.mjs`; the session it opens is re-checked against the binding on every request. No token is stored in GitHub, and the `PORTAL_TOKEN` path above is unchanged.

### 4.11 Student kit (F11)

The kit makes the student's AI editor build inside the architecture ([STUDENT_KIT.md](STUDENT_KIT.md) has the full text):

<!-- diagram:dceca84d -->
![Diagram: 4.11 Student kit (F11)](diagrams/technical-specification/14-4-11-student-kit-f11.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart LR
  A["Teacher gives a token"] --> B["Student signs in and downloads the kit"]
  B --> C["Opens it in an AI editor: AGENTS.md is read"]
  C --> D["Describes the app to the AI"]
  D --> E["npm run dev: offline AI mock"]
  E --> F["npm run check"]
  F --> G["git push"]
  F --> J["npm run deploy, or ask the editor"]
  G --> H["Action: check, build, deploy"]
  H --> I["Site, backend, class AI and storage live"]
  J --> I
  F -. "problems" .-> D
  H -. "red run: paste the message to the AI" .-> D
```

</details>
<!-- /diagram -->

Enforcement, in four layers: (1) a **working scaffold** in the right layout; (2) **rules** in `AGENTS.md` and identical copies for each editor (`GEMINI.md`, `CLAUDE.md` importing it, a Claude skill, Cursor rules, Copilot instructions, `.windsurfrules`); (3) `npm run check`, about 30 rules that fail the build (layout, backend limits equal to the platform's, non-standard-library imports, syntax errors, AI called from the browser, `localhost` URLs, `VITE_` secrets, tokens and keys in any file, tracked `.env`, missing `.gitignore`); (4) the platform validating every upload server-side.

- **`class_ai`** (Python and Node, single source in `student/`): `ask(prompt, ...)`, `chat(messages, ...)`, `available()`; friendly `AiError` kinds `not_enabled`, `cap_reached` (402 and 403), `disabled` (401), `busy` (429 and 5xx, one retry), `timeout` (20 s default), `provider_error`; `default=` returns a fallback text instead of raising; `mock=` sets the offline mock's reply; offline mock when no key and not on Lambda (`AWS_LAMBDA_FUNCTION_NAME` unset); the key, prompts and answers are never printed or put in errors.
- **`class_storage`** (Python and Node, single source in `student/`): `put/get/items/delete` and `files.*`; on the platform it uses `CLASS_STORAGE_URL` and `CLASS_STORAGE_KEY`, on the student's computer a git-ignored `.class-storage/` folder; see section 4.14. The sample backend has a `/notes` route that uses it.
- **Deploying from the computer:** `npm run login` (once) and `npm run deploy`, and the optional MCP server; see section 4.15.
- **Kit versions:** 1.1.0 (baseline), 1.2.0 `npm run login` and the "Deploying" rules, 1.3.0 MCP server and `.vscode/mcp.json`, 1.3.1 masked token prompt, 1.4.0 class storage, 1.5.0 kit sync (update notice, `update_kit`, scripts added by `update`, `minKit`), 1.5.1 `mcp-config` prints a complete, clearly delimited file, 1.6.0 the computer-wide token (`login --global`, removed in 1.8.0) and the single MCP server source shared with the new package, 1.7.0 the "Features for you" block in `status`, the rule to check it before planning, and the deploy warning for a helper whose feature is off (MCP package 1.0.1). **2.0.0 (from here the platform, the kit and the editor package share one version and one tag, and a test checks it): the kit follows the teacher's platform automatically** (section 4.15, "Kit sync"), and the token lives only in the project. A test (`tests/kit-versions.json`) fails when the kit's contents change without a `kitVersion` bump.
- **Local development:** `npm run dev` (site on 3000, backend on 8788; the site forwards `/api`), hot reload for both backends, `npm run doctor`.
- **Kit delivery:** `node admin.mjs portal-publish` builds `starter-kit.zip` deterministically from `starter/` and publishes it with `kit-version.json`; the student page's **Start here** card offers it with repository deep links and a checklist. An optional public GitHub template repository is pending ([FUTURE.md](FUTURE.md) item O13).
- **Update:** `node tools/platform.mjs status|update [--apply] [--force]` touches only the platform-managed files listed in `platform.json`, verifies the zip against the published hash, refuses unsafe paths, protects files the student edited.
- **Compatibility rule:** the server only ever *adds* routes, fields and error codes (an old kit keeps working, and the server enforces every limit itself); a change that would break old kits instead raises `minKit` in `starter/template/platform.json`, which `portal-publish` copies into `kit-version.json`, so those kits are told to update. What reaches students: server changes at once (teacher switches, caps, the storage API, injected variables); kit files only when the student updates (section 4.15); a deployed backend keeps the helper it was uploaded with until it is redeployed.
- **Versioning rule:** bump `kitVersion` in `starter/template/platform.json` whenever anything in the kit changes.
- **Evaluation:** 13 fresh AI agent runs on 8 scenarios (including two adversarial) all passed the platform's gates; see `starter/eval/README.md`.

### 4.12 Operations features (F12)

Six CloudWatch alarms notify one SNS topic by email (address read from SSM at deploy time, never in the repository); S3 versioning and lifecycle give 30-day file recovery; the tokens table has point-in-time recovery; see section 11.

### 4.13 Portal user interface (F13)

Static pages from `web/`, built with a tiny DOM helper that never parses text as HTML; no build step.

- **Teacher page** (`/teacher`): sign-in; four summary tiles (students and how many are active, expiring soon, pending requests, class storage in use); tabs **Students**, **Requests** (with a badge), **Storage** and **Usage** (`web/usage.js`: backend runs and class AI spend for the class, the sum of the AI caps as the most it can cost, and the students at 80% or more of an allowance, computed from the student list already loaded); token creation (days, name, slug). The **Students** tab is a searchable list: each row shows an avatar, the name and site, small chips for the features that are on, the status and the time left. **Clicking a student opens a detail panel** (a side panel that becomes full-screen on a phone) with the token facts and the lifecycle actions (Extend, Take offline, Revoke) and one card per feature with an on/off switch and its meters and buttons: Custom domain, Backend (runs meter, Edit allowance, +1,000), Class AI (spend meter, Edit cap), Class storage (records, files and operations meters, Edit caps, **Clear storage**). Nothing but the list is on the main page. The **Storage** tab shows the class totals and a row per student with meters, a state (On, Off, Needs cleanup) and a quick Clear; it shows sizes and counts only. **Requests** keeps Approve and Deny.
- **Student page** (`/student`): sign-in with the token; status card (expiry bar, last upload, 3-day warning banner, regeneration request); **Upload your site** (drop a build folder or a zip, pre-upload checks, progress); **Custom domain** card (steps and polling); **Backend** card (upload, state, usage meter, environment variables, logs, **Class AI** and **Class storage** sections); **Start here** card (kit download, repository links, checklist, older downloads); upload guidelines.
- **Shared:** dialogs for confirmations and number input (decimals supported), toasts, dark and light themes, layouts that work at phone width.

### 4.14 Class storage connector (F14)

Teacher-controlled **data and file storage** for a student's backend, capped and metered. Full description for teachers and students: [STORAGE_CONNECTOR.md](STORAGE_CONNECTOR.md). Added after the baseline of sections 11 and 12; it is **off unless `StorageEnabled=true`**, which production has had since 2026-10-24 (a live-tested release; the open items are in [FUTURE.md](FUTURE.md)). Each student stays off until the teacher switches storage on.

**Design decisions.** (1) *Isolation by construction, not by IAM:* all student functions share one sandbox role, and per-student IAM roles would give the portal's function the power to create roles and add a propagation delay to every deploy. Instead the student's function holds an **opaque key** (`cs_<slug>.<secret>`); the storage API works out the owner from the key and builds every DynamoDB key and S3 key itself, so a student cannot name another student's data. (2) *Own API and function* (`StorageApi` + `StorageFunction`, throttled separately) so a busy loop cannot slow the portal. (3) *Hard caps everywhere* so cost cannot run away: bytes, items, file space, file count, value size, and an operations allowance. (4) *Not SQL*: a collection is a list ordered by id; **no RDS** (always-on cost, private network, shared server).

| Part | Specification |
|---|---|
| Switch | `StorageEnabled` template parameter (default `false`, needs `BackendEnabled=true`); per student `POST /api/admin/tokens/{id}/storage {enabled?, data_mb?, files_mb?, ops_limit?, ops_period?}`. Off is immediate (checked on every call); data is kept. |
| Key | made on first switch-on, kept while the student exists, stored on the token item (`storage.key`), never part of any API view; compared in constant time. |
| Student function receives | `CLASS_STORAGE_URL`, `CLASS_STORAGE_KEY` (set on publish and on every switch; the names are reserved while on, like the AI names). |
| Data | table `StudentDataTable` (partition `s` = `<slug>#<collection>`, sort `id`, on demand, retained on stack deletion); value is a JSON string up to **64 KB**; collection `[a-z0-9_-]{1,40}`, id `[A-Za-z0-9._-]{1,128}`. Operations: put, get, delete, list (ordered by id, 100 per page and at most 400 KB per answer, `after` for the next page). |
| Quotas (atomic counters in the tokens table) | bytes `sbytes#<slug>` (cap `data_mb`, default **5**, max 100), items `sitems#<slug>` (cap **5,000**); both reserved with a conditional update **before** the write and returned if the write fails, so a cap cannot be overshot by parallel callers. |
| Files | S3 `userdata/<slug>/<name>` (flat names, up to **5 MB** each, **100** files, total cap `files_mb` default **50**, max 500). The API returns a **presigned POST** limited to the declared size and the declared content type (the browser or the function sends the bytes straight to S3, so the 1 MB request limit does not apply); downloads are 5-minute presigned links. Usage is counted by listing the folder, so it cannot drift. |
| Allowance | every API call counts one operation (`sops#<slug>#<period>`, atomic, default **10,000 per day**, `ops_limit` up to 1,000,000, period day, month or total); `429 allowance_used` when spent. |
| Lifecycle | the token must be active (not expired, revoked or offline) and the switch on, on every call. |
| Errors | JSON `{"error": code, "message"}`: `bad_key` 401, `token_inactive` and `not_enabled` 403, `allowance_used` 429, `quota_exceeded` and `too_large` 413, `bad_request` 400, `not_found` 404. |
| Student helper | `class_storage.py` / `class_storage.mjs` (single-source files copied into the kit): `put/get/items/delete`, `files.put/list/url/delete/upload_url`; retries once on 5xx or a network error, 8 s timeout, raises `StorageError(kind)`; on a student's computer it keeps everything in `.class-storage/` with the same rules; on the platform without the variables it raises `not_enabled` instead of pretending. |
| IAM | `StorageFunction`: `GetItem`/`UpdateItem` on the tokens table, plus `PutItem`/`DeleteItem` there **only for keys starting `scoll#`** (an IAM condition on `dynamodb:LeadingKeys`), `GetItem`/`PutItem`/`DeleteItem`/`Query` on `StudentDataTable`, `GetObject`/`PutObject`/`DeleteObject` on `userdata/*`, `ListBucket` limited to the `userdata/` prefix. With lead analytics also: finding and deleting one site's leads for "delete my account", and `lambda:InvokeFunction` on `LeadsFunction` only (`POST /v1/leads`). The portal's function (`DeployFunction`) gains only `Query`, `BatchWriteItem` and `DeleteItem` on `StudentDataTable` (to find and delete a student's items for "clear"): it still cannot read, write or scan a value; the live test asks IAM itself to confirm this. |
| Teacher tools | `GET /api/admin/storage` (per student: switch, caps, bytes, items, operations, **file count and bytes from one listing of `userdata/`**; totals; a flag `inactive` for a student who is revoked, offline or switched off but still holds data) and `POST /api/admin/tokens/{id}/storage/clear {scope: data \| files \| all}`. **The teacher never sees what a student stored**: no route returns a value, a file name or a key (a deliberate privacy decision). Clearing deletes every record of every collection the student ever used (found through the remembered list below), resets the byte and item counters to zero, and deletes the files; the key, the switch and the caps stay. Files are in a versioned bucket, so the owner can still restore a deleted file for 30 days. The portal asks the teacher to type the student's name before it clears. Nothing is deleted automatically: students who no longer use storage but still hold data appear as **Needs cleanup** for the teacher to clear. |
| Remembered collections | one item `scoll#<slug>#<collection>` in the tokens table per collection name a student has used (at most **50** names), created once with a conditional put and counted in `scollcount#<slug>`; it exists so "clear" can find every partition without scanning the data table. A container trusts its own memory for 60 seconds, so a deleted list is rebuilt by the next write. |
| Cost | on-demand billing: an idle app costs nothing; the caps bound the data (about 5 MB per student) and the allowance bounds the requests. Alarm `storage-errors` on the function. |

<!-- diagram:952c97df -->
![Diagram: 4.14 Class storage connector (F14)](diagrams/technical-specification/15-4-14-class-storage-connector-f14.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
    participant T as Teacher
    participant P as Portal API
    participant F as Student function sd-slug
    participant A as Storage API
    participant D as DynamoDB and S3
    T->>P: storage on, caps (data, files, allowance)
    P->>P: make key cs_slug.secret once, store it on the token
    P->>F: set CLASS_STORAGE_URL and CLASS_STORAGE_KEY
    F->>A: put scores/alice (Bearer key)
    A->>A: key names the student, token active, switch on
    A->>A: one operation off the allowance
    A->>A: reserve bytes and item against the caps
    A->>D: write slug#scores / alice
    A-->>F: 200 id and bytes
    F->>A: files upload-url name and size
    A-->>F: presigned POST, limited to that size
    F->>D: the bytes go straight to userdata/slug/name
```

</details>
<!-- /diagram -->

### 4.15 Deploying from the student's computer: login, deploy and the MCP server (F15)

The GitHub route (section 4.10) is not required. A student can publish from their computer with the same `portal-deploy.mjs`, using the same token, and an AI editor can do it for them.

| Part | Specification |
|---|---|
| `npm run login` (`node portal-deploy.mjs login`) | asks for the token with **masked input** (raw keys: the first four characters, `mds_`, then one `*` per character, so the student can see the paste arrived; Backspace, Enter and Ctrl+C work, arrow keys are ignored); piped input is read as one line; checks it with `POST /api/student/login`; writes **only** the `PORTAL_TOKEN` line of `.env.local` and keeps every other line; refuses when `git check-ignore` says `.env.local` is not ignored; never prints the token |
| `npm run deploy` (`node portal-deploy.mjs`) | the flow of section 4.10; the token comes from `PORTAL_TOKEN`, `.env.local` or `.env`; with no token and a terminal it offers the login prompt, without a terminal it says to run `npm run login` |
| `node portal-deploy.mjs status` | signs in and reports the token's validity and days left, then a "Features for you" block (backend, class AI, class storage, custom domain: on only when the portal says `available` and `enabled`), read from the same sign-in answer; deploys nothing. The student MCP `status` tool runs it, so the agent learns the features from the live portal and never from `AGENTS.md`. `deploy` warns (and still deploys) when the backend imports `class_ai` or `class_storage` while that feature is off, and when the portal says the **backend** itself is off it skips `backend/` with a warning and still publishes the frontend (`--only backend` is then refused) |
| A rejected token | 401, 403 or 404 on sign-in gives one message: run `npm run login` with the current token (a regenerated token replaces the old one) |
| The checker | skips `.env.local` in its secret scan (that is where the token lives) but still errors when git tracks it (`env-committed`) |
| MCP server (`tools/mcp.mjs`) | newline-delimited JSON-RPC over stdio, dependency-free. Tools: `check_project`, `deploy` (argument `confirm` must be `true`, optional `only`; runs the check first and stops on errors) and `status`. Each runs the project's own scripts with stdin closed and a timeout (check 120 s, deploy 300 s, status 60 s), one deploy at a time; output has ANSI codes removed, `mds_` tokens masked and is capped at 8,000 characters. The token is read from `.env.local`; it is never in the editor's settings |
| Editor setup | VS Code: the kit ships `.vscode/mcp.json` (newer VS Code versions offer to migrate it to `.mcp.json`; the owner's test showed that prompt). Antigravity: `npm run mcp-config` prints the entry with absolute paths to paste under *Manage MCP Servers, View raw config* |
| The MCP package (`class-platform-mcp`, no kit download) | Source `starter/mcp/` (`bin.mjs`, `server.mjs`, `setup.mjs`, `jsonc.mjs`, `package.json`); `starter/build-mcp-package.mjs` makes one **deterministic tarball** (`package/` root: those files plus `portal-deploy.mjs`, `check.mjs`, `update-notice.mjs`, `zip.mjs` and `kit.zip`, the starter inside). `starter/publish-files.mjs` builds everything `portal-publish` uploads and the dev portal serves, so the two cannot differ: `class-platform-mcp-<version>.tgz` (one per version; **older ones are never deleted**, editor settings point at them), `class-platform-mcp.tgz` (always the newest; used only for the one-time command) and `mcp-version.json` (`version`, `url`, `alias`, `sha256`). `server.mjs` is **one source with two homes**: the package's server and the kit's `tools/mcp.mjs`. |
| Connecting an editor | One command per computer: `npx -y <portal>/class-platform-mcp.tgz setup` (npm fetches the tarball over HTTPS: no git, no zip). **Token:** `setup` saves none. The token belongs to a project: `npm run login` (a masked prompt, checked with the portal) writes it to that project's `.env.local`, and `portal-deploy.mjs` reads `PORTAL_TOKEN`, `.env.local` and `.env` of the folder it runs in, and says which one it used. There is no computer-wide token (kit 2.0.0: it let two editor windows share one student); an old `~/.class-platform/token` is never read, only mentioned, and `login --global` and `class-platform-mcp login` are refused with the reason. **Editors:** VS Code (`servers` with `type: stdio`, in the user's `Code/User/mcp.json`) and Antigravity (`mcpServers`, in `~/.gemini/config/mcp_config.json` or `~/.gemini/antigravity/`); for each it shows the exact entry, asks (`--yes` skips, no terminal means no write), makes a timestamped backup and **merges** one `class-platform` entry; other servers are never touched, an up-to-date entry is left alone, an outdated one is replaced; a file with comments or invalid JSON is **never rewritten** (the entry is printed instead). The entry points at the **pinned** URL of the version `mcp-version.json` names (Windows editors get `cmd /c npx`); `--dry-run`, `--no-token` and `--editors none|vscode|antigravity` are available. The portal's Start here card shows the command with a copy button, an *Add to VS Code* install link and a *Copy Antigravity config* button. |
| Which folder is the project | In order: the `path` argument of a tool, the folder the editor has open (the MCP **roots** feature: the server asks `roots/list` after `initialized`), `--root`, the kit project the file lives in, the working directory. `check_project` and `deploy` use the project's own `tools/check.mjs` / `portal-deploy.mjs` when it has them (a kit project) and the copies bundled in the package otherwise. |
| `init_project` | writes the starter from the bundled `kit.zip` into an **empty** folder (only `.git`, `.vscode`, `.idea`, `.DS_Store`, `.mcp.json`, `.claude`, `.cursor`, `.gemini` may exist; a file that already exists is left alone), needs `confirm=true`, then runs `npm ci` in `frontend/` unless `install=false`. Refuses a folder with other files. The zip reader refuses any path that would leave the folder. |
| Updating the package | Pinned URLs never change under a student. `status` compares with `mcp-version.json` (2 s, fresh) and says to re-run `setup`, which writes the new pinned URL; the old tarball keeps working. |
| Staying current (kit 1.5.0) | `tools/update-notice.mjs`: `npm run check` and `npm run deploy` print **one line to stderr** when the portal's `kit-version.json` has a newer `kitVersion`, when this kit is older than the portal's `minKit` (stronger wording), or when `package.json` lacks scripts the kit owns. It asks at most **once a day** (answer kept in `.platform-notice.json`, git-ignored), waits at most 2 s, says nothing offline or on a bad answer, and prints only to a terminal (never in CI, never when output is piped, never with `--json`; `PLATFORM_NOTICE=off` silences it). The MCP `status` tool reports the same (asking fresh) and the `update_kit` tool runs `platform.mjs update --apply` only with `confirm=true`, then asks for a restart of the tool server. `node tools/platform.mjs update --apply` also **adds the kit scripts `package.json` lacks** (`managedScripts` in `platform.json`, commands taken from `kit-version.json`): never changes or removes a script the student has, keeps the file's indentation, and accepts only plain `node tools/...` / `node portal-deploy.mjs ...` commands with plain names. A project on kit 1.1 to 1.4 runs `update --apply` twice: the first run replaces the old `platform.mjs`, the second can add the scripts |
| Assistant rules | the kit's "Deploying" section: run the check, ask the student "publish now?", deploy with `confirm=true` only after a yes, read the address back; if the token is missing the student runs `npm run login` themselves; the assistant never reads `.env.local` or asks for the token |

<!-- diagram:f638c537 -->
![Diagram: 4.15 Deploying from the student's computer: login, deploy and the MCP server (F15)](diagrams/technical-specification/16-4-15-deploying-from-the-student-s-computer-login.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
    participant S as Student
    participant E as AI editor
    participant M as tools/mcp.mjs
    participant D as portal-deploy.mjs
    participant P as Portal API
    S->>D: npm run login (paste token, masked)
    D->>P: check the token
    D->>D: write PORTAL_TOKEN to .env.local (git-ignored)
    S->>E: publish my site
    E->>M: check_project
    M-->>E: check passed
    E->>S: publish now?
    S->>E: yes
    E->>M: deploy with confirm true
    M->>D: check again, then deploy
    D->>P: backend, then frontend
    P-->>E: site live, backend ready
```

</details>
<!-- /diagram -->

---

**Kit updates (kit 2.21.0, kit versioning V2 and V3): the student updates on purpose, to a released kit.** A deploy (`portal-deploy.mjs`, laptop or GitHub) no longer compares or replaces kit files; it prints the kit version it uses and, after a successful deploy, reports it with `POST /api/student/kit {version, released}` (best effort, 5 s). The portal stores `{version, released, at}` on the token item (`released` is worked out from the version: no `-` suffix) and the teacher list shows it (`kit` in the token view; drawer row "Kit"). `portal-publish` (`starter/publish-files.mjs`) writes the root kit as before and, for a clean tagged release (`source.release`), also copies `starter-kit.zip`, `kit-version.json` and its `.sig` to `kits/<version>/` and rewrites `kits/index.json` (`{released: [{version, publishedAt}]}`, newest first, kept across publishes); the signed manifest carries `notes`, the CHANGELOG section of that version (at most 4000 characters). `tools/platform.mjs` (`npm run kit`): `status` shows the project's kit, the newest release (from the index, or a released root kit on an older portal), the development kit and the released versions; `update` installs the newest release (`--to <version>` an exact release, which may be older: the serial check is skipped for it; `--dev` or `PLATFORM_KIT_CHANNEL=dev` the root kit), verifies the signature, the folder/version match and the zip hash, writes by default (`--dry-run` lists only; `--apply` is accepted for old scripts), copies every replaced file to `.kit-backup/<UTC time>/<path>`, skips an edited kit file unless `--force`, leaves a kit file the project once had and deleted deleted, prints the change notes (`--notes <file>` also writes them, for the Update kit pull request). `sync` is `update --force`, kept for old `kit-update.yml` files. The update notice and the MCP `status` tool compare with the newest release only. **Teacher rollback:** students who did not update are untouched; one who did runs `update --to <previous>`.

### 4.16 Teacher tooling: install, update, verify, move and remove (F16)

A teacher installs the platform into their own AWS account, keeps it up to date and removes it with one package, `class-platform-teacher`, run by `npx` from a GitHub Release (no git, no clone, no SAM CLI). Full explanation: [TEACHER_ARCHITECTURE.md](TEACHER_ARCHITECTURE.md); operating guide: [TEACHER_SETUP.md](TEACHER_SETUP.md).

| Requirement | Behaviour |
|---|---|
| F16.1 One engine | All behaviour is in `installer/*.mjs` functions that take a context (`aws` runner, `fetch`, `node`, `publish`, `progress`, `dryRun`) and return plain data; `setup.mjs`, the MCP server and the tests are callers |
| F16.2 Install | Preflight (Node 20+, signed-in AWS CLI, CloudFront allowed, no existing stack), staging bucket, `aws cloudformation package` + `deploy` (no SAM CLI), portal publish, smoke check. Every feature (backend, AI, Gemini, storage) is installed by default (`--features` chooses fewer; each feature stays off for every student until the teacher switches it on). The AI features need keys saved with `secrets`; without them the portal answers 503 with a plain instruction. Questions asked: account (only if there is a real choice, never in AWS CloudShell), own domain (yes/no), teacher login (typed twice), release notices (default yes) |
| F16.3 Resumable | State is written before the deploy; a repeated install waits for a stack still being created or carries on from a finished one |
| F16.4 Domain install | Two phases: certificate and its validation record first, then the build with `PortalAlias=false`, the two DNS records (`*.domain`, `deploy.domain`), then `finish-domain` attaches the alias |
| F16.5 Update | `plan` creates a change set and a plan id (hash of the change set and its items); `apply` runs only that plan, re-checks it, and refuses any plan that replaces or removes a data-holding resource (tables, buckets, parameters, secrets, distributions). Features switch through the same path. Updates are never automatic; the teacher is only notified of a newer release (opt-out at install) |
| F16.6 verify | A throwaway student (`zz-verify-...`) publishes a sample site with the student CLI; checks: public pages and their 401s, teacher sign-in, token creation (HTTP 201), student sign-in, features offered, the site live, an unknown site refused. Always revoked and cleaned up. Run at the end of the guided install |
| F16.7 destroy | Shows an inventory first, asks for the teacher login (checked against the portal) and a typed phrase, empties every bucket **including all versions**, deletes the stack, removes the staging bucket and local state; the student data table and AI keys secret stay unless `--everything` |
| F16.8 export / import | A private folder holds the tokens table, the student data table, the files under `sites/`, `archive/`, `userdata/` and `knowledge/` (books and the class library), and the two SSM parameters (key map, teacher login). Import adds in batches of 25 with retries, never deletes, never puts a secret on a command line |
| F16.9 transfer | Between two profiles after typing both account numbers and the teacher login: install the target, copy the data (dropping what only exists in the old account), verify, write `class-transfer-dns.csv` (`who, name, type, old_value, new_value, note`). The old account is only read; the DNS switch is the teacher's; `--finish` attaches the domain after it |
| F16.10 Editor tools (MCP) | 11 tools, all named `platform_...` so they cannot be mixed up with the student tools (`status`, `deploy`, ...), over `node setup.mjs <command> --json`; every tool that changes something needs `confirm: true`, and every confirmation names the AWS account (and profile) the change would go to; the server tells the assistant to call `platform_status` first in a session; install, domain finish and apply run as background jobs; no tool deletes, takes a password or key, or touches IAM; output is masked for key-shaped text |
| F16.11 Credentials | `setup` saves an access key as the profile `class-platform` (one section of the AWS credentials file, after a backup, the key validated first) and remembers only the profile name |
| F16.13 Custom domains | Part of the default install (`customdomains` feature): two CloudFront functions, a connection group and a multi-tenant distribution are created with the AWS CLI (`installer/tenant.mjs`), then the stack is updated with `TenantDistributionId`, `ConnectionGroupId`, `RoutingEndpoint`. Safe to repeat and resumable; a failure never fails the install; every update carries the ids from the live stack; `custom-domains` retries; `destroy` removes the pieces (tenants, distribution, group, functions) before the stack; `transfer` recreates them in the new account |
| F16.12 Package and release | `build-teacher-package.mjs` builds the package from git-tracked files only (version from `VERSION`, no dependencies); a pushed tag `vX.Y.Z` runs the suite, builds, attests and publishes `class-platform-teacher-X.Y.Z.tgz`, `class-platform-teacher.tgz` and `sha256sums.txt`; editor entries are pinned to the exact release file |

### 4.17 Class knowledge connector (F17)

Teacher-controlled **books for a student's backend to answer from**: PDFs and text, Markdown and HTML files are read once, cut into passages (about 300 words, following headings and page breaks, with repeated headers, footers and page numbers removed at page edges), embedded with the platform's embedding model (`gemini-embedding-001`, 768 numbers, through Google or OpenRouter with the same model id) and stored under `knowledge/` in the sites bucket, which CloudFront never serves. A search ranks passages by words (BM25) and by meaning (cosine), fuses the two lists, and returns each passage with its book, page and section and a `confident` flag that is false when the books do not seem to answer. Full description: [KNOWLEDGE_CONNECTOR.md](KNOWLEDGE_CONNECTOR.md). Added in 2.2.0; **off unless `KnowledgeEnabled=true`** (needs the backend), and each student stays off until the teacher switches it on.

**Design decisions.** (1) *Serverless and idle-free:* no vector database and no always-on server; vectors are packed as 16-bit numbers in S3 and searched in plain Python (3,000 passages of 768 numbers in about 0.15 s), with a bounded warm cache per function. (2) *Isolation by construction* as with storage: an opaque key (`ks_<slug>.<secret>`), every S3 path built by the API, the class library addressed as `library/<name>` and read-only for students. (3) *Money is checked before it is spent:* limits on books, passages and space are reserved before any embedding call, a failed book gives its reservation back, embeddings are cached for 90 days by content so re-adding a file is almost free, a class-wide monthly ceiling (`KnowledgeMonthlyCapUsd`, default 3) stops new books while search keeps working, and at most 2 books are read at once (`KNOWLEDGE_WORKERS`; the account's concurrent-execution limit is small). (4) *The book reader is never retried by the platform* (`MaximumRetryAttempts: 0`): a retry would pay twice, a failure is written on the book. (5) *Permissions are narrow and tested:* S3 only under `knowledge/`; single-item reads, counter updates (`kdoc#`, `kpass#`, `kbytes#`, `ksearch#`, `ktok#`, `kspend#`, `kwork#`) and whole-item writes only for the embedding cache and the reader slot; no scan or query; the portal gains only `knowledge/` objects and starting the reader. (6) *Folder sync:* a student's books can be put in `knowledge/<shelf>/` and uploaded by `npm run knowledge` (also on `npm run deploy`, non-blocking): the tool talks to the portal with the student's login (routes `/api/student/knowledge/...` in `knowledge.student_route`, owner always from the login, same limits as the API), compares content hashes so unchanged files are never read or paid for twice, never deletes without `--prune`, and the kit git-ignores the folder; the reader stores and verifies each book's SHA-256. (7) *Honest answers:* the student helper answers "The books do not say." without calling the AI when the search is not confident, always returns sources, and fences passage text as data so a book cannot give instructions. Limits and defaults are in the connector document; the API is in [API_REFERENCE.md](API_REFERENCE.md).

### 4.18 Chatwoot Agent Bot adapter (F26, steps T1 to T4)

A webhook for Chatwoot Agent Bots, **off unless `ChatwootEnabled=true`** (it needs no student backends and changes nothing else). `POST /hooks/chatwoot/{agentId}` on its own HTTP API (own throttle) reaches a receiver function that reads the agent's bot secret (Secrets Manager `chatwoot/<agent name>`, field `bot_secret`), verifies Chatwoot's signature (`X-Chatwoot-Signature: sha256=` plus the HMAC-SHA256 of `<X-Chatwoot-Timestamp>.<raw body>`, constant-time, within `chatwoot.timestampToleranceSeconds`), ignores everything the bot must not answer (other events, outgoing and template messages, private notes, an agent bot's own messages, conversations that are not `pending`), writes one item per message to its own table with a conditional write (a repeat is only counted), starts the worker asynchronously (`InvocationType=Event`, no platform retry) and answers 200; if the worker cannot be started it removes the item and answers 500 (Chatwoot retries only 429 and 500, after 5 seconds). The worker claims the message once, reads the agent bot's token and account id from the same secret (fields `api_token`, `account_id`; the receiver never reads them and the worker never reads `bot_secret`), refuses a message of another account, posts ONE public reply (`Received (message <id>)`, a placeholder until the agent runtime exists) with Chatwoot's Create New Message call to the one address in `ChatwootBaseUrl` (https, redirects not followed, `Authorization: Bearer` or the older `api_access_token` header by `ChatwootAuthStyle`) and records `replied` (the reply's id) or `failed` (a reason code: `http_401` ... `http_5xx`, `timeout`, `network`, `account_mismatch`, ...). There is no automatic retry, because Chatwoot does not de-duplicate messages and a second POST after an unknown outcome could answer a customer twice; the failure is raised so it is visible. Only ids, status, a reason code and times are stored (never the text of a message, a token or any personal data) and every item expires by itself (`chatwoot.dedupeTtlDays`). Verified from Chatwoot's source (`lib/webhooks/trigger.rb`, `app/models/message.rb`, `app/presenters/conversations/event_data_presenter.rb`): the signature scheme, the 5-second timeout, the retry on 429 and 500, `message_type` as a word, `conversation.id` as the dashboard number. **Registry (T3).** A message is served only for a registered agent: `tenant#<id>` (the hash of a service key `cs_<tenant>.<secret>`, enabled, the names of its agents), `agent#<name>` (its tenant, one Chatwoot account, a list of inboxes, enabled, version count, live version) and immutable `agent#<name>#v<n>` (the configuration Studio published, up to 100 KB). After the signature check the receiver reads the agent and its tenant (cached a few seconds) and acknowledges `ignored: not_mapped`, storing nothing, unless both are enabled and the message's account is the agent's account and its inbox one of the agent's inboxes; the worker asks again, uncached, before it replies. A Studio-facing admin API on the same HTTP API (`GET|PUT|DELETE /admin/agents[/{name}]`, `PUT|GET /admin/agents/{name}/versions/{n}`, `POST /admin/agents/{name}/live`, `Authorization: Bearer cs_...`) lets one business manage its own agents and publish versions; an agent of another business is a 404, a wrong, rotated or switched-off key is the same 401, every change is a conditional write on the item's `rev`, a version never changes, and the function can only touch registry items. Tenants and their keys are made only by the teacher's local command `tools/chatwoot_ctl.py` (the key is shown once, only its hash is stored). Permissions: the receiver writes message items, reads the registry, starts the worker and reads `chatwoot/*` secrets; the worker updates message items and spend counters, reads the registry and the counters, reads `chatwoot/*` secrets and the platform's Google-key secret, reads (never writes) `knowledge/tenant/` in the sites bucket and calls the one Chatwoot address and Google; the admin function reads and writes registry items. **Runtime (T4).** The worker reads the agent's live version (`instructions`, `language`, `collections` of the business's shelves at `knowledge/tenant/<tenant>/<shelf>`, `fallback_text`, `max_answer_chars`, `mode`), checks the business's month (`usage#<tenant>#<yyyymm>` micro-dollars against `chatwoot.defaultMonthlyCapUsd`, 10 USD, or the tenant's own cap), searches the shelves with the same store and ranking the class library uses (the scope `tenant` is the one line added to `knowledge_store.SCOPES`; no student can name a tenant shelf), and when the books are sure makes ONE call to the platform's Gemini model with the passages and the customer's message fenced as data (fixed rules first, the agent's instructions after them); when they are not sure it posts the fallback text, or in mode `auto` runs a budgeted agent loop (search the shelves, calculate; the guardrails of the kit's `class_agent`: tool allowlist, argument checks, no repeated call, a limit per tool, fenced results, step, second and token budgets). The customer's words travel to the worker in the asynchronous event only and are never logged or put in a message item (which gets numbers, shelf names, document ids and pages). **Conversation memory (S1a):** after a reply the worker keeps the last turns of the conversation in its own table `ChatwootMemoryTable` (`mem#<agent>#<conversation>`, expiry `chatwoot.memoryHours` = 24, `chatwoot.memoryTurns` = 6, each text cut to `chatwoot.memoryMessageChars` = 400, no point-in-time recovery; 0 hours switches it off) and shows them to the model as earlier turns, fenced as data; only the worker has the two actions this needs (GetItem and PutItem on `mem#*`). The teacher adds books with `tools/chatwoot_ctl.py knowledge-sync` and checks the confidence gate with `eval`. **Dry run for Studio's test chat (S2c).** `POST /admin/agents/{name}/test` (the admin function validates it, takes the tenant from the key and asks the worker with a synchronous invoke; it may start that one function, time limit 29 s) answers a tester's message exactly as the worker would (one shared piece of logic) from a published version or a draft, with the history, channel and inbox sent, but posts nothing to Chatwoot, writes no message item or memory and hands over to nobody (a hand-over is described); the answer carries its route, the passages found with their scores and which the model was shown, tokens, cost and times. It is counted against the business's monthly spend, refused at the cap, and the tester's words are not stored or logged. **Context for the model (S1e).** The worker tells the model what the system knows: a conversation that has started is not greeted again (the memory holds earlier turns; an agent may give `followup_fallback_text` for the fallback in such a conversation), the channel the message came on (the receiver reads `conversation.channel` as a short word and passes it in the event; on WhatsApp the bot never suggests messaging the number the customer already uses and never asks for the mobile number), and the agent's own `inbox_notes` entry for the inbox of the message (`chatwoot.inboxNoteMaxChars` = 500). **Hand-over (S1b).** The worker hands a conversation to people with Chatwoot's own mechanism (the conversation goes from `pending` to `open`, after the customer's one fixed sentence and a private note for the team) when the customer asks for a person, complaints, shares a mobile number or says they want to go ahead, when the books were not sure twice in a row, and when an answer could not be made (not for an agent with no live version); the agent's `handover_on` and `handover_text` choose the reasons and the sentence. A sweeper (`ChatwootSweeperFunction`, every 10 minutes: a scan of the adapter's own table, an update of message items, the right to start the one worker, no secret) finds message items the worker never finished (`chatwoot.sweepStuckSeconds` = 300), marks them failed and has the worker leave a note and `open` (no sentence). Full description: [CHATWOOT_ADAPTER.md](CHATWOOT_ADAPTER.md). Tests: `test_chatwoot_runtime.py`, `test_chatwoot_agent.py`, `test_chatwoot_memory.py`, `test_chatwoot_handover.py`, `test_chatwoot_sweeper.py`, `test_chatwoot_registry.py`, `test_chatwoot_admin.py`, `test_chatwoot_ctl.py`, `test_chatwoot_core.py`, `test_chatwoot_api.py`, `test_chatwoot_http.py`, `test_template_chatwoot.py`.

**Test suite (step S3a).** Each agent may have a suite of up to 40 cases (`chatwoot.suiteMaxCases`), each of up to 3 messages, with deterministic checks (route, hand-over reason, words that must or must not appear, script, source book, length) plus default checks (no markdown, no leaked rule words, the agent's length limit). `POST /admin/agents/{name}/suite/runs` writes the run item and starts the worker asynchronously; the worker runs the cases in parallel (`chatwoot.suiteParallel`), retries a failed case once (flaky), keeps to a time budget and writes the verdict into `suiterun#...` and `suitestate#...`. A run passes when no must-case failed and every case ran. Routes: `GET/PUT .../suite`, `GET .../suite/state`, `POST .../suite/runs`, `GET .../suite/runs/{id}`; commands: `suite-load`, `suite-show`, `suite-run`, `knowledge-sync --then-suite`. Details: `docs/CHATWOOT_ADAPTER.md`.

**Model providers.** The class AI offers three providers per student (OpenRouter, Gemini, Amazon Bedrock): the last two go through the platform's proxy (`ai_proxy.py`) with a private key and our own counter; `bedrock.py` speaks Converse to the US inference profile of Claude Haiku 5.5 or Sonnet 5.5 with the function's IAM role and returns an OpenAI-shaped answer, so every caller treats a refusal the same way. `gemini.chat` takes the Google keys in turns and moves a refused call on (then OpenRouter); the Chatwoot worker asks the version's provider first and the other as the spare. Bedrock is offered only while `AiBedrockEnabled` (`ai.bedrockEnabled`) is `true`, default `false`: while it is off nothing calls Bedrock, a student or agent set to it is answered by Gemini, and the Chatwoot chain is the Google keys, then OpenRouter. Tests: `test_bedrock.py`, `test_ai_gemini.py`, `test_chatwoot_runtime.py`.

### 4.19 Lead analytics (unreleased, an add-on; [LEADS.md](LEADS.md))

With `LeadsEnabled` the stack adds `LeadsTable` (key `pk`, TTL, point-in-time recovery), `LeadsApi` (throttle 20 a second, burst 40) and `LeadsFunction` (`leads_api.handler`; reads the tokens table, writes the leads table, never scans or deletes). A project's `leads` field holds the teacher's switch and card texts, off by default. When the switch changes, the portal rewrites the live `sites/<slug>/*.html` (adds or removes one marked `<script>` line before `</body>`, `leads.inject`) and clears the cache; every publish does the same through `app.page_bytes`. A form is accepted only from the site's own address or its custom domain, with the current notice version, the age line, a name and a phone or e-mail, inside the rate limits (`leads.*` settings); a filled hidden field or a form sent faster than `leads.minFillMs` is dropped with a normal answer. Leads expire after `leads.retentionDays`; logs never hold their contents. The script also counts taps on contact links (`POST /v1/tap`, `lead_taps.py`: counts only, never the person) and asks once for a number on return; Coverage lists the sites whose enquiries nobody captures. An entry of a site's own form comes through the storage API and the owner's import through a direct invoke (`lead_intake.py`); a WhatsApp code, valid once for 7 days, gives a chat lead its page and campaign. The teacher's routes are `/api/admin/leads*`, the student's is `GET /api/student/leads` (masked unless the teacher unmasks the project).

## 5. API summary

Complete request and response shapes: [API_REFERENCE.md](API_REFERENCE.md). Routes at baseline (all `/api/...` portal routes need `Authorization: Bearer <session>` except the two logins):

| Group | Routes |
|---|---|
| Logins | `POST /api/teacher/login`, `POST /api/student/login` |
| Teacher | `GET/POST /api/admin/tokens`, `POST /api/admin/tokens/{id}/revoke\|extend\|offline\|approve\|deny\|domain-access\|backend\|ai\|storage\|storage/clear`, `GET /api/admin/requests`, `GET /api/admin/storage` |
| Student | `GET /api/student/me`, `POST /api/student/regen-request`, `POST /api/student/upload-url`, `POST /api/student/publish`, `POST /api/student/preview/upload-url`, `POST /api/student/preview/publish` (404 unless `PreviewEnabled`), `GET /api/student/ai`, `GET /api/student/storage` |
| Domain | `PUT/DELETE /api/student/domain`, `GET /api/student/domain/status` |
| Backend | `GET/DELETE /api/student/backend`, `POST .../backend/upload-url`, `POST .../backend/publish`, `PUT .../backend/env`, `DELETE .../backend/env/{NAME}`, `GET .../backend/logs` |
| Legacy CLI | `POST /upload-url`, `POST /publish` with `x-deploy-key` |
| Student backend (public) | `ANY /api/...` on a student's address, handled by the gateway |
| Storage API (called by student functions only) | `PUT/GET/DELETE /v1/data/{collection}/{id}`, `GET /v1/data/{collection}`, `POST /v1/files/upload-url`, `GET /v1/files`, `GET/DELETE /v1/files/{name}`, with `Authorization: Bearer cs_<slug>.<secret>` |
| Static downloads | `portal-deploy.mjs`, `deploy-frontend-folder.yml`, `deploy-root-app.yml`, `github-deploy-guide.md`, `starter-kit.zip`, `kit-version.json`, `class-platform-mcp-<version>.tgz` (one per version, never deleted), `class-platform-mcp.tgz` (the newest), `mcp-version.json` |

Error shape: JSON `{"error": "<code or message>"}` (gateway errors: `{"error": "<code>", "message": "..."}`). Gateway error codes are catalogued in appendix A.

---

## 6. Configuration

### 6.1 CloudFormation parameters (`template.yaml`) and deployed values

| Parameter | Default | Deployed | Meaning |
|---|---|---|---|
| `RootDomain` | none | `example.edu` | student sites are `<slug>.<RootDomain>`, portal is `deploy.<RootDomain>` |
| `CertificateArn` | none | (an ACM wildcard certificate in us-east-1) | TLS for the two distributions |
| `PortalAlias` | `false` | `true` | attach the portal host name to `PortalDistribution` (two-phase DNS cutover) |
| `PreviewEnabled` | `true` | `true` | a private preview address per project, `<slug>-preview.<RootDomain>` ([PREVIEW.md](PREVIEW.md)); needs `RootDomain` and its `*.<RootDomain>` certificate and DNS record (on by default when `RootDomain` is set; inactive without it); switched with `setup.mjs plan --disable preview` / `--enable preview`. While on, live sites change only by Make live |
| `TenantDistributionId` | empty | `<TENANT_DISTRIBUTION_ID>` | the hand-made multi-tenant distribution; empty switches custom domains off |
| `RoutingEndpoint` | empty | `<id>.cloudfront.net` | the CNAME target students use |
| `BackendEnabled` | `false` | `true` | student backends (Backend API, gateway, `/api/*` route) |
| `OfflineGraceDays` | `3` | `3` | read-only period after expiry |
| `KeysParameterName`, `TeacherParameterName` | `/student-deploy/keys`, `/student-deploy/teacher` | same | legacy keys map; teacher account |
| `OriginSecret` | empty | (made by the installer, never typed) | header CloudFront sends to the APIs; the installer keeps it in the encrypted SSM parameter `<root>/origin-secret` and passes it on install and plan; empty falls back to the stack id part ([TEACHER_SIGNIN.md](TEACHER_SIGNIN.md)) |
| `AlertEmailParameter` | empty | `/student-deploy/alert-email` | SSM parameter holding the alert address (the address itself is never committed) |
| `ConcurrencyAlarmThreshold` | `8` | `8` | alarm level for account-wide Lambda concurrency |
| `AiEnabled` | `false` | `true` | class AI connector |
| `AiSecretName` | `openrouter` | `openrouter` | Secrets Manager secret with the management key |
| `AiDefaultModel` | `anthropic/claude-haiku-5.5` | same | default model id |
| `AiDefaultLimitUsd` | `0.25` | `0.25` | default per-student cap |
| `StorageEnabled` | `false` | `true` | class storage connector: creates `StudentDataTable`, `StorageApi`, `StorageFunction` and the `storage-errors` alarm (needs `BackendEnabled`) |

### 6.2 Lambda environment (set for every function through `Globals`)

`BUCKET`, `DISTRIBUTION_ID`, `DISTRIBUTION_DOMAIN`, `ROOT_DOMAIN`, `KEYS_PARAM`, `TOKENS_TABLE`, `TEACHER_PARAM`, `OFFLINE_GRACE_DAYS`, `TENANT_DISTRIBUTION_ID`, `ROUTING_ENDPOINT`, `PREVIEW_ENABLED`, `BACKEND_ENABLED`, `SANDBOX_ROLE_ARN`, `BACKEND_RESERVED_CONCURRENCY` (`0`), `INFLIGHT_GLOBAL` (`3`), `INFLIGHT_STUDENT` (`2`), `PER_IP_PER_MINUTE` (`1000`), `ORIGIN_SECRET` (derived from the stack id), `AI_ENABLED`, `AI_SECRET_NAME`, `AI_DEFAULT_MODEL`, `AI_DEFAULT_LIMIT_USD`, `AI_STUDENT_TIMEOUT` (`25`), `AWS_RETRY_MODE` (`standard`) and `AWS_MAX_ATTEMPTS` (`3`): every AWS client retries a busy or failed call up to 3 tries with random back-off, except clients that set their own retries in code (the student-function Lambda client never retries; Bedrock allows one retry). `GatewayFunction` overrides `DISTRIBUTION_ID` and `DISTRIBUTION_DOMAIN` with empty values (it needs neither; this removes a circular dependency that CloudFormation refuses).

### 6.3 Secrets and where they live

| Secret | Location | Readable by |
|---|---|---|
| Teacher password hash and session secret | SSM `/student-deploy/teacher` | `DeployFunction` |
| Legacy student keys | SSM `/student-deploy/keys` | `DeployFunction` |
| Alert email address | SSM `/student-deploy/alert-email` (read at deploy time) | CloudFormation |
| OpenRouter management key | Secrets Manager `openrouter` | `DeployFunction`, `SweeperFunction` |
| Chatwoot bot secret, bot token and account id (one secret per agent, only when `ChatwootEnabled`) | Secrets Manager `chatwoot/<agent name>`, fields `bot_secret`, `api_token`, `account_id` | `ChatwootReceiverFunction` (`bot_secret` only), `ChatwootWorkerFunction` (`api_token` and `account_id` only) |
| Chatwoot tenant service keys (one per business, only when `ChatwootEnabled`) | only the SHA-256 of the secret, in the item `tenant#<id>`; the key itself is shown once by `tools/chatwoot_ctl.py` and kept by the business | `ChatwootAdminFunction` (compares hashes) |
| Google key for the Chatwoot runtime (embeds the customer's question, answers) | the AI secret `AiSecretName`, field `GOOGLE_API_KEY` (the one class knowledge and the Gemini proxy use) | `ChatwootWorkerFunction` (and the existing readers) |
| Student tokens | as SHA-256 in DynamoDB, plus a nonce for master tokens made since tokens are kept | only the teacher, through the portal (derived with the signing secret); older tokens nobody can recover |
| Student AI keys | DynamoDB item `ai.key` and the student's function configuration | platform roles with table access (low value: capped and revocable) |
| Origin secret | derived from the stack id; CloudFront custom origin header | gateway and portal API check it |
| Teacher login file `teacher-login.local` | the operator's computer only (git-ignored) | the operator |

---

## 7. Build, test and release

> **About the diagrams.** Each diagram is shown as a PNG (works in every viewer) with its Mermaid source collapsed underneath. Edit the Mermaid, then run `node docs/diagrams/render.mjs` (needs Chrome; renders only what changed). `tests/test_diagrams.mjs` fails if a diagram changed without a fresh image.

### 7.1 Tests (all run by `node tests/run.mjs`, no AWS needed)

The teacher tooling is tested against a fake AWS CLI (`test_installer`, `test_verify`, `test_data`, `test_transfer`, `test_credentials`, `test_prompts`, `test_teacher_mcp`, `test_teacher_package`); a real-account run (install, `verify`, `destroy --everything`, then a listing of what remains) is repeated before each release and every bug it finds becomes a test.

| Group | Steps | Scope |
|---|---|---|
| Core | `lambda`, `portal`, `portal deploy` | zip validation and headers; tokens, logins, sessions, lifecycle; session-bound publish, expiry, revoke |
| Domains | `custom domains`, tenant config | switch, setup states, removal, cache invalidation, sweeper; the tenant distribution routes `/api/*` and holds no secrets |
| Backends | `backends` (two steps) | allowance, limiter, gateway, deploy flow, Python and Node handlers actually executed; template IAM scoping and switches |
| Operations | `operations` | versioning, alarms, no email in the repository |
| Class AI | two steps | template keeps it off by default and the management key out of reach; capped keys, function environment, lifecycle, failures, nothing exposed |
| Web | `web` | folder checks and zip builder (the zip is validated by the Lambda's own validator), dollar formatting, repository-link parsing |
| AI helper | Python and Node | errors, retries, mock, key never printed |
| Student kit | three steps | contents and rule copies, checker rules (about 30 fixtures), local dev servers; `platform update`; end to end deploy of the kit to the whole dev portal in Python and Node |
| Class storage | three steps | `test_storage.py` (switch and caps, isolation between students, exact quotas, rollback, allowance, files, lifecycle, the teacher's overview and clear, no key or content exposed; mutation-tested), the helpers in Python and Node against the real storage API over HTTP (`tests/storage_fixture.py`), and the template (off by default, IAM scope, retained table, private bucket) |
| Student kit extras | steps | the MCP server driven like an editor (`test_mcp.mjs`: handshake, confirm required, a failing check blocks a deploy, token never echoed); `npm run login` (masked prompt keys, a wrong token saves nothing, the git-ignore guard) inside `test_portal_cli.mjs` |
| MCP package | `test_mcp_package.mjs` | the tarball is served with its hash and builds to the same bytes; a real `npx -y <url>` and `npm install <url>`; roots and `path`; `init_project` (asks, refuses a folder with files); bundled check and deploy with no kit files; the token of a project (saved by `npm run login` in `.env.local`, never printed, an old computer-wide file is not read); `setup` for VS Code and Antigravity (creates, merges, backs up, replaces an outdated entry, leaves JSONC and invalid files alone, dry run, no terminal) |
| Diagrams | `diagrams` | every Mermaid diagram in the documentation has a current PNG (`docs/diagrams/render.mjs` regenerates; the test needs no browser) |
| Specification | `specification` | the machine-checked facts in section 14 equal the code |
| Downloads and CLI | two steps | published files agree with the card; `portal-deploy.mjs` against the dev portal |
| CloudFront functions | five steps | the real function code is extracted from the template and executed |
| Legacy CLI e2e | four steps | publish, stale removal, wrong key, unknown key |

Techniques: in-memory fakes for S3, Lambda, CloudWatch Logs, CloudFront tenants and OpenRouter; a local portal (`python tests/dev_server.py`) that runs the **real** Lambda code on in-memory AWS; mutation testing of every safety guard (break the guard, confirm a test fails); a strict store that rejects floats like DynamoDB. **Live smoke test** `python tests/live_smoke.py` (about 3 minutes, needs AWS credentials): creates one temporary student directly in DynamoDB and exercises production end to end (login, backends in both runtimes, env vars, logs, allowance, on/off, limiter, removal, the CLI, the class AI with a real capped key, the student kit with the real model), then removes everything it made, including its OpenRouter key; 74 checks at baseline.

### 7.2 Continuous integration

`.github/workflows/ci.yml`, once per pull request. `tools/ci_scope.mjs` picks the size: light checks for documents and version bumps, the full run for code, everything for a pull request into `main`. The full run: Node 22, Python 3.12, `cfn-lint -i W1030 W2506 -t template.yaml`, then `node tests/run.mjs`; failing checks are shown as an annotation. No AWS credentials are used.

### 7.3 Release procedure

<!-- diagram:16706a27 -->
![Diagram: 7.3 Release procedure](diagrams/technical-specification/17-7-3-release-procedure.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart TD
  A["Change code, tests, docs together"] --> B["node tests/run.mjs: all green"]
  B --> C["Commit and push: CI green"]
  C --> D{"template.yaml or lambda/ changed?"}
  D -->|yes| E["sam deploy --no-execute-changeset"]
  E --> F["Read EVERY changeset row: no unexpected Remove or Replace"]
  F --> G["aws cloudformation execute-change-set, wait for UPDATE_COMPLETE"]
  G --> H["Check the portal answers: pages 200, API 401 without a session"]
  D -->|no| I
  H --> I{"web/, student/ or starter/ changed?"}
  I -->|yes| J["node admin.mjs portal-publish: pages, downloads, kit zip"]
  I -->|no| K
  J --> K["python tests/live_smoke.py against production"]
  K --> L["Update this specification if behaviour changed; bump kitVersion if the kit changed"]
```

</details>
<!-- /diagram -->

Rules: deploy only from this folder with the safe routine; never execute a change set with an unexplained `Remove` or `Replace`; never run the live smoke test without understanding that it creates and deletes real (temporary) AWS and OpenRouter objects. **Rollback:** revert the commit and redeploy the previous template; restore a file from S3 versions; CloudFormation rolls back a failed update by itself.

### 7.4 Environments

There is **one production environment** and a **local simulation** (`tests/dev_server.py`, real code on in-memory AWS, with the demo students printed at startup). There is no staging stack.

---

## 8. Security specification

### 8.1 Principles

Least privilege per role; the code students run is signed (the kit's version file is signed with an AWS KMS key only the teacher's credentials can use; projects pin the public key and refuse unsigned, wrongly signed or older kits; `serial` is the publish time, so a rollback is newer and a replay is older); no standing secrets in students' hands; every limit enforced by the party that can enforce it (OpenRouter enforces the AI cap, DynamoDB conditions enforce counters, IAM enforces boundaries); derived state instead of stored state; safe order of operations; failures of optional services never block the teacher.

### 8.2 Controls

| Area | Control |
|---|---|
| Tokens | 128 bits derived from a random nonce and the signing secret, SHA-256 and nonce stored; the teacher can show a master token again (masked by default, logged, hourly cap) or replace it (the old one and its sessions end at once); expiry; revoke; regeneration requires teacher approval |
| Sessions | HMAC-signed, role-specific keys, short life, 401 on any mismatch |
| Teacher login | scrypt, constant-time compare, per-address lockout; owner plus up to 5 admin e-mails (Google sign-in, re-checked on every request, owner-only actions refused) |
| Student isolation | the session decides the site folder and function name; a student can only reach their own `sites/<slug>/`, `sd-<slug>` and AI key |
| Bucket | private; only CloudFront reads `sites/*` and `portal/*` through origin access control; presigned PUT URLs expire in 10 minutes |
| Student functions | sandbox role (logs only) under a permission boundary; 3,008 MB; 27 s; no AWS credentials worth having; internet egress is open (accepted for a class) |
| Control plane | `DeployFunction` may manage only `sd-*` functions, pass only the sandbox role and only to Lambda, write only the student log groups |
| Gateway | direct calls refused (origin secret); nine ordered checks; request and response size limits; failure details never reach visitors or platform logs |
| Secrets | environment variable values readable only through the keys editor's no-store route, and only the user's own (platform values never); the AI management key readable by two functions through one named-secret statement; student AI keys never in any API response; a test fails on any committed key, token or email |
| Browser | no HTML parsing of text (DOM helper); no secrets in `web/`; `rel="noopener noreferrer"` on generated links |
| Supply chain | the MCP package is fetched from the portal by a **pinned** URL (a version never changes under a student; only the one-time `setup` command uses the newest alias), is published only by `portal-publish`, and its hash is in `mcp-version.json`; `setup` shows every change before writing, backs up, merges one entry and never rewrites a file it cannot parse; `init_project` writes only into an empty folder through a reader that refuses paths leaving it; the kit contains no secrets or personal data (scanned); the update command verifies a hash, accepts only managed paths, refuses unsafe paths; `npm install` scripts are not run on untrusted code during evaluations |
| Token on a student's computer | stored only in `.env.local`, written by `npm run login` after a git-ignore check; the checker errors if git tracks it; masked while typed; the MCP server and the rules keep it out of chat, logs and editor settings |
| Class storage | isolation by key (the API builds every database and S3 key from the caller's own key), hard caps and allowance, no AWS permission for any student role, private bucket with short-lived signed links (section 4.14) |
| Recovery | S3 versioning (30 days), DynamoDB point-in-time recovery, archived sites never auto-deleted |

### 8.3 IAM at a glance

| Role | Table | S3 | Lambda | Other |
|---|---|---|---|---|
| `DeployFunctionRole` | read, write, delete, scan; with storage also `StudentDataTable`: query, batch-write, delete (no reads of values) | sites bucket | create, update, delete, configure `sd-*` only | SSM read (two parameters), Secrets Manager (one secret), CloudFront invalidations and tenants, ACM, pass-role to the sandbox role only, logs for `sd-*` |
| `GatewayFunctionRole` | get, put, update | none | invoke `sd-*` only | none |
| `SweeperFunctionRole` | update, delete, scan | sites bucket | none | Secrets Manager (one secret), CloudFront tenants and invalidations |
| `StorageFunctionRole` (only with storage) | tokens table: get, update, and put or delete under `scoll#` only; `StudentDataTable`: get, put, delete, query | `userdata/*` objects; list limited to the `userdata/` prefix | none | none |
| `StudentSandboxRole` | none | none | none | write its own logs |

### 8.4 Residual risks (accepted for the MVP)

A student can call their own public `/api` from anywhere and can use their own capped AI key outside the platform until it is disabled or capped out. Student AI keys are readable by the platform roles with table access and by account administrators. Student functions have unrestricted internet egress. There is no Content-Security-Policy on the portal. One teacher account. Usage from the AI provider is counted late. The deploy token in a student's GitHub secret is as sensitive as a password: it is revocable by the teacher at any time.

---

## 9. Non-functional requirements

| Area | Specification |
|---|---|
| Availability | managed AWS services only; no servers to patch; single region |
| Latency targets (observed) | publish of a typical site about 25 s; backend ready in a few seconds; AI answer 1 to 2 s for a short Haiku reply |
| Capacity | Lambda concurrency quota **1,000** (granted 2026-10-22); in-flight caps 3 and 2 for a new account, set from the quota after an install (section 4.7); API throttles in 4.7 |
| Cost model | pay per use (CloudFront, Lambda, API Gateway, DynamoDB on demand, S3); AI spend bounded per student by the cap and overall by the OpenRouter credit balance; a typical short AI answer costs well under $0.001 |
| Durability | S3 versioning; DynamoDB PITR; archived sites kept |
| Observability | CloudWatch logs per function (student logs retained 7 days); six alarms with email; the gateway logs one JSON line per call (slug, status, milliseconds) without bodies |
| Browser support | current evergreen browsers; pages work at phone width |
| Accessibility | semantic HTML, labelled inputs, focus outlines, progress bars with ARIA values |

---

## 10. Operations

### 10.1 Routine tasks

| Task | How |
|---|---|
| Create a student | teacher page, **New token**; hand over the token |
| Give a backend or AI | teacher page: **Backend: on**, **AI: on**, edit **Runs...** and **AI cap...** |
| Update the portal pages, the kit and the MCP package | `node admin.mjs portal-publish` (it uploads one new `class-platform-mcp-<version>.tgz`, moves the `class-platform-mcp.tgz` alias and `mcp-version.json`, and **keeps every older tarball**). To release a new package: bump `starter/mcp/package.json`, run the tests, publish; students move by running `setup` again |
| Deploy infrastructure | the safe routine in 7.3 |
| Reset the teacher password | `node admin.mjs teacher-setup <username>` |
| Verify production | `python tests/live_smoke.py` |

### 10.2 Alarms and alerts

| Alarm | Fires when |
|---|---|
| `lambda-concurrency-near-limit` | account-wide concurrency reaches `ConcurrencyAlarmThreshold` (8) in one minute |
| `lambda-throttles` | 5 or more throttled invocations in 5 minutes |
| `portal-function-errors` | 1 or more unhandled errors of `DeployFunction` in 5 minutes |
| `backend-gateway-errors` | 1 or more unhandled errors of `GatewayFunction` in 5 minutes |
| `sweeper-errors` | the daily sweeper failed (period 24 h) |
| `backend-5xx` | 20 or more 5xx answers from the Backend API in 5 minutes |
| `storage-errors` (only with storage) | 1 or more unhandled errors of `StorageFunction` in 5 minutes |
| `knowledge-errors` (only with class knowledge) | 1 or more unhandled errors of `KnowledgeFunction` in 5 minutes (a book that fails to read is reported on the book, not here) |
| `chatwoot-worker-errors` (only with the Chatwoot adapter) | 1 or more unhandled errors of `ChatwootWorkerFunction` in 5 minutes (a reply that failed) |
| `chatwoot-receiver-errors` (adapter) | 1 or more errors of `ChatwootReceiverFunction` in 5 minutes |
| `chatwoot-failed-answers` (adapter) | 3 or more customers handed to a person in 15 minutes because an answer could not be made (metric `ChatwootAgents/FailedAnswers`) |
| `chatwoot-lead-write-errors` (adapter) | 1 or more failures recording customer intent analytics or hashed lead records in 5 minutes (metric `ChatwootAgents/LeadWriteErrors`) |
| `chatwoot-admin-errors` (adapter) | 3 or more errors of `ChatwootAdminFunction` in 5 minutes |
| `chatwoot-books-errors` (adapter) | 1 or more errors of `ChatwootBooksFunction` in 5 minutes |
| `engine-job-dead-letter` (only with the workflow engine) | a workflow job failed five times on the engine and went to its dead-letter queue (`EngineJobsDeadLetterQueue`); its fallback still runs at its deadline (docs/WORKFLOW_ENGINE.md) |
| `ai-final-failures` (with `AiRouterEnabled=true`) | 3 or more AI calls in 15 minutes that no route of the central list could answer (metric `ClassPlatform/AI/FinalFailures`) |
| `ai-fallback-answers` (with `AiRouterEnabled=true`) | 20 or more AI answers in an hour that came from a fallback route, so Priority 1 is failing (metric `ClassPlatform/AI/FallbackAnswers`) |
| `leads-errors` (only with leads) | 1 or more unhandled errors of `LeadsFunction` in 5 minutes: enquiries may be lost |
| `site-chat-errors` (adapter) | 1 or more unhandled errors of `SiteChatFunction` in 5 minutes |
| `ai-proxy-errors` (only with the platform AI on Gemini) | 1 or more unhandled errors of `AiProxyFunction` in 5 minutes (a refused or capped call is not an error) |
| `workflow-engine-errors` (only with the workflow engine) | 1 or more unhandled errors of `WorkflowEngineFunction` in 5 minutes |
| `background-run-failed` (with backends or the adapter) | 1 or more background runs (`JobRunnerFunction`, `KnowledgeWorkerFunction`, `ChatwootBooksFunction`) crashed or ran out of time in 5 minutes; Lambda keeps the event (ids only) in `AsyncFailuresQueue` for 14 days and nothing runs it again. The Chatwoot worker has no such queue on purpose: its event holds the customer's message text |

All notify `AlertsTopic`; the subscription is confirmed (a test alarm email was received). The cost budget on the account is the owner's own AWS Budget (not managed here).

### 10.2b Retries

The rules for calling something again after it failed. The shared helper is `lambda/retrying.py`; it logs `retry step=... attempt=n/m reason=... wait=...` per retry and `retry step=... gave_up ... why=attempts|deadline|retry_after` when it stops.

| Rule | How |
|---|---|
| Only what is safe is retried | a read, or a write that carries its own de-duplication key. Student functions, student jobs and Chatwoot replies are never retried (a second run could do the work twice) |
| Only errors that may pass | busy (429), server errors (5xx), network errors and timeouts; never another 4xx |
| Waits | random between 0 and min(4 s, 1 s x 2^(try-1)) ("full jitter"); a provider's `Retry-After` is waited for, and one over 4 s is not retried |
| Within the caller's time | with a deadline, a retry starts only if its wait and one more try end before it, so no function runs past its own limit because of a retry |
| Embeddings | reading a book: up to `knowledge.embedAttempts` (4) tries per batch; a search question: `knowledge.searchEmbedAttempts` (2) tries of `knowledge.searchEmbedTimeoutSeconds` (8 s), all within `knowledge.searchEmbedBudgetSeconds` (20 s), inside the search's 29 s limit |
| AWS calls | the SDK's standard mode, 3 tries (6.2) |
| Background runs | Lambda never retries them; a crashed run goes to `AsyncFailuresQueue` and the `background-run-failed` alarm (10.2) |

### 10.3 Emergencies

Stop one student's AI or backend with the teacher switches (effective within about 10 s for the backend, immediately for the AI key). Stop all AI spend by disabling the `student:*` keys in the OpenRouter dashboard (setting `AiEnabled=false` only stops the platform managing keys). Stop all backends with `BackendEnabled="false"` and a deploy (functions stay, nothing is deleted). Recover a file with the S3 version commands. Details: [TEACHER_SETUP.md](TEACHER_SETUP.md) and [AI_CONNECTOR.md section 7](AI_CONNECTOR.md).

---

## 11. Quality evidence at baseline

- Local suite: every test group in `tests/run.mjs` (the count is machine-checked in section 14) runs without AWS, including the specification check, the identifier guard and the diagram image check, and mutation-tested guards on the allowance, limiter, IAM scopes, AI lifecycle, helper error mapping, checker rules and the update command.
- CI: runs the suite, `cfn-lint` and `checkov` on Ubuntu for every change. Windows and macOS runs of the no-AWS tests are not yet in CI (FUTURE.md item 5).
- Production: the live smoke test (`tests/live_smoke.py`) covers sites, backends, class AI and class storage (section J, including clearing and an IAM simulation of the portal function's role). At the last full run it passed 110 checks, before knowledge, traces, jobs and sign-in were added; those are not yet in the live suite (FUTURE.md item 5). The author completed the student journey end to end (token, kit download, AI editor, push, deploy, class AI) and the sign-in journey (2.9.0).
- AI evaluation of the kit: 13 agent runs, all pass the platform's gates; both adversarial prompts refused correctly.

---

## 12. Decisions, rejected alternatives and open items

### 12.1 Key decisions

| Decision | Why | Alternative rejected |
|---|---|---|
| Static hosting on S3 + CloudFront with one router function | cheapest, no servers, per-student isolation by path | one hosting product per student |
| One DynamoDB table, derived token status | atomic counters, nothing to keep in sync | status columns; several tables |
| Tokens stored hashed; master tokens derivable only with the signing secret | a database leak alone cannot be replayed, and the teacher can hand a token out again | KMS encryption ($1 a month, a new `kms:` permission; see `future/MASTER_TOKEN_PLAN.md`) |
| One Lambda per student behind a gateway | strong isolation, own logs and limits, teacher switch | shared multi-tenant function; Function URLs per student (no central limits) |
| Same-origin `/api` through CloudFront | no CORS, one address | cross-origin API with CORS allow-lists |
| Capped per-student OpenRouter keys | provider enforces the cap; no extra Lambda in the call path | a proxy Lambda (3 concurrent Lambdas per call at the old limit of 10); handing out the real key |
| Kit as scaffold + rules + checker + server validation | an AI cannot be trusted to follow prose alone | rules only; injecting code into students' packages |
| `AGENTS.md` canonical with identical copies | one source, any editor | per-editor rule sets that drift |
| Deterministic kit zip and manifest | stable hashes and safe updates | timestamps in the zip |
| Storage isolation by an opaque key and a separate API | all student functions share one role; per-student roles would let the portal create IAM roles and delay every deploy | per-student IAM roles with `LeadingKeys` conditions |
| DynamoDB and S3 for students, **no RDS** | on-demand, near-zero idle cost; an always-on database costs 20 to 50 times more, needs a private network, and one server would be shared | RDS or Aurora per class or per student |
| The token is saved by a guarded login command, not typed into files | a mistyped or committed token is the main way to leak access | asking students to create `.env` by hand |
| MCP server as an optional layer over the same scripts | works for editors that support it without a second implementation; `deploy` needs an explicit yes | MCP as the only path; a custom editor plugin |
| Documentation diagrams as PNG plus collapsed Mermaid | readable in every viewer; one editable source with a drift test | images only; Mermaid only |
| The MCP server is a package run by `npx` from a pinned portal URL, not part of the kit | no download for the student, one place to publish, versions that cannot change under a student | a GitHub-hosted package (needs git or a public repo and depends on a branch), a remote MCP server on AWS (cannot see the student's files, so cannot deploy), keeping it only inside the kit |
| One `setup` command that edits the editors' settings with consent, backup and a safe merge | the manual paste into a JSON file was the failure seen in the first Antigravity run | asking students to edit the settings by hand; silently overwriting files |
| Tests drive real code on in-memory AWS | fast, free, deterministic; live smoke covers the rest | mocking at the call level |

### 12.2 Lessons built into the design (selected)

Teacher tooling (found only by running against a real account): a versioned bucket cannot be deleted while it holds any version, so `destroy` empties all versions; the portal answers 201 for a created token, so a check that expects 200 fails and leaves its throwaway data behind; a hidden-input prompt must not leave the terminal's input paused; line endings change a hash on Windows; `npx` caches a downloaded address, so only pinned release addresses are repeated in messages. Details in [TEACHER_ARCHITECTURE.md](TEACHER_ARCHITECTURE.md).

Presigned URLs need a SigV4 client; cfn-lint misses circular dependencies (the change set catches them); the gateway must cache "no backend" briefly (2 s) so a fresh deploy is not refused; JSON from providers can start with whitespace; DynamoDB rejects floats; Windows Node can print a libuv assertion if a program calls `process.exit()` while sockets are closing; a test must not run a child synchronously when it hosts a server in the same process. More in [../HANDOFF.md](../HANDOFF.md), gotchas.

### 12.3 Known limitations and open items

The open items are the register in [FUTURE.md](FUTURE.md) (one list, with what each item needs and when it is done). The limitations that hold today are in [STATUS.md](STATUS.md), section 7, and in the README's "Known limitations". The table of earlier items was retired in the 2.10.0 documentation cleanup; its history is in `CHANGELOG.md`.

---

## 13. Requirements traceability

| Req | Requirement | Implementation | Tests |
|---|---|---|---|
| R1 | Expiring tokens with extend, revoke, offline, regeneration | `portal.py` | `test_portal.py`, `test_portal_deploy.py` |
| R2 | Status derived from time; read-only grace period; sweeper archives | `portal.status_of`, `portal.sweep`, `app.sweep` | same |
| R3 | Student publishes a static site, only their own folder | `app.publish`, `app.portal_deploy` | `test_lambda.py`, `test_portal_deploy.py`, e2e steps |
| R4 | Safe zip handling | `app.site_entries`, `backends.inspect_zip` | `test_lambda.py`, `test_backend.py`, `test_web.mjs` |
| R5 | Wildcard host routing, SPA fallback | `RouterFunction` | router tests |
| R6 | One custom domain per student, teacher-gated | `domains.py` | `test_domains.py`, `test_tenant.mjs` |
| R7 | One backend per student, Python or Node, sandboxed | `backends.py`, `StudentSandboxRole` | `test_backend.py`, `test_template_backend.py` |
| R8 | Gateway checks in order; exact run allowance; in-flight limiter | `gateway.py` | `test_backend.py` (60 parallel callers) |
| R9 | Only the user's own environment variable values are readable, only through the keys editor's no-store route; platform values never; the view lists names only (was "write-only" until 3.1.0) | `backends.env_split`, `replace_own_env`, `view` | `test_backend.py` |
| R10 | AI key per student, capped, revocable, lifecycle-synced, never exposed | `ai.py`, `openrouter.py`, template secret scope | `test_ai.py`, `test_template_ai.py`, live smoke H |
| R11 | Deploy from GitHub with the token | `student/portal-deploy.mjs`, workflows | `test_portal_cli.mjs`, `test_kit_e2e.mjs`, live smoke I |
| R12 | Kit makes AI editors follow the architecture; checker blocks violations | `starter/` | `test_kit.mjs`, `test_class_ai.*`, AI evaluation |
| R13 | Kit updates are safe | `tools/platform.mjs`, `starter/zip.mjs` | `test_kit_update.mjs` |
| R14 | Alerts, recoverable files, backups | `template.yaml` | `test_template_ops.py`, live alarm test |
| R15 | No secret or email in the repository | tests that scan the repo | `test_template_ai.py`, `test_template_ops.py`, `test_kit.mjs` |
| R17 | Per-student data and files, capped, isolated, switchable, clearable by the teacher, never exposing a key or the content | `storage.py`, `storage_api.py`, `class_storage.*`, `template.yaml` | `test_storage.py`, `test_class_storage.*`, `test_template_storage.py`, `test_kit_e2e.mjs` |
| R18 | A student can deploy from their computer with one command, and an AI editor can do it with consent | `portal-deploy.mjs` (`login`, `status`), `tools/mcp.mjs`, `.vscode/mcp.json` | `test_portal_cli.mjs`, `test_mcp.mjs`, `test_kit.mjs` |
| R19 | An AI editor is connected with one command and no kit download, safely, and the student can start from an empty folder | `starter/mcp/*`, `build-mcp-package.mjs`, `publish-files.mjs`, `web/github.js` | `test_mcp_package.mjs`, `test_web.mjs`, `test_kit.mjs` |
| R16 | This specification matches the code | section 14 and `tests/test_spec.py` | `test_spec.py` |

---

## 14. Machine-checked facts

`tests/test_spec.py` reads the JSON block below and compares every value with the code and the template. If you change a limit, a timeout, a default, the kit version or the number of test steps, update this block **and** the prose above in the same commit.

```json spec-facts
{
  "frontend": { "maxZipMB": 50, "maxUnzippedMB": 200, "maxFiles": 2000 },
  "backend": { "maxZipMB": 50, "maxUnzippedMB": 250, "maxFiles": 500, "memoryMB": 3008, "timeoutSeconds": 27, "logRetentionDays": 7, "maxEnvVars": 50, "maxEnvBytes": 4096 },
  "gateway": { "maxBodyBytes": 1048576, "maxResponseBytes": 1048576, "perIpPerMinute": 1000, "inflightGlobal": 3, "inflightPerStudent": 2, "leakSeconds": 60 },
  "sessions": { "teacherHours": 8, "studentHours": 12, "maxFailedLogins": 5, "lockoutMinutes": 15 },
  "tokens": { "maxDays": 365, "graceDays": 3, "warnDays": 3 },
  "ai": { "minUsd": 0.01, "maxUsd": 20, "defaultUsd": 0.25, "refreshSeconds": 20, "studentTimeoutSeconds": 27, "defaultModel": "anthropic/claude-haiku-5.5", "envNames": ["OPENAI_API_KEY", "OPENAI_BASE_URL", "AI_MODEL", "AI_FALLBACK_MODELS"] },
  "storage": { "maxValueKB": 64, "maxItems": 5000, "maxFileMB": 5, "maxFiles": 100, "maxCollections": 50, "defaultDataMB": 5, "maxDataMB": 100, "defaultFilesMB": 50, "maxFilesMB": 500, "defaultOps": 10000, "defaultPeriod": "day", "listPageItems": 100, "envNames": ["CLASS_STORAGE_URL", "CLASS_STORAGE_KEY"] },
  "lambdas": {
    "DeployFunction": { "memory": 1024, "timeout": 29 },
    "GatewayFunction": { "memory": 1024, "timeout": 29 },
    "StorageFunction": { "memory": 1024, "timeout": 10 },
    "SweeperFunction": { "memory": 512, "timeout": 300 }
  },
  "apiThrottles": { "BackendApi": { "rate": 10, "burst": 20 }, "DeployApi": { "rate": 20, "burst": 50 }, "StorageApi": { "rate": 250, "burst": 500 } },
  "templateParameterDefaults": { "BackendEnabled": "false", "AiEnabled": "false", "StorageEnabled": "false", "OfflineGraceDays": "3", "ConcurrencyAlarmThreshold": "8", "AiDefaultLimitUsd": "0.25", "AiDefaultModel": "anthropic/claude-haiku-5.5", "AiSecretName": "openrouter" },
  "deployedParameters": { "BackendEnabled": "true", "AiEnabled": "true", "StorageEnabled": "true", "PortalAlias": "true" },
  "sweeperCron": "cron(0 3 * * ? *)",
  "s3Lifecycle": { "uploadsExpireDays": 1, "noncurrentVersionDays": 30 },
  "reservedSlugs": ["sites", "uploads", "archive", "deploy", "www", "api", "admin", "mail", "ftp", "app", "apps", "static", "assets", "bs", "lenden", "preview", "previews", "clients", "leads", "chat"],
  "kitVersion": "3.4.0-dev",
  "mcpPackage": { "version": "3.4.0-dev" },
  "testSteps": 144,
  "teacherTools": 11,
  "alarms": ["lambda-concurrency-near-limit", "lambda-throttles", "portal-function-errors", "sweeper-errors", "backend-gateway-errors", "backend-5xx", "storage-errors", "knowledge-errors", "chatwoot-worker-errors", "chatwoot-receiver-errors", "chatwoot-failed-answers", "chatwoot-lead-write-errors", "chatwoot-admin-errors", "chatwoot-books-errors", "background-run-failed", "ai-final-failures", "ai-fallback-answers", "engine-job-dead-letter", "leads-errors", "site-chat-errors", "ai-proxy-errors", "workflow-engine-errors"]
}
```

---

## Appendix A: gateway error catalogue

| Status | `error` | When | Extra |
|---|---|---|---|
| 403 | `forbidden` | missing or wrong origin secret, or the token is revoked | |
| 404 | `not_found` | the path is not `/b/<slug>/...` | |
| 404 | `no_backend` | no backend deployed, its last deployment failed, or removed | |
| 503 | `backend_starting` | a new backend is still being made, or a preview's variables are not in place yet; an update of a running backend keeps answering | `retry-after: 3` |
| 404 | `live_only` | `/_jobs` or `/_feedback` asked on a preview address | |
| 413 | `payload_too_large` | request body over 1 MB | |
| 403 | `token_expired` | the student's token has expired | |
| 503 | `site_offline` | the site is offline or archived | |
| 503 | `backend_off` | the teacher turned the backend off | |
| 429 | `too_many_requests` | one visitor over 120 requests per minute | `retry-after: 30` |
| 429 | `busy` | in-flight caps reached, or AWS throttled | `retry-after: 1` |
| 429 | `allowance_exhausted` | the run allowance is used up | `resets_at`, `retry-after` |
| 504 | `function_timeout` | the function ran past its timeout | |
| 502 | `function_error` | the function crashed | details only in the student's logs |
| 502 | `bad_response` | invalid status, headers or JSON | |
| 502 | `response_too_large` | response over 1 MB | |
| 502 | `backend_unavailable` | AWS could not invoke the function | |

Portal API errors use the same `{"error": "message"}` shape with these statuses: `400` invalid input, `401` bad credentials or session, `403` not allowed (not enabled, token not active, too early to request regeneration), `404` unknown token or route, `409` conflict (name taken, backend not ready, function updating, request already pending), `429` login lockout, `502` AWS or OpenRouter refused, `503` feature not set up.

## Appendix B: glossary

| Term | Meaning |
|---|---|
| Token | the secret a student signs in with (`mds_...`); stored only as a hash |
| Slug | the student's site name, the `<name>` in `<name>.example.edu` |
| Run | one request that reached a student's function (counted against the allowance) |
| Gateway | the Lambda through which every student-backend request passes |
| Sweeper | the daily Lambda that archives expired sites and syncs AI keys |
| Class AI | the teacher-controlled, capped AI key given to a student's backend |
| Management key | the platform's OpenRouter key that can create and disable student keys |
| Kit | the starter project, rules, checker and helper a student downloads |
| Managed file | a kit file the update command may replace (listed in `platform.json`) |
| Change set | the preview CloudFormation shows before an update is executed |
