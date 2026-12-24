# F-answer-sources: shared corrections and the book list of each version

> **Checked 25 Dec 2026 (weekly docs run):** built in #166, released in 3.1.0, applied on dev. Prod still runs 3.0.1 in the old account; the 27 Dec move installs `main` (3.1.0) in the new one.

Status: **PR open.** Written 23 Dec 2026. Studio 2.0 Phase 2, the platform part. The Studio part is in the Studio repository (F-studio2-quick-wins,
F-studio2-answer-sync). The full plan is the "Studio 2.0 build plan" Claude Doc, section "Answer sources".

## Why

- A front desk and each of its departments keep their own corrections, so a new fee has to be taught in every bot.
- Books are shared and change live, but a version keeps only shelf names, so nobody can tell which books a version was tested with.

## What this PR builds

| Item | Where | What it does |
|---|---|---|
| Shared corrections | `lambda/chatwoot_api.py` (`with_front_desk_extras`, in `orchestrate`), setting `chatwoot.shareCorrections` | With the setting at 1, the department that answers gets its front desk's corrections added to its own. One list: the usual relevance and newest-first rules choose between them, and a text the desk already has is not repeated. 0 (the default) changes nothing. Quick topics are not touched. |
| Book list per version | `lambda/chatwoot_admin.py` (`books_snapshot`, `put_version`, version `GET`) | A new version keeps `books`: for each of its own shelves, the ids and added dates of the books on it at publish time, read from the books index. The class library and shelves the index does not hold get no entry; a read that fails never stops a publish. `GET .../versions/{n}` returns `books` when there is one. Nothing changes for versions published before. |

## Not in this PR (later, the owner decides)

- Better reading of PDFs (headers and footers, tables, two-column pages, Hindi): needs the gold set first (Studio 2.0 plan, Phase 0).
- A check that flags book passages contradicting a correction (the consistency check).
- Teach's review screen (T-C).
- Studio showing the version's book list against today's books (uses the new `books` field).

## How to try it (dev)

1. `plan`, `apply`. Publish a new version of an agent that reads a shelf: `GET /admin/agents/<name>/versions/<n>` has `books`.
2. Set `chatwoot.shareCorrections` to 1 in Settings. Give a front desk a correction, then ask one of its departments about it in Studio's Try tab.
