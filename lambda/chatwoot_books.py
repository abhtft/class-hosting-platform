"""Books for a business's agents (plan: docs/notes/KNOWLEDGE-TAB-PLAN.md): the owner adds, reads and removes the PDFs and text files an agent answers from, in Studio, without the teacher's command.

The shelves are the same ones the teacher's `knowledge-sync` writes (knowledge/tenant/<tenant>/<shelf>/ in the sites bucket), so what is already there simply shows up. Three parts:

  * the INDEX, one item `books#<tenant>` in the adapter's table: for every shelf its title, passage count and books (id, name, type, pages, passages), and `pending` books that are being added
    (uploading, queued, reading, failed). The admin function reads and writes only this item (and signs upload forms); it never touches the shelves, so its permissions stay small.
  * the BOOKS FUNCTION (ChatwootBooksFunction, `handler` below): the only writer of the shelves. It reads an uploaded file, cuts it into passages, embeds them (the cost counts against the
    business's month), stores them and updates the index; it also removes a book or a shelf, builds the index from the shelves that are already there (`reindex`) and returns a book's first passages.
  * the pure rules here: names, types and limits, the index changes, what an upload may be.

A file the owner uploads goes to chatwoot-books/<tenant>/<book id>/<name> first and is deleted as soon as it was read (or refused). Once read, a copy of the owner's file is kept next to
its passages (knowledge/tenant/<tenant>/<shelf>/docs/<doc>/original.<ext>) so Studio can show the book as it was written; it goes when the book or its shelf is removed or replaced (the
whole docs/<doc>/ folder is deleted). Nothing here keeps a customer's words.
"""
import hashlib
import json
import os
import re
import time
import uuid

import platform_settings

MAX_BOOKS = platform_settings.value("chatwoot.bookMaxBooks")
MAX_SHELVES = platform_settings.value("chatwoot.bookMaxShelves")
PREVIEW = platform_settings.value("chatwoot.bookPreviewPassages")
STALE_UPLOAD_SECONDS = platform_settings.value("chatwoot.bookStaleUploadMinutes") * 60
PREFIX = "chatwoot-books/"
EXTENSIONS = ("pdf", "txt", "md", "markdown", "html", "htm", "text")
UPLOAD_SECONDS = 900
ORIGINAL_SECONDS = 600  # how long a view or download address of a book's original file works
ORIGINAL_TEXT_BYTES = 400_000  # a text, Markdown or HTML original up to this size is also sent as text, so Studio can show it formatted
ORIGINAL_MIME = {"pdf": "application/pdf", "txt": "text/plain", "text": "text/plain", "md": "text/markdown", "markdown": "text/markdown", "html": "text/html", "htm": "text/html"}
SHELF = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}")
_NAME_UNSAFE = re.compile(r"[^A-Za-z0-9._-]+")


class Invalid(ValueError):
    pass


def index_key(tenant_id):
    return f"books#{tenant_id}"


RESERVED = ("pending", "shelves", "search", "refresh", "upload-url")  # words the routes use


def clean_shelf(name):
    if not isinstance(name, str) or not SHELF.fullmatch(name) or name in RESERVED:
        raise Invalid("A shelf name is lowercase letters, digits, - and _ (up to 40 characters), and not " + ", ".join(RESERVED) + ".")
    return name


def safe_filename(name):
    """The file name as it is kept: letters, digits, dots, dashes (the original is shown to the owner as given, cut)."""
    return (_NAME_UNSAFE.sub("_", str(name)).strip("_.") or "book")[:100]


# ---------- the index ----------

def change_index(store, tenant_id, change, now):
    """Apply change(index) -> result to the business's index with a conditional write, a few tries on a lost race; Invalid from `change` stops it. Returns what `change` returned."""
    key = index_key(tenant_id)
    for _ in range(6):
        item = store.get(key)
        index = {"shelves": dict((item or {}).get("shelves") or {}), "pending": dict((item or {}).get("pending") or {})}
        result = change(index)
        updated = {"tenant_id": tenant_id, "shelves": index["shelves"], "pending": index["pending"], "rev": (item["rev"] + 1) if item else 1, "updated_at": now}
        if (store.replace_if(key, updated, "rev", item["rev"]) if item else store.claim(key, updated)):
            return result
    raise Invalid("The books of this business were changed at the same moment. Try again.")


def live_pending(pending, now):
    """The pending books worth showing: an upload that never started is dropped after the stale time; the rest stay until they are done or removed."""
    return {k: v for k, v in pending.items() if not (v.get("status") == "uploading" and now - int(v.get("at") or 0) > STALE_UPLOAD_SECONDS)}


def shelf_summary(meta):
    """What the index keeps of one shelf, from its meta.json."""
    docs = [{"id": d["id"], "name": d.get("source") or d.get("title") or d["id"], "title": d.get("title") or d["id"], "type": d.get("type"), "pages": d.get("pages"), "passages": d.get("passages"), "added": d.get("added")}
            for d in meta.get("docs", []) if isinstance(d, dict) and d.get("id")]
    summary = {"title": meta.get("title") or "", "passages": int(meta.get("passages") or 0), "docs": docs, "updated": int(meta.get("updated") or 0), "embedding": meta.get("embedding")}
    migration = meta.get("migration")
    if migration:
        summary["migration"] = {"target": migration["target"], "docs_total": migration["docs_total"], "docs_done": len(migration["docs_done"]),
                                 "status": migration["status"], "cost_micro": migration["cost_micro"], "error": migration.get("error")}
    return summary


def view(item, now):
    """What Studio gets: {"shelves": [{"name", "title", "passages", "books": [...], "embedding", "migration"?}], "pending": [...], "limits": {...}} (nothing but names and numbers)."""
    item = item or {}
    shelves = []
    for name, s in sorted((item.get("shelves") or {}).items()):
        shelf = {"name": name, "title": s.get("title", ""), "passages": s.get("passages", 0), "books": s.get("docs", []), "embedding": s.get("embedding")}
        if s.get("migration"):
            shelf["migration"] = s["migration"]
        shelves.append(shelf)
    pending = [{"id": bid, **{k: p[k] for k in ("shelf", "name", "status", "error", "size", "at") if k in p}} for bid, p in sorted(live_pending(item.get("pending") or {}, now).items(), key=lambda kv: kv[1].get("at", 0))]
    return {"shelves": shelves, "pending": pending, "limits": {"max_books": MAX_BOOKS, "max_shelves": MAX_SHELVES, "max_file_mb": max_file_mb(), "types": ["pdf", "txt", "md", "html"]}}


def max_file_mb():
    return platform_settings.value("knowledge.maxFileMB")


def count_books(index, now):
    return sum(len(s.get("docs", [])) for s in index["shelves"].values()) + len(live_pending(index["pending"], now))


# ---------- an upload ----------

def upload_form(store, files, tenant, body, now):
    """Where the owner's browser may send one book: {"book_id", "upload": {url, fields...}, "max_bytes"}, or Invalid. The book is recorded as `uploading` first (so it is counted and
    shown), the form is limited to the size announced. With "replace" (an existing book's id on that shelf), this is an update: the shelf and book limits are not checked (the count does
    not grow) and, once the new file is read, that book is removed regardless of its file name."""
    tenant_id = tenant["tenant_id"]
    if not isinstance(body, dict) or set(body) - {"shelf", "filename", "size", "replace"}:
        raise Invalid('Send {"shelf": "library", "filename": "fees.pdf", "size": bytes} and, to update an existing book, "replace": its id.')
    shelf = clean_shelf(body.get("shelf"))
    filename, size, replace = body.get("filename"), body.get("size"), body.get("replace")
    ext = filename.rsplit(".", 1)[-1].lower() if isinstance(filename, str) and "." in filename else ""
    if ext not in EXTENSIONS:
        raise Invalid("Only PDF, text, Markdown and HTML files can be added.")
    limit = max_file_mb() * 1024 * 1024
    if not isinstance(size, int) or isinstance(size, bool) or not 1 <= size <= limit:
        raise Invalid(f"A book may be at most {max_file_mb()} MB.")
    if replace is not None and (not isinstance(replace, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,39}", replace)):
        raise Invalid("replace must be the id of a book already on that shelf.")
    book_id = uuid.uuid4().hex[:12]
    key = f"{PREFIX}{tenant_id}/{book_id}/{safe_filename(filename)}"

    def record(index):
        if replace is not None:
            if replace not in {d["id"] for d in index["shelves"].get(shelf, {}).get("docs", [])}:
                raise Invalid("That book is no longer on this shelf. Refresh and try again.")
        else:
            known = set(index["shelves"]) | {p["shelf"] for p in live_pending(index["pending"], now).values()}
            if shelf not in known and len(known) >= MAX_SHELVES:
                raise Invalid(f"A business may have at most {MAX_SHELVES} shelves.")
            if count_books(index, now) >= MAX_BOOKS:
                raise Invalid(f"A business may keep at most {MAX_BOOKS} books. Remove one first.")
        index["pending"][book_id] = {"shelf": shelf, "name": str(filename)[:120], "key": key, "size": size, "status": "uploading", "at": now, **({"replace": replace} if replace else {})}
    change_index(store, tenant_id, record, now)
    return {"book_id": book_id, "key": key, "upload": files.presigned_post(key, size, UPLOAD_SECONDS)}


def mark(store, tenant_id, book_id, status, now, **extra):
    """Set the state of a pending book (or remove it with status None). Returns the pending record as it was, or None."""
    seen = {}

    def change(index):
        found = index["pending"].get(book_id)
        seen["was"] = dict(found) if found else None
        if not found:
            return
        if status is None:
            index["pending"].pop(book_id)
        else:
            index["pending"][book_id] = {**found, "status": status, "at": now, **extra}
    change_index(store, tenant_id, change, now)
    return seen["was"]


# ---------- the books function ----------

class Deps:
    """What the books function needs from outside: the table, the shelves, the raw files, the embedder and the clock."""

    def __init__(self, store, shelves, raw, embed=None, now=time.time):
        self.store, self.shelves, self.raw, self.now = store, shelves, raw, now
        self.embed = embed


def default_deps():
    import boto3
    import chatwoot_media as media
    import chatwoot_store as cs
    import knowledge_store as ks
    table = boto3.resource("dynamodb").Table(os.environ["CHATWOOT_TABLE"])
    return Deps(cs.DynamoStore(table), ks.Store(ks.S3Bucket()), media.S3Files())


def embedding_choice():
    return platform_settings.value("knowledge.embeddingModel"), platform_settings.value("knowledge.embeddingDims")


def log(what, **details):
    print(json.dumps({"chatwoot_books": what, **details}))


def ingest(event, deps, now):
    """Read one uploaded book into its shelf. The pending record (made by the upload form) is the instruction: nothing in the event but ids is trusted. Returns {"status": "done" | "failed"}."""
    import knowledge_ingest as ki
    import knowledge_store as ks
    tenant_id, book_id = event.get("tenant_id"), event.get("book_id")
    pending = (deps.store.get(index_key(tenant_id)) or {}).get("pending", {}).get(book_id)
    if not pending or pending.get("status") != "queued":
        return {"status": "skipped"}
    shelf, name, key = pending["shelf"], pending["name"], pending["key"]
    mark(deps.store, tenant_id, book_id, "reading", now)
    started = time.monotonic()

    def fail(message, code):
        mark(deps.store, tenant_id, book_id, "failed", now, error=message[:300])
        log("book_failed", tenant=tenant_id, book=book_id, code=code)
        return {"status": "failed", "error": message}
    try:
        data = deps.raw.get(key, max_file_mb() * 1024 * 1024)
        if data is None:
            return fail("The file did not arrive or is too large. Upload it again.", "no_file")
        import chatwoot_api as api
        tenant = deps.store.get(f"tenant#{tenant_id}") or {}
        usage_key = api.usage_key(tenant_id, now)
        if deps.store.usage(usage_key) >= api.monthly_cap_micro(tenant):
            return fail("This business has used its spend limit for the month.", "cap_reached")
        base = ks.base_of("tenant", tenant_id, shelf)
        meta = deps.shelves.meta(base)
        if meta is None:
            model, dims = embedding_choice()
            meta = deps.shelves.create_collection(base, shelf, model=model, dims=dims)
        existing = {d["id"]: d for d in meta.get("docs", [])}
        doc_id = "d" + hashlib.sha256(data).hexdigest()[:20]
        if doc_id in existing:
            result_meta, cost = meta, 0  # the same content is already on the shelf: nothing to read or pay
        else:
            embed = deps.embed or ki.embed_prepared
            prepared = ki.prepare(data, name)
            done = embed(prepared, meta["embedding"])
            result_meta = deps.shelves.put_document(base, {**done["doc"], "id": doc_id}, done["passages"], done["vectors"])
            cost = int(done.get("cost_micro") or 0)
        # a book this one updates is removed once the new content is read: a changed file with the same name (the quiet case), or the
        # book the owner chose to replace (works whatever the new file is named, so the two most likely give the same target).
        source_name = os.path.basename(str(name))[:120]
        same_name = next((d["id"] for d in existing.values() if d.get("source") == source_name and d["id"] != doc_id), None)
        chosen = pending.get("replace") if isinstance(pending.get("replace"), str) and pending["replace"] in existing and pending["replace"] != doc_id else None
        for target in {t for t in (same_name, chosen) if t}:
            result_meta = deps.shelves.delete_document(base, target)
        keep_original(deps, base, doc_id, name, data)
        if cost:
            deps.store.usage_add(usage_key, cost, now)
        summary = shelf_summary(result_meta)
        change_index(deps.store, tenant_id, lambda index: (index["shelves"].__setitem__(shelf, summary), index["pending"].pop(book_id, None)), now)
        log("book_added", tenant=tenant_id, shelf=shelf, book=book_id, passages=len(result_meta.get("docs") or []), cost_micro=cost, seconds=round(time.monotonic() - started, 1))
        return {"status": "done"}
    except ki.IngestError as error:
        return fail(str(error), error.code)
    except ks.StoreError as error:
        return fail(str(error), error.code)
    except Exception as error:  # an embedding service error or anything unforeseen: said plainly, the details stay in the log
        name_of = type(error).__name__
        log("book_error", tenant=tenant_id, book=book_id, error=name_of)
        return fail("The book could not be read right now. Try again in a moment." if name_of == "EmbeddingError" else "The book could not be read.", name_of)
    finally:
        try:
            deps.raw.delete(key)
        except Exception as error:
            log("raw_not_deleted", error=type(error).__name__)


def original_ext(name):
    """The kept type of an uploaded file, from its name (None for a type that is not kept)."""
    ext = str(name).rsplit(".", 1)[-1].lower() if "." in str(name) else ""
    return ext if ext in ORIGINAL_MIME else None


def keep_original(deps, base, doc_id, name, data):
    """Keep the owner's file next to the book's passages (the same content added again fills in a missing copy). Never fails the book: a copy that could not be kept is logged."""
    ext = original_ext(name)
    if not ext:
        return
    try:
        deps.shelves.bucket.put(f"{base}/docs/{doc_id}/original.{ext}", data)
    except Exception as error:
        log("original_not_kept", error=type(error).__name__)


def refresh_shelf(deps, tenant_id, shelf, now):
    """Put one shelf's present state in the index (or take it out when the shelf is gone)."""
    import knowledge_store as ks
    meta = deps.shelves.meta(ks.base_of("tenant", tenant_id, shelf))
    change_index(deps.store, tenant_id, lambda index: index["shelves"].__setitem__(shelf, shelf_summary(meta)) if meta else index["shelves"].pop(shelf, None), now)


def delete_book(event, deps, now):
    import knowledge_store as ks
    tenant_id, shelf, doc_id = event.get("tenant_id"), event.get("shelf"), event.get("doc_id")
    base = ks.base_of("tenant", tenant_id, clean_shelf(shelf))
    if not deps.shelves.meta(base):
        return {"status": "gone"}
    deps.shelves.delete_document(base, doc_id)
    refresh_shelf(deps, tenant_id, shelf, now)
    log("book_deleted", tenant=tenant_id, shelf=shelf)
    return {"status": "done"}


def delete_shelf(event, deps, now):
    import knowledge_store as ks
    tenant_id, shelf = event.get("tenant_id"), clean_shelf(event.get("shelf"))
    deps.shelves.delete_collection(ks.base_of("tenant", tenant_id, shelf))
    refresh_shelf(deps, tenant_id, shelf, now)
    log("shelf_deleted", tenant=tenant_id, shelf=shelf)
    return {"status": "done"}


def reindex(event, deps, now):
    """Build the index from the shelves that are really there (the ones the teacher's command made, too). Pending books are kept."""
    import knowledge_store as ks
    tenant_id = event.get("tenant_id")
    found = {}
    for shelf in deps.shelves.collections("tenant", tenant_id):
        meta = deps.shelves.meta(ks.base_of("tenant", tenant_id, shelf))
        if meta:
            found[shelf] = shelf_summary(meta)
    change_index(deps.store, tenant_id, lambda index: (index["shelves"].clear(), index["shelves"].update(found)), now)
    return {"status": "done", "shelves": len(found)}


def rebuild_search(event, deps, now):
    """Build the search index (keyword and vector files) of a business's shelves again from the passages and vectors already stored: no book is read again and nothing is paid for
    to the embedding model. A shelf's keyword index is made when its books are added, so it has to be done once after the tokenizer changes (the Hindi fix). `shelf` limits it to one."""
    import knowledge_store as ks
    tenant_id = event.get("tenant_id")
    wanted = clean_shelf(event["shelf"]) if event.get("shelf") else None
    done, failed = [], []
    for shelf in deps.shelves.collections("tenant", tenant_id):
        if wanted and shelf != wanted:
            continue
        try:
            deps.shelves.rebuild(ks.base_of("tenant", tenant_id, shelf))
            done.append(shelf)
        except ks.StoreError as error:
            failed.append(shelf)
            log("rebuild_failed", tenant=tenant_id, shelf=shelf, code=error.code)
    log("search_rebuilt", tenant=tenant_id, shelves=len(done), failed=len(failed))
    return {"status": "done" if not failed else "partial", "shelves": done, "failed": failed}


def migrate_target(body):
    """The body of a migrate request: {"model", "dims", "task_types"?}. Shape only: whether the model is priced and dims is in range is
    checked deeper, by knowledge_store.start_migration (so there is one place that knows what settings are valid)."""
    if not isinstance(body, dict) or set(body) - {"model", "dims", "task_types"}:
        raise Invalid('Send {"model": "...", "dims": 768} and, optionally, "task_types": true or false.')
    model, dims, task_types = body.get("model"), body.get("dims"), body.get("task_types", False)
    if not isinstance(model, str) or not model or len(model) > 80:
        raise Invalid("model is required.")
    if not isinstance(dims, int) or isinstance(dims, bool):
        raise Invalid("dims is required and must be a whole number.")
    if not isinstance(task_types, bool):
        raise Invalid("task_types must be true or false.")
    return model, dims, task_types


def migrate_estimate(event, deps, now):
    """What re-embedding this shelf with new settings would cost: the tokens already on it, counted from the stored passages. No
    embedding call is made and nothing is written."""
    import embeddings as em
    import knowledge_core as kc
    import knowledge_store as ks
    tenant_id, shelf = event.get("tenant_id"), clean_shelf(event.get("shelf"))
    model, dims, task_types = migrate_target(event.get("target") or {})
    try:
        em.check_settings(model, dims)
    except em.EmbeddingError as error:
        return {"error": "bad_settings", "message": str(error)}
    base = ks.base_of("tenant", tenant_id, shelf)
    meta = deps.shelves.meta(base)
    if not meta:
        return {"error": "no_collection", "message": "That shelf does not exist."}
    tokens = 0
    for doc in meta.get("docs", []):
        raw = deps.shelves.bucket.get(f"{base}/docs/{doc['id']}/passages.json.gz")
        if raw is None:
            continue  # removed between listing and reading: counted as 0, the next estimate will see the current state
        tokens += sum(kc.estimate_tokens(kc.embed_text(p)) for p in ks._ungz(raw))
    return {"tokens": tokens, "cost_micro": em.cost_micro(model, tokens), "docs": len(meta.get("docs", [])), "task_types": task_types}


def migrate_start(event, deps, now):
    """Starts moving this shelf to new embedding settings. Nothing it is searched with changes yet: migrate_step (the background
    driver) and finish_migration do the actual work and the atomic swap."""
    import knowledge_store as ks
    tenant_id, shelf = event.get("tenant_id"), clean_shelf(event.get("shelf"))
    model, dims, task_types = migrate_target(event.get("target") or {})
    base = ks.base_of("tenant", tenant_id, shelf)
    try:
        deps.shelves.start_migration(base, model, dims, task_types)
    except ks.StoreError as error:
        return {"error": error.code, "message": str(error)}
    refresh_shelf(deps, tenant_id, shelf, now)
    log("migration_started", tenant=tenant_id, shelf=shelf, model=model, dims=dims)
    return {"status": "started"}


def migrate_cancel(event, deps, now):
    """Cancels a migration that has not yet reached its atomic swap. Once it has (status "promoting"), this is refused: the new
    settings are already live, and the owner should let finish_migration complete the clean-up instead."""
    import knowledge_store as ks
    tenant_id, shelf = event.get("tenant_id"), clean_shelf(event.get("shelf"))
    base = ks.base_of("tenant", tenant_id, shelf)
    try:
        deps.shelves.cancel_migration(base)
    except ks.StoreError as error:
        return {"error": error.code, "message": str(error)}
    refresh_shelf(deps, tenant_id, shelf, now)
    log("migration_cancelled", tenant=tenant_id, shelf=shelf)
    return {"status": "cancelled"}


def passages(event, deps, now):
    """The first passages of one book (cut), to show the owner what the agent actually reads."""
    import knowledge_store as ks
    tenant_id, shelf, doc_id = event.get("tenant_id"), clean_shelf(event.get("shelf")), event.get("doc_id")
    if not isinstance(doc_id, str) or not ks.NAME_RE.match(doc_id):
        return {"error": "bad_event"}
    data = deps.shelves.bucket.get(f"{ks.base_of('tenant', tenant_id, shelf)}/docs/{doc_id}/passages.json.gz")
    if data is None:
        return {"error": "not_found"}
    items = ks._ungz(data)
    return {"total": len(items), "passages": [{"page": p.get("page"), "section": str(p.get("section") or "")[:80], "text": str(p.get("text") or "")[:700]} for p in items[:PREVIEW]]}


def original(event, deps, now):
    """Short-lived addresses of one book's original file, for the owner to read it in Studio: {"name", "type", "mime", "size", "view_url", "download_url", "expires_in", "text"?}.
    A text, Markdown or HTML file (not too big) also comes as `text`. An HTML file's view address says text/plain, so it never runs as a page. A book read before originals were kept
    has none: the answer says how to get one (update it with the same file)."""
    import knowledge_store as ks
    tenant_id, shelf, doc_id = event.get("tenant_id"), clean_shelf(event.get("shelf")), event.get("doc_id")
    if not isinstance(doc_id, str) or not ks.NAME_RE.match(doc_id):
        return {"error": "bad_event"}
    base = ks.base_of("tenant", tenant_id, shelf)
    doc = next((d for d in (deps.shelves.meta(base) or {}).get("docs", []) if isinstance(d, dict) and d.get("id") == doc_id), None)
    if doc is None:
        return {"error": "not_found", "message": "That book is no longer on this shelf."}
    bucket = deps.shelves.bucket
    keys = [k for k in bucket.list(f"{base}/docs/{doc_id}/original.") if original_ext(k)]
    size = bucket.size(keys[0]) if keys else None
    if size is None:
        return {"error": "no_original", "message": "This book was added before the original file was kept. Use “Update with a new version” with the same file to see it here."}
    key, ext = keys[0], original_ext(keys[0])
    stem = safe_filename(doc.get("source") or doc.get("title") or doc_id)
    filename = stem if stem.lower().endswith("." + ext) else f"{stem.rsplit('.', 1)[0] if '.' in stem else stem}.{ext}"
    mime = ORIGINAL_MIME[ext]
    view_mime = "text/plain; charset=utf-8" if mime == "text/html" else (mime + "; charset=utf-8" if mime.startswith("text/") else mime)
    out = {"name": filename, "type": ext, "mime": mime, "size": size, "expires_in": ORIGINAL_SECONDS,
           "view_url": bucket.link(key, ORIGINAL_SECONDS, filename=filename, mime=view_mime, download=False),
           "download_url": bucket.link(key, ORIGINAL_SECONDS, filename=filename, mime=mime, download=True)}
    if ext != "pdf" and size <= ORIGINAL_TEXT_BYTES:
        out["text"] = (bucket.get(key) or b"").decode("utf-8", "replace")
    log("book_original", tenant=tenant_id, shelf=shelf, type=ext)
    return out


KINDS = {"ingest": ingest, "delete_book": delete_book, "delete_shelf": delete_shelf, "reindex": reindex, "rebuild_search": rebuild_search, "passages": passages, "original": original,
         "migrate_estimate": migrate_estimate, "migrate_start": migrate_start, "migrate_cancel": migrate_cancel}


def handler(event, context=None, now=None, deps=None):
    """The books function's entry: one event of `kind`, from the admin function only. Anything odd is refused by name, never guessed."""
    now = int(now if now is not None else time.time())
    kind = event.get("kind") if isinstance(event, dict) else None
    if kind not in KINDS or not isinstance(event.get("tenant_id"), str):
        log("bad_event")
        return {"error": "bad_event"}
    deps = deps or default_deps()
    try:
        return KINDS[kind](event, deps, now)
    except Invalid as error:
        return {"error": "bad_event", "message": str(error)}
    except Exception as error:
        log("books_failed", kind=kind, error=type(error).__name__)
        return {"error": "failed"}
