# API reference

> **Companion document.** The source of truth for this release is [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md); if the two disagree, the specification wins. This document goes deeper on every HTTP route and its request and response shapes.

Every HTTP route of the portal, the legacy CLI, and the student-backend gateway. Companion to [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md).

Conventions:
- All bodies are JSON unless stated. Errors are `{"error": "<message or code>"}`.
- Times are Unix epoch **seconds** (UTC).
- Portal routes are served at **`https://deploy.example.edu`** (CloudFront forwards `/api/*` to the portal API). They need a session in the header `Authorization: Bearer <session>`.
- **Teacher** and **student** sessions are different: a student session never works on `/api/admin/...`, and vice versa. Teacher sessions last 8 hours, student sessions 12 hours.

---

## 1. Teacher API

### `POST /api/teacher/login`
Body `{ "username": "...", "password": "..." }` → `200 { "session": "...", "expires_at": 1792600000 }`.
Errors: `401` wrong credentials; `429` five failures from one address in 15 minutes; `503` teacher account not set up.

### `GET /api/admin/tokens`
→ `200 { "tokens": [ <token view>, ... ] }` (newest first). Token view: see section 4.

### `POST /api/admin/tokens`
Create a token. Body:

| Field | Type | Notes |
|---|---|---|
| `days` | integer 1 to 365 | required |
| `student_name` | string, ≤ 60 | optional |
| `slug` | string | optional site name: 1 to 30 of `a-z 0-9 -`, not reserved, not used |

→ `201 { "token": "mds_…", "item": <token view> }`. The token is derived from a random nonce kept on the project and the platform's signing secret, so the teacher can show it again with the route below; only its SHA-256 (the project id) and the nonce are stored.
Errors: `400` invalid field or reserved name; `409` the explicit slug is taken.

### `POST /api/admin/tokens/{id}/token`
Teacher session required. Shows the project's master token again: `200 { "token": "mds_…", "shown_at": <epoch> }` with `cache-control: no-store`. Sets `token_shown_at` on the project and logs `master_token_shown` (teacher, slug, request id; never the token). `404` for an unknown project, a project made before tokens were kept, or a Google-made project (none has a master token); `409` if the project is revoked, or the platform's signing secret changed since the token was made (the token still signs in but cannot be shown); `429` after `tokens.revealsPerHour` shows in one clock hour. A student session cannot call it (`401`). The token list (`GET /api/admin/tokens`) never carries a token.

### `POST /api/admin/tokens/{id}/token/new`
Owner only. Gives the project a new master token: `200 { "token": <token view> }`; the new token itself is shown by the route above. The old token stops at once, and so does every session and Claude connector sign-in made with it (`401`, "This project has a new token."). The site, its settings, its members' own tokens and the project's id stay as they are. It also gives a project made before tokens were kept a token that can be shown. `409` for a revoked project, or one people open with Google (each person has their own token). It is in Settings, Activity.

### `GET /api/admin/tokens/{id}/backend/logs?minutes=&limit=&errors=1`
Owner only (a log line can hold what a visitor typed). The same answer as `GET /api/student/backend/logs` for that project, `cache-control: no-store`. The project's Overview uses it with `errors=1` for the last 24 hours.

### `GET /api/admin/feedback`
Teacher session required. → `200 { "portal": [ ... ], "open": <n>, "apps": [ { "token_id", "slug", "student_name", "count", "messages": [ { "id", "message", "created_at", "visitor" } ] } ] }`. Lists portal feedback (from student tokens and `fb#` portal items, open first then newest first) and a read-only summary of each storage-enabled student app's `feedback` collection (skipping `class_quality` thumbs records).

### `POST /api/admin/feedback/{id}/done`
Teacher session required. Marks one portal feedback item done (`200 { "ok": true, "id": "..." }`). `400` invalid id; `404` not found.

### `POST /api/admin/feedback/{id}/reply`
Teacher session required. Body `{ "text": "..." }` (1 to 500 characters; control characters become spaces, line breaks kept). Stores a short reply on one feedback item a student sent from their page (`reply: { "text", "at" }` on the item) and marks it done; sending again replaces the reply. The student sees it in `GET /api/student/feedback` (each item may carry `reply`), and `GET /api/admin/feedback` includes it. Logs record the length only, never the text. → `200 { "ok": true, "id": "..." }`. `400` invalid id, empty or too long text, or a portal or visitor item (no student to read it: mark it done instead); `404` not found.

### `POST /api/admin/tokens/{id}/student-session`
Teacher session required. The teacher's **Student view**: `200 { "session", "expires_at", "token": <view> }`. The session is a student session valid for 1 hour (`STUDENT_PREVIEW_SECONDS`, not renewed), signed with the student key and marked `"p": "teacher"`. Every write it makes is logged as `student_preview_write`. `409` if the project is revoked; `404` for an unknown token. A student session cannot call this route (`401`). Expired or offline projects are allowed: the student sees that state too.

### `POST /api/admin/tokens/{id}/revoke`
→ `200 { "token": <view> }`. The student can no longer sign in or deploy; the live site is unchanged.

### `POST /api/admin/tokens/{id}/extend`
Body `{ "days": 1..365 }`. Adds to the current expiry (or counts from now if already lapsed) and restores an archived site. → `200 { "token": <view> }`. `409` if the token is revoked.

### `POST /api/admin/tokens/{id}/offline`
Archives the site now (moved to `archive/<slug>/`). → `200 { "token": <view> }`.

### `POST /api/admin/tokens/{id}/online`
Restores an archived site from `archive/<slug>/` and leaves the expiry unchanged. → `200 { "token": <view> }`. `409` if the token is revoked, the site is already online, or the token has expired (extend it instead).

### `POST /api/admin/tokens/{id}/store`
Owner only. Body: any of `{ "tag": "test" | "template" | "client", "show": true, "agreed": true, "card": {...} }` (docs/STORE_LIST.md). `card` is saved whole: `name`, `name_hi` (up to 80 characters), `category` (60), `line`, `line_hi` (160), `languages` (6), `features`, `features_hi` (12), `kind` (`website`, `bot`, `website and bot`), `own`, `picture` (a file name) and `order` (0 to 9999). A changed tag clears `show` and `agreed` unless the same call sets them. → `200 { "token": <view> }`, whose `store` block is `{ tag, show, agreed, card, blocked, listed }`: `blocked` says in words what keeps the project off the list. `400` for a wrong field; `409` when `show: true` is not possible yet, with the reason.

### `GET /api/store-list`
Public, no sign-in. → `200 { "format": 1, "items": [...], "clients": [...] }`: the template and client projects with Show on store ticked, as cards (docs/STORE_LIST.md). `cache-control: public, max-age=60`.

### `POST /api/admin/tokens/{id}/public-name`
Body `{ "name": "basera" }`. Gives the project a second, public name that serves the same site (docs/PUBLIC_NAME.md); an empty name removes it. The name follows the site-name rules (1-30 lowercase letters, digits, hyphen; not reserved). → `200 { "token": <view> }` where the view now has `url` (the public address), `alias` (`""` when none) and `original_url` (the real address). `400` for an invalid name or the project's own name, `409` when the name is taken or the project is revoked, `502` when the site could not be copied (nothing changed).

### `GET /api/admin/requests`
Pending regeneration requests, oldest first → `200 { "requests": [ <view>, ... ], "limit_requests": [ ... ] }`. Each `limit_requests` entry is `{ token_id, slug, student_name, request: {id, setting, value, note, created_at}, label, kind, unit, integer, current, minimum, maximum }`, oldest first.

### `POST /api/admin/tokens/{id}/limit-requests/{request}/approve`
Body `{ "value": <number>? }` (for a switch, no value). Applies the requested value (or the one the teacher typed) through the setting's own save function, then marks the request `approved`. → `200 { "token": <view> }`. `404` no such request; `409` already answered or the project is revoked; the setting's own error otherwise (for example `503` when the connector is not set up). A request that fails stays pending.

### `POST /api/admin/tokens/{id}/limit-requests/{request}/deny`
Body `{ "reason": "..." }` (optional, ≤ 300). Marks the request `declined`; nothing is changed. → `200 { "token": <view> }`. `404` and `409` as above.

### `GET /api/admin/resource-requests`
Requests for more of the platform (`lambda/resource_requests.py`, plan: `docs/archive/plans/ADMIN_APPROVAL_PLAN.md`) → `200 { "waiting": [ ... ], "recent": [ ... ] }`: waiting requests oldest first (revoked projects left out), then the 20 most recently answered. Each is `{ id, token_id, slug, student_name, state, created_at, updated_at, drafted_by ("ai" | "student"), justification: {goal, why_needed, alternatives, data_touched}, category, items: [ {capability, title, what, on, est_monthly_usd, params: [ {name, label, current, asked, minimum, maximum, integer, unit} ]} ], review: {reason, at, adjusted} }`. The justification is the student's (or their AI's) text: show it as quoted text. A request nobody answered for 14 days is marked `expired` when it is read. A request with an AWS capability also has `plan: { status ("creating" | "ready" | "failed" | "executed"), plan_id, stack, kind, changes: [ {action, type, id, name, replacement} ], problems, permissions, error, no_change }`; reading the list moves a plan that is being created on, and moves a `provisioning` request on to `approved` (the grant is written and the functions get the app role and the `CLASS_RES_*` variables) or `failed` (with `error`). Waiting includes `provisioning` requests.

### `POST /api/admin/tokens/{id}/resource-requests/{request}/approve`
Body `{ "items": [ {capability, params} ]?, "reason": "..."?, "plan_id": "..."? }`. A request with an AWS capability needs the `plan_id` the teacher was shown: the change set is described and hashed again and runs only if it still matches (`409` otherwise, and `409` for a blocked plan); the request then becomes `provisioning` (`200 { "outcome": "provisioning" }`). An adjustment that changes the AWS part makes a new plan instead and answers `202 { "outcome": "replanned" }`: look again and approve that plan. Without `items`, approves as asked; with `items`, an **adjustment**: the same capabilities or fewer, numbers inside the registry ranges (adding a capability is `400`). Each item runs the feature's own save function (the switch first if it is off, then each number), the request becomes `approved` and the project's `category` becomes `admin`. → `200 { "token": <view> }`. `404` no such request; `409` already answered, changed at the same moment, or the project is revoked; a save function's own error otherwise (the request then stays waiting; what was already saved stays saved).

### `GET /api/admin/extras`
Granted AWS extras (`lambda/extras.py`, phase R3) → `200 { available, apps: [ {token_id, slug, student_name, category, expires_at, revoked, stack, pending, removing, grants: [ {capability, title, params, granted_at, request_id, paused (null | "teacher" | "cap" | "class_cap" | "expired"), paused_text, names} ], spend: {month, usd, cap_usd, cap_is_default, by_usd, measured_at}} ], class: {month, spend_usd, cap_usd, cap_is_default}, audit: [ {at, event, by, token_id, slug, capability?, reason?, ...} ] }`. Spend is measured once a day by the sweeper (CloudWatch for the queue, table and bucket; the schedule from its timetable) and priced at list prices without free tiers. `pending`: a stack change waits because AWS was busy (retried daily); `removing`: a removal waits for the app's functions to leave the app role.

### `POST /api/admin/tokens/{id}/extras/{capability}/pause`, `/resume`, `/revoke`
Pause keeps the resource and its data and takes the use away (a queue's permission leaves the app role; a schedule is disabled); the stack is updated without a new plan, since it only reduces access. Resume gives back what was approved, and is refused (`409`) while a cap or an expiry still applies. Revoke removes the capability from the stack and its `CLASS_RES_*` variable from the functions (a queue is deleted with its messages; a table or bucket is kept in the account); revoking the last one is the same as `move-to-user`. → `200` with the overview above. `404` if the app has no such extra.

### `POST /api/admin/tokens/{id}/extras-cap`
Body `{ "usd": 0.5..100 | "" }`: this app's monthly cap (empty = the class default `capabilities.appMonthlyCapUsd`). A cap above this month's spend resumes a cap pause at once. → `200` with the overview.

### `POST /api/admin/tokens/{id}/move-to-user`
Every extra is removed: the functions go back to the sandbox role (without the `CLASS_RES_*` variables), then the app stack is deleted; the category becomes `user`. Features the teacher switched on stay. → `200` with the overview.

### `POST /api/admin/extras/email-sender`
Body `{ "address": "..." | "" }` (phase R4): the one address apps with the `email` extra send from. Saved only when SES says the address, or its domain, is verified for sending (`409` otherwise); `email` is offered to students only once it is set. Empty switches e-mail off, refused (`409`) while an app still has it. Changing it updates the role of every app that has `email`. The address is not written into the history. → `200` with the overview (which carries `email_sender`).

### `POST /api/admin/tokens/{id}/resource-requests`
The teacher adds an extra to a project themselves, for example their own `admin` app (phase R4). Body `{ "items": [ ... ], "justification": { "goal"? } }`, the same items as a student's request. It becomes a request `drafted_by: "teacher"` with its plan, no e-mail is sent, and it is approved with its `plan_id` like any other. → `201 { "request": <teacher view> }`.

### `POST /api/admin/extras/class-cap`
Body `{ "usd": 1..1000 | "" }`: the monthly cap of all extras together (empty = `capabilities.classMonthlyCapUsd`). At the cap every app's extras are paused (`class_cap`). → `200` with the overview.

### `POST /api/admin/tokens/{id}/resource-requests/{request}/ask` and `/deny`
Body `{ "reason": "..." }` (≤ 300; required for `ask`). `ask` sets `changes_requested`, `deny` sets `denied`; nothing is changed. → `200 { "token": <view> }`. `404` and `409` as above.

### `POST /api/admin/tokens/{id}/approve`
Body `{ "days": 1..365 }`: new duration counted from now; restores an archived site. → `200 { "token": <view> }`. `409` if nothing is pending.

### `POST /api/admin/tokens/{id}/deny`
Body `{ "reason": "..." }` (optional, ≤ 300). → `200 { "token": <view> }`. `409` if nothing is pending.

### `POST /api/admin/tokens/{id}/domain-access`
Body `{ "enabled": true|false }`: allow or stop a student *adding* a custom domain (a live domain keeps working). → `200 { "token": <view> }`; `400` if `enabled` is not a boolean.

### `POST /api/admin/tokens/{id}/backend`
Body, any of:

| Field | Type | Notes |
|---|---|---|
| `enabled` | boolean | ON serves requests and allows deploys; OFF answers `503 backend_off` within about 10 s and pauses deploys. The first time it is switched on, the allowance defaults to 5,000 per month |
| `runs_limit` | integer 0 to 1,000,000 | runs allowed per period; 0 means none |
| `runs_period` | `"day"` \| `"month"` \| `"total"` | UTC periods; `total` never resets |
| `inflight_per_student` | integer 0 to 500 | requests of this student's backend that may run at once. `0` (default) uses the platform's `gateway.inflightPerStudent`; takes effect within about 10 s. The platform-wide cap still applies |
| `jobs_enabled` | boolean | switches background jobs on or off for this student (off by default). On creates (or updates) the second function `sd-<slug>_job`; off makes AWS refuse it |
| `jobs_per_day` | integer 0 to 1,000 | jobs that may be started per UTC day (default 20) |
| `jobs_concurrent` | integer 1 to 5 | jobs of this student running at the same time (default 1; the platform as a whole runs at most 2) |
| `jobs_minutes` | integer 1 to 15 | the time limit of one job (default 5) |

→ `200 { "token": <view> }`. `400` invalid value; `503` backends are not set up on this server.

`GET /api/admin/tokens/{id}/backend/env` and `PUT /api/admin/tokens/{id}/backend/env/all` are the keys editor for the owner and admins (not owner-only), with the same body and answers as the user's routes under Backend below. Opening the editor and saving both show in Settings, Activity (who, when, which project), never a value.

### `POST /api/admin/tokens/{id}/ai`
Class AI connector (needs `AiEnabled`; see AI_CONNECTOR.md). Body, any of:

| Field | Type | Notes |
|---|---|---|
| `enabled` | boolean | ON creates (or re-enables) the student's capped OpenRouter key and sets `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `AI_MODEL` on the function with a 27 s timeout; OFF disables the key first, then removes them |
| `limit_usd` | number 0.01 to 20 | spending cap; the first time on it defaults to `AiDefaultLimitUsd` |
| `period` | `"day"`, `"month"` or `"total"` | when the cap resets |
| `model` | string | an OpenRouter model id; empty means the class default |

An empty body refreshes the usage numbers. → `200 { "token": <view> }`. `400` invalid value; `409` the student's function is updating (repeat the same request); `502` OpenRouter refused; `503` the connector is not set up.

### `POST /api/admin/tokens/{id}/storage`
Class storage connector (needs `StorageEnabled`; see [STORAGE_CONNECTOR.md](STORAGE_CONNECTOR.md)). Body, any of:

| Field | Type | Notes |
|---|---|---|
| `enabled` | boolean | ON makes the student's storage key once (kept afterwards) and sets `CLASS_STORAGE_URL` and `CLASS_STORAGE_KEY` on the function; OFF removes them and stops all storage access at once (the data is kept) |
| `data_mb` | integer 1 to 100 | database size cap; default 5 |
| `files_mb` | integer 1 to 500 | file space cap; default 50 |
| `ops_limit` | integer 0 to 1,000,000 | operations allowed per `ops_period`; default 10,000 |
| `ops_period` | `"day"`, `"month"` or `"total"` | when the allowance resets; default `"day"` |

→ `200 { "token": <view> }`. `400` invalid value; `409` the student's function is updating (repeat the same request); `503` the connector is not set up. An empty body changes nothing.

### `POST /api/admin/tokens/{id}/storage/clear`
Deletes what a student stored. Body: `{ "scope": "data" | "files" | "all" }`. Data means every record of every collection the student ever used; files means everything in their file folder. The byte and item counters go back to zero; the student's key, the switch and the caps stay. Works for a revoked student too (that is the cleanup case). The teacher sees no content: the answer carries only counts.
→ `200 { "cleared": { "items": 40, "files": 3 }, "token": <view> }`. `400` bad scope; `404` unknown token; `503` the connector is not set up. Files are removed from a versioned bucket, so the owner can still restore one for 30 days.

### `GET /api/admin/storage`
Class storage at a glance. → `200 { "students": [...], "totals": {...} }` where each student is `{ id, slug, student_name, status, enabled, limits, usage: {data_bytes, items, ops_used, resets_at}, files: {count, bytes}, holds_data, inactive }` and `totals` is `{ students, enabled, inactive_with_data, data_bytes, items, files, files_bytes }`. Only students who have the switch on, ever had a key, or still hold data are listed. `inactive` is true when a student is revoked, offline or switched off but still holds data. No value, file name or key is ever returned. `503` when the connector is not set up.

`{id}` is the token's `id` (a 64-character hex string) from the token view.

---

## 2. Student API

### `POST /api/student/login`
Body `{ "token": "mds_…" }` → `200 { "session": "...", "token": <view> }`. A token in its read-only or offline period still signs in (so the student can request regeneration); a revoked or unknown token gets `401`.

### `GET /api/student/me`
→ `200 { "token": <view> }`.

### `POST /api/student/regen-request`
Body `{ "note": "..." }` (optional, ≤ 300). Allowed in the last 3 days before expiry and after it. → `200 { "token": <view> }`. `403` too early; `409` a request is already pending.

### `POST /api/student/limit-requests`
Ask the teacher to change one setting shown in `token.settings.rows` (see `lambda/student_limits.py`). Body `{ "setting": "<key>", "value": <number>, "note": "..." }`; for a switch (`feature.*`) only `setting` and `note`, the value is always "on". Nothing changes until the teacher approves. → `200 { "token": <view> }`. `400` the setting cannot be requested, the value is outside the registry range, not a number, the same as now, or the note is over 300 characters; `409` a request for this setting is already waiting, or the project is revoked.

### `GET /api/student/resource-requests`
→ `200 { "category": "user" | "admin", "capabilities": [ {id, title, what, on, needs, params: [ {name, label, value, minimum, maximum, integer, unit} ]} ], "requests": [ ... ] }`. The capabilities are the catalogue (`kind: "feature"`: `backend`, `jobs`, `ai`, `storage`, `knowledge`, `domain`; `kind: "aws"`: `schedule` (`everyHours`), `queue` (`retentionHours`), `table`, `bucket` (`keepDays`), `email` (only once the teacher set a verified sender), listed only on a platform with provisioning; `kind: "proposal"`: `proposal`, an item `{capability: "proposal", proposal: {service, what}}` the teacher reads and that creates nothing) with this project's values; `requests` are the student's own, newest first (at most 20), each `{ id, state, created_at, updated_at, items, justification, drafted_by, answer: {reason, at, adjusted, asked_items} }`. States: `awaiting_review`, `provisioning` (approved, AWS is creating it), `approved`, `changes_requested`, `denied`, `withdrawn`, `expired`, `failed` (with `error`). `extras: { grants: [ {capability, title, params, paused, paused_text, ...} ], spend: {month, usd, cap_usd, ...} }` (phase R3): what is granted, whether each is paused and why, and the month's spend against the app's cap.

### `POST /api/student/resource-requests`
Body `{ "items": [ {"capability": "<id>", "params": {"<name>": <number>}} ], "justification": {"goal", "why_needed", "alternatives"?, "data_touched"?}, "drafted_by": "ai" | "student" }`. Nothing changes until the teacher answers; the teacher gets an alert e-mail (at most one every 10 minutes for the class, with the project's name and the capability names only). → `201 { "request": ... }`. `400` an unknown capability or number, a number outside the registry range, a feature that is already on with no number asked, an AWS capability whose `needs` (the backend) is off and not in the same request, an AWS capability on a platform without provisioning, no justification or a field over 600 characters, more than 6 items; `409` a request is already waiting, or the project is revoked; `429` more than 5 requests in a day.

### `POST /api/student/resource-requests/{request}/withdraw`
Takes back a waiting request. → `200 { "request": ... }`. `404`, `409` (already answered).

The token view now has a `settings` block: `rows` (each with `key`, `group`, `label`, `kind` (`switch`, `number`, `info`, `date`), `value`, `minimum`, `maximum`, `requestable`, `pending`) and `requests` (the student's own requests with `state` `pending`, `approved` or `declined`, and the teacher's `reason`). It never holds a key, a secret, a file name or stored content.

### Publishing the frontend

| Route | Body | Response |
|---|---|---|
| `POST /api/student/upload-url` | none | `200 { "uploadUrl": "<presigned S3 PUT URL>", "maxBytes": 52428800 }` |
| `POST /api/student/publish` | none (reads the uploaded zip) | `200 { "url": "https://<slug>.example.edu/", "files": 12, "removed": 1, "warning"?: "..." }` |

Flow: `upload-url`, then `PUT` the zip bytes to `uploadUrl` (no extra headers needed; the browser may send `Content-Type`), then `publish`. Requires an **active** token (`403` otherwise). `400` for a bad zip: unsafe paths, more than 2,000 files, more than 200 MB unzipped, or no `index.html` at the top.

### Custom domain

| Route | Body | Notes |
|---|---|---|
| `PUT /api/student/domain` | `{ "domain": "www.example.com" }` | requires **Domain: on**, an active token, no existing domain. `403` with `Owner not enabled for you. Please contact site owner.`; `409` already have one / domain used by another site; `400` invalid (`example.edu` name, AWS address). A bare name (`example.com`) is saved as `www.example.com`, and for a `www.` domain the bare name is reserved too. Returns `200 { "token": <view> }` |
| `GET /api/student/domain/status` | none | advances setup by one step and returns `{ "token": <view>, "dns": <hint> }`; poll about every 8 seconds |
| `DELETE /api/student/domain` | none | starts removal of both names; returns the view (state `removing`, then none) |
| `PUT /api/student/domain/bare` | none | for a `www.` domain set up before bare names existed: reserve the bare name and start adding it. `409` no domain yet / the bare name is used by another site; `400` the domain is not a `www.` name. Returns `200 { "token": <view> }` |

`custom_domain.state` in the view: `none` → `waiting_dns` → `issuing_certificate` → `finishing` → `live` (and `removing`). `cname_target` is the record to create.

**The bare name** (`custom_domain.bare` in the view): `{ "possible": <the domain is a www name>, "domain": "example.com" | "", "state": "none" | "waiting_dns" | "issuing_certificate" | "finishing" | "live", "message": "<plain text>", "error": "<CloudFront's last refusal while waiting>" }`. It advances with the same `GET /api/student/domain/status` poll once the www name is live; when live, the bare name answers with a 301 to the www name.

**The `dns` hint** (in the answers of `PUT /api/student/domain` and `GET /api/student/domain/status`, only while the state is `waiting_dns`): `{ "state": "ok" | "missing" | "wrong", "found": "<what the student's CNAME points at>", "target": "<what it must point at>", "message": "<plain text for the student>" }`, or `null` when the lookup could not answer. The portal asks a public resolver over HTTPS for the student's CNAME (two seconds at most), so the page can say "your CNAME points at X, but it must point at Y" (the usual mistake is the platform's site address). Nothing is stored and nothing is invented when the lookup fails.

### `POST /api/student/feedback` and `POST /api/feedback`
Body `{ "page": "student" | "teacher" | "help", "message": "..." }` (`message` 1 to 1,000 characters). `POST /api/student/feedback` requires a student session and stores up to the newest 50 items on the token item (`feedback`). `POST /api/feedback` works from any portal page (`help.html`, `teacher.html`, or Google home; non-teachers limited to 20/hour per IP). → `200 { "ok": true, "id": "..." }`. `400` `{ "error", "message" }` on invalid input.


### `POST /api/site-report`
Public, no sign-in. Body `{ "site": "alice.apps.example.edu", "reason": "harmful" | "copyright" | "privacy" | "scam" | "other", "details": "5 to 800 characters", "contact": "optional, up to 120" }`. `site` is reduced to its host (a full address is accepted). Saved as a portal feedback message with page `report`, so the teacher reads it in the Feedback tab; the alert e-mail (when set up) says a report arrived. At most 5 reports an hour per address (a counter with the same time-to-live rule as portal feedback). → `200 { "ok": true, "id", "message" }`; `400 { "error", "message" }` for bad input; `429` when over the limit. The kit's footer link "Report this site" opens `report.html?site=<host>`.

### Class AI usage

`GET /api/student/ai` returns `200 { "token": <view> }` with fresh usage (read from OpenRouter, cached 20 s). The student page asks once a minute.

`POST /api/student/logo-ideas` `{ "prompt": "a leaf on a notebook", "colors": ["#15803d"] }` returns `200 { "svg", "model", "ideas_left_today" }`: one logo idea from a vector image model, made with the student's own OpenRouter key (paid from their AI cap). `403` while the teacher's "Logo ideas" switch (`logo_ideas` in `PUT .../ai`) is off, class AI is off or the student is not on OpenRouter; `400` bad prompt (3 to 600 characters) or colours (up to 3 `#rrggbb`); `429` after 10 ideas in a day; `402` AI allowance used up; `502` when the model fails or its SVG contains a script, event handler or outside link (refused whole). See `lambda/logo_ideas.py`.

### Class storage usage

`GET /api/student/storage` returns `200 { "token": <view>, "files": { "count": 3, "bytes": 123456 } | null }`. `files` is counted by listing the student's folder (so it is not part of every view) and is `null` when storage is off for the student.

### Backend

| Route | Body | Response |
|---|---|---|
| `GET /api/student/backend` | none | advances `creating` → `ready`/`failed`; `200 { "token": <view> }` |
| `POST /api/student/backend/upload-url` | none | `200 { "uploadUrl": "...", "maxBytes": 5242880 }` |
| `POST /api/student/backend/publish` | none | validates the uploaded zip and creates or updates `sd-<slug>`; `200 { "token": <view> }` (state `creating`) |
| `PUT /api/student/backend/env` | `{ "name": "API_KEY", "value": "..." }` | `200 { "token": <view> }`; the view lists **names only** |
| `DELETE /api/student/backend/env/{NAME}` | none | `200 { "token": <view> }` |
| `GET /api/student/backend/env` | none | the keys editor: `200 { "env": { "ready": true, "platform": ["OPENAI_API_KEY"], "own": { "DB_URL": "..." } } }`, `cache-control: no-store`. Platform keys by name only; the user's own keys with values. `ready: false` and empty lists until the function is ready |
| `PUT /api/student/backend/env/all` | `{ "variables": { "DB_URL": "..." } }` | the user's own keys become exactly `variables` (keys left out are deleted, the platform's keep their values); `200 { "env": ..., "token": <view> }`, no-store. `400 { "error": "Nothing was saved. ...", "problems": [ { "name", "why" } ] }` for a platform key, a bad name, a value that is not text or is over 1,024 characters, a body that is not one object, or too many keys or bytes counting the platform's; nothing is written |
| `GET /api/student/backend/logs?minutes=&limit=&errors=1` | none | `200 { "lines": [ { "t": 1792600000, "message": "..." } ], "minutes": 60, "truncated": false }`: the **newest** `limit` lines (default 50, at most 100) of the last `minutes` (default 60, at most 180), oldest first. START/END lines are left out, a long message keeps its end, values of the student's own variables are shown as `***`, and `errors=1` keeps only errors and tracebacks. The log group is the student's own function; it never comes from the request |
| `DELETE /api/student/backend` | none | removes the function and its log group; the teacher's settings stay |

Errors: `403` backend not enabled (`Owner not enabled for you…`) or token not active; `400` invalid zip (no entry file, both `index.mjs` and `app.py`, `.env` file, unsafe path or symlink, too many or too large files, or a switch of runtime: remove the backend first) or invalid env name/value (not `AWS_*`, `LAMBDA_*`, `_*`, `TZ`; value ≤ 1,024 characters; at most 20 variables and 4,096 bytes); `409` function not ready, or still updating; `502` AWS refused the deployment (message shown); `503` backends not set up.

---

## 3. Legacy CLI API (permanent keys)

Served directly by the Deploy API (not through the portal). Auth header `x-deploy-key: <name>.<secret>`.

| Route | Response |
|---|---|
| `POST /upload-url` | `200 { "uploadUrl": "...", "maxBytes": ... }` |
| `POST /publish` | `200 { "url": "...", "files": n, "removed": n }` |

`401` for a missing or wrong key; `403` for every key while preview sites are on (`PreviewEnabled`, [PREVIEW.md](PREVIEW.md)): a live site then changes only with Make live. Keys are managed with `node admin.mjs add|remove|list`.

---

## 4. The token view

Returned by almost every route above (`token`, `item`, or inside lists).

```json
{
  "id": "<64 hex chars>",           "slug": "alice",            "student_name": "Alice",   "hint": "NdgQ",
  "url": "https://alice.example.edu/",
  "status": "active",               // active | expired | offline | revoked
  "created_at": 1792000000,         "expires_at": 1794592000,   "offline_at": 1794851200,  "warn_at": 1794332800,
  "last_deploy_at": 1792500000,     "can_deploy": true,
  "archived": false,                "archived_at": null,
  "regen": { "state": "none" },     // none | pending | approved | denied (+ requested_at, note, resolved_at, days, reason)
  "can_request_regen": false,
  "token_stored": true,             // false: made before tokens were kept, so nothing can be shown
  "token_viewable": true,           // stored and not revoked: the teacher's Show and Copy work
  "token_shown_at": null,           // when the teacher last showed it
  "custom_domain": {
    "available": true, "enabled": false, "domain": "", "state": "none",
    "message": "", "cname_target": "<id>.cloudfront.net", "site_url": ""
  },
  "backend": {
    "available": true, "enabled": true,
    "state": "ready",               // none | creating | ready | failed
    "runtime": "python3.12", "deployed_at": 1792500100, "env_names": ["OPENROUTER_API_KEY"], "error": "",
    "limits": { "memory_mb": 256, "timeout_seconds": 10, "zip_mb": 5 },
    "usage": { "period": "month", "used": 12, "limit": 5000, "resets_at": 1793491200 }
  }
}
```
`ai` (always present; `{ "available": false }` when the connector is not deployed):
```json
"ai": { "available": true, "enabled": true, "model": "anthropic/claude-haiku-5.5", "base_url": "https://openrouter.ai/api/v1",
        "limit_usd": 0.25, "period": "month", "used_usd": 0.0123, "remaining_usd": 0.2377, "approx_calls": 714,
        "checked_at": 1792600000, "env_names": ["OPENAI_API_KEY", "OPENAI_BASE_URL", "AI_MODEL"], "timeout_seconds": 25, "key_active": true }
```
The key itself is never returned. `approx_calls` is shown only for the default model. While the connector is on, the three `env_names` are reserved: `PUT`/`DELETE` of them on the backend env routes answer `400`.

`storage` (always present; `{ "available": false }` when the connector is not deployed):
```json
"storage": { "available": true, "enabled": true,
             "limits": { "data_mb": 5, "files_mb": 50, "ops_limit": 10000, "ops_period": "day",
                         "max_value_kb": 64, "max_items": 5000, "max_file_mb": 5, "max_files": 100 },
             "env_names": ["CLASS_STORAGE_URL", "CLASS_STORAGE_KEY"],
             "usage": { "data_bytes": 1234, "items": 12, "ops_used": 87, "resets_at": 1792684800 } }
```
The storage key is never returned. While the connector is on, the two `env_names` are reserved like the AI names.

`status` meaning: `active` until `expires_at`; `expired` (read-only) until `offline_at`; then `offline`. An archived site counts as `offline`. When the backend feature is not deployed, `backend` is just `{ "available": false }`.

---

## 5. Student backend (gateway)

The student's function is reached at `https://<site>/api/<route>` (the site is `<slug>.example.edu` or the student's custom domain). The `/api` prefix is removed before the function sees the request.

### What the function receives
An API Gateway HTTP API **payload v2** event:

| Field | Meaning |
|---|---|
| `rawPath` | the path after `/api`, e.g. `/analyse` (`/` for `/api/`) |
| `rawQueryString` | text after `?` |
| `requestContext.http.method` | `GET`, `POST`, … |
| `requestContext.http.sourceIp` | the visitor's real IP |
| `headers` | lower-case request headers (the platform's own `x-origin-secret` and `x-viewer-ip` are removed) |
| `body`, `isBase64Encoded` | the request body as a string (≤ 1 MB) |

### What the function returns
`{ "statusCode": 200, "headers": { ... }, "body": "<string>", "isBase64Encoded": false }`. The body must be a **string**; a response of at most 1 MB is passed through with `x-content-type-options: nosniff` and `cache-control: no-store` added if missing. As with API Gateway, returning a plain value (object or string) without `statusCode` becomes a `200` response, and a non-string `body` is serialized as JSON. Hop-by-hop headers (`content-length`, `transfer-encoding`, …) are dropped.

### Responses produced by the gateway
(Always JSON `{ "error": "<code>", "message": "..." }`.)

| Status | `error` | When | Extra |
|---|---|---|---|
| 403 | `forbidden` | the request did not come through CloudFront (bad origin secret), or the token is revoked | |
| 404 | `not_found` | the path is not `/b/<slug>/...` | |
| 404 | `no_backend` | no backend deployed, its last deployment failed, or removed | |
| 503 | `backend_starting` | a new backend is still being made, or a preview's variables are not in place yet; an update of a running backend keeps answering | `retry-after: 3` |
| 413 | `payload_too_large` | request body over 1 MB | |
| 403 | `token_expired` | the student's token has expired | |
| 503 | `site_offline` | the site is offline/archived | |
| 503 | `backend_off` | the teacher turned the backend off | |
| 429 | `too_many_requests` | one visitor over 120 requests per minute | `retry-after: 30` |
| 429 | `busy` | in-flight cap reached (3 in total, 2 per student) or AWS throttled | `retry-after: 1` |
| 429 | `allowance_exhausted` | the run allowance is used up | `resets_at` (epoch or `null`), `retry-after` |
| 504 | `function_timeout` | the function ran longer than 27 s | |
| 502 | `function_error` | the function crashed (details stay in the student's own logs) | |
| 502 | `bad_response` | invalid status code, headers, or not JSON | |
| 502 | `response_too_large` | response over 1 MB | |
| 502 | `backend_unavailable` | AWS could not invoke the function | |

Anything else (status codes, bodies, headers) comes from the student's own function, for example `400` validation messages.

### Background jobs (`/api/_jobs`, answered by the gateway)
Work that takes longer than a request. The path is reserved: it never reaches the student's web function. It needs the backend ON and **Background jobs** switched on by the teacher (otherwise `403 jobs_off`; `409 jobs_not_ready` until the student has published the backend once after the switch). It is checked after the per-visitor limit; it does not count as a run, it counts against the jobs limits.

| Request | Answer |
|---|---|
| `POST /api/_jobs/<name>` body: the job's input (JSON, at most 64 KB, optional) | `202 {"id", "name", "status": "queued"}`; the name is `[a-z0-9][a-z0-9_-]{0,39}` (`400 bad_job_name`, `400 bad_payload`, `413 payload_too_large`) |
| `GET /api/_jobs/<id>` | `{"id", "name", "status": "queued" \| "running" \| "done" \| "failed", "created", "started", "finished", "result" (when done), "error" (when failed)}`; `400 bad_job_id`, `404 no_such_job` |
| `GET /api/_jobs` | `{"jobs": [...]}` the latest 20, newest first, without results |

Refusals: `429 jobs_busy` (this student, or the platform as a whole, already runs the most it may; `retry-after` 5), `429 jobs_allowance_exhausted` (`resets_at`, `retry-after`). The job id is 128 random bits and is the only key to the job: it is readable only under the site that started it. A finished job is kept for one day.

What the student's function receives: the event `{"job": {"id", "name", "payload"}}` instead of a web request (the same code, deployed as `sd-<slug>_job` with the longer time limit and the same environment variables); **what it returns (JSON, at most 100 KB) is the result**. A job that raises an error, runs past its limit, returns something that is not JSON or returns more than 100 KB becomes `failed` with a plain `error`; **the student's own error text is never shown** (it may hold a secret). A platform function, the **job runner**, calls the job function and records the outcome; its asynchronous retries are off (a retry would run the job twice).

### Order of checks (a run is counted only at step 9)
1 origin secret → 2 path and slug → 3 body size → 4 backend exists and is ready → 5 token lifecycle → 6 teacher toggle → 7 per-visitor limit → 8 in-flight slot → 9 **run allowance (atomic, exact)** → invoke → release the slot.

### Settings cache
The gateway re-reads a student's settings at most every 10 seconds, and a site **without** a ready backend for at most 2 seconds, so a freshly deployed backend is served within about 2 seconds and a toggle change takes effect within about 10 seconds.

---

## 6. Storage API (called by student functions, not by browsers)

Base address: `CLASS_STORAGE_URL` (an API Gateway address of its own). Every request carries `Authorization: Bearer <CLASS_STORAGE_KEY>` (`cs_<slug>.<secret>`). The student helpers `class_storage.py` and `class_storage.mjs` make these calls; the rules and limits are in [STORAGE_CONNECTOR.md](STORAGE_CONNECTOR.md) and section 4.14 of the specification. Every call, successful or not, counts as one operation.

| Route | Body or query | Answer |
|---|---|---|
| `PUT /v1/data/{collection}/{id}` | `{"value": <any JSON, up to 64 KB>}` | `200 {"id", "bytes"}` |
| `GET /v1/data/{collection}/{id}` | | `200 {"id", "value", "updated_at"}`; `404 not_found` |
| `DELETE /v1/data/{collection}/{id}` | | `200 {"deleted": true\|false}` |
| `GET /v1/data/{collection}` | `?limit=1..100&after=<id>` | `200 {"items": [{"id", "value", "updated_at"}], "next": "<id>"\|null}`, ordered by id, at most about 400 KB per answer |
| `POST /v1/files/upload-url` | `{"name", "size", "content_type"?}` | `200 {"url", "fields", "max_bytes", "expires_in"}`: a presigned S3 POST (send every field, then the file as the **last** field, as `multipart/form-data`) |
| `GET /v1/files` | | `200 {"files": [{"name", "size", "updated_at"}]}` |
| `GET /v1/files/{name}` | | `200 {"url", "expires_in"}` (a 5-minute download link); `404 not_found` |
| `DELETE /v1/files/{name}` | | `200 {"deleted": true}` |
| `POST /v1/leads` | `{"phone" or "email", "name"?, "interest"?, "note"?, "page"?, "utm_*"?, "vid"?}` | `200 {"saved": true\|false, "outcome"}`: an entry of the site's own form becomes a lead of the key's site ([LEADS.md](LEADS.md)). `outcome`: `new`, `merged`, `off`, `not_installed`, `contact`, `rate_contact`, `rate_site`, `error`. `400` when both contacts are missing or a field is not text |

Names: collection `[a-z0-9_-]{1,40}`; id `[A-Za-z0-9._-]{1,128}`; file name `[A-Za-z0-9._-]{1,100}` (no folders).

### Knowledge API (needs `KnowledgeEnabled`; see [KNOWLEDGE_CONNECTOR.md](KNOWLEDGE_CONNECTOR.md))

Base address `CLASS_KNOWLEDGE_URL`, key `CLASS_KNOWLEDGE_KEY` (`ks_<slug>.<secret>`) as a bearer token. The helpers `class_knowledge.py` and `.mjs` make these calls.

| Route | Body | Answer |
|---|---|---|
| `GET /v1/collections` | | `200 {"collections": [...], "library": [...]}` (the class library's, read-only) |
| `POST /v1/collections` | `{"name", "title"?}` | `201` the collection; `409 exists`; `413 quota_exceeded` |
| `DELETE /v1/collections/{name}` | | `200 {"deleted"}` |
| `GET /v1/collections/{name}/documents` | | `200 {"documents": [{"id", "state", "filename", "title", "pages", "passages", "message"}]}`; state is `uploading`, `queued`, `processing`, `ready` or `failed` |
| `POST /v1/collections/{name}/documents` | `{"filename", "size"}` | `200 {"doc_id", "url", "fields"}`: a presigned S3 POST (every field, then the file as the **last** field) |
| `POST /v1/collections/{name}/documents/{id}/start` | | `200` the document (`queued`); `400 no_file`; `409 bad_state`; `429 busy`, `allowance_used` or `class_budget` |
| `DELETE /v1/collections/{name}/documents/{id}` | | `200 {"deleted"}`; `409 busy` while it is being read |
| `POST /v1/search` | `{"query", "collections"?: ["mine", "library/name"], "k"?: 1..10}` | `200 {"hits": [{"text", "title", "page", "page_end", "section", "collection", "score", "vector", "bm25", "coverage"}], "confident", "collections", "tokens"}` |
| `GET /v1/usage` | | `200` limits and usage |

**Folder sync through the portal** (student login as bearer; the same operations for the student's own shelves, used by `npm run knowledge`; the owner always comes from the login):

| Route | Body | Answer |
|---|---|---|
| `GET /api/student/knowledge` | | `200 {"knowledge": <limits and usage>, "collections": [...]}`; `403` when the token is not active or the switch is off |
| `POST /api/student/knowledge/collections` | `{"name", "title"?}` | `201` the shelf; `409` exists; `413` too many shelves |
| `GET /api/student/knowledge/{shelf}/documents` | | `200 {"documents": [{"id", "state", "filename", "sha256", "passages", "message"...}]}` |
| `POST /api/student/knowledge/{shelf}/documents` | `{"filename", "size", "sha256"?}` | `200 {"doc_id", "url", "fields"}` (the upload form; `sha256` is kept with the book and checked by the reader) |
| `POST /api/student/knowledge/{shelf}/documents/{id}/start` | | `200`; `429` busy or allowance or ceiling |
| `DELETE /api/student/knowledge/{shelf}/documents/{id}` | | `200`; `409` while it is being read |

Errors are the same JSON `{"error", "message"}`: `bad_key` 401, `token_inactive` and `not_enabled` 403, `allowance_used`, `class_budget` and `busy` 429, `quota_exceeded` and `too_large` 413, `unsupported` 415, `not_found` 404, `bad_state` 409, `not_ready` and `embedding_failed` 502 or 503, `bad_request` 400.

Errors are JSON `{"error": "<code>", "message": "..."}`:

| HTTP | `error` | Meaning |
|---|---|---|
| 401 | `bad_key` | missing, malformed or wrong key |
| 403 | `token_inactive` | the student's token is expired, revoked or offline |
| 403 | `not_enabled` | the teacher has switched storage off for this student |
| 429 | `allowance_used` | the operations allowance is used up until it resets |
| 413 | `quota_exceeded` | the database size, the item count, the file space or the file count is full |
| 413 | `too_large` | a value, a request body or a file is over its size limit |
| 400 | `bad_request` | a name, id, size or content type is not allowed, or the body is not valid |
| 404 | `not_found` | no such item or file, or an unknown route |

---

## 7. Routes of the later features (knowledge, traces, compute worker, the AI proxy)

All teacher routes need the teacher's session as a bearer token; all student routes the student's. Errors are `{"error": "<message>"}` with the usual statuses (`400` bad input, `401` no or expired session, `403` not allowed, `404` not found, `409` wrong state or not installed, `429` a limit).

### 7.1 Teacher routes

| Route | Body or query | Answer |
|---|---|---|
| `POST /api/admin/tokens/{id}/knowledge` | `{enabled?, collections?, documents?, passages?, stored_mb?, upload_mb?, searches_limit?, searches_period?, embed_tokens?}` | `200 {token}`; the key is made once when first enabled |
| `POST /api/admin/tokens/{id}/knowledge/clear` | | `200 {cleared, token}`: removes all of the student's shelves |
| `GET /api/admin/knowledge` | | The class library and this month's spending against the ceiling |
| `POST\|DELETE /api/admin/knowledge/library/collections[/{name}[/documents[/{id}[/start]]]]` | as the knowledge API | The class library |
| `POST /api/admin/tokens/{id}/traces` | `{enabled?, level? (metadata\|masked\|full), retention_days? (30\|60\|90), student_view? (off\|metadata\|stored), daily_limit? (0 to 100000)}` | `200 {token}`; `409` when traces are not installed |
| `POST /api/admin/tokens/{id}/traces/clear` | | `200 {removed, more}`: deletes up to 100 of the student's traces; repeat while `more` |
| `GET /api/admin/traces` | `?slug&day&limit&before` | Recent traces (summaries), newest first |
| `GET\|DELETE /api/admin/traces/{slug}/{trace_id}` | | One trace with its steps; delete removes it |
| `GET /api/admin/traces/status` | | Days until the oldest trace expires, and whether a reminder is due |
| `GET /api/admin/traces/export` | `?from&to&slug&shelf&cursor` | One page (at most 150 traces) of an archive, with `next` |
| `GET /api/admin/traces/summary` | `?days` | The daily numbers (answers, refusals, errors, tokens, cost) |
| `GET /api/admin/worker` | | The compute worker: state, settings, last run, month estimate; `{"available": false}` when not installed |
| `POST /api/admin/worker/start` | `{mode: "run"\|"keep"}` | Starts the machine; `409` when it is on, stopping or the monthly cap is reached |
| `POST /api/admin/worker/stop` | | Stops it |
| `POST /api/admin/worker/settings` | `{daily_enabled?, hour_utc?, max_minutes?, monthly_cap_minutes?}` | Saves the schedule, time limit and cap |

### 7.2 Student routes

| Route | Answer |
|---|---|
| `GET /api/student/knowledge`, `POST /api/student/knowledge/collections`, `GET\|POST\|DELETE /api/student/knowledge/{shelf}/documents[/{id}[/start]]` | The folder sync for the student's own shelves (see the knowledge API above) |
| `GET /api/student/traces` (`?limit&before`) and `GET /api/student/traces/{trace_id}` | The student's **own** app's traces, only as the teacher allows: `403` when the setting is off; "numbers only" strips stored text; another app's id is `404` |

Project sync (see [PROJECT_SYNC.md](PROJECT_SYNC.md)):

| Route | Answer |
|---|---|
| `GET /api/student/projects` | The student's projects: `personal` and the teams they belong to (`id`, `kind`, `title`, `members`, `rev`, `files`, `bytes`, `frozen`) |
| `GET /api/student/projects/{id}` | The manifest: `files` as path to `{sha256, size, by, ts}`; `404` for a project the student is not in |
| `POST /api/student/projects/{id}/download` | `{paths}` (up to 100) to short-lived download links with the expected `sha256` |
| `POST /api/student/projects/{id}/prepare` | `{changes: [{path, op: "put"\|"delete", sha256, size, base}]}` to S3 upload forms for the files S3 lacks (size and SHA-256 enforced by S3); `409 conflict` with `conflicts` (path, who changed it) when a path changed since `base`; `413` over a limit; `403` frozen |
| `POST /api/student/projects/{id}/commit` | The same body: applies it only if nobody committed meanwhile; `{rev}`; `409 conflict`, or `409` when an upload is missing or the project is busy |

Teacher: `GET|POST /api/admin/projects` (list; make a team project `{id, title, members}`), `GET|POST|DELETE /api/admin/projects/{p|t}/{name}` (files and history; change `title`, `members`, `frozen`; delete), `POST .../file` `{path}` (download link), `POST .../restore` `{path, rev}` (puts a file back as a new revision), `POST .../compact` (deletes versions no longer shown).

### 7.3 Calls made by a student's function

| Route | Notes |
|---|---|
| `POST /v1/chat/completions`, `GET /v1/models` on the AI proxy (`OPENAI_BASE_URL`, bearer `ga_<slug>.<secret>`) | The OpenAI-shaped chat call used when the teacher chose Gemini; the model is always the one the teacher set; no streaming; the answer carries an `x-trace-id` header when traces are on |
| `POST /v1/search` on the knowledge API | Also returns `x-trace-id` when traces are on; send your own `x-trace-id` (`tr_` and 16 hex digits) to join steps into one trace |
| `POST /v1/trace` on the knowledge API | `{trace_id, spans: [...]}` (at most 30 steps): the helpers report their own steps once at the end of an answer; never an error for the app |

### 7.4 Studio and agent routes added in 2.15.0

Every route needs the admin's signed-in session. Values are never returned, only whether they are set.

- `GET` / `PUT /admin/agents/{name}/connection`: which of the three Chatwoot values are set (never the values); `PUT` keeps a value in the secret `chatwoot/<name>`, and an empty field keeps what is there.
- `POST /admin/agents/{name}/media/link` `{key, name}`: two short-lived addresses of a file (inline and attachment); valid `chatwoot.mediaViewSeconds`.
- `POST /admin/agents/{name}/media/describe`: a description of a photo drafted for the owner to check; the owner reviews it before it is used.
- `POST /admin/brand/logo`: one logo idea for the business, drawn as SVG by the business's model (`{brief: {name, purpose?, mood?, colors?, symbol?}, variant: 1|2|3, revise?: {svg, note}, provider?, model?}` → `{svg, variant, spent_micro}`); Studio's Logo card. See `docs/CHATWOOT_ADAPTER.md`.
- `POST /admin/agents/{name}/sheet/code`, `/sheet/confirm`, `/sheet/test`: link a Google Sheet to a business (see RUNBOOK, "Linking a Google Sheet to a business").
- `GET /admin/projects`, `POST /admin/projects`, `GET /admin/projects/{id}`: a Studio project (a business with members). Owners and operators see the people and the revision.
- `PUT /admin/projects/{id}/members` `{members, expected_rev, name?}`: owner or operator; 20 changes an hour, 50 people. `expected_rev` is the revision you read; if the project changed since, the call returns 409 `changed` and you reload.
- `PUT /admin/projects/{id}/cap` `{cap_usd}`: operator only; the most the business may spend on answers in a month.
- `POST /admin/notify/request` `{business}`: any signed-in person e-mails the operators that a request waits; at most 20 a day.

## 8. Student identity: sign in with Google (2.11.0; docs/archive/plans/STUDENT_IDENTITY_PLAN.md, phase 1)

Off by default (`token-only`): every route below answers "not turned on" and the token sign-in works exactly as before.

Teacher session:

| Route | Body | Does |
|---|---|---|
| `GET /api/admin/identity` | | The rules (`mode`, `emails`, `domains`, `portal_url`), the modes and the list limits |
| `POST /api/admin/identity` | `{mode?, emails?, domains?, portal_url?}` | Change the rules. `mode` is `token-only`, `invite`, `domain` or `request`. Turning Google sign-in on needs `portal_url` (https, your portal address) and first makes the portal's sign-in client; a failure leaves the old rules. Only the fields sent change. |
| `GET /api/admin/identity/users` | | Signed-in students: `sub`, `email`, `name`, `status`, `first_seen`, `last_seen` |
| `POST /api/admin/identity/users/{sub}/disable` and `/enable` | | Turn one account off or on. A disabled account's open session stops at once. |

Student ("user") session, which is its own kind: it opens only these routes, never a token's routes and never the teacher's.

| Route | Body | Does |
|---|---|---|
| `GET /api/student/google/config` | | `{enabled:false}`, or what the page needs to start (`host`, `client_id`, `redirect_uri`, `scopes`, `mode`). No secret. |
| `POST /api/student/google/login` | `{code, verifier}` | Trade the one-time code (PKCE) for Google's ID token, check it (signature, issuer, the portal's own client, expiry, verified e-mail), apply the rules. Returns `{session, expires_at, user, level}`. `level` is `member` or `requester`. Limited per network address per minute. |
| `GET /api/student/google/me` | | `{user, level, tokens}`: the account and the tokens linked to it |
| `POST /api/student/google/link` | `{token}` | A `member` joins an existing token to the account. Once linked, another account cannot take it (409). A revoked or unknown token answers 401. |

The rules are checked again on every request, so removing an address from the list, disabling the account or turning Google sign-in off stops open sessions at once.

### Student home, requests and paired computers (phases 2 to 4)

Teacher session:

| Route | Body | Does |
|---|---|---|
| `GET /api/admin/access-requests` | | Every request with the student's e-mail and name, waiting ones first; `open` is the number waiting |
| `POST /api/admin/access-requests/{id}/decide` | `{action: accept, modify or reject, granted?, note?}` | `accept` grants as asked; `modify` needs `granted: {days, slug, features}` and grants that instead; `reject` grants nothing. Decided once (409 after). A grant that fails (for example the AI connector is not set up) puts the request back to waiting with the reason and keeps the site it made. |
| `POST /api/admin/identity/users/{sub}/erase` | `{confirm: <sub>}` | Remove the account, its requests and its paired computers; its sites are unlinked (personal ones switched off) |
| `POST /api/admin/projects` and `/{ref}` | `{catalogue: true}` | List a team project for students who sign in with Google |

Google ("user") session:

| Route | Body | Does |
|---|---|---|
| `POST /api/student/google/sites/{id}/token` | | The caller's own token for a project they are on: `{token: "mdp_...", site}`. Made on first use; the same one each time. `member` only (403); a project they are not on answers 404; a revoked one 409. 409 "Press New token" if the platform's signing secret changed since it was made. |
| `POST /api/student/google/sites/{id}/token/new` | | Replace it. The old token and its open sessions stop at once. |
| `POST /api/student/google/sites/{id}/open` | | `{session, expires_at, token}`: a student session for that project (the upload page needs nothing pasted) |
| `GET /api/student/google/home` | | `{user, level, sites, projects, requests, limits}`; `projects[].state` is `member`, `pending` or `none` (a member only) |
| `POST /api/student/google/requests` | `{kind: new_site, days, slug?, note?, features?}` or `{kind: join_project, project, site?}` | Ask. Only known features and keys, plain values; limits per student and for the class. |
| `POST /api/student/google/requests/{id}/withdraw` | | Withdraw a waiting request (the owner only) |
| `POST /api/student/google/pair` | `{code, site?}` | Approve the pairing code a computer shows (member only) |
| `GET /api/student/google/pair/{code}` | | Which computer the code is from |
| `GET /api/student/google/devices` | | The paired computers |
| `POST /api/student/google/devices/{id}/revoke` | | Sign one computer out (its open session stops at once) |
| `POST /api/student/google/sign-out-everywhere` | | Sign all out |

No session (a computer asking for a code):

| Route | Body | Does |
|---|---|---|
| `POST /api/student/pair/start` | `{hash, device?}` | `hash` is the SHA-256 of a token the computer made. Returns `{code, expires_at, minutes}`. Limited per network address per minute. |
| `POST /api/student/pair/poll` | `{code, hash}` | `pending`, `approved`, `denied`, `expired` or `unknown` (the same answer for a wrong code and a wrong hash) |

A personal token (paired computer or card) is used like any other: `POST /api/student/login {token: "mdp_..."}`. The session names that token, so ending it stops the session at once. A card token has no expiry of its own; a paired computer's ends after `identity.personalTokenDays`.

### People on a project (teacher session)

| Route | Body | Does |
|---|---|---|
| `GET /api/admin/tokens/{id}/people` | | `{members: [{sub, email, name, status, owner, since}], invites: [address], limit, signin}` (`signin` is the Google sign-in mode; `token-only` means nobody added can sign in yet) |
| `POST /api/admin/tokens/{id}/people` | `{emails: [..]}` (or one text with spaces or commas) | Put people on the project. `result` says per address: `added` (had signed in: member now, and let in), `invited` (becomes a member at the first sign-in with a verified address), `already`, `refused` (`{email, reason}`: turned off, or the project is full). Returns the list too. |
| `POST /api/admin/tokens/{id}/people/remove` | `{sub}` or `{email}` | Take a person or a waiting invitation off. Their paired computers are deleted and their open sessions stop at the next request. Their other projects are not touched. |

A member sees the project in `GET /api/student/google/home` (`sites[].people` counts the people on it) and pairs their own computers (up to 5 per person and project).

## 9. Playground: a ready GitHub repo for a project (docs/PLAYGROUND.md)

Every token view (`GET /api/admin/tokens`, `GET /api/student/me`, the student's home) carries `playground: {available, enabled, state (off | creating | ready | failed | archived | released), repo, url, error, step, people: {login: "invited" | "in"}, updated_at, google_people}` (`google_people`: how many people on the project signed in with Google; 0 means the Playground cannot be used from it), plus `editors: {claude, codespaces, githubdev}` and `invitation_url` when `state` is `ready`. `available` only says the template parameter is set; `GET /api/admin/playground` and `GET /api/student/google/github` say whether the App is really stored. Never a token.

| Route | Body | Answer |
|---|---|---|
| `GET /api/student/google/github` (Google session) | | `{available, login, org}`: the student's connected GitHub account (`login` null when none) |
| `POST /api/student/google/github/start` | | `{url}`: GitHub's sign-in page for the platform's App; the `state` in it is good for one use within 10 minutes |
| `POST /api/student/google/github/finish` | `{code, state}` (from `github.html`) | `{login}`. 400 for a wrong, used or late `state`; 409 when that GitHub account is already another student's |
| `POST /api/student/google/github/disconnect` | | `{login: null}`; the account is also taken off the repos of the student's projects |
| `GET /api/student/google/sites/{id}/playground` | | `{playground, github}`; while the student is `invited`, checks once whether they accepted |
| `POST /api/student/google/sites/{id}/playground` | | Make the repo, or resume a failed attempt, and invite every member who connected GitHub. `{playground, github}`; a failed step is `state: "failed"` with `error` (200). 403 when the Playground is off, 409 without a connected GitHub account, for an inactive project or while another press is working |
| `POST /api/student/github-deploy` (no session) | `{id_token}`: the workflow's GitHub Actions OIDC token, audience = the portal address | `{token: "mdg_…", expires_at, site}`. The token signs in at `POST /api/student/login` like any token and lasts `playground.deployTokenMinutes`. 401 for a bad signature, audience or time; 403 for an unbound repo, another owner, a branch other than `main`, or the Playground off; 503 when it is not set up |
| `GET /api/admin/playground` | | `{available, configured, org, portal_url, callback_url, projects: [{id, slug, ...playground}]}` |
| `POST /api/admin/tokens/{id}/playground` | `{enabled: true|false}` | The switch. `{token}` |
| `POST /api/admin/tokens/{id}/playground/archive` / `unarchive` | | Read-only on GitHub and unbound / back to normal. `{token}` |
| `POST /api/admin/tokens/{id}/playground/release` | | Hand over: unbound, `state: "released"`. `{token, transfer_url}` (the repo's settings page, where the teacher transfers it) |
| `POST /api/admin/tokens/{id}/playground/delete` | `{confirm: "<slug>"}` | Deletes the repo on GitHub. `{token}`; 400 when the name does not match |

A new access request may ask for `features: {playground: {enabled: true}}`; accepting it switches the Playground on. Revoking a project, or the sweeper taking it offline, archives a ready repo (best effort: the revoke happens even if GitHub cannot be reached).

## 10. Lead analytics (docs/LEADS.md)

Every token view carries `leads: {available, enabled, business, heading, intro, interests, trigger (scroll | time | exit | button), delay, button (right | left | off), lift, unmask, numbers (the site's own phone numbers), followup (true | false | null: the usual choice), origins (outside sites), script (the line an outside site adds)}`. `available` says the platform has the leads table (`LeadsEnabled`). Never a lead.

| Route | Body | Answer |
|---|---|---|
| `POST /api/admin/tokens/{id}/leads` | any of `{enabled, business, heading, intro, interests (list or comma text, at most 8), trigger, delay (leads.cardDelaySeconds range), button (right, left or off: where the floating Enquire button sits), lift (pixels, leads.buttonLiftPx range), unmask, sync (new leads of this site also go to the workflow engine as `lead_sync` jobs; needs the engine installed), numbers (list or comma text, at most 5), followup, origins (at most 5 exact https addresses; the owner only, else 403)}` | `{token, pages}`; `pages` is how many live HTML pages got or lost the script line (only when `enabled` changes). 409 when the platform has no leads table |
| `GET /api/admin/leads?slug=&status=&q=` | | `{available, leads: [...], total, cut, sites: [{slug, enabled, total, new, week, won, last_at}], sources, statuses, class, retention_days}`, newest first, at most `leads.listMax`. `no-store` |
| `POST /api/admin/leads/{lead id}` | any of `{status, tags, notes}` | `{lead}`; a lead id is `<slug>~<created>~<8 hex>` |
| `DELETE /api/admin/leads/{lead id}` | | `{deleted: 1}` |
| `GET /api/admin/leads/coverage` | | `{available, sites: [{slug, id, name, tag, enabled, links: {call, whatsapp, email} or null, links_at, taps: {...}, leads, last_lead, chat_at, warn}], days}`: counts and dates only. The leads lists of the owner, the user and the client also carry `taps: {days, total, kinds, pages, campaigns}` |
| `GET /api/admin/leads/summary?slug=&days=` | | Only with `LeadsSummaryEnabled=true`, else `{enabled: false}`. `{enabled, available, total, statuses, sources, days: [{day, count}], contact: {measured, median_hours}}`: exact counts over all leads, `days` 1 to `leads.summaryMaxDays` (default 30, UTC days). For the new portal app |
| `GET /api/admin/leads/chat` | | Only with `LeadsSummaryEnabled=true`, else `{enabled: false}`. `{enabled, available, agents: [{agent, sites, total, new, warm, hot, last_at}]}`: site chat contacts counted per Studio agent, no contact details |
| `GET /api/admin/leads/clients` | | Lead clients (businesses that see their own leads): `{clients: [{id, name, sites, members: [{email, role}], created_at, updated_at}], app_url}`. 409 without lead analytics |
| `POST /api/admin/leads/clients` | `{id, name, sites, members: [{email, role: owner|staff}]}` | Make or replace a client (201). Sites must exist; at most 20 sites and 20 members. Platform owner only. Exactly one member is `owner`; a site already on another business is refused (409) |
| `GET`, `POST`, `DELETE /api/admin/leads/clients/<id>` | the same fields, any of them | Read, change or delete one client. Deleting removes access, never leads. An admin may `GET`, and `POST` `sites` only; other changes and `DELETE` are the platform owner's |
| `GET /api/client/login/config` | | The client app's sign-in settings: `{enabled, host, client_id, redirect_uri, scopes}` (public; PKCE, no secret), or `{enabled: false}` |
| `POST /api/client/login` | `{code, verifier}` (Google's one-time code) | `{session, expires_at, email, clients: [{id, name, role}]}`: a **client** session (12 hours) for an address named on a client; 403 for any other address. No portal user is made |
| `GET /api/client/leads?client=&site=&status=&level=&via=&interest=&q=&view=today&offset=` | (client session) | The person's business: `{client: {id, name, sites, role, site_info}, clients, leads, total, offset, cut, statuses, counts, channels, levels, todo: {hot, reply, overdue}, overview: {total, week, week_before, created: [times, last 31 days]}, today, retention_days}`; 100 leads a page, newest activity first; a lead's tags are never sent (they are the platform team's own); `view=today` is who to call now |
| `POST /api/client/leads?client=` | `{site, phone or email, name?, interest?, note?, level?, how?}` (client session) | Owner or staff: add a call, e-mail or visit by hand; `{id, outcome: "new" or "merged"}` (201 when new) |
| `POST /api/client/leads/<lead id>?client=` | `{status?, notes?, level?, needs_reply?}` (client session) | Owner or staff: change one of the business's leads; 404 for any other lead |
| `GET /api/client/leads/export?client=` (and the list's filters) | | Owner only: `{csv, rows}` (created, site, name, phone, email, interest, status, channel, source, notes, level, last_message) |
| `GET /api/client/insights?client=&site=&days=7\|30\|180` | (client session) | Owner or staff: `{days, periods, leads, hot, won, waiting, by_source, by_interest, by_site, unanswered: {people, messages, interests}}`; counts only |
| `GET /api/client/members?client=` | (client session) | Business owner only: `{members: [{email, role}], max}` |
| `POST /api/client/members?client=`, `POST /api/client/members/remove?client=` | `{email}` | Business owner only: add a person as `staff`, or remove a staff member. The owner is changed by the platform owner only. Returns the new list |
| `GET /api/admin/leads/export?slug=&status=&q=&offset=` | | `{csv, rows, total, next}`: one page of up to `leads.listMax` leads; ask again with `offset` = `next` until it is `null` (the heading is only on the first page). Formula-like cells are prefixed with `'` |
| `POST /api/admin/leads/forget` | `{phone}` or `{email}` | `{deleted}`: every lead of that person on every site |
| `GET /api/admin/exports` | | `{exports: [{name, title, about, personal, columns, last: {at, rows}}], limits}`: the files the teacher can download ([EXPORTS.md](EXPORTS.md)) |
| `GET /api/admin/exports/{sites-status\|leads-short\|leads-sites}?offset=&limit=&live=0&slug=&status=&q=` | | One page: `{name, csv, rows, total, next}`. `csv` carries the header only on the first page; `next` is the next offset or `null`. `sites-status` checks each site live unless `live=0`. `409` when lead analytics is not installed, `429` over `exports.perHour`. `no-store` |
| `GET` / `POST /api/admin/leads/settings` | `{institute, privacy_url, marketing}` | `{available, class}`; `marketing` needs `institute` |
| `GET /api/student/leads` | | `{enabled, unmasked, total, statuses, sources, last14, leads}`; contacts masked unless the teacher set `unmask` |

The public API (`LeadsApiUrl` output; no session, throttle 20 a second):

| Route | Answer |
|---|---|
| `GET /v1/lead.js` | The card script, cached an hour |
| `GET /v1/config?site=<slug>` | `{enabled: false}`, or the card's texts, `button` and `lift` (where the floating Enquire button sits), `consent`, `adult`, `marketing`, `privacy_url` and `version`. CORS only for the site's own address or its custom domain |
| `POST /v1/lead` | Body (sent as text/plain JSON): `site, version, name, phone, email, interest, note, adult, marketing, website (hidden), ms, page, ref, utm_*, fbclid, gclid, vid, lang`. 201 new, 200 merged or silently dropped (hidden field filled, sent too fast), 400 a field, 403 another origin, 404 off, 409 an older notice, 413 too large, 429 a rate limit |
| `POST /v1/tap` | Body (text/plain JSON): `site, kind (call, whatsapp or email), page, ref, utm_*, fbclid, gclid, vid, code?`. Always 204, counted or not |
| `GET /v1/meta` | Meta's webhook setup check, only with `LeadsMetaEnabled=true` (else 404): `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`. 200 with the challenge as plain text, 403 a wrong token, 503 the secret cannot be read |
| `GET` or `POST /v1/call/<key>` | One phone call, told by the phone provider, only with `LeadsCallsEnabled=true` ([LEADS.md](LEADS.md), "Real caller numbers"). The fields come in the address, a form body or JSON. 200 `{ok: true}` whether or not a lead was kept (the log has the outcome), 404 a wrong key or the switch off, 413 too large, 503 the secret cannot be read |
| `POST /v1/meta` | A Meta lead ad notice (`object: page`, `leadgen` changes), signed with the app secret in `X-Hub-Signature-256`. Each lead is read from the Graph API with its Page's token and kept on the Page's site (channel `meta_ad`). 200 handled (also for unknown Pages and repeats), 403 a bad signature, 503 Meta could not be read (Meta sends it again) |

## 11. Changing the API while old copies of an app are open (docs/future/UPDATE_STRATEGY_PLAN.md, U2)

Installed apps and open tabs run the code they loaded, sometimes for days, so the platform's routes and the kit's backend follow *expand, then contract*:

- **Only add** fields, routes and optional parameters; never make an optional field required.
- **Remove or rename** in two deploys at least **7 days** apart: first the new name beside the old one, later the removal. Stored data follows the same order (read both shapes, move the data, drop the old shape).
- Pages and the portal publish `version.json` (`{version, minVersion}`, served `no-store`); an open copy on an older version shows a refresh bar. `minVersion` (set by `FORCE_REFRESH=1` on a site build, `PORTAL_FORCE_REFRESH=1` on a portal publish) turns the bar into a "This app was updated" screen, for a security fix or a breaking change only.
