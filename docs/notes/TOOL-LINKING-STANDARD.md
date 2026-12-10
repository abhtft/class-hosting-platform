# Tool integration: teaching doc, standard, and what we learned

Status: 2026-12-06. Written for the owner, as a teaching doc for the whole tool-integration work: the basics, the pipeline we chose and why, how a Google connection works, the problems we hit and how we solved them, how we evaluated it, what we learned, and where to read more. The last part (section 3) is the standard for linking tools and media in Sheet and Drive.

Built so far:
- Sheet lookup tool: live on the platform (text answers from a Google Sheet).
- Drive photo list: built and tested on the platform branch, deployed to the stack (not yet live in Studio, because Studio is not published).

Items marked **(after publish)** need the Studio publish first.

---

## Part 1. The basics (words you will see again)

| Word | Plain meaning |
|---|---|
| **API** | A set of URLs and rules a service offers, so code can read or change its data. A single request to an API is an **API call**. |
| **Tool** (agent sense) | A named capability the AI model may choose to use. It has a name, a plain "when to use" text, inputs the model fills in, code that runs, and rules about who may run it. An API call is only the step inside. |
| **Agent** | An AI that answers customers. It reads its instructions, its books (documents), its media library and its tools. |
| **Function calling** | The model replies with a structured request ("call sheet lookup with query X"). Our platform runs it and gives the result back to the model. |
| **Media library** | The list of files an agent may send (uploaded brochures, photos). The model picks one with a `MEDIA:` line; the platform sends it. |
| **Service account** | A robot identity inside Google Cloud, with an email address. It has no password. People share a file with its email, and it can read only what was shared with it. |
| **Scope** | The permission a token asks for, for example "read spreadsheets" or "read Drive files". Ask for the smallest scope that works. |
| **Token** | A short-lived pass that proves an identity to an API. It expires after about an hour. |
| **File ID vs link** | A Google file has an ID (a long string). Its link contains the ID. The ID stays the same when the file is renamed. We store IDs, never links. |
| **Sharing (Viewer / Editor)** | Who can open or change a file. We always ask for **Viewer**. |
| **Range** | The part of a sheet we read, for example `Fees!A1:D200` (tab name and cells). |

---

## Part 2. The pipeline we chose, and why

```
Customer (WhatsApp)
   -> Chatwoot (the chat app; sends the message to our receiver)
   -> Agent runtime (decides: a tool, the books, or a hand-over)
        -> Tool library (the saved tool, its revision, its connection)
             -> Worker Lambda (the only part that talks to Google)
                  -> Google Sign-in exchange (identity from AWS, no key file)
                       -> Sheets API / Drive API (read only)
   <- Answer text, and a MEDIA line for photos
   -> Photo fetched from Drive only when the reply is sent, then attached
```

**Why it is built this way**
1. **Studio never talks to Google.** The owner's browser holds no Google secret. Studio asks the platform's admin API, and the platform decides.
2. **Only the worker holds a Google identity.** Fewer places can leak it. Logs hold counts and reasons, never file IDs, titles or tokens.
3. **No long-lived key file.** The worker proves its AWS identity to Google, and Google gives back a short-lived token. (See Part 3.)
4. **Tools are saved and versioned.** A tool is a revision (r1, r2...). A new revision is tested before it goes live. Agents only read the live one. A bad change never reaches customers by accident.
5. **Ownership is proven, not assumed.** A sheet or folder is linked only after the owner puts a one-time code in it.
6. **The model never invents a link.** It can only choose from items the platform gives it (a tool answer or a media item).

**Why a sheet is a tool, but a photo is a media item**
- A sheet lookup needs a question (a search value). The model asks, so it is a real tool call.
- A photo needs no question. The catalog says what each photo is for. Putting it in the media library reuses the existing `MEDIA:` path, so internal uploads and Drive photos behave the same way for the model. This was option A in our decision log.

---

## Part 3. Google connection concepts (the ones that matter here)

**Service account and sharing.** The platform reads Google files as a service account. Nobody logs in as that robot. Instead, the business shares its own sheet or folder with the robot's email as **Viewer**. This is the business's own choice, and it can be taken back at any time.

**Workload Identity Federation (WIF).** Our worker runs on AWS. Google cannot check an AWS role directly, so we set up a trust: Google accepts an AWS identity and exchanges it for a short Google token (through Google's token service, STS). Result: no service-account key file is stored anywhere in our code or config.

**Impersonation.** The exchanged token is used to act as the service account for one request. The worker asks for one scope at a time (`spreadsheets.readonly` for sheets, `drive.readonly` for Drive). Tokens are cached per scope and refreshed when they expire.

**Scopes.** Read-only scopes only. The platform never asks to write to a Google file.

**Files, folders and parents.** A Drive file belongs to folders through "parents". To prove a photo is inside the shared folder, we walk up its parents, breadth-first, at most 10 levels, and stop on loops. If a parent is not visible to the robot (for example the owner's My Drive root), that branch ends and the photo counts as outside the folder.

**Ownership proof.** A one-time code, 8 characters, valid 30 minutes, 5 tries. The code is bound to the business and the file, so another business cannot reuse it. For a folder, the code must be one of the words in the folder's description.

**Quotas and caching.** Google limits how many reads a project may make. Our sheet reads are cached for about 60 seconds and capped per business per day, so one busy chat cannot use up the quota for everyone.

**Practical rule.** When Google refuses, first check the sharing (is the robot's email on the file as Viewer?), then the file ID (not the link), then the scope.

---

## Part 4. Challenges we faced, and how we solved them

| # | Problem | Cause | Solution | Lesson |
|---|---|---|---|---|
| 1 | Folder code did not match when the description had other words | We compared the whole description to the code | Accept the code as any one word of the description; sheet rule unchanged | Match the exact thing you need, not the whole text |
| 2 | Folder connection showed "sheet: none" and broke the screen | Stored both sheet and folder keys | Store only the key of the connection's own kind | One record, one kind |
| 3 | Photo check failed with "not found" when the owner's My Drive root was invisible | The walk treated a hidden parent as an error | A hidden parent ends that branch; the answer is "outside folder" | An invisible parent is a boundary, not a crash |
| 4 | Test stub called with the wrong arguments | The stub did not match the real HTTP call (url, headers, body, timeout) | Fixed the fake to match the real signature | A fake must copy the real interface |
| 5 | A docstring was pushed out of place by a new line | Inserted code above the docstring | Moved the call under the docstring | Read the file after an edit |
| 6 | Our branch no longer contained main's latest commit | Main moved ahead during the work | Merged main into the branch, ran tests again | Keep branches close to main |
| 7 | Another session's uncommitted changes sat in the shared Studio folder | Two sessions shared one folder | Worked in its own worktree; never touched their files | One session, one worktree |
| 8 | The admin test route could not test a Drive tool at all, so the tool could never go live | The route and worker only knew sheet tools | Added a photo test path (check the folder and first photos, download nothing) | A test path is part of the feature, not an extra |
| 9 | Settings test failed on a number in code | A new constant was not in the registry | Listed it as a fixed value with a reason | Every number needs a home |
| 10 | Owner saw a Drive view link, not a photo | The old sheet tool relays a link from a cell; the photo tool was not live | Explained; the photo path was built as a separate media source | Know which tool answered (the Try badge shows it) |
| 11 | Live Google sign-in refused (`sts_exchange`, `invalid_request`) | Provider mapping for the identity was wrong (log: next suspect `google.subject` mapping, ARN longer than 127 bytes) | Fixed and deployed; live sheet read works after the Sheets API address fix (`568a895`) | Read the exact error code from the provider |
| 12 | Live suite drops after a deploy (41 to 40 of 45) | Model answers vary; one case was flaky before | Logged; `q41` still to check | A failed case is a signal to read, not a reason to guess |

---

## Part 5. Evaluation: how we know it works

**Automated tests (no AWS, no Google)**
- Full platform suite: 72 steps, all pass (`node tests/run.mjs`). A spec check keeps the step count in the spec document equal to the test steps.
- Drive photo tests use fake Google and fake Chatwoot. They cover: folder proof, wrong or expired code, folder depth limit, parent loop, file outside the folder, file not in the catalog, video refused, file over 10 MB, file renamed to .jpg (not a real photo), logs without IDs or tokens, and the owner's photo test.
- Mutation checks: we broke the code on purpose (7 ways in each test file). Every break was caught by a test. That is how we know the tests check something real.

**Live tests**
- Live suite on the agent `shop`: 41 of 45 before the Drive deploy; 40 of 45 after. The must case `office-hours` has failed since the tool-first deploy. Failing `should` cases: `q38`, `q40`, `q41`, `q43`.
- Real Google checks: the test sheet read works live; the folder and photo path are **not yet tested live** (waits for Studio publish).

**What the evaluation does not cover yet**
- Real customer messages with photos on WhatsApp.
- Photo sending limits under many customers at once.
- Quality of the model's choice of photo (the use-when text is what it reads).

**How to judge a change next time:** run the unit tests, deploy with a plan that shows no replacements, run the live suite, then read every failed case in the log before you decide anything.

---

## Part 6. Insights (what we learned)

1. **A tool is a contract, not a call.** The valuable part is the name, the "when to use", the limits and the test. The API call is the smallest piece.
2. **Put facts and files in different places.** Facts change and need a question (sheet lookup). Files need only a rule (media item). Mixing them makes both harder.
3. **The model must never be the source of a link or an ID.** The platform gives it items; the platform checks them when sending.
4. **Prove ownership once, at the start.** A code in a sheet cell or a folder description is simple and visible to the owner.
5. **Refuse quietly for the customer, loudly for the owner.** The customer gets the text answer. The owner sees the reason in the test and the logs (kind, step, status, no IDs).
6. **Test paths are part of the feature.** Without a test, a tool can never go live, and nobody knows why.
7. **Identity without keys.** Trust the cloud identity, not a file of secrets. Ask for read-only scopes.
8. **Live tests find what fakes cannot.** Sign-in errors and API address mistakes appeared only live. Keep both: fakes for logic, live runs for the real service.
9. **Deploy plans are checked, not trusted.** Read the plan (adds, removes, replacements) before applying. Run the live suite after.
10. **Keep one session per worktree.** Shared folders cause conflicts that look like code bugs.

---

## Part 7. The standard for linking tools and media (for the owner's use)

### 7.1 Setup, in this order
1. **Drive folder layout.** One root folder for the agent's media. Two folders only are linked: `Photos` and `Documents`. Old files go to `Archive`, outside both.
2. **Sheet layout.** One Google Sheet named `<Business> - Agent data`, one tab per topic: `Fees`, `Schedule`, `Media`. Row 1 holds the column names exactly as the tool expects.
3. **Sharing (always).** Share the folder and the sheet with the service account address shown in Studio, as **Viewer**. Never Editor. Never "Anyone with the link" for private files.
4. **Ownership.** Sheet: code in cell A1 of a tab named `Studio check`, then confirm. Folder: code in the folder's description, then confirm. One connection per sheet or folder.
5. **Internal media.** Upload the few fixed files in Studio (Photos and files). Name them for the customer's words, and add a "when to send" line.

### 7.2 Sheet lookup tool (facts)
- Sheet connection: the Agent data sheet. Range: one tab, for example `Fees!A1:D200`.
- Search column: what the customer asks for (for example `Course`).
- Answer columns: only what the customer needs. Never private or staff columns.
- When to use: 10 to 300 characters, in plain words, a real situation.
- Max rows: 5 to 10. On error: hand over to a person (the default).
- Link columns: only for documents meant to be public, after checking the file's sharing.

### 7.3 Photo list tool (pictures, **after publish**)
- Drive connection: the `Photos` folder. Catalog connection: the sheet, tab `Media`, range `Media!A1:D100`.
- Catalog row: `file_id | title | use_when | keywords`. `file_id` is the Drive file ID (not the link). `use_when` is a concrete situation ("customer asks to see the classroom or campus").
- Max photos per message: 2 to 3.
- Test before live: Check photos must show "Ready to send" for each photo you expect the agent to send.

### 7.4 Internal media (fixed files)
- Upload in Studio. Name for the customer's words ("Fee structure 2026", not "scan_final_v3").

### 7.5 Where does a thing go?

| Customer asks for | Put it in | Expected reply |
|---|---|---|
| The fee of a course | Sheet `Fees` tab | Text with the fee |
| The fee chart as a picture | Drive `Photos` + `Media` row (or internal, if one file) | The picture |
| The brochure | Internal library (or Documents with a public link) | The file or link |
| Class timings | Sheet `Schedule` tab | Text |
| Address or phone | Agent instructions | Text |
| Inside view of the campus | Drive `Photos` + `Media` row | Up to 3 photos |
| Something in no source | Nothing | Hand over to a person |

### 7.6 Test standard (before every publish)
Run in Studio's Try, on the WhatsApp channel:
1. A fee in the sheet: text with the right fee.
2. A course not in the sheet: hand over or "not found", no invented fee.
3. A photo listed in `Media`: the photo after the text (**after publish**).
4. A photo not listed: text only, no photo, no link (**after publish**).
5. A file outside the folder or a video: no photo (**after publish**).
6. The same photo asked twice: no second copy (**after publish**).
7. An internal file: the file.
8. Ask for a person: hand-over message.
Repeat lines 1, 3 and 7 on the live WhatsApp number before telling customers.

### 7.7 Maintenance (monthly)
- Replace a photo: change the picture in Drive and keep the file (same `file_id`).
- New photo: add a `Media` row. Delete a row only after the file is no longer used.
- Never delete a file still listed in `Media`.
- Change a fee: change the `Fees` row. The read is cached for about a minute.

### 7.8 Limits to keep in mind
- Photos go out as a second message after the text.
- JPEG, PNG, WebP, GIF; up to 10 MB each. Videos are not sent.
- The model never sees the photo, only the title and the use-when text.
- A missing or unshared file is not sent; the customer gets the text only.
- Orchestrator agents (with departments) do not get Drive photos yet.
- Sheet reads are capped per day per business.

### 7.9 Review checklist (owner, before going live)
1. Folders and sheets are shared as Viewer with the service account, not Editor.
2. No private file is in a folder linked to an agent.
3. Every sheet and folder shows "Verified" in Studio.
4. Every "when to use" is a real situation, not a keyword list.
5. Answer columns hold no private data.
6. Each photo in `Media` has a clear title and use-when text.
7. The test in 7.6 passes (after-publish lines once Studio is live).
8. Fixed facts in the agent's instructions match the sheet.
9. Someone else tested on WhatsApp, not only the owner.
10. Monthly maintenance has an owner and a day.

---

## Part 8. Open items

1. Studio: merge `feat/drive-media` into Studio `main` and publish, after the other session returns its folder to `main`. Needs the owner's yes.
2. Live photo test (guide: `docs/notes/DRIVE-MEDIA-TESTING-GUIDE.md`).
3. Live suite case `q41` ("not refundable") and `office-hours`: read the failures before changing anything.
4. Known v1 limits: photos only; no orchestrator photos; catalog range typed by hand; no daily cap on photo downloads.
5. Push of later commits to origin needs the owner's yes.

---

## Part 9. References (read these to go deeper)

Google (verify the links once; written from memory of the official docs):
- Service accounts: https://cloud.google.com/iam/docs/service-accounts
- Workload Identity Federation: https://cloud.google.com/iam/docs/workload-identity-federation
- Federation with AWS: https://cloud.google.com/iam/docs/workload-identity-federation-with-other-clouds
- Service account impersonation: https://cloud.google.com/iam/docs/service-account-impersonation
- Sheets API, values.get: https://developers.google.com/sheets/api/reference/rest/v4/spreadsheets.values/get
- Sheets API usage limits: https://developers.google.com/workspace/sheets/api/limits
- Drive API, files.get: https://developers.google.com/drive/api/reference/rest/v3/files/get
- Drive API scopes: https://developers.google.com/drive/api/guides/api-specific-auth
- Drive usage limits: https://developers.google.com/workspace/drive/api/guides/limits
- Sharing files in Drive: https://support.google.com/drive/answer/2494822

Agents and tools:
- Tool use (function calling) overview: https://docs.anthropic.com/en/docs/build-with-claude/tool-use

Project docs (in this repo):
- Drive testing guide: `docs/notes/DRIVE-MEDIA-TESTING-GUIDE.md`
- Drive plan and spike: `docs/notes/DRIVE-MEDIA-PLAN.md`, `docs/notes/DRIVE-MEDIA-SPIKE.md`
- Handoff: `docs/notes/DRIVE-MEDIA-HANDOFF.md`
- Decisions (2026-12-06): `docs/DECISIONS.md`
- Deploy log and runbook: `docs/DEPLOY-LOG.md`, `docs/RUNBOOK.md`
- Tool-first routing guide: `docs/notes/TOOL-FIRST-TESTING-GUIDE.md`
