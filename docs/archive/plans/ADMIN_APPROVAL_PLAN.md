# Teacher-approved AWS extras for student apps (plan)

> **Archived 2026-12-13.** Built: phases R1 to R4 live since 2.20.0. What is true today: [AWS_EXTRAS.md](../../AWS_EXTRAS.md). Kept as the record of what was decided and why; git keeps the history.

> **Status: phases R1 to R4 built (R1, R2 in 2.18.0; R3, R4 in 2.19.0; not released, not tried on real AWS); live test guide: [ADMIN_APPROVAL_LIVE_TEST.md](../../learning/testing/ADMIN_APPROVAL_LIVE_TEST.md).** R4 as built: `table` and `bucket` are kept in the account when revoked (DeletionPolicy Retain; the teacher deletes them from the terminal, and a new request for the same app fails until the old one is deleted, because the names are fixed); `email` sends only from one class address the teacher verified in SES, and its cost is not measured per app (SES's own sending quota is the limit); the student is not e-mailed when a request is answered (they see it in `npm run requests` and through their AI editor). R3 as built: spend is measured once a day (so a fast burst can pass a cap by up to a day of use), priced at list prices without free tiers; a pause keeps the resource and takes the use away (no new plan needed); grants end with the project (paused at expiry, removed 30 days later, at once when revoked) rather than after a separate grant period; there is no export step before removal (a queue holds at most 14 days of messages). R2 as built: the catalogue's AWS part and the app template are Python (`lambda/capabilities.py`) rather than YAML files; the schedule calls the app's web function (not the job function) with `{"class_schedule": {...}}`; there is no cost estimate for `schedule` and `queue` yet (R3). Written 2026-12-09 for the owner's review. D1 is decided; decisions still open are in section 11; the defaults below are the recommended answers. When built, the behaviour moves to `TECHNICAL_SPECIFICATION.md` and this file becomes a design note.

## 1. The goal in one paragraph

Today every student app lives inside a fixed allowance: one site, an optional backend function whose role can only write logs, and the platform features the teacher switches on per student (backend, class AI, storage, knowledge, jobs, domain). When a student's project really needs something more from AWS (a daily schedule, a queue, e-mail, its own table or bucket), the student has to come to the teacher and the teacher has to change things by hand. This plan adds a second **app category** in which the project comes first: the student's AI editor works out which extra AWS capability the project needs, drafts a **resource request** with the reasons and the cost, and sends it to the teacher. The teacher **approves, denies or adjusts** it on the teacher page. On approval the platform provisions it automatically, redeploys the student's backend with access to it, and tells the student (and their editor) to carry on. The student never needs AWS access and never needs to ask the teacher in person.

## 2. Two app categories

Every app (a project, `tok#` item) gets a field `category`.

| | `user` app (today's behaviour, the default) | `admin` app (super-admin supervised) |
|---|---|---|
| What it may use | The allowance: site, backend, and the features the teacher switched on | The allowance **plus** capabilities granted one by one through approved requests |
| Who decides | Fixed; numbers can be raised through the existing **My settings** requests (`limit_requests`) | The project's needs, proposed by the AI, approved by the teacher |
| Backend role | Shared `StudentSandboxRole` (logs only) | Its own role `sd-<slug>-role`, under a stricter-than-admin boundary, with one statement per granted resource |
| AWS resources | Shared platform resources only | Plus a small per-app stack `<stack>-app-<slug>` that holds only its granted resources |
| How it becomes this | Every new app | Automatically, when its first resource request is approved. The teacher can move it back (section 8.4) |
| Teacher's own apps | | Created as `admin` apps. The teacher still sees the plan, but approves their own request in one click |

The category is a server-side fact on the token item. The kit shows it (`npm run platform`, the editor's `status` tool) but cannot change it.

## 3. The flow, end to end

```
 student + AI editor                  portal (student API)                teacher page / e-mail          provisioner
 -------------------                  --------------------                ---------------------          -----------
 "send each user a reminder
  every morning"
 AI: check_capabilities  ---------->  what the app has, what the
                                      catalogue offers, current costs
 AI: needs schedule + email,
     not in the allowance
 AI: draft_resource_request
     (shows the draft, asks the
      student "Send to teacher?")
 yes -> submit  ------------------->  validate against the catalogue
                                      re-compute the cost (never trusts
                                      the client's number)
                                      build the change set (not run)
                                      planId = hash(change set + items)
                                      state: awaiting_review  ---------->  e-mail + Requests badge
                                                                           Approve / Adjust / Ask / Deny
                                      <----------------------------------  Approve (planId)
                                      planId still matches? ------------------------------------------>  execute change set
                                                                                                         wait, read outputs
                                                                                                         write role policy
                                                                                                         update sd-<slug> role + env
                                      state: active, grant written <------------------------------------
 AI: request_status -> "approved,
     here is how to use it"  <------  student page banner, editor tool
 AI continues building
```

The student keeps working while the request waits: the editor tells them it is waiting and can build the rest of the app, with the new part behind a check that the capability exists.

## 4. The capability catalogue

The teacher approves *uses* of capabilities that were vetted once, never raw infrastructure written by an AI. This is the same idea as the add-ons allowlist (`ADDONS.md`) and the plan and apply guard (`TEACHER_ARCHITECTURE.md` section 4).

A file `config/capabilities.json`, shipped with each release and checked by a test. One entry per capability:

| Field | Example (`schedule`) |
|---|---|
| `id`, `title`, `service` | `schedule`, "Run my backend on a timetable", EventBridge Scheduler |
| `module` | `config/capabilities/schedule.yaml`: a CloudFormation fragment with `{{slug}}` and parameter placeholders only |
| `params` | `rate` (one of `hourly`, `daily`, `weekly`), `maxSchedules` 1 to 3 |
| `grants` | IAM actions the app's role receives, always on the module's own resource ARNs (here none: the scheduler invokes the job function) |
| `cost` | A cost model in micro-dollars per unit, so the server can estimate a month |
| `quota` | Hard limits the module enforces (for e-mail: messages per day) |
| `risk` | `low` / `medium` / `high`: shown to the teacher and used for defaults |
| `guide` | `config/capabilities/schedule.md`: how the AI should use it from the backend helper (like an add-on guide, and restricted the same way) |

**First capabilities** (recommended order): `schedule` (EventBridge Scheduler to the student's job function), `queue` (one SQS queue), `table` (one on-demand DynamoDB table), `bucket` (one private S3 prefix or bucket with a size cap), `email` (SES sending from a verified class address, with a daily cap), `notify` (SNS topic for push or SMS, high risk).

**Never in the catalogue** (a test rejects them): EC2 and anything with a VPC, NAT or load balancer, IAM users or access keys, RDS or Aurora clusters, public buckets, Route 53 domains, Marketplace subscriptions, Bedrock provisioned throughput, Step Functions (already out of scope in `FUTURE.md` section 13), and any resource without a hard cost ceiling.

**When nothing fits:** the AI may submit a `proposal` instead (free text: the goal and the AWS service it thinks is needed). It never provisions anything. The teacher either declines it or builds a new catalogue entry (a code change with tests, then `plan` and `apply` as today), after which the student's AI can request it normally.

## 5. The resource request

### 5.1 Data model

Stored in `TokensTable`, beside the token item, so no new table is needed.

```
pk: rr#<slug>#<request id>
  slug, cred_id (who asked), created_at, updated_at, kit_version
  kind:          "capabilities" | "proposal"
  state:         see 5.2
  items:         [ { capability: "schedule", params: {...}, est_monthly_usd: 0.02 } ]
  justification: { goal, why_needed, alternatives_considered, data_touched }   (each <= 600 chars, shown as plain text)
  drafted_by:    "ai" | "student"
  plan:          { plan_id, change_set_arn, created_at, summary: [ {action, type, name} ], permissions: [ plain-language lines ] }
  review:        { decision, by, at, reason, adjusted_from: <items before the teacher changed them>, expires_at, monthly_cap_usd }
  history:       [ { at, from, to, by } ]
  ttl:           180 days after the request is closed
```

On the token item:

```
category: "user" | "admin"
grants: { schedule: { params, monthly_cap_usd, granted_at, expires_at, request_id, outputs: { ScheduleGroupName: "sd-ana-..." } } }
```

Limits: one open request per app, five new requests per student per day, `justification` and `note` are plain text only.

### 5.2 State machine

```
draft (editor only, never stored)
  |  student says yes
  v
submitted --(validation fails)--> rejected            (the reason goes back to the AI, no teacher time spent)
  |
  v
awaiting_review --deny--> denied
  |   |  \--ask for changes--> changes_requested --student re-submits--> submitted
  |   |
  |   \--student withdraws--> withdrawn
  |   \--no answer in 14 days--> expired
  |
  approve / adjust (bound to plan_id)
  v
provisioning --fails--> failed --teacher retries--> provisioning
  |                       \--teacher closes--> denied (with the error)
  v
active --expires_at / teacher revokes / student removes--> deprovisioning --> removed
```

- **Adjust** is an approval of a changed request: the teacher lowers a number, removes an item, sets an expiry or a cost cap. The server builds a new change set and plan id from the adjusted items and applies that. The student sees what changed.
- **Ask for changes** sends the request back with a note, for when the teacher wants a different approach rather than smaller numbers.
- Every transition is one conditional DynamoDB write (`state = :expected`), so a double click or two tabs cannot approve twice.

## 6. How the draft is made

1. **Student MCP tools** (in `starter/mcp/server.mjs`, served with the kit):
   - `check_capabilities`: read-only. Returns the app's category, its grants, the features on, and the catalogue (id, title, params, cost, guide summary).
   - `draft_resource_request`: builds the request locally from catalogue ids and parameters, fills the justification from the conversation, prints a plain summary with the estimated monthly cost, and saves it as `infra/requests/<date>-<capability>.json` in the project (so it syncs with project sync or GitHub and the teacher can read the context).
   - `submit_resource_request`: needs `confirm: true` after the student's yes, like `add_addon`.
   - `request_status`: the state and the teacher's note.
   - Built in R1 on top of `node portal-deploy.mjs requests` (`npm run requests`, `-- submit <file>`, `-- withdraw <id>`), so the terminal and the editor do the same thing.
2. **Kit rules** (`AGENTS.md` and friends) gain one section: before building a feature that needs AWS beyond what `check_capabilities` lists, draft a request instead of working around the limit; never invent a capability id; keep building the rest of the app while it waits.
3. **The server decides, not the AI.** The server re-validates every id and parameter against the catalogue, recomputes the cost from its own price table, and renders the CloudFormation itself. The AI's text is only the justification, shown to the teacher as quoted student text, never as instructions.
4. **Backend helper** `class_resources.py` / `.mjs` (kit-managed, like `class_storage`): reads the resource names from environment variables (`CLASS_RES_QUEUE_URL` and so on) and gives a short API per capability, so the student's code never holds an ARN or a key.

## 7. Permissions and guardrails

### 7.1 Who can do what in AWS

| Piece | Can | Cannot |
|---|---|---|
| Portal function (student and teacher API) | Write `rr#` items; ask the provisioner for a plan | Touch CloudFormation or IAM |
| **Provisioner function** (new) | `cloudformation:CreateChangeSet`, `DescribeChangeSet`, `ExecuteChangeSet`, `DescribeStacks`, `DeleteStack` on `<stack>-app-*` only; `iam:PassRole` for the provision role only; update `sd-<slug>` function configuration | Create anything itself; any other stack |
| **Provision role** (CloudFormation service role) | Create, update and delete only the catalogue's resource types, only with names `sd-<slug>-*` and the tag `class:app=<slug>`; create roles only with the boundary below attached | Create users, keys, VPC resources, or a role without the boundary |
| **`StudentExtendedBoundary`** (new managed policy) | The union of every catalogue `grants` entry, only on `sd-*` resources, plus writing logs | Anything else, even if a policy says so |
| App role `sd-<slug>-role` | Exactly its grants, each on its own resource ARN | Another student's resources (different name and tag) |

Changing the boundary or the provision role means changing `template.yaml`, so it only happens through a release and the teacher's `plan` and `apply`, never through a request.

### 7.2 Checks on every plan

Before a plan is shown to the teacher, and again before it runs:
- Every resource type in the change set is on the catalogue's list; anything else blocks the plan.
- No `Remove` or `Replace` of a data-holding resource (table, bucket, queue with messages) unless the request is a removal. The same `STATEFUL` rule as the installer.
- The plan id binds what the teacher saw to what runs. If the change set changed or expired, approval is refused and the request is re-planned.

### 7.3 Cost

- **Estimate** per item from the catalogue's cost model, shown next to the app's and the class's monthly cap.
- **Caps:** a per-app monthly cap (default 5 USD, set at approval), and a class-wide cap for all extras. A request that would go over either is marked in red; the teacher can still approve, the provisioner refuses if the class cap is exceeded.
- **Measuring:** every resource carries the tag `class:app=<slug>` (activated as a cost allocation tag at install) for AWS Budgets and the monthly report, and the platform's own counters (the way backend runs are counted today) for near-real-time numbers, because billing data is a day late.
- **At 80 percent** the teacher and the student are warned; **at 100 percent** the capability is paused (schedule disabled, queue consumer concurrency 0, e-mail sending refused by the helper) until the teacher raises the cap or the month ends.
- **Expiry:** every grant has an end date (default: the token's own end date). Expired grants are paused, then removed after 30 days, with the data exported to the student first where that makes sense (table, bucket).

### 7.4 Abuse and prompt injection

- The justification is untrusted student text. The teacher page shows it in a quoted block; the teacher's own AI tools see it as data.
- No student-side tool can approve. Approval needs the teacher's portal session (section 8). The teacher MCP may **list** requests but not approve, keeping the rule that spending and destructive steps are not available to an editor tool.
- Rate limits on requests (5.1), and a request that fails validation never reaches the teacher.

## 8. The teacher's side

### 8.1 Requests tab

The existing **Requests** tab (which already lists regeneration and `limit_requests`) gets a third list, **AWS extras**, oldest first. One card per request:

- the app, the student, the date, an "AI drafted" label;
- **Goal** and **Why** (quoted student text), the alternatives the AI considered;
- **What will be created** (from the change set: "an EventBridge schedule `sd-ana-daily`, daily"), and **what the app will be allowed to do** in plain words;
- **Cost:** estimate per month, the app's cap, the class's spend this month;
- buttons **Approve**, **Adjust**, **Ask for changes**, **Deny**.

**Adjust** opens a drawer with the request's parameters (only within the catalogue's ranges), a remove button per item, the expiry date and the monthly cap; saving re-plans and shows the new plan before the final Approve.

### 8.2 The app drawer

Each app shows its category and its active grants (with spend this month, expiry, Pause, Revoke), and the request history.

### 8.3 Routes (new)

| Route | Who | Does |
|---|---|---|
| `GET /api/student/capabilities` | student | Category, grants, catalogue |
| `POST /api/student/resource-requests` | student | Submit (validate, plan) |
| `GET /api/student/resource-requests` | student | Own requests and states |
| `POST /api/student/resource-requests/{id}/withdraw` | student | Withdraw while waiting |
| `GET /api/admin/resource-requests` | teacher | Waiting and recent requests |
| `POST /api/admin/resource-requests/{id}/approve` | teacher | Body `{ plan_id, items?, expires_at?, monthly_cap_usd? }`; with `items` it is an adjustment and returns a new plan first |
| `POST /api/admin/resource-requests/{id}/ask` and `/deny` | teacher | Body `{ reason }` |
| `POST /api/admin/tokens/{id}/grants/{capability}/pause`, `/revoke` | teacher | Pause or remove a grant |
| `POST /api/admin/tokens/{id}/category` | teacher | Move an app back to `user` (removes its grants, after a confirm) |

### 8.4 Moving an app back

Revoking the last grant leaves the app `admin` with nothing extra. Moving it back to `user` deletes the per-app stack (after exporting a table or bucket), switches the function back to the shared sandbox role and clears `grants`.

## 9. Notifications

| Event | Teacher | Student |
|---|---|---|
| New request | E-mail through the existing alert topic (at most one every 10 minutes, a digest after that), badge on the Requests tab | The editor says it was sent |
| Approved / adjusted | | Banner on the student page; `request_status` in the editor returns the guide and, for an adjustment, what changed; `npm run requests` in the terminal |
| Asked for changes / denied | | The same places, with the teacher's reason |
| Provisioning failed | E-mail with the stack error | "Your teacher has been told" |
| 80 percent / 100 percent of cap, grant expiring in 7 days | E-mail | Banner and editor message |

E-mail to students (through SES) is left for a later phase: SES starts in a sandbox that needs an AWS support request, and students already see the portal and the editor.

## 10. The redeploy: why not the whole platform

The request said "my class platform will be redeployed". Redeploying the main stack for each approval is not safe: every platform update already needs the teacher to see and approve a `plan` because it can touch every student's data, and one student's request should not be able to do that. So:

- **An approval changes only that app's own stack** (`<stack>-app-<slug>`) and that app's backend function configuration (role and environment variables). Nothing shared is touched, and the app's own site keeps working while it runs.
- **The main platform stack changes only when the catalogue grows** (a new capability needs a new resource type in the provision role and new actions in the boundary). That is a release, and the teacher's normal `plan` and `apply`.
- **The provisioner** follows the same steps as `installer/engine.mjs` plan and apply, in Python: render the per-app template from the granted items, create a change set, describe and hash it (the plan id), execute only with a matching id, wait, read the outputs, then update the function (the same one-step-per-call pattern `backends.advance` uses today, so a slow stack never holds a request open).
- **The student's code** does not need a new deploy: the next request to their backend already has the new environment variables. If the AI wrote new code for the capability, the student publishes as usual (`npm run deploy`, the editor's `deploy` tool, or GitHub Actions with `portal-deploy.yml`).

## 11. Decisions for the owner

| # | Question | Recommended default |
|---|---|---|
| D1 | Catalogue only, free-form AI-written infrastructure, or catalogue plus proposals? | **Decided 2026-12-09: catalogue plus proposals** (section 4) |
| D2 | Does **Adjust** apply at once, or go back to the student to accept? | Applies at once; the student is told what changed |
| D3 | Do the teacher's own apps skip the request? | They are `admin` apps and still get a plan, approved in one click |
| D4 | Default grant length | The token's own end date |
| D5 | Can the teacher approve from an editor tool (teacher MCP)? | No: list only. Approval in the portal |
| D6 | Default per-app monthly cap, and the class cap for extras | 5 USD per app, 50 USD per class |
| D7 | First two capabilities to build | `schedule` and `queue` (lowest risk, no outside delivery) |
| D8 | Should approved requests also be committed to the student's repository? | Yes, `infra/requests/*.json` as a record; the server is still the truth |

## 12. Phased rollout

| Phase | What | Done when |
|---|---|---|
| **R0** | This plan reviewed; D1 to D8 answered; catalogue schema and two module files written with tests (no AWS) | The catalogue test rejects a denylisted type and an unbounded cost |
| **R1** | Requests without new AWS: `check_capabilities`, `draft_resource_request`, `submit`, `request_status`; the request items and state machine; the Requests tab card; teacher e-mail. Capabilities limited to the **existing features** (backend, storage, jobs, AI, knowledge), approved through the existing setters, so it is useful at once | A student's AI asks for storage, the teacher approves on the page, the AI continues with no message outside the platform |
| **R2** | Provisioner, provision role, `StudentExtendedBoundary`, per-app roles and stacks; `schedule` and `queue`; plan-bound approval; Adjust | On the test platform an approved schedule runs the student's job daily; a tampered plan id and a change set with a foreign type are refused |
| **R3** | Cost caps, tags, 80/100 percent pause, expiry and clean-up, revoke and move back to `user`; an audit list of every decision | A capped queue pauses at 100 percent; an expired grant is removed after export; every decision has an audit line |
| **R4** | `table`, `bucket`, `email`; proposals; the teacher's own `admin` apps; student e-mail | A proposal becomes a catalogue entry through a release and is then requested and approved normally |

Each phase follows the project's rules: tests first, documentation in the same change, a real-AWS check on the test account, and `plan` shown to the owner before any `apply` on the live platform.

## 13. What this touches

| Area | Files |
|---|---|
| Catalogue | `config/capabilities.json`, `config/capabilities/*.yaml` and `*.md`, a catalogue test |
| Server | `lambda/resource_requests.py` (requests and states), `lambda/provisioner.py` (plans and apply), routes in `lambda/portal.py`, `lambda/backends.py` (per-app role and environment) |
| Infrastructure | `template.yaml`: `ProvisionerFunction`, `StudentProvisionRole`, `StudentExtendedBoundary`, alert wiring |
| Web | `web/teacher.js` (Requests tab and app drawer), `web/student.js` and `web/limits.js` (request state) |
| Kit | `starter/mcp/server.mjs` (four tools), kit rules, `class_resources.py` / `.mjs`, `npm run requests` |
| Docs | `TECHNICAL_SPECIFICATION.md`, `API_REFERENCE.md`, `TEACHER_SETUP.md`, `STUDENT_KIT.md`, `FUTURE.md` |
