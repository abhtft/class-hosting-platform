# Architecture (Chatwoot agent platform part)

> **Portal pages (Dec 2026):** the classic pages are retired. Where a line below names a classic script (`web/teacher.js`, `web/student.js`, `web/google.js`, `web/limits.js` and the like), the same screen now lives in the new portal under `portal/src/` (see docs/PORTAL_APP.md); the server side is unchanged.

This file explains what lives where and how the pieces fit, for a person taking over. The whole class platform is described in `docs/TEACHER_ARCHITECTURE.md`; the adapter in detail in `docs/CHATWOOT_ADAPTER.md`; every limit in `docs/SETTINGS.md`.

## The flow of a customer message

```
Chatwoot --webhook--> ChatwootApi --> ChatwootReceiverFunction (chatwoot_api.handler)
     verify signature, ignore bot/agent/private messages, one conditional write per message (dedupe), answer 200 at once
                                 |  async invoke
                                 v
                      ChatwootWorkerFunction (chatwoot_api.worker)
     claim the message -> hand-over rules -> search the books -> score the extras -> one model call -> post the reply
     (an agent with a live library tool: claim -> hand-over rules -> agent loop, the model chooses search_books / tools -> post the reply)
     -> post each chosen media item -> record the outcome (numbers and codes only, never the customer's words)
```

Studio and the teacher's command talk to `ChatwootAdminFunction` (`/admin/...`, one service key per business) and to `tools/chatwoot_ctl.py` (direct table access with the teacher's AWS credentials).

## Where things live

| Thing | Where |
|---|---|
| Businesses (tenants), agents, immutable versions, the live pointer | DynamoDB `ChatwootTable`: `tenant#`, `agent#`, `agent#<name>#v<n>` (`chatwoot_registry.py`, `chatwoot_store.py`) |
| A version's behaviour | its `config`: instructions, language, shelves, fallback, hand-over reasons, provider and model, **extras**, **media** (`chatwoot_runtime.clean_config`) |
| Books (the facts) | S3 `knowledge/tenant/<business>/<shelf>/` with an own index (`knowledge_store.py`, `knowledge_core.py`); searched by `chatwoot_runtime.search_shelves` |
| Extras (the client's corrections) | inside the version's config as dated records; scored by meaning at answer time (`chatwoot_runtime.relevant_extras`, `score_extras`) |
| Media files | S3 `chatwoot-media/<business>/<agent>/`; counted in the ledger `media#<business>`; cleaned by `ChatwootJanitorFunction` (`chatwoot_media.py`, `chatwoot_janitor.py`) |
| Conversation memory | its own table, a few turns, short life (`chatwoot_memory.py`) |
| Studio projects (a tenant with members, one gateway key, spending cap, audit) | the business's tenant record in `ChatwootTable`; membership and role checked on every call (`chatwoot_projects.py`, routes in `docs/API_REFERENCE.md` section 7.4); a member's request goes out through the alert topic (`POST /admin/notify/request`, 20 a day) |
| Photo descriptions drafted for the owner | `chatwoot_media_describe.py`, behind `POST /admin/agents/{name}/media/describe`; the owner checks the text before it is used |
| Quick topics (a desk's numbered questions) | version config; answers of books topics cached for `chatwoot.topicCacheHours` (`chatwoot_topics.py`) |
| Embedding migration of a collection | a pending vector file beside the live one; one write switches settings and index together (`knowledge_store.py`, see RUNBOOK) |
| Class schedule from a Google Sheet | read by the worker with a keyless proof (`google_sheets_auth.py`) and the `class_schedule` tool (`sheets_tool.py`, called from `chatwoot_runtime.py`); the sheet id comes only from the business's connection record |
| Teach sessions (the client teaches the agent) | `teach#...` items (`chatwoot_teach.py`, `chatwoot_interview.py`) |
| Test suites and runs | `suite#`, `suitestate#`, `suiterun#` (`chatwoot_suite.py`, worker `kind: suite`) |
| Models | `gemini.py` (several Google keys in turns, OpenRouter last), `bedrock.py` (Claude through Converse); the worker asks the version's provider first and the other as the spare |
| Every number that can be tuned | `config/settings.json` (generated docs in `docs/SETTINGS.md`) |
| Infrastructure | `template.yaml` (SAM); the adapter is created only when `ChatwootEnabled` is true |

## The answer, step by step (`chatwoot_runtime.respond`)

1. A message that asks for a person, complains, or is a photo or file without words is handed to a person (`chatwoot_handover.py`), no model call.
2. The books are searched; `confident` means the best passage is close in meaning or contains most of the question's words.
3. The version's extras are scored against the question (one cached embedding call). Relevant extras (close enough, best few) are put ahead of the books, **newest first**, and the model is told they win over the books and the later one wins over an earlier one.
4. `confident` is true when the books are sure **or** an extra is relevant. Otherwise the answer is the fallback text (the second fallback in a row hands over).
5. One model call; the reply is cleaned and cut; a trailing `MEDIA: id` line chooses media from the version's list; the worker posts the text, then each media item. The agent route (tools, or books not sure in mode `auto`) offers and sends media the same way.

## Boundaries that must stay

- Only the worker reads the bot token and the Google/Bedrock access; the receiver and the admin function cannot.
- The admin function may only write registry, suite, teach and media-ledger items and sign upload forms for `chatwoot-media/`; the janitor may only delete there.
- A customer's words are never stored or logged outside the short conversation memory.

- **A client trying their bot** (client app, `POST /api/client/chat`): the portal function takes the address from the client session and invokes the chat worker (kind `preview`), which answers from the live version as a dry run. See [CLIENT_CHAT.md](CLIENT_CHAT.md).

## Student platform: how a person signs in to a project
- `lambda/identity.py` decides who may sign in with Google; `lambda/access.py` holds who is on a project (a project is a site) and every personal token.
- Tokens table: `tok#` a site and the teacher's own token; `cred#` one personal token (hash only), either a paired computer or `kind: card`; `card#` which `cred#` is a person's card token for a site, with the nonce it is derived from.
- A sign-in with `mdp_...` makes a student session `<site id>.<cred id>`; every request checks the `cred#` item, the account and the membership.
- Web: `web/google.js` draws the home after Google sign-in (one card per project: Open, the token, New token; requests closed at the bottom). **Open** stores a student session and reloads into the token page (`web/student.js`), where **My projects** or a refused session returns to the home. The teacher's side is `web/people.js` inside `web/teacher.js`.

## Student settings table and requests (My settings)
- `lambda/student_limits.py` builds the read-only table (`rows`) from the same token-item fields the feature modules read (`backends`, `jobs`, `ai`, `storage`, `knowledge`, `traces`, `domains`), so the table cannot disagree with them. Ranges come from the registry (`platform_settings`), never from a number in this file.
- A student's request is kept on the token item as `limit_requests`. Approval calls the feature's own save function (`_setter`), not a copy of it.
- Web: `web/limits.js` draws the **My settings** card and the table (`renderLimits`, `shown`). `web/student.js` mounts it; `web/teacher.js` lists the waiting requests in the **Requests** tab and approves or declines them.
- Privacy: rows hold numbers, switches, dates and the student's own requests only. Keys, file names and stored content never enter the rows.

## Requests for more of the platform (phase R1)
- `lambda/resource_requests.py`: the catalogue (`CATALOGUE`: each capability's switch and the numbers that may be asked, mapped to `student_limits` setting keys), validation, the state machine and the teacher's answers. One item per request, `rr#<token id>#<request id>` in the tokens table; every change of state is `replace_if` on `rev`. Approval calls `student_limits._setter`, so it is the same save path as the teacher's buttons. The alert e-mail is capped by a counter item `rrnotify#<10-minute bucket>`.
- Kit: `node portal-deploy.mjs requests` (list, `submit <file>`, `withdraw <id>`); the student MCP tools `check_capabilities`, `draft_resource_request` (writes `infra/requests/*.json`, sends nothing), `submit_resource_request` (needs `confirm=true`), `request_status`; the rules section "Asking the teacher for more".
- Web: `web/resource_requests.js` draws one row per waiting request in the Requests tab (`web/teacher.js` loads `GET /api/admin/resource-requests`).
- R3, after approval: `lambda/extras.py`. `portal.sweep` calls `extras.daily` once a day: measure each app's extras (`measure`: CloudWatch `GetMetricData` for the queue, table and bucket; the schedule from its timetable), store `extras.spend` on the token item, warn the teacher at 80% (SNS, once a month), and set each grant's `paused` (`cap`, `class_cap`, `expired`; a `teacher` pause is never lifted automatically). A change runs `provisioner.sync` (an `UpdateStack` with `capabilities.render(paused=...)`: the resource stays, the use goes) without a new plan, because it only reduces access or restores what was approved. A revoked project, or one 30 days past expiry, gets `remove_all`: functions back to the sandbox role first, then `DeleteStack`. History: one item `ra#<time>#<id>` per event (TTL 400 days); class cap: item `extras#class`. A request planned before a pause is re-planned when approved (`provisioner.is_stale`).
- R4: `capabilities.render` also makes `table` (DynamoDB on demand, key pk + sk) and `bucket` (private S3, TLS-only policy, lifecycle) with `DeletionPolicy: Retain` (data leaves the stack, never the account; the provision role cannot delete a table or a bucket), and `email` (no resource: a `ses:SendEmail` statement with `ses:FromAddress` = the class sender, item `extras#class`, set only after SES says it is verified). `proposal` items are free text and never planned. `POST /api/admin/tokens/{id}/resource-requests` lets the teacher make a request for any project, approved the same way.
- R2, AWS extras: `lambda/capabilities.py` (the `schedule` and `queue` capabilities, `render()` the app stack's whole template, `role_for` / `env_for`), `lambda/provisioner.py` (change set, `read_plan` with the checks and the plan id, `execute` only with a matching id, `stack_state`, `apply` the role and variables to the functions). A request with AWS work carries `plan`; `resource_requests.advance` moves it on whenever a list is read (`awaiting_review` plan creating -> ready; `provisioning` -> `approved` or `failed`). The grant is on the token item (`grants`, `app_stack`); `backends.publish` and `jobs.sync_function` use `capabilities.role_for` and `env_for`. Template: `StudentExtendedBoundary`, `StudentProvisionRole`; the portal may only touch `<stack>-app-*` stacks.
- Plan and later phases: `docs/archive/plans/ADMIN_APPROVAL_PLAN.md`.

## Teacher's student view (the Student view button and tab)

- `lambda/portal.py`: `student_preview(item, teacher, now, site_url)` mints a student session for one project (`sign_session(..., extra={"p": "teacher"})`, 1 hour). The admin route is `POST /api/admin/tokens/{id}/student-session`. `student_token()` reads the marker through `verify_session_data()` and logs writes made in a preview. `log()` is the portal's structured-log line.
- `web/teacher.js`: `openStudentView(t)` opens `about:blank` inside the click (so popup blockers allow it), fetches the session, then sets the tab's location to `student.html?preview=1`. A window message `student-preview-ready` from that tab gets the session back by `postMessage`, to this origin only. `studentViewButton(t)` is used by the card and the drawer (the separate **Student view** tab was removed in 2.21.0: every card has the button).
- `web/student.js`: `previewMode` (from `?preview=1`) changes only what is shown: the banner, no regeneration, a confirmed publish, **End preview**, no Google part (`initGoogle` is not started). `waitForTeacherSession()` does the receiving side. The server still checks every call.
- Tests: `tests/test_portal.py` (the marker, the hour, revoked, a student cannot open or forge it, the write log) and `tests/test_student_view_pages.mjs` (the handoff and the no-session-in-URL rules, from the source text).

## Documentation and feedback (portals and student apps)

- **Portals:** `web/help.html` (+ `web/help.js`) explains every student and teacher screen and links back to both portals. `feedbackButton({ page })` in `web/common.js` opens a text-only `ask()` dialog and posts `{ page, message }` to `POST /api/student/feedback` (when signed in with a project token) or `POST /api/feedback` (from Help, Teacher, or Google home).
- **Portal backend (`lambda/feedback.py`):** stores student token feedback on the token item (`feedback`, newest 50) and non-token portal feedback under `fb#` in `TokensTable` (no new AWS resource). `GET /api/admin/feedback` returns portal feedback plus read-only counts and newest messages from each storage-enabled app's `feedback` collection (`storage.read_feedback_collection`, skipping `class_quality` thumbs records); `POST /api/admin/feedback/{id}/done` marks portal items done. Logs never contain message text.
- **Student apps (`starter/template/`):** `frontend/src/HelpPage.tsx` (with `contactEmail`), `frontend/src/FeedbackButton.tsx`, and `backend/feedback.py` / `variants/node-backend/feedback.mjs` (`POST /app-feedback` -> `class_storage` collection `feedback`, falling back to `mailto:` when storage is off). `tools/check.mjs` requires all three (error) whenever `platform.json` has `"helpAndFeedback": true`; older projects upgrade via `npm run addons -- add docs-and-feedback`.

## Claude connector (off by default)

`lambda/connector.py` lets a student add the portal to Claude as a custom connector. `app.handler` routes `/mcp`, `/oauth/*` and `/.well-known/oauth-*` to it; the portal CloudFront function passes the real host in `x-viewer-host`. It reuses `portal.token_owner` (the token typed on the sign-in page) and `portal.site_for_subject` (checked on every call). Grants are items `oac#`, `ort#` and `used#` in the tokens table, removed by TTL. Its tools (`lambda/connector_site.py`) keep a chat-built site (and optional `backend/app.py` + `backend/schemas/*.json` when Backend is switched on) in the student's personal project (project sync), publish frontend pages via preview (`app.connector_preview`) or live (`app.connector_live`) when previews are off, bundle `class_*.py` helpers for Python backends (`backends.publish` / `preview_backend.publish`), and expose masked logs via `backend_logs` (`backends.logs`); the item `conn#<slug>` records what the last two chat publishes showed, for undo. Details: `docs/CLAUDE_CONNECTOR.md`.

## Google Sheets: linking a sheet and reading it

- Order of an answer with the tool on (`chatwoot_runtime.respond`): hand-over rules, books, and when the books cannot answer, the agent loop (`chatwoot_agent.answer`) with `class_schedule`; a failed read hands the customer to a person (`tool_failed`).
- `lambda/google_sheets_auth.py`: keyless access (the worker's role to Google through workload identity federation). `lambda/sheets_tool.py`: the read-only `class_schedule` tool.
- `lambda/drive_media.py`: fetches one photo from a Drive folder the business shared, after the catalog and folder checks (see `docs/notes/DRIVE-MEDIA-SPIKE.md`). `lambda/drive_catalog.py`: turns a `drive_media` tool's catalog rows into media items of the agent (`chatwoot_api.with_drive_photos`); the photo is fetched and attached when the reply is sent (`chatwoot_api.send_media`).
- `lambda/sheet_ownership.py`: a business may read a sheet only after it wrote a one-time code into cell A1 of its `Studio check` tab. The records are in `ChatwootTable`: `sheetpend#<business>` (code digest, expires) and `sheetown#<sheet digest>` (who owns it).
- `lambda/sheet_actions.py`: runs in the worker (kind `sheet`), because Google trusts only the worker's role. The admin API only checks the caller and passes the request: `POST /admin/agents/{name}/sheet/code|confirm|test`.
