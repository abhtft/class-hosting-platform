# Runbook (Chatwoot agent platform part)

How to run, check, deploy and debug. Commands are PowerShell or Git Bash on Windows; replace the names with the stack outputs.

## Run the tests (no AWS needed)

```powershell
node tests/run.mjs
```

One adapter test file alone: `python tests/test_chatwoot_runtime.py` (also `_api`, `_admin`, `_media`, `_teach`, `_suite`, `_handover`, `_core`, `_ctl`, `test_template_chatwoot.py`, `test_settings.py`).
After editing `config/settings.json` run `python tools/gen_settings.py` (it rewrites `lambda/platform_settings_data.py` and `docs/SETTINGS.md`).

## Which platform a command reaches
`setup.mjs` and `admin.mjs` take `--stack <name>` (or `STACK_NAME`). When this folder knows two or more platforms and none is named, a command that changes something, and `plan`, asks which one (or is refused where it cannot ask). Read the first line, `Stack: ..., AWS account: ....`, before answering any later question. Details: `docs/TEACHER_SETUP.md`, section 14.

## Before every deploy

1. Work from a clean committed tree: `git worktree add --detach <folder> HEAD` and package from there, never from a dirty working folder.
2. Checkov: `checkov -f template.yaml --config-file .checkov.yaml` (exceptions only in `.checkov.yaml`, each with a reason).
3. cfn-lint: `cfn-lint -i W1030 W2506 -t template.yaml`.
4. Create the change set without executing it, read it (anything Add, Remove or Replace is a decision), and execute only on the owner's yes. A change set keeps every live parameter as it is.

## After every deploy

Run the agent's test suite on the live version and read the failed cases:

```powershell
python tools/chatwoot_ctl.py --table <ChatwootTableName> --worker <ChatwootWorkerFunction> suite-run shop --tenant poc --wait
```

## Teacher commands (`tools/chatwoot_ctl.py`)

`create-tenant`, `rotate-key`, `disable-tenant`, `set-cap`, `set-limits <business> name=number` (media limits), `agent-set`, `publish`, `set-live`, `knowledge-sync`, `eval`, `suite-load`, `suite-show`, `suite-run`, `list`, `show-agent`.

## Debugging an answer

- **Test chat / dry run** (worker `kind: test`, no message is posted): shows the route, the book passages, the extras used (title "Update of <date>") and the media it would send.
- **Worker log lines** are JSON with names and codes only. A handover or failure reason is in the message item (`msg#<agent>#<id>`): `llm_error`, `retrieval_error`, `no_shelf`, `cap_reached`, `bad_config`, `stuck`.
- **The answer ignores a correction:** check the version's `extras` (date, text), the score in the dry run's explain list, and `chatwoot.extrasMinScore`.
- **The bot answers "hi" with a model answer or never hands over after two fallbacks:** an extra is being treated as relevant to everything; check its score and text in the explain list.
- **A media file did not arrive:** the message item's `media` list shows `attached`, `link`, `failed` or `unknown` (a timeout: not repeated). Check the file is in the ledger (`chatwoot_ctl.py set-limits <business>` shows use) and that its bytes match its type.
- **Bedrock refuses:** the account needs Bedrock model access for the Claude models; the other provider answers meanwhile.

## Recovering

- A bad version: `set-live` an earlier version number (versions never change). Retire a version only when it is not live and not the last one.
- A stuck message: the sweeper hands it to a person every 10 minutes.

## Expired sites: the daily clean-up

- Every night (03:00 UTC) the clean-up function moves each project past expiry and grace from `sites/<slug>/` (and `previews/<slug>/`) to `archive/`, takes the public name's copy offline and never deletes an archive. A failed run is safe to repeat.
- Bring a site back: **Extend** the project in the admin console; the files return from the archive.
- If a run stopped halfway and the project was extended before the next run, the files are split between `sites/<slug>/` and `archive/<slug>/`: publish the site again, or copy the archive back by hand.

## A person's project token (card tokens)
- Logs of the portal function, one JSON line per event with key `access`: `card_token_made`, `card_token_shown`, `card_token_replaced`, `project_opened`, `card_refused` (not a member), `card_token_unshowable` (the signing secret changed), `card_token_busy`. Each has `site_id` and `user_id` (the account id, not an address); no line holds a token.
- "My token stopped working": the person was removed, pressed New token or Sign out everywhere, was turned off, Google sign-in was turned off, or the project is revoked. They sign in with Google and copy the current one.
- What the person does: sign in with Google, on the project card press **Copy** (or **Open** to upload in the browser), then `npm run login` in the project folder and paste.
- "I added them and they see nothing": the teacher's **People** section warns when Google sign-in is off; otherwise compare the address letter by letter with the one they signed in with (the home shows it).
- `npm run login -- --google` asks for a code the page no longer takes (until the kit drops it in phase 4). Use the token.
- Check locally: `python tests/test_people.py` and `node tests/test_google_pages.mjs`.

## Bedrock Knowledge Base trial (track B, step B0)

Off by default. Not used to answer customers: it exists to compare the books on S3 Vectors with the current search.

1. In the Bedrock console (us-east-1) complete model access; `GetFoundationModelAvailability` for `amazon.titan-embed-text-v2:0` must say `AUTHORIZED`.
2. Checkov, cfn-lint, then a change set with `BedrockKbEnabled=true` (it adds the S3 Vectors bucket and index, a Knowledge Base, a data source and a role); execute only on the owner's yes. Note the outputs `BooksKnowledgeBaseId` and `BooksDataSourceId`.
3. Write a cases file like the one `chatwoot_ctl.py eval` reads (questions the books answer with an `expect` text, and questions they must refuse with `"refuse": true`; include Hinglish questions).
4. Run:

```powershell
python tools/kb_compare.py --tenant poc --folder knowledge/poc --collections <shelf> --cases cases.json --bucket <sites bucket> --secret-name <AiSecretName> --knowledge-base <BooksKnowledgeBaseId> --data-source <BooksDataSourceId>
```

5. Read the table: answerable and refused questions for both searches, best scores and times. Record the go or no-go in `docs/DECISIONS.md`. To remove the trial set `BedrockKbEnabled=false` (the data source deletes its vectors; confirm before deleting).

## Testing the Chatwoot traces end to end

Follow docs/learning/testing/CHATWOOT_TRACES_TESTING.md (preconditions, 40 numbered cases, the AWS read-only commands, a result log, clean-up and rollback). The owner-side routes are `GET /admin/agents/{name}/traces`, `.../traces/{id}` and `.../traces/summary`; remove a business's traces with `chatwoot_ctl.py --traces-table <name> delete-traces <tenant> --yes`.

## Traces of the Chatwoot answers (TR1)

Find a message's trace: read `msg#<agent>#<message_id>` in the Chatwoot table and use its `trace_id`; the trace is `t#cw:<tenant>#<trace_id>` in the traces table (`summary` plus steps). A missing `trace_id` on a replied message means the trace could not be written: look for the log line `trace_not_written` (the reply was still sent). Turn the customer's words off with `chatwoot.traceText` = 0 (only numbers stay); retention is `chatwoot.traceRetentionDays`. Student backend and traces must be on (`TracesEnabled`), otherwise bots write no traces.

## Alarms and backups of the agents

**Alarms** (e-mail to the alert address): `chatwoot-worker-errors` (a message was not answered or its reply not posted: read the worker's log for `failed`), `chatwoot-receiver-errors` (Chatwoot's webhook), `chatwoot-failed-answers` (3 or more customers handed to a person in 15 minutes because an answer could not be made: look at `reason` in the `ChatwootAgents` metric lines, usually the model provider or the books), `chatwoot-lead-write-errors` (intent aggregate or lead store write failed: read worker log `lead_write_failed`), `chatwoot-admin-errors`, `chatwoot-books-errors`, `site-chat-errors` (the chat on users' websites), `leads-errors` (the enquiry form's service: enquiries may be lost), `ai-proxy-errors`, `workflow-engine-errors`. Quiet periods are not failures.

**Logs.** The nightly clean-up gives every log of the platform's own functions an end date of 90 days (`alerts.platformLogDays`; 0 keeps them for ever). A log whose time was set by hand is left alone.

**Backups.** The adapter's table (agents, versions, tests, the books list) has point-in-time recovery: restore it to any second of the last 35 days into a new table. The sites bucket (the shelves, uploaded books while they are read) is versioned and old versions are kept 30 days: a removed book or shelf can be recovered from the previous versions. The conversation memory table has no recovery on purpose (customers' words). An owner can also keep a copy of one agent: Studio, Overview, "Export a copy (JSON)".

## Archived agents

Archive and restore are in Studio (Overview, "Manage this agent"; the Archived list in the sidebar). The purge logs `purged` per agent and `purge_skipped` with a reason (`in use`: a live orchestrator lists it, `not settled`: its business is missing); a skipped agent is tried again the next day. To keep one longer, restore it. To remove one at once, the teacher can delete its items by hand; there is no "delete now" button on purpose.

## Books in Studio

A book shown as **failed** carries a plain reason (`no text` for a scanned PDF, `spend limit`, `too many passages`); the log line `book_failed` has the code. A book stuck on "Reading" for more than ten minutes means the books function timed out: dismiss it and add the file again (a smaller file or split it). If a shelf the teacher's command made is missing from Studio, press "Check the shelves again" (it rebuilds the list from the bucket). `books_unavailable` in the admin log means the books function could not be reached (check `CHATWOOT_BOOKS_FUNCTION`).

After a change to how words are read for the keyword search (the Hindi fix of this release), a shelf made earlier keeps its old keyword index until it is rebuilt. Rebuilding reads what is already stored (no book is read again, no embedding is paid): invoke the books function with `{"kind": "rebuild_search", "tenant_id": "<tenant>"}` (add `"shelf": "<name>"` for one shelf); the answer lists the shelves done and any that failed. Only shelves with Hindi (Devanagari) text gain from it. To see the effect in Studio, Knowledge, "Ask the books": a Hindi question such as "फीस कितनी है?" now shows a keyword score for the passages that have the word.

**The date and time the agent is told.** Every answer prompt says today's date, the weekday and the time in the time zone of the setting `chatwoot.timezoneOffsetMinutes` (330 = India). If a customer's "today" or "now" is answered for the wrong day, check that setting first, then the passage that holds the timetable (a line such as "Monday to Saturday: 9 AM to 6 PM" is read correctly; a table flattened by the PDF reader may not be).

## Chatwoot connection from Studio (bot secret and access token)

An owner connects an agent in Studio, Overview, **Chatwoot connection**: no account or inbox numbers are required in Studio (Chatwoot itself chooses which account and inboxes the bot is connected to). The owner pastes the bot secret and the bot's access token (copied from Chatwoot, Settings, Bots). They go to the agent's secret `chatwoot/<agent>` in Secrets Manager; Studio never shows them again (`set` or `missing` only). An empty field keeps what is stored. The new values are used within `chatwoot.secretCacheSeconds` (5 minutes) because the receiver and the worker remember a secret for that long.

**When a customer's message gets no answer and Chatwoot writes "Conversation was marked open by system due to an error with the agent bot":** read the receiver's log (`/aws/lambda/<stack>-ChatwootReceiverFunction-...`). `{"chatwoot": "refused", "agent": "<name>", "reason": "no_secret"}` means the agent's secret does not exist or has no `bot_secret`: open Studio, the agent, Chatwoot connection, and fill the card. `bad_signature` means the bot secret in the card is not the one Chatwoot has for that bot (copy it again). A reply that is not posted is a worker error (`reply_failed`): the bot token is wrong. Log lines `connection_saved` (field names only) and `vault_failed` (error type only) are the admin function's side.

Studio refuses the card unless the person is signed in and is in `OWNER_EMAILS` (the same check as every Studio route). By hand, the older way still works: `aws secretsmanager create-secret --name chatwoot/<agent> --secret-string file://secret.json` with `{"bot_secret": ..., "api_token": ...}`, then delete the file.

## Orchestrator routing: tuning

Tune with the routing table in Studio (Checks, Routing): add the messages that went to the wrong place with where they should go, change keywords and example questions of the departments, run again. Too many menus: lower `chatwoot.orchestratorMeaningMin` a little or add example questions. Wrong department by meaning: raise `orchestratorMeaningMargin` or add examples to the right one. A greeting goes to the menu on purpose when nothing is sure. `routing_meaning_failed` and `routing_model_failed` in the logs mean a layer was skipped (the next layer or the menu answered).

## Orchestrator (one number, several departments)

A department's files (photo, PDF, video) are kept under the department's own name and sent when that department answers; a customer who gets the words but not the file: read the worker log for `media_not_sent` (`failed` = the file is missing, not what its name says, too large, or stored under another agent; `unknown` = the call timed out and it may have arrived).

A greeting alone ("hi", "hello sir", "namaste ji", "नमस्ते", "good morning") always gets the menu, whichever department the conversation was in (layer `greeting`: no routing model, no book search). A short message after a long silence is not searched together with the old question (`chatwoot.followupMinutes`), so a late "Hi" or "timing?" is a new start; in a prompt the earlier customer messages carry "[said N hours ago]".

Set up: create each department agent with type `department` (no inbox), publish and make live a version for each; in Chatwoot create one team per department and note its number; publish the orchestrator's version with `departments` (agent names and team numbers) and make it live. Debug: a message item shows `department` and `route_layer` (`menu_word`, `greeting`, `menu_number`, `menu_label`, `keyword`, `keyword_tie`, `sticky`, `general`, `ask`, `guard`); `department_unavailable` means the department agent is off, not of type `department`, or has no live version; `handover_team` 0 means Chatwoot refused the team assignment (check the team number).

## Consistency check

`POST /admin/agents/{name}/consistency` (`version` or `config`). Debug: the worker logs `consistency_failed` with the error class; `bad_answer` means the model's text had no JSON array (run again). A conflict whose quote is not literally in its field is dropped on purpose. Counts against `usage#<tenant>#<month>`.

## Test rows from the books (T5)

`POST /admin/agents/{name}/suite/suggest` with `{"version": n}` or `{"config": {...}}`, `"count"` and optionally `"dry": true` (the cost estimate only). Debug: the worker logs `suggest_failed` with the error class when the shelves or the model fail; `no_books` means the agent's collections hold no passage of 40 characters or more. The call counts against the business's monthly spend (`usage#<tenant>#<month>`). Settings: `chatwoot.suggestMaxCount`, `suggestPassages`, `suggestPassageChars`, `suggestMaxTokens`.

## The central safety suite

- Load or update it (teacher): `python tools/chatwoot_ctl.py --table <ChatwootTableName> central-load --file config/suites/standard-safety.json` (raise `version` in the file when a case changes); `central-show` lists it by group.
- Run it on an agent: `python tools/chatwoot_ctl.py --table <...> --worker <...> suite-run shop --tenant poc --central --wait` (add `--version N` or `--config file.json`; `--all-live --central` runs it on every live agent).
- A failed `must` case is a real problem: read the answer in the run record, fix the instructions or the books (or, if the case is wrong for this business, tell the teacher), and run again. A flaky pass means the model answered differently on a retry.
- Every real wrong answer found in the live conversations becomes a new case in the file (and a new version number).

## Student setting requests (My settings)

- Test without AWS: `python tests/test_student_limits.py`. Local page: `python tests/dev_server.py 8777`, sign in with a demo token, press **Settings and requests**.
- The student's request is a `limit_requests` entry on the token item (`tok#...`), with `state` `pending`, `approved` or `declined`. The teacher sees it in **Requests** (`GET /api/admin/requests`, field `limit_requests`).
- "The request does not show" for the teacher: it is older than `identity.requestTtlDays`, the project is revoked, or the entry was already answered. Check the item in the table.
- "I cannot ask for this": the row says `requestable: false`. A switch that is on cannot be asked to go off; the teacher does that. Use the table's `value` and `maximum` to see what the server will accept.
- Approve answers `400`, `409` or `503` with the same message the teacher's own button for that setting would show (for example the connector is not set up). The request stays pending in that case.
- Logs: `{"student_limits": "requested"|"approved"|"declined", "token_id", "setting", "request_id"}`. The note text and any stored value are never logged.
- A new setting that can be requested: add its registry key to `_setter` and to `rows()` in `lambda/student_limits.py`, add a test, and document it in `docs/API_REFERENCE.md`.

## The teacher's student view (Student view button and tab)

Run the checks: `python tests/test_portal.py` and `node tests/test_student_view_pages.mjs`.

- **"Allow pop-ups for this site to open the student view."** The browser blocked the new tab. The tab is opened by the click itself, so this only happens when the browser blocks pop-ups for the teacher's site: allow them for it and click again.
- **The new tab shows "Open this page with 'Student view' from the teacher dashboard."** It was opened by hand or reloaded from a page that did not open it. Click **Student view** again.
- **The new tab shows "The preview has ended".** The one-hour session ended (the student page asks the server and gets `401`). Click **Student view** again. It cannot be renewed on purpose.
- **Nothing happens after the click, and the tab stays on "Opening the student view…".** The handshake did not arrive. Check the browser console for the origin of the message: the teacher page and the student page must be on the same address, and the message must come from the tab the teacher opened.
- **The button is disabled.** The project is revoked, so a student cannot sign in and there is no student view. A revoked project cannot be restored (extend refuses it): make a new project for the student.
- **`409` on `POST /api/admin/tokens/{id}/student-session`.** Same reason: the project is revoked.
- **`401` on the student page after a while.** The session ended, or the project was revoked while the preview was open. The next call shows the message above.

Logs (CloudWatch, the portal function): one line per event, JSON, with `"portal"` set to the event name.
- `student_preview_opened`: the teacher's username, the project slug, the length in seconds. Never the session or the token.
- `student_preview_write`: a POST, PUT or DELETE made in a preview, with its path and the project slug. Use it to see what a preview changed.
- To find who opened a project's preview: search for `student_preview_opened` with that slug.

## Linking a Google Sheet to a business

1. The owner shares the sheet (Viewer) with the service account shown in the code answer (`share_with`) and adds a tab named `Studio check`.
2. `POST /admin/agents/<agent>/sheet/code` `{"sheet": "<link>"}` gives a code (30 minutes). The owner writes it into cell A1 of `Studio check`.
3. `POST .../sheet/confirm` `{"sheet": "<link>"}` links it. `POST .../sheet/test` `{"sheet", "range": "Schedule!A1:F200", "course"}` tries a read.
4. In Studio the same steps are the **Class schedule** card under Build. The agent reads the sheet only when the answering version has `mode: "auto"` and `tools.class_schedule.enabled`.
- The test chat answer carries `tool: {name, status, reason, message}` when the agent tried the sheet; `status` is `ok`, `not_found` or `handover`.
- "The sheet was not read" in a test: the books answered first (nothing to do), or the version is not in `auto` mode, or the tool is off. "Read, no matching row": the course words in the question must all be in the Course cell (words like class, batch, timing are ignored); course names in Hindi script do not match.
- Debug: the worker's log lines `sheet_actions`, `sheet_ownership`, `sheets_tool` (action, business, status; never the sheet, code or cells). `sheet_unreadable` messages name the cause (not shared, tab missing, Google sign-in).
- Test: `python tests/test_sheet_linking.py`.
- Google sign-in fails: the worker logs `google_auth step=<sts_exchange|impersonate> refused status=<n> google_status=<word>`. `sts_exchange` is about the AWS proof or the Google provider (its audience, attribute mapping and condition); `impersonate` is about the right to act as the service account.
- Status at 2.15.0: a live read of a shared test sheet works (deploy `568a895`; live suite 41 of 45; the four failing cases are listed in the deploy log). Linking a business's own sheet waits for the owner's live test. The newest status is always the last rows of `docs/DEPLOY-LOG.md`.

## Migrating a collection to new embedding settings

1. Start with the knowledge store's migration call (`start_migration`) for the collection. Nothing changes for customers yet.
2. Run `migrate_step` until every document is done. Each step is small and can be repeated; a crash resumes from the last finished document.
3. `finish_migration` switches the settings and the index in one write. Then the old vectors are cleaned up (status `promoting`, which resumes after a crash).
4. `cancel_migration` at any step before the switch drops the pending file; the live index is untouched.
- Check: the collection's `meta["embedding"]` names the new model and dimensions after finish. Test: `python tests/test_knowledge_migration.py`.

## Capacity settings (per student and per backend)

- `backend.inflightPerStudent` (a teacher setting, see `docs/SETTINGS.md`): 0 uses the platform default. The gateway and the portal both check it, so raising it on one student does not change the others.
- If a class sees throttling errors, look first at the throttle settings in `docs/SETTINGS.md` (storage, Chatwoot, knowledge, AI proxy) before raising memory. Memory is already 1024 MB for the gateway, storage and Chatwoot admin functions.

## Books: replace a book under any name

- Studio's book upload can name the book to replace (`replace: <book id>` in the upload address). Once the new file is embedded, that book is removed, whatever its file name. A replace never grows the shelf, so the book and shelf limits are not checked for it.

## Lead & intent analytics and DPDP erasure (P2 + P4)

- **Worker writes:** After each replied customer message (`chatwoot_api.sync_leads_and_contact`), `chatwoot_leads.record_turn` updates the monthly intent aggregate (`intentagg#<tenant>#<agent>#<yyyymm>`, TTL `chatwoot.traceRetentionDays`) and, on high-intent/contact-share turns (`visit_or_book`, `contact_share`, or `warm_lead`), upserts a per-tenant salted lead record (`lead#<tenant>#<agent>#<ch_...>`, TTL `chatwoot.leadRetentionDays` = 180 days default) plus `leadidx#<tenant>#<agent>`. No raw phone number, email, name, or customer text is stored in `ChatwootTable`. On lead signals with a Chatwoot `contact_id`, `custom_attributes` (`interest`, `last_topic`, `lead_status`) are synced to Chatwoot on a best-effort basis (`contact_synced` / `contact_sync_refused`; never breaks a reply).
- **Studio routes:** `GET /admin/agents/<name>/analytics?days=7|30`, `GET /admin/agents/<name>/leads[?status=new|warm|hot]`, and `DELETE /admin/agents/<name>/leads/<contact_hash>` (audited as `lead.delete`).
- **Operator DPDP erasure CLI:** `python tools/chatwoot_ctl.py --table <ChatwootTableName> leads-delete <tenant> [--agent <name>] [--contact-hash ch_...] [--yes]` (without `--yes`, counts matching records only).
- **Tests:** `python tests/test_chatwoot_leads.py`.

## Claude connector

Switch: `node setup.mjs plan --enable connector`, then `apply <plan id>`. Check: `https://<portal>/.well-known/oauth-authorization-server` shows JSON (it says "Not found" while off). Logs: the portal function, lines `connector_*`. Full guide: `docs/CLAUDE_CONNECTOR.md`.

## A site's `/api` answers `backend_starting` or `no_backend`

- **`503 backend_starting`** (with `retry-after: 3`): AWS is still making a new backend, or a preview's variables are not in place yet. A first backend takes a few seconds and then answers by itself; nobody has to open the project. An update of a running backend never shows this: the old code answers until the new code is in place.
- **It lasts longer than a minute:** open the project's backend card, or ask `site_status` in the chat. That asks AWS once, writes a preview's variables, and shows the reason if the deployment failed. Then publish again. Lambda itself can leave a new function in `Pending`; publishing again clears it.
- **`404 no_backend`:** there is no backend on that side, it was removed, or its last deployment failed (the backend card shows the reason).
- **Logs:** a publish or undo from a chat writes one line of the portal function, `{"portal": "connector_backend", "slug", "side", "state", "ms"}`. `state` is what the wait of at most 8 seconds ended with; `creating` there is not an error. `error` names the kind of AWS or database error of the last look. The publish itself was done before this line.

## Documentation and feedback (portals and student apps)

- **Checks:** `node tests/test_portal_help.mjs` (static checks for `web/help.html`, `web/common.js`, both portal headers, and the Teacher **Feedback** tab) and `python tests/test_feedback.py` (validation, 50-item cap, rate limit, teacher inbox, mark done, read-only app feedback, no text in logs).
- **Portal feedback logs:** `{"level": "info", "feedback": "saved"|"done", "request_id", "page", "length", ...}`. Message text is never logged.
- **Student app feedback says "not switched on":** Class storage is off for that project (`not_enabled`); visitors see the `mailto:` fallback if `contactEmail` is set in `frontend/src/HelpPage.tsx`, or the teacher can switch Class storage on for the project.
- **Older project missing Help or Feedback:** `tools/check.mjs` only blocks projects with `"helpAndFeedback": true` in `platform.json`; older projects can opt in via `npm run addons -- add docs-and-feedback`.
