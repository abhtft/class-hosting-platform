# F-rehearsal-critical: fix the faults that lose a lead, lose files or break a site

**PRs:** #205 (plan), (build)

Planned on 2026-12-25 from the end-to-end rehearsal on the live platform (3.2.1). Checked against `develop` at `dd9ba76`. All decisions are taken; do not reopen them.

Size: one night, three checkpoints. **Build all three in the same run.** This is the only plan that must be in the release before the account move.

## Priority tags

| Tag | Meaning |
|---|---|
| **Critical** | A lead or a file is lost, or visitors see a broken site |
| **High** | Someone is told something wrong, or cannot rely on the feature |
| **Medium** | Works with a workaround; costs the owner or client time |
| **Low** | Wording or looks |

## The faults

| ID | Tag | Fault |
|---|---|---|
| C1 | Critical | Client app "Add lead" does not save a new person |
| C2 | Critical | A live chat runs tools in practice mode while Traces is on: the bot says "saved" and saves nothing |
| C3 | Critical | The daily clean-up deletes the archive of an expired project |
| C4 | Critical | After a publish from chat, `/api` answers 404 `no_backend` until someone opens the site's status |
| C5 | Critical | A mobile number typed in website chat is lost: the hand-over fires first, and nobody watches that chat |

## CP1: missing permissions (C1, C3)

### C1 Add lead

- **Cause (seen in live logs):** `DeployFunction` gets AccessDenied on `dynamodb:PutItem` on the leads table. `template.yaml` allows PutItem there only for `leadbiz#*` and `leadmember#*`. `lead_clients.client_add` calls `leads.new_lead`, which writes `lead#...` and `person#...` items.
- **Fix:** allow PutItem for the keys `client_add` writes. Then check **every** leads-table call reachable from `DeployFunction` against the template and fix any other gap the same way.
- **Also:** an unexpected error in the client app's API must answer JSON with the CORS headers, so the page shows a message and not "Failed to fetch".
- A person who already exists must give one clear result: updated and reported as updated, never an error after a write.

### C3 Daily clean-up

- **Cause:** `app.archive_site` moves `sites/<name>/` to `archive/<name>/`, then `alias_of` reads `slug#<name>` from the tokens table. `SweeperFunction` may GetItem only `extras#*` and `ra#*`, so it raises. The Lambda retry finds `sites/<name>/` empty, treats every archived file as a "leftover" and deletes it.
- **Fix, all three:**
  1. Give `SweeperFunction` `dynamodb:GetItem` on the tokens table (it can already Scan the whole table, so nothing new becomes visible).
  2. `archive_site` looks up the public name **before** it moves or deletes anything.
  3. When `sites/<name>/` has no files, `archive_site` must not touch `archive/<name>/`. The project is still marked archived, and the preview and public-name copies are still handled.
- Walk the whole `sweep` path for other calls the role does not allow.

### Tests for CP1

- A sweep that fails after the move, then runs again, leaves every archived file in place.
- A sweep of a project with no files marks it archived and deletes nothing in `archive/`.
- A test that reads `template.yaml` and fails when `DeployFunction` cannot write the lead keys, or `SweeperFunction` cannot read `slug#` and `tok#`. Both faults passed the old tests, which do not check permissions.

## CP2: leads from chat (C2, C5)

### C2 Practice mode on live

- **Cause:** `chatwoot_api.compose` passes `explain=deps.traces is not None` to `answer_any`; that reaches `_dry` in `chatwoot_runtime`, and `chatwoot_agent` then uses the dry sender for built-in tools.
- **Fix:** recording a trace and practice mode are two separate things. Only test runs (test suite, "Try", routing checks) are practice. A real customer's message, on WhatsApp or website chat, always runs tools for real.
- **Test:** with traces on, a real website turn and a real WhatsApp turn each save the lead; a test-suite run saves nothing.

### C5 Website chat (owner's decision, 25 Dec: "take the number, promise a call")

Applies to the **website channel only**. WhatsApp behaves as today.

- When a visitor's message holds a mobile number and the bot collects leads (it has a save-lead tool, or `warm_lead` is in `handover_on`), **the platform saves the lead itself**, before any hand-over and without waiting for the model to call a tool: site of this chat, level Hot, the message, source website chat, the chat's campaign.
- Skip the save when the same message refuses it ("number save mat karo", "don't save", and the Hindi forms), and answer without saving.
- A repeat number updates the same person, as other sources do.
- The reply says the team will **call** the visitor. On the website, no reply may promise that someone will write in this chat.
- For `warm_lead` words without a number, and for `person_asked`, `complaint` and `distress`: ask for name and mobile number and say the team will call. Keep the existing hand-over record and notice to the team.
- Sentences follow the bot's language (English, Hindi, Hinglish).
- **Tests:** number then hand-over order; refusal; repeat number; WhatsApp unchanged; bot without lead collection unchanged.

## CP3: backend after publish (C4)

- **Cause:** a chat publish or undo sets the backend's state to `creating`. Only `site_status` and the portal call `backends.advance`, and `gateway` answers 404 `no_backend` for any state other than `ready`.
- **Fix, both:**
  1. A backend that has been ready before keeps being served while an update is in progress (Lambda serves the old code until the update ends). This holds for preview too.
  2. Chat publish and undo wait, within the function's time limit, until `advance` reports `ready` or `failed`, and say which in the reply. If time runs out, say the backend is still starting.
- A first publish that is not ready yet must not be reported to the visitor as "This site has no backend"; answer that it is starting and to try again.
- No new permission for the gateway.
- **Tests:** republish keeps `/api` answering; first publish reaches `ready` without anyone asking for status; a failed update is reported.

## Rules for the night

- Build CP1, CP2, CP3 in order, one commit or more each, tests with each. If the night ends early, the next run starts at the first unbuilt checkpoint.
- A gap in this plan: take the safest choice that can be undone and list it under "Choices made at night".
- Change `template.yaml` only for the permissions above. Run Checkov; record any new exception in `.checkov.yaml` with a reason.
- Never run AWS commands, deploy, release, restore or delete anything on an account.
- No new package. Keep the change small: no refactoring of code around the fix.
- Add the CHANGELOG entry, and update `docs/` where behaviour changes (website chat hand-over, leads).
- Write "How to test" at the end of this file, with steps for the dev platform.

## Not in this plan

Everything else from the rehearsal is in `F-rehearsal-fixes` (platform) and `F-rehearsal-studio` (Studio repository). Do not pull it in here.

## Owner steps (not for the night)

1. Merge only this build PR first, release it and use that release for the account move. Merge the other rehearsal PRs after the move.
2. The apply changes IAM permissions: review the change set.
3. Before the move: extend any client project close to expiry, and restore (or give up) the files already deleted by C3. The private report names both. Old file versions are kept 30 days and probably do not travel in an account transfer.

## How to test

(the night writes this)
