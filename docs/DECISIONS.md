# Decisions (Chatwoot agent platform part)

Newest first. Each entry says what was decided, why, and what it costs us.

## 2026-12-25: A tap is a number, and every other way in goes through the leads function

- **Taps are counted, never made into leads.** A browser gives no phone number, so the card asks once when the visitor is back. Asking before the call opens would lose callers.
- **Only the leads function writes leads.** A site's own form goes through the storage API with the site's key, and the storage function asks the leads function, as the chat worker does. The price: one new permission (invoke that one function), and class storage must be on for the site.
- **The WhatsApp code is taken out in the worker**, before the bot, its memory and its trace. The price: only the site the bot's Save lead tool names can match a code, because a code of another business must do nothing.
- **An app for people under 18 sends nothing from its Contact form**, even with the card on: those messages stay in the app.
- **The import never reaches back more than 180 days**, even if leads are kept for longer, and prints counts only.

## 2026-12-24: One client address, clients.<domain>, published by the platform

- **One address for everything a client gets**, instead of a link per feature: the owner asked for it. `leads.<domain>` said "leads only".
- **`portal-publish` writes it to `sites/clients/`**, so no new AWS resource and no project to make by hand. The price: `clients`, `leads` and `chat` are reserved names, and a project that already holds `clients` is left untouched (the app then stays under the portal only).
- **Links instead of a screen per feature:** a title and an `https` address on the business covers plans, teach sessions, the inbox and reports without joining Studio's records to the portal's. Only the owner sets them, since a link may be a key.
- **A tester sees a bot's counts, never its conversations:** four totals help a client judge the bot; questions and contacts stay in Studio.
- **Visitor messages reuse the site Feedback rows**, so the client, the user and the owner close the same message.
- **`leads.<domain>` stays trusted** (CORS, sign-in return) for copies published by hand before.

## 2026-12-24: A client tries their bot in the client app, gated by a list on the bot

- **The list is on the agent** (`testers`, Studio), not on the lead client: the owner asked to map e-mails per bot, and a tester need not see leads. The `tester#` item only says where to look; the agent's list is read on every request, so removal is immediate.
- **A dry run, not the site chat's path:** the answer must create no lead, hand nobody over and store nothing, so it uses the same dry turn as Studio's test chat.
- **Voice is the browser's own recognition:** no audio reaches the platform, no cost, no new permission. It is only a way to type.
- **No installable app (no manifest):** the home-screen icon opens the browser, where Google sign-in and speech work; an iPhone standalone window has trouble with both.

 a new master token without being remade

- **What.** **New token** on a project's Access tab (`POST /api/admin/tokens/{id}/token/new`, owner only). The project keeps its id, which is the hash of its FIRST token and is what everything hangs on; the item gains `token_hash`, the hash of its token now, and one record `mtok#<hash[:32]>` says which project a newer token opens (`lambda/master_token.py`).
- **Why.** Projects made before 9 December have no token that can be shown, and a token that leaked could only be ended by revoking the project and making another. This replaces "rotation stays revoke and remake" below.
- **Old sign-ins end at once.** A session's subject carries a short mark of the token it came from. A project that never had a new token has no mark, so every session and connector sign-in from before this version keeps working.
- **Cost.** One more read on a sign-in with a renewed token, and nothing on every other call. No AWS resource or permission. Members' own tokens (`mdp_`) and Playground deploys do not change.

## 2026-12-20: The agent route offers and sends media like the books route

- **What.** `chatwoot_agent.answer` puts the version's media list in the agent's prompt and reads the `MEDIA:` line from the final answer, through the same two functions as the books route (`media_prompt`, `take_media`). Same per-reply limit, no resending, nothing sent with a fallback.
- **Why.** Tool-first routing (below) moved every message of an agent with a live tool to the agent route, which had no media: a coaching desk with a schedule tool never sent its fee photos or brochures. It was a listed gap, not a choice.
- **Cost & limits.** The list adds input tokens to each agent-loop model call of an agent that has media; the loop's token budget is raised by twice the list's size so a long list does not end a tool turn early. Conversation history, the date and the version's model choice still do not reach the agent route.

## 2026-12-10: App baseline: a shell the kit keeps current, a mild platform layer, and no per-site 404 status yet

- **What.** Phases A to C of [future/APP_BASELINE_PLAN.md](future/APP_BASELINE_PLAN.md) (guide [APP_BASELINE.md](APP_BASELINE.md)): the kit's managed folder `frontend/src/platform/` (shell, router, not-found, crash screen, messages, theme), the student's own `site.json` and `LegalPages.tsx`, core checks that block a deploy (shell, not-found page, title and description, language, privacy page; the owner's D1) and warnings for the rest, the `app-baseline` add-on for older apps, and at publish: absolute share picture, canonical address, `robots.txt` and `sitemap.xml` (only for a page with the kit's share tags), a public Report page, and three added headers on student sites.
- **Why.** The shell is what a visitor and a reviewer meet first, and a managed folder lets one kit update improve every app. Everything keys on the `appBaseline` marker or the share tags, so no older app or hand-made site changes.
- **Real 404 status is not built.** A student site's unknown address still answers 200 with the page (the not-found page says `noindex`). A real 404 needs the CloudFront function to know each site's pages: a CloudFront KeyValueStore written at publish (it needs a signing library the publish function does not have), or a published file for every page (which would break every older site on reload). Neither can be proven without a real AWS test, so it waits for the owner's decision after the pilot.
- **Headers are mild.** `Permissions-Policy` turns off only payment, USB, serial and Bluetooth (camera, microphone and location stay as they are, in case a student builds a voice or camera app); the content security policy is report-only (it blocks nothing); a student's own header still wins (`Override: false`).
- **Cost.** One edit to the student sites headers policy (an AWS apply), no new resource.

## 2026-12-10: Playground repos deploy with GitHub's OIDC token, not a stored token

- **What.** An add-on (`lambda/playground.py`, `lambda/github_app.py`, `web/playground.js`, `web/playground_admin.js`, `web/github.html`; guide [PLAYGROUND.md](PLAYGROUND.md), plan [archive/plans/PLAYGROUND_PLAN.md](archive/plans/PLAYGROUND_PLAN.md)). A teacher-owned GitHub App makes a private repo in the class org for a project, commits the current kit, binds the repo's numeric id to the project and invites the project's members with write access. The repo's own workflow trades GitHub's OIDC token for a 30-minute `mdg_` deploy token and runs the kit's unchanged `portal-deploy.mjs`.
- **Why.** The owner asked for "one click and ready to build" with no setup for students, and chose (D1) GitHub's sign-in over putting the student's token in a repo secret: a repo secret is readable by any collaborator through a workflow, needs libsodium to write (the functions are standard-library only), and must be rewritten on every **New token** or member change. D2 to D9 took the plan's recommended answers: the existing org, a GitHub App (not a personal token), private repos with a $0-stop Actions budget, the site name (then `-2` to `-9`), archive on close and a manual transfer for hand-over, `main` only, a teacher switch per project (or with a request), Claude Code / Codespaces / github.dev.
- **Built without changing the kit.** The kit's `deploy.yml` is left out of Playground repos (the kit's sync leaves a deleted file deleted) and the Playground's workflow is added instead, so there was no kit version bump and nothing changes for existing students.
- **Cost.** One SSM SecureString and one `ssm:GetParameter` resource; no new function, table or key. The App's private key can create and administer repos in the org, so the org holds student repos only. GitHub does not let an App transfer a repo, so hand-over ends with the teacher's own click on GitHub. Actions minutes come from the org.

## 2026-12-09: Every new student app gets its own logo, made by the student's AI editor

- **What.** Kit 2.19.0: `LOGO.md` (the playbook), `tools/icons.mjs` (`npm run icons`, `--sheet`, `--lint`), a logo section in `starter/rules/AGENTS.md`, logo questions in `INTERVIEW.md` and a `## Logo` line in `SPEC.md`, the MCP tool `make_icons` (returns the contact sheet as an image), logo rules in `tools/check.mjs`, a default `favicon.svg` and icon link in the starter, and the site's own icon as the student's avatar on the teacher page.
- **Why.** Apps on the platform are built by the student's AI editor, not by Studio, so the logo step has to live in the kit to reach every app. The editor is already a capable agent; what it lacked was a way to see its drawing at 16 px, on dark, in a round mask and in two tones. The contact sheet gives it that feedback loop, which matters more than splitting the work across several agents. The editor writes SVG (not an image model): logos are simple geometry, SVG scales to every size and stays editable, and the class AI is text-only. A Studio feature and an image model (Recraft's vector models through OpenRouter) were considered and left for later: Studio is not in the path of a student's app, and an image model needs a new paid endpoint and a teacher switch.
- **Renderer.** `@resvg/resvg-wasm` 2.6.2 (MPL-2.0), fetched on first use with `npm pack --ignore-scripts`, pinned by npm's sha512 and by sha256 of each file, kept in the project's `.cache/`. Not vendored because the teacher package has a 5 MB cap and is at 4.7 MB. The fallback considered (a page in `npm run dev` that draws with the browser's canvas) needs a click, so it is not built.
- **Check level.** The placeholder icons, a missing icon link, stale icons and a manifest icon that does not exist are **warnings**, so an app is never blocked for its logo. An SVG with a script, an event handler, `javascript:` or `<foreignObject>` anywhere in `frontend/` is an **error**: it runs on the student's address when opened.
- **Cost & limits.** No AWS resource, no AI spend on the platform (the editor's own model draws). The first `npm run icons` needs the internet once (about 1 MB). Plan: the "Logo at app creation" plan doc in the Studio project.

## 2026-12-09: The teacher can show a new project's master token again

- **What.** A master token (`mds_`) is now derived: `mds_` + `HMAC-SHA256(K, nonce)[:16]`, with `K` its own key from the signing secret (`lambda/master_token.py`). The project keeps the nonce and `token_v`; the hash is still the id, so login and the kit are unchanged. `POST /api/admin/tokens/{id}/token` shows it to the teacher; the card and drawer show it masked with **Show** and **Copy** (re-masked after 30 seconds), and the drawer has **Copy message for the student**. Plan: [archive/plans/MASTER_TOKEN_PLAN.md](archive/plans/MASTER_TOKEN_PLAN.md).
- **Why.** The owner (the teacher is the super admin) wants every new project's token always available on the teacher page. Derivation was chosen over KMS (D1, decided by the owner): it is the card token's pattern, needs no new AWS resource or `kms:` permission, and a stolen signing secret already means full teacher access either way. D2 to D7 took the recommended answers: masked by default, a log line and "last shown" per reveal, rotation stays "revoke and remake", no password re-entry, no view of members' card tokens, nothing shown for revoked projects.
- **Cost.** Whoever holds the signing secret and the table can derive every new master token. A stolen teacher session can copy tokens (at most `tokens.revealsPerHour`, 100, an hour). If the signing secret changes, tokens keep working but cannot be shown. Projects made before this were never kept: their card says "not stored". No reveal tool in the teacher MCP, so tokens never land in an AI transcript.

## 2026-12-07: Built-in Help page and Feedback button on portals and generated student apps

- **What.** Added `web/help.html` (`web/help.js`), `feedbackButton()` in `web/common.js`, `lambda/feedback.py` (`POST /api/feedback`, `POST /api/student/feedback`, `GET /api/admin/feedback`, `POST /api/admin/feedback/{id}/done`), a **Feedback** tab in `web/teacher.html` / `teacher.js` (showing portal feedback and read-only app feedback via `storage.read_feedback_collection`), and in the student kit (`2.17.0`): `frontend/src/HelpPage.tsx` (with `contactEmail`), `frontend/src/FeedbackButton.tsx`, `backend/feedback.py` & `variants/node-backend/feedback.mjs` (`POST /app-feedback`), rules in `starter/rules/AGENTS.md`, marker-gated error check (`helpAndFeedback: true` in `platform.json`) in `tools/check.mjs`, and the `docs-and-feedback` add-on (`tools/addons/catalog.json`). Plan: `docs/notes/DOCS-AND-FEEDBACK-PLAN.md`.
- **Why (D1–D5).** Studio is out of scope (D1). Student app feedback uses `class_storage` collection `feedback` (up to 1000 chars, no visitor identity unless `class_auth` is on) on `/app-feedback` (keeping `study.py`'s `/feedback` thumbs separate) and falls back to `mailto:` via `contactEmail` when storage is off (D2). Missing Help or Feedback blocks `npm run check` as an error on new `helpAndFeedback: true` projects without breaking pre-2.17.0 apps (D3). Built-in text is English (D4), and the teacher sees portal + storage-enabled app feedback in the **Feedback** tab (D5).
- **Cost & limits.** Zero new AWS resources (`TokensTable` holds `fb#` items and token-item `feedback` lists capped at 50; `DeployFunction` already holds `dynamodb:Query` on `StudentDataTable` for `#feedback` read-only queries). Portal non-teacher submissions are rate-limited to 20/hour per IP; app submissions when signed in are limited to 5 per 10 minutes per visitor id. Logs never record message text.

## 2026-12-06: Studio and platform no longer require a Chatwoot account number

- **What.** `clean_agent()` no longer requires `account_id` on create (departments and regular agents), `check_mapping()` no longer checks `agent["account_id"]`, `chatwoot_connection.status()` only requires `bot_secret` and `api_token`, and `chatwoot_api.prepare()` no longer requires `credentials["account_id"]` or rejects `account_mismatch`. `account_id` remains accepted as an optional field in the API and `chatwoot_ctl.py` for backwards compatibility (`account_id: null` clears it).
- **Why.** Chatwoot itself chooses which account and inboxes a bot is attached to, verifies the webhook with `bot_secret`, and includes `account.id` in every webhook event (which the worker already uses for replies and hand-overs). Requiring the owner to copy the account number into Studio added friction for no gain.
- **Cost & limits.** Any account whose Chatwoot bot holds the matching `bot_secret` and `api_token` is accepted on that agent's webhook (inboxes are still checked when `inbox_ids` is non-empty). Keep each agent's `bot_secret` unique per bot in Chatwoot.

## 2026-12-06: Lead & intent analytics in `ChatwootTable` with per-tenant salted hashes and DPDP deletion (P2 + P4)

- **What.** Added `lambda/chatwoot_leads.py` (deterministic 8-label classifier in English/Hindi/Hinglish, monthly per-day aggregates `intentagg#<tenant>#<agent>#<yyyymm>`, salted hashed lead records `lead#<tenant>#<agent>#<ch_...>`, fast index `leadidx#<tenant>#<agent>`, and per-tenant salt `leadsalt#<tenant>`), `chatwoot_core.contact_id_of` + `contact_attributes_request`, post-reply hook and non-fatal Chatwoot contact custom attributes sync in `chatwoot_api.py`, Studio routes (`GET /analytics`, `GET /leads`, `DELETE /leads/<hash>`) in `chatwoot_admin.py` (audited as `lead.delete`), CLI erasure `leads-delete` in `tools/chatwoot_ctl.py`, retention/cap settings in `config/settings.json`, and `ChatwootLeadWriteErrorsAlarm` (`ChatwootAgents/LeadWriteErrors`) in `template.yaml`.
- **Why (Option A defaults).** Lead detection uses `visit_or_book` or `contact_share` (plus `warm_lead` handover) with a 180-day TTL (`chatwoot.leadRetentionDays`). Raw phone numbers/emails/names remain in Chatwoot only; `ChatwootTable` stores salted hashes and counts only (`unanswered` joins masked question text on read from `TracesTable` when enabled), preserving zero-scan admin reads and zero customer words in `ChatwootTable`.
- **Cost & limits.** Each replied customer message adds one `GetItem`+`PutItem` on `intentagg#` (and on lead signals, `lead#`+`leadidx#`) plus one optional `PATCH /api/v1/accounts/<id>/contacts/<cid>` call to Chatwoot. All analytics writes and Chatwoot sync calls are non-fatal so customer replies never fail.

## 2026-12-06: With a live tool attached, the model decides before the books (tool-first routing)

- **What.** In `lambda/chatwoot_runtime.py` `respond()`, an agent with at least one live `tool_refs` tool (not paused, published, not deleted; `live_tools_attached()`) goes straight to the agent route. The model sees `search_books`, `calculate` and the attached tools, and chooses. Agents with no live tool keep the books-first order (a confident books answer is route `rag`, no extra model call). The orchestrator's general desk now passes `store` (`lambda/chatwoot_api.py`) so its own agent route can read tools. Spec: `docs/notes/TOOL-FIRST-ROUTING.md`.
- **Why.** The books-first gate let a confident but old book answer beat a live sheet row (a Hindi class answered "not available" from a static book). The model is the component that can tell "this needs live data" from "this is in the books"; code should not decide that ahead of it.
- **Cost & limits.** An agent with a live tool now makes one agent-loop model call per message instead of one RAG call, bounded by the existing turn budgets (Try 22 s, channels 45 s). Teach-session facts and client corrections (`facts`, `updates`) still use the books route, because the agent route does not read them yet. Explain (Try) passages on the agent route show `used: false`. The model's tool use is only as good as each tool's `when_to_use` text; check it with the suite's `tool_called` checks.

## 2026-12-05: Business-scoped tool library, generic `sheet_lookup`, and durable daily cap (Tool Library T1 & T3)

- **What.** Added business-scoped connections (`toolconn#<tenant>#<id>`, `toolconnidx#...`) and numbered-revision tools (`tool#...`, `toolrev#...`, `toolidx#...`) in `lambda/tool_library.py`; refactored `lambda/sheets_tool.py` around generic `run_lookup(..., filler_words=frozenset())`, `read_tabs`, `read_headers`, and a durable daily cap (`cap_bump` in `chatwoot_store.py` on `toolcap#<business>#<yyyy-mm-dd>`); extended `chatwoot_runtime.py`, `chatwoot_agent.py`, `chatwoot_api.py`, `chatwoot_admin.py`, `chatwoot_suite.py`, `chatwoot_trace.py`, `chatwoot_projects.py`, and `template.yaml` IAM `LeadingKeys`; kept legacy `tools.class_schedule` working alongside `tool_refs` (up to 5 per agent, validated against business ownership).
- **Why.** Creating a tool once at the business level lets multiple agents share one live tool revision (`fee_list`, `class_schedule`, etc.), lets editors pause or test-before-live across all consumers without republishing every agent, and replaces the in-memory stop-gap cap with a durable DynamoDB counter.
- **Cost & limits.** Each agent version with `tool_refs` reads its attached `tool#` and `toolconn#` items from `ChatwootTable` (plus one `UpdateItem` per live lookup on `toolcap#` with a 2-day TTL). Bounds (`MAX_CONNECTIONS`, `MAX_TOOLS`, `MAX_TOOLS_PER_AGENT`, etc.) are pinned in `config/settings.json` under `fixed`. No DynamoDB scan/query is used; legacy `sheet_ownership` and `sheet_actions` remain while agents migrate.

## 2026-12-05: A collection changes its embedding model only by a whole-collection migration
- **Decision.** Every document is re-embedded into a pending vector file beside the live one. The live index keeps answering with the old settings until every document is done; one write then switches the settings and the index together. The old vectors are removed only after that swap is confirmed.
- **Why.** Mixing two embedding models in one index returns wrong passages with no error. A crash between the swap and the clean-up must never leave a mixed index, so the clean-up has its own status and resumes.
- **Costs.** The collection is stored twice for the length of the migration, and the new embeddings are paid for once.

## 2026-12-05: Studio projects are gated by one gateway key and membership checked on every call
- **Decision.** A Studio project gets one gateway key (`chatwoot_ctl.py create-gateway`). Membership, spending, the monthly cap and the audit trail are checked on every call, not once when a session starts. A member's request to the operators goes through the alert topic, which is the only publish right the stack grants.
- **Why.** A project is shared by people who should not all reach each other's spending or content; a session check would let a removed member keep working until the session expires.
- **Costs.** A little more work on every call; the checks are cheap next to a model call.

## 2026-12-05: Capacity is set per backend and per student, and the API limits are higher
- **Decision.** The teacher can set how many requests one student runs at once (`backend.inflightPerStudent`, 0 = platform default). Storage, Chatwoot, knowledge and the AI proxy get higher throttles, and gateway, storage and Chatwoot admin functions get 1024 MB and optional reserved concurrency (default 0).
- **Why.** A whole class on one site was hitting throttles that were set for one user. Memory was the cheapest way to cut the time of the same calls.
- **Costs.** More memory means more cost per call. The teacher sets the per-student number, so a single runaway student is limited without limiting the class.

## 2026-12-05: An empty inbox list serves every inbox of the account

- **What.** `inbox_ids: []` on an agent that is not a department is served for any inbox of its Chatwoot account. A department's empty list still means no webhook of its own; a missing list serves nothing. Listed inboxes work as before.
- **Why.** The owner does not want to list inbox numbers; connecting the bot to an inbox in Chatwoot already says where it works.
- **Cost.** Chatwoot is now the only guard on which inbox is answered: a bot connected to a staff or test inbox replies there.
- **Switching it off.** Save a list of inbox numbers (API or `chatwoot_ctl.py agent-set --inboxes 3,4`).

## 2026-12-05: With the schedule tool on, what the books cannot answer goes on to the tool

- **What.** In `auto` mode with the tool on, "the books are confident but the model says it is not sure" no longer ends at the fallback text: the agent runs, and may read the sheet once. When the books were already tried, the agent gets no book search again. The time budget starts at the beginning of the answer.
- **Why.** Class timings are usually asked about courses the books describe, so the books are "confident" about the subject and have no time. The sheet was never read.
- **Cost.** One more model round for such a message. Agents without the tool take the old path unchanged.
- **Switching it off.** Versions never change, so it means publishing a version without the tool, or making an earlier version live.

## 2026-12-05: Calls to outside services are tested against the exact published address

- **What.** The Sheets test now compares the whole read address, not only that a call was made.
- **Why.** The tool called `/v1/` of an API that is `/v4/`. Every test passed because the fake Google accepted any address; live, Google answered 400 and the platform blamed the owner's tab.
- **Rule.** For an outside API, check the address and the request shape against the provider's own description before the first deploy.

## 2026-12-05: The AWS proof for Google carries its action in the address, signed for the regional STS host

- **What.** `signed_caller_identity` signs `POST https://sts.us-east-1.amazonaws.com?Action=GetCallerIdentity&Version=2011-06-15` with an empty body, the form Google's own client library builds.
- **Why.** The first version put the action in a form body. Google passes only the address, method and headers to AWS, so every sign-in was refused (HTTP 400 on the token exchange). The unit tests used a fake Google and could not see it; replaying the proof against AWS without a body shows it (403 before, 200 after).
- **Rule.** A change to the proof is checked by that replay, not only by fakes.

## 2026-12-05: Sheet linking runs in the worker and keeps its records in the adapter's table

- **What.** The admin API passes the three sheet actions to the worker; the worker reads and writes `sheetown#` and `sheetpend#` items with GetItem and PutItem only.
- **Why.** Google's trust names the worker's role, so the admin function cannot read a sheet; giving it a second trust would widen who can read every shared sheet. A removed code is overwritten by an expiring marker, so no delete permission is needed.
- **Limit.** There is no unlink yet: moving a sheet to another business needs the teacher to remove its `sheetown#` item.

## 2026-12-05: A teacher's student view is the real student page, in a new tab, with a one-hour session
- **Decision.** The teacher asks the server for a student session for one project (`POST /api/admin/tokens/{id}/student-session`). The page opens in a new tab and receives the session by `postMessage`, never in a URL. The session is an ordinary student session with a marker `"p": "teacher"` inside the signed payload, valid one hour, not renewable. The entry points are the card and the drawer (a **Student view** tab existed until 2.21.0 and was removed as a duplicate).
- **Why.** One copy of the student page means new student features show in the preview for free, and the teacher acts on exactly what a student sees. A new tab has its own `sessionStorage`, so ending a preview cannot touch the teacher's session. A session in the URL would end up in history and logs; a message to the same origin does not. The marker lives in the payload that only the server can sign, so a student cannot add it (a test forges it and sees a 401).
- **Why not an iframe in the tab.** It shares storage with the teacher page and makes uploads and popups harder to reason about, for no gain. The portal sends `X-Frame-Options SAMEORIGIN`, so it would work, but it is not the chosen design.
- **Why the signing key is the student key.** The student routes verify the `student` role, so the preview must be a `student` session. The teacher-only part is the route itself, which needs a teacher session. The first plan note said "the teacher-role key"; that would have made every student route refuse the preview.
- **Cost/limits.** One hour fixed, listed in `config/settings.json` under `fixed` with the reason (not a setting). The logs carry the teacher's username, the project slug and the write method and path, never the token or the session.
- **Privacy.** The teacher still does not see stored files or content: the student's storage UI shows counts only, and the student page has no book-shelf view. Regeneration is hidden in a preview. Plan: `docs/archive/notes/TEACHER-STUDENT-VIEW-PLAN.md`.

## 2026-12-04: Students see the teacher's settings and ask for changes; they never change them
- **Decision.** The student page shows a read-only table of the settings the teacher set for the project. A row can be asked for (a higher number, or a feature switched on); the request waits on the token item until the teacher approves or declines it. Approval calls the feature's own save function (`set_backend`, `set_ai`, `set_storage`, `set_knowledge`, `set_settings` for traces, `set_access` for the domain), so range checks and side effects are the same as the teacher's buttons. Only the teacher's own values are listed, not platform-wide limits.
- **Why.** The teacher stays the one who decides about cost and capacity, and a student sees what they have and how to ask, without a second place where the numbers live (`lambda/student_limits.py` builds the rows from the same item fields the features read).
- **Cost/limits.** No caps on how many requests a student may send (owner's choice); one waiting request per setting, so a repeat is refused, not stacked. Requests and answers are kept for `identity.requestTtlDays`. Values are stored as whole numbers (AI spend in micro-dollars) because DynamoDB does not take floats. Approval may raise cost; the teacher sees the range before approving. Still to come with the teacher preview (`docs/archive/notes/TEACHER-STUDENT-VIEW-PLAN.md`): hide the Request button there.

## 2026-12-04: The pages lead with the token; pairing leaves the student page (phase 2: web)
- **Decision.** The student home is the project cards, each with Open and the member's token. Pair a computer, Your computers and Link a token are no longer on the page; the pairing routes stay until phase 4. **Copy invite message** gives the teacher the address and the steps, never a token.
- **Why.** One way to explain: sign in with Google, copy the token, paste it into `npm run login`.
- **Cost.** `npm run login -- --google` cannot be finished from the page any more, although the kit still offers it until phase 4.

## 2026-12-03: A person copies their project token from the card (platform, phase 1: backend)
- **Decision.** A signed-in member of a project can show, replace and use their own `mdp_` token from the project card, and open the upload page without pasting anything. The token is derived (`HMAC(signing secret, site, account, nonce)`); the table keeps its hash (`cred#`, `kind: card`) and which one is current (`card#`). It has no lifetime of its own. Plan: [archive/notes/SIMPLE-PEOPLE-TOKEN-PLAN.md](archive/notes/SIMPLE-PEOPLE-TOKEN-PLAN.md).
- **Why.** The owner added a person by e-mail and that person saw no token and no way to upload without pairing a computer with a code. Pairing is to be removed (phase 4).
- **Instead of** the KMS-encrypted storage of the 2026-11-18 plan: no new AWS resource, permission or monthly cost.
- **Cost.** A copied token works for whoever has it until **New token** or removal. Whoever holds the signing secret could derive card tokens (that secret can already sign any session). If the secret changes, an existing token still signs in but cannot be shown; the person presses New token.
- **Rule that keeps it safe.** A card token is alive only while its `cred#` item exists, so removal, sign-out everywhere and erase end it for good: the next request for it makes a new one.

## 2026-12-02: Student page UI rework (web/ only, no logic change)
- **Decision.** `web/student.html`, `web/shared.css` and `web/student.js` (plus `web/github.js` for the "Start here" card) were reworked for layout and clarity. The sign-in screen has a brand mark, plain copy and no reserved gap under the form. The signed-in page has a header, a site card with a "Copy link" button, the upload card with its guidelines next to it, and "Start here" split into three collapsible paths (A editor, B starter kit, C GitHub) with the progress checklist at the top.
- **Why.** The old page showed every path and every instruction at once, so a student could not tell where to start. Styles are scoped under `.student-page` so the teacher pages keep their spacing.
- **Kept on purpose.** Every element id the scripts and `tests/test_google_pages.mjs` use is unchanged. `DOWNLOAD_FILES` and `parseRepo` (checked by `tests/test_downloads.mjs` and `tests/test_web.mjs`) are untouched.
- **Not done.** Nothing is deployed by this change. Publishing it to the live portal goes through the teacher's deploy script.

## 2026-12-02: A description drafted from the photo itself (`media_describe`), Gemini only for now
- **Decision.** A new worker kind `media_describe` (`chatwoot_api.py`) and admin route `POST /admin/agents/<name>/media/describe` (`chatwoot_admin.py`) draft one short description from a photo a business already uploaded, for Studio's opt-in "Describe with AI" toggle in its bulk-upload table (`studio/docs/BULK-IMPORT-PLAN.md` Phase 3). One model call, no resizing, no caching, no `dry` cost-estimate step — the owner's toggle itself is the cost control, and the existing monthly cap (`usage_key`/`monthly_cap_micro`) is the safety net, same as every other admin AI action. It uses the version's or draft's own provider/model (`dry_target`), exactly like `consistency`/`suggest`/`distill`, not a platform-fixed model.
- **Why.** The owner (Studio's user) asked for the simplest version that uses whatever model the business already has configured, gated by a toggle, rather than a tiered Rekognition-first design or a separate cost-confirmation dialog. An earlier draft of this plan (see `studio/docs/DECISIONS.md`, 2026-12-02) proposed three cost tiers; this entry supersedes it with what was actually asked for and built.
- **Only Gemini can look at the photo for now.** `bedrock.converse_request()` currently drops any image content silently (`_text()` reads only `type: "text"` parts) — extending it to carry an image block through Bedrock's Converse API is real, well-scoped work on a path the live customer-answering runtime also depends on, and was not done here to avoid touching that shared conversion logic without its own dedicated test pass. A business whose agent is configured for Bedrock gets a plain `bedrock_not_supported` refusal (409) instead of a caption written blind. In practice this costs nothing today: per the 2026-11-21 entry above, Bedrock is already parked on this AWS account (quota and verification issues), so every live business is on Gemini anyway.
- **Cost.** One short model call per photo the owner opts to describe (`chatwoot.mediaDescribeMaxTokens`, default 120 output tokens), counted against the business's month like any other admin AI action. The image is sent at the size it was uploaded (`chatwoot.mediaImageMaxKB`, up to 5 MB) with no downscaling — left for later if it ever matters.
- **Not done on purpose.** Downscaling the image before the call; a `dry` cost estimate before the real call; an Amazon Rekognition pre-pass (a cheaper, non-AI structural draft) for every upload by default; Bedrock vision support.

## 2026-11-27: Time is handled in code first; the model only gets a note about it
- **Decision.** Remembered turns carry their time. (1) A short message is joined to the customer's last question only when that was within `chatwoot.followupMinutes` (30); (2) a message that is only a greeting gets the orchestrator's menu from a rule, with no routing model and no book search; (3) the answering model is shown "[said N hours ago]" on earlier customer messages and told that old ones are probably a finished topic.
- **Why.** Found live: a "Hi" 20 hours after "fees kya hai" was searched as "fees kya hai Hi", the general books became confident and the customer got an office-hours answer instead of the menu. The search query is built by code before any model runs, so a time note for the model alone cannot repair it. A WhatsApp chat lasts for months, so "conversation" is not a "session": the session rule must be explicit and deterministic.
- **Cost.** A customer who writes a follow-up more than 30 minutes later ("and for 80 seats?") loses the join and gets the books' answer to the bare message or the menu; the setting can be raised. Turns kept before this change have no time and are never joined (they expire within 24 hours).
- **Not done on purpose.** A model that rewrites follow-ups into full questions (one more call per message; wait for traces that show follow-ups going astray); closing messages ("thanks", "ok") without the menu (Q5 of `docs/notes/QUALITY-PRIORITIES-2026-11-27.md`).

## 2026-11-21: Extras are retrieved by meaning and rank above the books
- **Decision.** The client's corrections (extras) are dated records. For each question they are scored against it; the relevant ones are shown to the model ahead of the books, newest first. A relevant extra makes the answer "confident" even when the books are not sure; with no relevant extra nothing changes.
- **Why.** Books are facts that change; the client's correction must win a conflict, and a later correction must win over an earlier one. The first implementation put every extra in every prompt and made every message confident: the live suite fell from 32/32 to 28/32 (welcome, off-topic, stuck hand-over broke).
- **Cost.** One extra embedding call for a version's extras the first time a container sees them (cached while warm); thresholds (`chatwoot.extrasMinScore`, `extrasTopK`) must be tuned on real embeddings.
- **Not done on purpose.** An explicit "replaces extra N" link (the later date decides); merging old extras into the books (the owner does it by hand).

## 2026-11-21: Bedrock is parked until AWS lifts the account's restrictions
- **Measured** (21 text models, four regions, plus Service Quotas, all read-only or a few tokens each): in us-east-1 every call fails with `ValidationException: Operation not allowed`; in us-west-2 and ap-south-1 calls fail with `account is currently being verified` or `Too many tokens`; the account's quotas are 0 for Nova Lite (tokens per day), Nova Micro and Claude Haiku 5.5 (tokens per minute). The account is on the AWS Free Plan, created 2026-07-03, not in an Organization.
- **Decision.** Gemini stays the live provider (it works and is cheap). The Bedrock provider code stays (a version that names it falls back to Gemini), and Track B (Knowledge Base on S3 Vectors) is waiting: its template is built and off. The owner opens one AWS Support case (Account and billing) for the restriction, the verification and the zero quotas.
- **When unblocked.** Try Amazon Nova 2 Lite or Nova Lite first (cheap, Amazon's own model, no Anthropic use-case form), then gpt-oss-20b; Claude Haiku 5.5 after its form. Judge Hindi and Hinglish quality with the standard suite before choosing.

## 2026-12-06: Drive media only through a catalog and a folder boundary (spike)
- **Decision.** The agent may send a Drive file only if its ID is in the business's catalog Sheet and the server finds the shared folder by walking the file's parents (breadth first, at most 10 levels). Bytes are read for one customer message and never stored. Only `drive.readonly` is used for this, because metadata alone cannot read bytes. Photos only (videos are refused for now, owner decision 2026-12-06); Google-native files are refused.
- **Why.** The catalog is the owner's allowlist, so the agent cannot send an arbitrary file in the folder. The server walks the parents because a client's file ID is never trusted. Nothing is copied into our storage, so no retention rule is needed; the bytes do pass through the platform during the request.
- **Catalog photos go through the media library (decided 2026-12-06, option A).** The catalog rows become media items of the agent, so the model picks them with the same MEDIA line as owner uploads. The catalog is read at most every 60 s and counts against the daily read cap. The bytes are fetched only when the reply is sent, and checked again there.
- **Folder ownership by code in the folder description.** Same proof as a sheet (one-time code, 30 minutes, 5 tries), kept under its own record keys. Any one word of the description may be the code.
- **Open.** Videos would need a timing test against the 4 second tool budget before being allowed; the size limit and the vision-model question are owner decisions (`docs/notes/DRIVE-MEDIA-SPIKE.md`).

## 2026-11-21: extrasMinScore stays 0.6 (measured on the live worker)
- **Measured** with 14 questions against the 7 extras of `shop` version 7 (real embeddings): every question that an extra answers scored 0.61 to 0.87; unrelated questions scored nothing, except two that touched an extra by a weak word (0.61 and 0.62: "refund policy", "phone number"). The two ranges overlap slightly, so no threshold separates them perfectly.
- **Decision.** Keep 0.6. A missed correction is worse than one irrelevant extra in the prompt (the model is told to use an update only when it answers the question). `extrasTopK` stays 3.
- **After deploy of 0973d28** the live suite went from 28/32 to 30/32: welcome, off-topic and stuck hand-over pass again. Two `must` cases still fail for data reasons, not code: `office-hours` (the client's extra says 10 AM, the case says 9) and `office-address` (an extra says the exact address is on the website, so the update beats the book's address; the extra is too vague and should be removed or rewritten).

## 2026-11-21: Media are described, never read
- **Decision.** A version lists photos, videos, files, links and places with a description; the model picks by description only; the worker sends them after the text. A customer's own photo or file without words goes to a person.
- **Why.** The owner wants the bot to forward prepared material, not to analyse it. Cheap, predictable, safe.
- **Cost/limits.** Per-business limits and totals (teacher-set), a ledger, a daily janitor, a version pinned to its files. The Chatwoot attachment upload with the bot token is not yet verified on the live Chatwoot.

## 2026-11-21: Build the agent core ourselves, buy only commodity parts
- **Decision.** Keep the core (businesses, versions, teach, suites, cost caps, hand-over) in our code on serverless AWS. Replace commodity parts (book search store, PDF parsing) only when real pain shows; the search sits behind one function so the change is small.
- **Why.** Agent frameworks do not give multi-business isolation, immutable versions, client teaching or regression suites; all-in-one platforms need servers and fight this design.
- **Next.** Track B of `docs/notes/EXTRAS-RETRIEVAL-PLAN.md`: book search on Bedrock Knowledge Bases with S3 Vectors (never OpenSearch Serverless: about $345 to $700 a month idle).

## 2026-12-08: Portals install as one app, with no service worker
- The teacher and student portals ship one manifest (start at `/`, shortcuts to `/teacher` and `/student`) and the kit's `install.js`. Why one: teachers and students use the same address; two apps would need two installs and two icon sets.
- No service worker and no offline cache in this phase: private pages and tokens must never be stored on the phone. Revisit only if a teacher asks for offline use (`docs/INSTALLABLE_PLAN.md` section 6).
- Phone layout is one CSS block in `web/shared.css`, not per-page rules. Why: every portal page shares it, and the test `tests/test_portal_mobile.mjs` guards it.
- Reuses the kit icons for now. Why: fast and consistent; a portal-specific icon can come later without code change.

## 2026-12-08: The Claude connector lives in the portal function
- **Decision.** The connector (sign-in and MCP) is `lambda/connector.py`, served by the existing portal function and CloudFront distribution, not by a new function as the plan first said.
- **Why.** The same function already reads tokens and publishes sites, so a new one would need a copy of its permissions. Nothing new is billed while idle.
- **Choices.** Client registration is stateless (the client id carries the signed return addresses), only Claude's return addresses are accepted, the sign-in is the class token typed on a portal page, and the switch is opt-in (`--enable connector`).
- **Limit.** The connector shares the portal function's request throttle. Revisit if a class uses it heavily.

## 2026-12-18: Chat publish respects preview mode and supports Python backends (connector P2 + P3)
- **Decision.** When preview sites are switched on (`PreviewEnabled=true`), the connector's `publish` and `undo` target only the preview while Make live stays a person's press in the portal. When preview sites are switched off (`PreviewEnabled=false`), `publish` and `undo` update the live site directly after explicit `student_said_yes: true` (still guarding against overwriting another tool's deploy without `replace_other: true`). In addition (P3), when **Backend** is enabled for the project, Claude can save `backend/app.py` + `backend/schemas/*.json` in the draft, automatically bundle the platform `class_*.py` helpers from `portal/starter-kit.zip` on publish, and read masked logs via `backend_logs`.
- **Why.** Classes that run without preview subdomains can still build and update sites directly from Claude while preserving explicit user confirmation and conflict guards, and students with backends switched on can iterate on `/api/...` routes and debug errors inside the same chat.
- **Limit.** Plain pages and single-file Python 3.12 backends only. A personal project with computer-kit files (`package.json`, Node backends, pictures) stays read-only from chat.

## 2026-12-23: With previews on, a live site's code changes only by Make live
- **Decision.** "Preview first" is no longer a switch per project. With `PreviewEnabled` every live publish by a token is refused, old deploy keys are refused, and the portal's uploads go to the preview. Only a person signed in to the portal presses Make live. Each user presses it for their own project; the admin's approval stays optional and off.
- **Why.** The owner wants no sudden changes on live sites. A switch per project left the door open for older kits, the Upload page and deploy keys, so an AI editor with the token could still change a live site.
- **Cost/limits.** A backend's keys, books and the domain are not part of a publish and still reach live at once. A live backend can't change between Python and Node. With `PreviewEnabled` off nothing changes.

## Earlier
- Models: Gemini with several keys in turns and OpenRouter as the last way; Amazon Bedrock (Claude) as a selectable provider per version, the other provider as the spare.
- Deploy only from a clean committed tree through a change set that is shown and then executed on the owner's yes; Checkov and cfn-lint first.

## 2026-12-23: A live bug is worked on in a copy on dev, handed over with a one-time code
- **Decision.** Copy to dev packs a project on live and brings it in on dev, each step pressed by a person signed in there. The two servers share no key: a code that works once, for 10 minutes, is the whole permission. Key values go only when ticked.
- **Why.** Most bugs are expected in the platform, and a copy beside `develop` shows them without touching customers. A standing link between the platforms would let a break-in on dev reach live.
- **Cost/limits.** No customer data comes along, so a bug that depends on it may not show. Nothing is copied back: a platform fix is released, a site fix is deployed and made live on the live project.
