# Data source plan: one interface for many kinds of business data

Status: PLAN ONLY, waiting for the owner's approval (2026-12-06). Nothing here is built yet.
Read with: `docs/notes/TOOL-INTEGRATION-LEARNING.md` (what the Google connector taught us), `docs/notes/TOOL-FIRST-ROUTING.md` (how agents choose tools), `docs/notes/TOOL-FIRST-TESTING-GUIDE.md`.

## 1. Problem

Today the only way a business gives its live data to an agent is a Google Sheet, shared with the platform's service account, with a code-in-cell ownership proof. That works for businesses that already live in Google. It does not work for businesses that keep data in Excel files, Tally, Zoho, Shopify or their own software, and it asks non-technical owners to share files with a service account.

The agent side is already generic: a tool has a `when_to_use` prompt, a query, answer columns, limits and `on_error`, and the model decides when to call it. Only the **source** is tied to Google Sheets (`CONN_TYPES = ("google_sheet",)`, `TOOL_TYPES = ("sheet_lookup",)`, and `library_tools` dispatches on `sheet_lookup`).

## 2. Goals

1. One **data source interface**, so a new source is an adapter, not a rewrite of the agent or the tool library.
2. Google Sheets becomes the first adapter, with **no change in behaviour** (existing tests stay green, unchanged).
3. A **CSV and XLSX upload** source, so any business can start without a Google account.
4. Same guards for every source: daily cap, cache, row and column limits, column allowlist, handover on error, no values in logs.
5. Keep the test standard: each phase has a "done" check, and each new guard gets a mutation check.

## 3. Non-goals (for now)

- Write actions (book a slot, change an order). They need a confirmation step and an audit trail. Planned later, separately.
- Live sync from Tally, Zoho, Shopify or custom systems. Each would be its own adapter later, with its own approval.
- Reading PDFs or Word files as data. Books (RAG) already cover documents.

## 4. The interface (proposed)

A source has five operations. Names are a proposal, to be settled in phase 1.

| Operation | What it does | Sheets adapter (today) | Upload adapter (new) |
|---|---|---|---|
| `connect(config)` | creates a connection record in state `pending` | sheet link → sheet ID | file received → stored, state `pending` |
| `prove(connection)` | proves the business controls the source | code written in a cell, then confirm | not needed: the upload is made by the logged-in business (its own key) |
| `structure()` | lists tabs or sheets and the header row | tabs, headers | sheets in the file, headers |
| `search(spec, query)` | finds matching rows for one query | `run_lookup` | the same search, over stored rows |
| `status()` | paused, failed, last updated | live check | last upload time, row count |

`search` returns only the answer columns, with the same `max_rows` and `max_chars` limits, so the model sees the same shape whatever the source.

## 5. Phases and "done" checks

### Phase 1: the interface, with Sheets moved behind it (no behaviour change)
- Define the source interface and register the Sheets adapter.
- `tool_library.py` and `chatwoot_agent.library_tools` dispatch on the source kind; `sheet_lookup` stays as an alias.
- **Done when:** `python tests/test_tool_library.py`, `test_chatwoot_agent.py`, `test_chatwoot_runtime.py` and `node tests/run.mjs` pass **without editing any existing expectation**.

### Phase 2: a generic tool type
- Add `lookup` as the tool type for any source. Existing `sheet_lookup` tools keep working.
- **Done when:** a new `lookup` tool over the Sheets source behaves exactly like `sheet_lookup` in the matrix (13 cases) and in the Try test.

### Phase 3: the CSV/XLSX upload source
- Upload goes to a private S3 prefix per business (no public access, encryption on). **Check first** whether an existing bucket or prefix can be used; a new bucket is a cost decision, so ask before creating it.
- Parse with hard limits: file size, number of rows, number of columns. Refuse anything over the limit with a plain message.
- Every cell is text. Formulas are never evaluated (an `=` cell is kept as text).
- Each upload is a **new revision**, like tools. The previous revision stays for rollback. The answer can say when the data was last updated.
- Delete: the business can delete an upload, and its revisions go with it.
- **Done when:** fixtures cover: a valid CSV, a valid XLSX, a file over the size limit (refused), too many rows (refused), a formula cell (kept as text), a file of another business (refused), a deleted upload (no longer searchable).

### Phase 4: Studio screens
- Upload button, a preview of headers, a choice of search columns and answer columns, a "last updated" line.
- **Done when:** the owner can do the whole flow in Studio without the command line, and the test chat shows the answer.

### Phase 5: pilot with 3 to 5 real businesses
- For each business, record: the questions customers ask, answers from the data, wrong answers, handover rate, and what they wanted that the bot could not do.
- **Done when:** a written pilot report with the top five missing things. The next priorities come from it, not from guesses.

## 6. Risks and how we handle them

- **Stale data.** The business forgets to upload. Mitigation: "last updated" in the tool result, and a reminder in the Studio screen.
- **Personal data in uploads.** Customer lists may be uploaded by mistake. Mitigation: column allowlist (only chosen answer columns reach the model), retention rules, deletion on request.
- **Upload abuse or cost.** Mitigation: size and row limits, daily caps, S3 lifecycle rules.
- **Formula or injection tricks in cells.** Mitigation: all cells are text, formulas are never run.
- **Wrong column chosen.** Mitigation: the Studio preview shows real rows before saving, and the tool's test lookup must pass before going live (same rule as Sheets).
- **Model over-calls or under-calls** the tool. Mitigation: `when_to_use` written as "use when / do not use when", suite checks with `tool_called`, and the pilot.

## 7. Decisions the owner must make

1. **First after Sheets: CSV/XLSX upload (recommended), or Drive folder search?** Upload reaches more businesses. Drive needs Google accounts and folder sharing.
2. **Upload limits:** maximum file size (suggested 5 MB) and maximum rows (suggested 10,000 per sheet).
3. **Retention:** how long an upload is kept after it is replaced (suggested: the previous revision for 30 days, then deleted).
4. **Pilot businesses:** which 3 to 5 businesses, and who will upload their data.
5. **Cost approval:** any new S3 bucket or other billable resource needs your yes before creation.

## 8. Documentation to update when built

- `docs/ARCHITECTURE.md`: the source interface and where each adapter lives.
- `docs/DECISIONS.md`: one entry per decision above, with the reason.
- `docs/RUNBOOK.md`: how a business uploads data, how to debug a rejected file.
- `CHANGELOG.md`: "Unreleased" entry per phase.
- `docs/notes/TOOL-INTEGRATION-LEARNING.md`: add what each phase taught us.

## 9. How this plan is executed

One phase at a time, each on its own branch in a worktree (`feat/data-source-1`, `feat/data-source-2`, and so on). Each phase ends with the done check, a commit, and a short report to the owner. Merge, push and deploy need the owner's yes, one by one.
