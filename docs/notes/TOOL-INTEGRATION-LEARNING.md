# Tool integration: how it was planned, built, and what to keep

Status: learning note, 2026-12-06. Written after the tool-first routing change was deployed (`main-973a0a3`) and the owner's Try cases passed.
Scope: the business tool library (Google Sheets connector) and the agent routing that uses it. Read with `docs/notes/TOOL-LIBRARY-PLAN.md` (Studio repo), `docs/notes/TOOL-FIRST-ROUTING.md` and `docs/notes/TOOL-FIRST-TESTING-GUIDE.md`.

## 1. How the connector is integrated

1. **Connection record.** A business pastes its sheet link. The platform takes the sheet ID; the connection is `pending`.
2. **Ownership proof.** The platform issues a one-time code. The business writes it in a cell (`Studio check`). The platform reads the cell through the Google API and matches it, then the business confirms. This stops anyone from linking a sheet they do not own. Code: `lambda/sheet_ownership.py`.
3. **Tabs and headers.** After confirm, the platform reads the tab names and the header row. A tool's range is checked before the tool can be saved.
4. **Auth.** The platform uses its own service account with a read-only Sheets scope. No customer key is stored. Code: `lambda/google_sheets_auth.py`.
5. **Read path.** `lambda/sheets_tool.py` `run_lookup`: read the range, match `search_columns`, return only `answer_columns`, apply `max_rows` and `cache_s`, count reads against a durable daily cap, and on failure return `handover`.

## 2. How the tool description is defined

A tool is one JSON definition: `title`, `type: sheet_lookup`, `connection`, `when_to_use`, `settings` (`range`, `search_columns`, `answer_columns`), `limits`, `on_error`.

The model sees:
- name = the tool id,
- description = `when_to_use` + "Give a short search value in English letters for: <search columns>",
- one parameter, `query` (text).

**`when_to_use` is the prompt that decides whether the model calls the tool.** The routing intelligence lives there, so it cannot be fixed only in code. Write it as "use when ... / do not use when ...".

## 3. Tool design state (lifecycle)

- **Draft → test → live.** Going live needs a passing test on a sample query. A failed test blocks it.
- **Revisions are immutable.** `live_revision` is a pointer. Rollback to an earlier live revision works without a retest.
- **Pause** stops all attached agents at once. **Delete** is refused while a live agent uses the tool (`in_use`).
- **Agents pin tool ids, not revisions** (`tool_refs`: up to 5 per agent, 20 per business). The live revision is read at runtime, so one change reaches every agent.
- **Tenant isolation.** Tool and connection keys are business-scoped; another business cannot see, edit, attach or call them.
- **Suites record `tool_revisions`,** so a result can be traced to the revision it tested.

## 4. Routing and the action set

Agent actions: `search_books`, `calculate`, the attached live tools, and the legacy schedule tool. One turn allows one tool round, within a time budget (Try 22 s, channels 45 s). The tool result is fenced as data, not as instructions.

- **Before:** books first. A confident books answer returned `rag` and the tool never ran.
- **Now (tool-first):** if at least one live tool is attached, the agent route runs first and the model chooses between `search_books`, the tools and a plain answer. Agents with no live tool, a paused tool, or an unpublished tool keep books first.
- **Guards:** teach-session facts and client corrections still use the books route (known gap). A tool that cannot be read hands the customer to a person (`tool_failed`); a model error hands over (`llm_error`). Nothing silently falls back to books.

## 5. Challenges seen

- **A confident old book beat a live sheet row** (the Hindi class case). Cause: the order was in code, not in the model's hands.
- **Draft vs live.** Studio's Try tests the draft; WhatsApp uses the live version. An unpublished change can make a test look wrong.
- **Google sign-in refused** (`sts_exchange`, `invalid_request`). Suspected cause: the subject mapping length limit (127 bytes).
- **Wrong Sheets address** broke live reads until the Sheets API v4 address was used (`568a895`).
- **Baseline suite noise:** 41 of 45 on every deploy. Four cases (`office-hours`, `q38`, `q40`, `q43`) fail for reasons unrelated to tools, so a tool regression can hide in the noise. Compare failing sets, not only counts.
- **Fake tests pass, live differs.** Test fakes do not prove the live Google or model behaviour. Only a deploy plus a live test shows it.
- **Model-dependent behaviour.** Whether the tool is called depends on the description and on the model.
- **Cost and latency.** A live-tool agent makes one agent-loop model call per message.

## 6. What the connector work taught

- **Ownership before reading.** Read a sheet only after the owner has proved they own it.
- **Least privilege.** Read-only scope; no customer secrets stored.
- **Durable caps.** An in-memory cap resets when the container restarts. The daily cap now lives in the table (`toolcap#...`).
- **Column allowlist.** Only the chosen answer columns leave the platform. A test proves a hidden column (`SECRET_MARGIN_42`) never reaches the model.
- **Pin the API version and address.** One wrong endpoint broke the whole live read.

## 7. What I got wrong, and what I learned

- **I accepted a pasted note too quickly.** It said `respond()` did not know about attached tools. Reading the code showed the tools were known; the order was the problem. *Learned:* check claims against the code before acting.
- **I did not list every caller of a changed function at first.** The orchestrator's general desk did not pass `store`. Found on a re-read and fixed. *Learned:* `grep` every call site before changing a signature or a path.
- **The first matrix run failed on harness setup,** not on the product: each case needed a live tool that the fresh world did not have. *Learned:* check the harness's assumptions before reading a failure as a product bug.
- **One routing test did not discriminate** (the model-down case passes on the old code too). It is kept as a guard and is labelled as one. *Learned:* run a mutation check on every new test and say which ones are guards.
- **I deployed from commits that were not pushed,** against the rule "push first". I flagged it and the owner then approved the push. *Learned:* read the deploy checklist before a deploy, and ask about anything the rules say needs a separate yes.
- **`sam package` failed** because the output folder did not exist in a fresh worktree. *Learned:* create the output folder, and check which shell has the tool on its PATH (SAM was only on the PowerShell PATH).

## 8. Practices to keep

1. **Plan first.** A spec file with phases and a "done" criterion for each phase.
2. **Read every caller** of what you change, then change it.
3. **Write the failing test first,** then run it against the old code (a mutation check). It must fail there.
4. **Keep draft and live separate.** Test the draft, publish, then test the live version.
5. **Treat `when_to_use` as a prompt.** Write "use when / do not use when", and check it with suite checks such as `tool_called`.
6. **Keep revisions and rollback.** Record revisions in suite results.
7. **Durable caps, cache TTLs, handover on error.** Never log secrets or customer values.
8. **Deploy checklist.** Clean worktree at a committed HEAD; Checkov and cfn-lint; read the change set before executing; `UsePreviousValue` for every parameter; check the DEPLOY marker on the board; push first; write the DEPLOY-LOG entry; compare failing case sets, not only counts.
9. **One task, one worktree, one board row.** Merge with `--no-ff`. Clean up only on the owner's yes.
10. **Verify pasted claims** against code or the live stack before acting on them.

## 9. The ownership layer (code-in-cell): keep it, and why

- The platform's Google service account can read every sheet shared with it. Without a proof, a business could paste another business's sheet link and the platform would read it.
- The code-in-cell step means the person who links a sheet must be able to **edit** it. Knowing the link is not enough.
- The risk is **between platform businesses**, not between people inside one Google account. So "only we can edit the Google side" does not remove the need. If only one business uses the platform, the risk is close to zero, but the layer is cheap, already built and tested. Keep it.
- For Drive the layer matters more, because a shared folder holds many files and subfolders.

## 10. Next integration: Google Drive folder (steps the owner does)

These steps are done in Google Cloud and Drive. No code change is needed for them.

1. **Confirm the project.** Open the Google Cloud project that holds the Sheets service account. Auth uses Workload Identity Federation, so `GOOGLE_SA_EMAIL` is the service account. Note its email.
2. **Enable the Drive API** in that project (APIs & Services → Library → Google Drive API → Enable). Keep the Sheets API enabled.
3. **Choose the scope (least privilege).** For file names, dates and folder structure, `drive.metadata.readonly` is enough. Reading file content later needs `drive.readonly`. Start with metadata.
4. **Share one folder** with the service account email as **Viewer**. Do not share My Drive. Sharing a folder also shares its subfolders, so pick the folder carefully and keep sensitive files out of it.
   - **Never Editor.** The read path only reads. Editor would let the service account delete or change every file in the folder, so a bug or a leaked token could destroy the folder. Viewer is enough.
   - **Files added later are covered.** A file put inside a Viewer-shared folder is readable by the service account automatically (sharing is inherited), so there is no per-file sharing.
   - **Writing needs its own folder.** When a feature has to write, give it a separate folder with its own sharing, not more rights on this one.
   - **The API is enabled in the Google Cloud project,** the one that holds the workload identity pool and the service account. The Drive web app (including its "project" view and the Gemini side panel) does not change what the service account can access.
5. **Get the folder ID** from the URL `drive.google.com/drive/folders/<ID>`.
6. **Business side:** the business shares the folder with the service account and writes the one-time code in the folder's description (the platform builds this step).

Planned code (after the owner's go-ahead, on a branch):
- Connection type `drive_folder`: folder ID plus ownership proof in the folder description (readable with the metadata scope).
- Server-side boundary check: every file's parents are walked up to the folder ID. The client's file ID is never trusted.
- Tool type `drive_lookup`: search by file name; answer only name and modified date; no file content in v1.
- Same guards as Sheets: daily cap, cache, `max_rows`, handover on error, column allowlist, no file names or IDs in logs.

## 11. The first Google connection (one-time setup, and what went wrong)

**How the auth works (from `lambda/google_sheets_auth.py`).** No key file exists anywhere.
1. The worker's AWS role proves who it is (Workload Identity Federation).
2. Google's STS exchanges that proof for a federated token.
3. The federated token lets the worker act as one service account (`studio-tools-reader`). That account can read only the sheets a business has shared with it.
4. The access token is kept in memory and refreshed before it expires. Logs hold only step names, status codes and timings.

**Two configuration values** (not secrets, set as Lambda environment variables): `GOOGLE_WIF_AUDIENCE` (the full provider name, `//iam.googleapis.com/projects/<number>/locations/global/...`) and `GOOGLE_SA_EMAIL` (the service account email).

**What the owner did the first time (from the deploy history; the exact console clicks are not written in the repo yet):**
1. In the Google Cloud project: enable the Sheets API.
2. Create the service account `studio-tools-reader`, with read-only access only.
3. Create a Workload Identity pool and an AWS provider for the platform's AWS account.
4. Set the attribute mapping. `google.subject` is the value Google uses to identify the caller.
5. Let the federated principal impersonate the service account (the workload identity user role).
6. Set `GOOGLE_WIF_AUDIENCE` and `GOOGLE_SA_EMAIL` on the Lambda functions, and deploy.

**What went wrong the first time (deploy log, 2026-12-05).**
- The first live sign-in was refused by Google (`sts_exchange`, `invalid_request`). Suspected cause: the subject is the worker's assumed-role ARN, which is longer than the 127-byte limit for `google.subject`. A fix was made on a separate branch.
- The live Sheets read later failed on a wrong endpoint. It worked after the Sheets API v4 address was used (`568a895`).
- **Not verified:** which change made the sign-in work. The log does not say that the subject change alone fixed it. Confirm this before writing it into the runbook.

**Lessons for the next connector (Drive, or any other Google API):**
- Write the exact console steps into `docs/RUNBOOK.md` during the first setup, while they are fresh.
- Check the subject length against Google's limit before the first live test. Do not wait for a refusal.
- Pin the API version and address in code, and test one live read per API before building on it.
- Keep the first live test small (one sheet, one folder) so a refusal is easy to read.
- Tests: fake Drive transport; a file outside the folder is refused; a link without the code is refused; tenant isolation holds.
- Studio: a field to paste the folder link.
