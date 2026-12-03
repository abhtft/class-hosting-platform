# Embedding model migration: re-embedding a shelf without ever mixing models (2026-12-01)

Status: **plan only, nothing built.** Needs the owner's approval per phase (no code before Phase 1 starts, no deploy before the owner runs it).

## 1. The problem (read from the repo, not assumed)

A collection's embedding settings are chosen once, at `create_collection`, and stored in its `meta.json` (`embedding: {model, dims, task_types}` — `knowledge_store.py:179-188`). Nothing after that can change them:

- Per-document vectors (`docs/<id>/vectors.f16`) carry **no model tag of their own** — they are only as good as the collection's current `embedding` setting at the time they were made.
- `rebuild()` (`knowledge_store.py:229-263`) checks every document's vector length against the collection's **current** `dims` and raises `StoreError(500, "corrupt")` on a mismatch.
- So today, changing a collection's model would not migrate anything — it would **break the next upload or delete** on that shelf, with a 500 that looks like data corruption.

`embeddings.py:9-12` already names the intent ("a teacher can move a collection from Gemini to OpenRouter... by re-embedding") but nothing implements it.

## 2. Decisions (owner's answers, 2026-12-01)

| Decision point | Chosen answer | Why |
|---|---|---|
| Mixed-model search during migration | **Never.** All-or-nothing swap: search keeps serving the old model/index until every document in the shelf has been re-embedded with the new settings; then one atomic swap. | Cosine similarity across two models is meaningless, not just worse. A partially-migrated shelf must never be searched as if it were one consistent space. |
| What one migration can change | **model + dims + task_types together**, as one `embedding` settings object (the same shape already in `meta.json`). | `embeddings.py` already treats the three as one unit (they form the cache key and decide vector compatibility). No reason to split them into separate operations. |
| Who starts it | **Manual, per shelf, by the teacher/owner.** No automatic migration when the platform's default model setting changes. | Matches every other cost-incurring action in this platform: explicit confirmation, no silent spend. |
| Progress visibility | **A `migration` block inside the collection's own `meta.json`**, not a separate job-tracking store. | One source of truth per shelf; Studio can poll the same `GET /admin/books/shelves/{shelf}` it already polls for pending books, no new store. |

## 3. Schema change

`meta.json` gains one optional field, present only while a migration is running:

```json
{
  "...": "existing fields unchanged (version, index, title, embedding, thresholds, docs, passages, bytes, created, updated)",
  "migration": {
    "target": {"model": "gemini-embedding-001", "dims": 768, "task_types": false},
    "started": 1764600000,
    "docs_total": 12,
    "docs_done": ["chapter1", "chapter2"],
    "status": "running",
    "tokens": 48213,
    "cost_micro": 7232,
    "error": null
  }
}
```

New per-document file written **beside**, never over, the live one: `docs/<id>/vectors.pending.f16` (+ `.pending.meta.json` holding the target settings, so a resumed migration can tell a stale pending file from a fresh one). The live `vectors.f16` and the live index are never touched until the swap.

No change to `docs/<id>/passages.json.gz`: re-embedding reuses the text that is already chunked and stored — it never re-reads the original PDF/file. This is also why it is cheap: the embedding cache (`embeddings.py` `cache_key`) still works, it is only a cache *miss* for the new (model, dims, task_types) combination, same as any other new setting.

## 4. New `Store` methods (`knowledge_store.py`)

- `start_migration(base, model, dims, task_types)` — validates with `em.check_settings`, refuses if a migration is already running (`StoreError(409, "busy", ...)`), writes the `migration` block with `docs_total` and an empty `docs_done`.
- `migrate_step(base, limit=N)` — embeds the stored passages of up to `limit` not-yet-done documents with the target settings, writes each `vectors.pending.f16`, appends to `docs_done`. Returns the updated `meta` so a caller can tell if it is finished. Designed to be called repeatedly (see Phase 3 — the class platform's own background-job limit is 15 minutes, so this must be resumable, never one long loop).
- `finish_migration(base)` — only once `len(docs_done) == docs_total`: builds one new index generation from the `*.pending.f16` files (same atomic directory-then-pointer-swap `rebuild()` already uses), writes `meta["embedding"] = target`, clears `migration`, then — only after the new `meta.json` write is confirmed — deletes the old `vectors.f16` files and the `.pending` ones. Old vectors are never removed before the swap is confirmed (rollback safety).
- `cancel_migration(base)` — clears the `migration` block and deletes `.pending` files; the live shelf is untouched because it was never touched. (Open: do we need this for v1, or is "let it finish, it's cheap" enough? — ask the owner at Phase 2.)

## 5. New admin routes (`chatwoot_books.py` / `chatwoot_admin.py`)

- `POST /admin/books/shelves/{shelf}/migrate/estimate` — body `{model, dims, task_types}`; returns `{tokens, cost_micro}` computed from the shelf's existing passage word counts, **no embedding call made**. Studio shows this and asks the owner to confirm before calling the next route (same pattern as every other cost-confirmation in this project).
- `POST /admin/books/shelves/{shelf}/migrate` — starts it (`start_migration`), returns the fresh `meta`.
- The existing `GET /admin/books` / `GET /admin/books/shelves/{shelf}` responses gain the `migration` block when present, so Studio's existing poll loop (the one it already uses for `pending` books, `Knowledge.tsx:64-69` in the Studio repo) picks it up with no new polling code.
- `migrate_step` is driven by the platform's existing async worker (whatever already re-triggers itself for long-running shelf work), not by the HTTP request — a request must stay inside the 27-second budget.

## 6. Phases and checkpoints

### Phase 1 — `Store` methods and schema, no routes, no deploy
1. Add the `migration` field handling to `knowledge_store.py` as in section 3-4.
2. Tests in `tests/test_knowledge_core.py` / a new `tests/test_knowledge_migration.py`: start → step → finish happy path; resuming a partial migration after a simulated restart; `finish_migration` refuses if not all docs are done; a failed embed call during `migrate_step` leaves `status: "failed"` with `error` set and the live shelf still fully searchable on the old model.
3. **Done when:** tests green, nothing else in the repo changed, nothing deployed.
4. **STOP — owner reviews before Phase 2.**

### Phase 2 — admin routes (done, 2026-12-01, not deployed)
1. Wired into `chatwoot_books.py`/`chatwoot_admin.py`, reusing the existing per-business service-key scoping (no new auth model, no template change): `GET /admin/books/models` (the priced models and the platform default — not in the original list, added because Phase 4's picker needs something to populate it from), `POST /admin/books/shelves/{shelf}/migrate/estimate`, `POST` (start) and `DELETE` (cancel) on `/admin/books/shelves/{shelf}/migrate`. `shelf_summary`/`view()` now carry `embedding` and, while one runs, `migration` (target, docs_total, a **count** of docs_done, status, cost_micro, error) — Studio's existing `GET /admin/books` poll picks this up with no new polling code, as planned.
2. Tests added to `tests/test_chatwoot_books.py` (bad bodies, an unpriced model, 404 on a missing shelf, 409 on a second start or an empty cancel, the shelf unaffected while a migration is only started, and the view reflecting the new settings once `finish_migration` + `refresh_shelf` complete).
3. **Decided, not asked separately (reasonable-default, flagged here for review):** migrating a shelf is **not** blocked by `shelves_in_use` (unlike deleting a shelf) — the whole design point of the all-or-nothing swap is that a live agent's search is never degraded or mixed mid-migration, so there is nothing to protect it from.
4. **Scoping note:** the "class library vs. tenant shelf wording" open question from section 7 does not apply here — `chatwoot_books.py` only ever touches `tenant` scope (a business's own shelves); the class library is a different code path (the teacher's own portal/`knowledge-sync`) that was never planned to get a migrate route in this plan.
5. **Done when:** tests green (`test_chatwoot_books.py`, `test_chatwoot_admin.py`, `test_chatwoot_api.py`, `test_chatwoot_runtime.py`, `test_chatwoot_ctl.py`, `test_template_chatwoot.py` — all re-run, no regressions). No template change, so no `cfn-lint`/`checkov` run.
6. **STOP — owner reviews and runs the deploy (if any) themselves.**

### Phase 3 — background driver for `migrate_step`
1. Hook `migrate_step` into whatever already re-invokes itself for long shelf operations on this platform (check the existing async-worker pattern before inventing a new one).
2. Resumability test: a shelf with more documents than fit in one 15-minute window still finishes correctly across invocations.
3. **Done when:** a large shelf (simulated) migrates end to end without a human re-triggering it.
4. **STOP — owner reviews before Phase 4.**

### Phase 4 — Studio UI (separate repo, C-checkpoint, not T-checkpoint)
1. Model pill + hover tooltip per book (uses the `embedding` field already on the shelf).
2. "Re-embed this shelf" action: pick a target model from the platform's priced models (`embeddings.prices()`), show the `/migrate/estimate` cost, confirm, then poll the same way pending books are already polled.
3. **Done when:** an owner can see the model, trigger a migration, and watch it finish in Studio.

## 7. Open questions (ask before coding, not during)

- Does `migrate_step` need its own Lambda (bigger timeout budget than the request-serving one) or can it reuse `ChatwootBooksFunction`? Depends on how the existing async worker re-triggers long jobs — check that pattern first in Phase 3, don't guess.
- `cancel_migration`: build now or later (section 4)?
- Should the class-library (teacher-shared shelves) and a student's own shelves have different confirmation wording, since a library migration affects every business reading it? Likely yes — flag at Phase 2 route design.
