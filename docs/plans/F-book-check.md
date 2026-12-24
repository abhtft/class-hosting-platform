# F-book-check: book passages that contradict a correction

> **Checked 25 Dec 2026 (weekly docs run):** built in #169, released in 3.1.0, applied on dev. Prod still runs 3.0.1 in the old account; the 27 Dec move installs `main` (3.1.0) in the new one.

Status: **PR open.** Written 23 Dec 2026. Studio 2.0 Phase 2 ("Answer sources", syncing rule 2). Studio's button is in the Studio repository.

## Why

A correction wins over the books only when it matches the customer's question. Asked in other words, the agent can still answer from an old book passage. The consistency
check compares the editable texts with the corrections but not the books.

## What it does

- `POST /admin/agents/{name}/book-check` with `{"version": n}` or `{"config": {...}}` (the editor's draft), the same shape as the consistency check.
- The worker (`kind: "book_check"`) takes the version's newest corrections (`chatwoot.bookCheckMaxCorrections`, 10), searches the version's own shelves once for each, keeps the best
  `chatwoot.bookCheckHits` (2) passages per correction and asks the model once which passages state something a correction contradicts (`chatwoot.bookCheckMaxTokens`, 800).
- Answer: `{"findings": [{"correction", "title", "page", "shelf", "quote", "why"}], "checked", "spent_micro"}`. A quote must be word for word in its passage or it is dropped.
- Nothing is changed. The searches and the call count against the business's month; with no correction or no passage found, the model is not asked.

## How to try it (dev)

`plan`, `apply`; in Studio, on an agent with a correction that disagrees with one of its books, press **Check the books** on the Corrections card.
