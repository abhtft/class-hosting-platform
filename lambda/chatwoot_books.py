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

STORED books (plan: the opt-in embedding plan in Studio's project notes). Reading a book into a shelf costs embedding money, and not every book is meant to be searched: an upload may
say `"mode": "store"`. Then the books function only keeps the file at knowledge/tenant/<tenant>/<shelf>/stored/<doc>/original.<ext> with a small doc.json (name, type, size, pages and
the estimated tokens and cost of reading it, found by extracting the text: no model call, nothing paid). A stored book is not in the shelf's search index, so no agent finds it, until the
owner asks for it to be read (`POST /admin/books/<shelf>/<doc>/embed`); then it is read like an upload and the stored/ copy goes. A new version of a searchable book uploaded in store mode
is kept beside it (`replaces`): the old book keeps answering until the owner reads the new one. An upload without "mode" is read at once, as before.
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
DOC_ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}")
MODES = ("read", "store")
CACHE_DAYS = platform_settings.value("knowledge.cacheDays")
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


STORED_FIELDS = ("id", "name", "type", "size", "pages", "tokens", "estimate_micro", "added", "replaces", "problem")


def shelf_summary(meta, stored=()):
    """What the index keeps of one shelf, from its meta.json (None for a shelf that holds only stored books) and its stored books' doc.json records."""
    meta = meta or {}
    docs = [{"id": d["id"], "name": d.get("source") or d.get("title") or d["id"], "title": d.get("title") or d["id"], "type": d.get("type"), "pages": d.get("pages"), "passages": d.get("passages"), "added": d.get("added")}
            for d in meta.get("docs", []) if isinstance(d, dict) and d.get("id")]
    summary = {"title": meta.get("title") or "", "passages": int(meta.get("passages") or 0), "docs": docs, "updated": int(meta.get("updated") or 0), "embedding": meta.get("embedding"),
               "stored": [{k: s[k] for k in STORED_FIELDS if s.get(k) is not None} for s in sorted(stored, key=lambda s: s.get("added") or 0)]}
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
        shelf = {"name": name, "title": s.get("title", ""), "passages": s.get("passages", 0), "books": s.get("docs", []), "embedding": s.get("embedding"), "stored": s.get("stored", [])}
        if s.get("migration"):
            shelf["migration"] = s["migration"]
        shelves.append(shelf)
    pending = [{"id": bid, **{k: p[k] for k in ("shelf", "name", "status", "error", "size", "at", "mode", "stored_doc") if k in p}} for bid, p in sorted(live_pending(item.get("pending") or {}, now).items(), key=lambda kv: kv[1].get("at", 0))]
    return {"shelves": shelves, "pending": pending, "limits": {"max_books": MAX_BOOKS, "max_shelves": MAX_SHELVES, "max_file_mb": max_file_mb(), "types": ["pdf", "txt", "md", "html"]}}


def max_file_mb():
    return platform_settings.value("knowledge.maxFileMB")


def count_books(index, now):
    """Searchable and stored books and the uploads under way (a book being read from storage is already counted as stored, so it is not counted twice)."""
    return (sum(len(s.get("docs", [])) + len(s.get("stored", [])) for s in index["shelves"].values())
            + len([p for p in live_pending(index["pending"], now).values() if not p.get("stored_doc")]))


def stored_book(index, shelf, doc_id):
    """The stored book `doc_id` on `shelf` as the index knows it, or None."""
    return next((s for s in index["shelves"].get(shelf, {}).get("stored", []) if s.get("id") == doc_id), None)


# ---------- an upload ----------

def upload_form(store, files, tenant, body, now):
    """Where the owner's browser may send one book: {"book_id", "upload": {url, fields...}, "max_bytes"}, or Invalid. The book is recorded as `uploading` first (so it is counted and
    shown), the form is limited to the size announced. With "replace" (an existing book's id on that shelf), this is an update: the shelf and book limits are not checked (the count does
    not grow) and, once the new file is read, that book is removed regardless of its file name. With "mode": "store" the file is only kept (see STORED books above), not read."""
    tenant_id = tenant["tenant_id"]
    if not isinstance(body, dict) or set(body) - {"shelf", "filename", "size", "replace", "mode"}:
        raise Invalid('Send {"shelf": "library", "filename": "fees.pdf", "size": bytes}, optionally "mode": "store" or "read" and, to update an existing book, "replace": its id.')
    shelf = clean_shelf(body.get("shelf"))
    filename, size, replace, mode = body.get("filename"), body.get("size"), body.get("replace"), body.get("mode", "read")
    if mode not in MODES:
        raise Invalid('mode is "store" (keep the file only, nothing is paid) or "read" (make it searchable now).')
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
            on_shelf = index["shelves"].get(shelf, {})
            if replace not in {d["id"] for d in on_shelf.get("docs", [])} | {s["id"] for s in on_shelf.get("stored", [])}:
                raise Invalid("That book is no longer on this shelf. Refresh and try again.")
        else:
            known = set(index["shelves"]) | {p["shelf"] for p in live_pending(index["pending"], now).values()}
            if shelf not in known and len(known) >= MAX_SHELVES:
                raise Invalid(f"A business may have at most {MAX_SHELVES} shelves.")
            if count_books(index, now) >= MAX_BOOKS:
                raise Invalid(f"A business may keep at most {MAX_BOOKS} books. Remove one first.")
        index["pending"][book_id] = {"shelf": shelf, "name": str(filename)[:120], "key": key, "size": size, "status": "uploading", "at": now, **({"replace": replace} if replace else {}),
                                     **({"mode": "store"} if mode == "store" else {})}
    change_index(store, tenant_id, record, now)
    return {"book_id": book_id, "key": key, "upload": files.presigned_post(key, size, UPLOAD_SECONDS)}


def request_embed(store, tenant, shelf, doc_id, now):
    """The owner asked for a stored book to be read into its shelf (it costs): record it as a pending book that reads from the stored copy. Returns its pending id, or Invalid / Busy.
    The admin function then starts the books function; a second click while it is queued or being read is refused, not paid twice."""
    shelf = clean_shelf(shelf)
    if not isinstance(doc_id, str) or not DOC_ID.fullmatch(doc_id):
        raise Invalid("That is not a book id.")
    book_id = uuid.uuid4().hex[:12]

    def record(index):
        found = stored_book(index, shelf, doc_id)
        if found is None:
            raise NotStored("That book is not stored on this shelf (it may already be searchable). Refresh and try again.")
        if found.get("problem"):
            raise Invalid(found["problem"])
        if any(p.get("stored_doc") == doc_id and p.get("shelf") == shelf and p.get("status") in ("queued", "reading") for p in index["pending"].values()):
            raise Busy("That book is already being read.")
        index["pending"] = {k: p for k, p in index["pending"].items() if not (p.get("stored_doc") == doc_id and p.get("shelf") == shelf)}  # a failed try before this one
        index["pending"][book_id] = {"shelf": shelf, "name": found.get("name") or doc_id, "size": found.get("size"), "status": "queued", "at": now, "stored_doc": doc_id,
                                     **({"replace": found["replaces"]} if found.get("replaces") else {})}
    change_index(store, tenant["tenant_id"], record, now)
    return book_id


class NotStored(Invalid):
    pass


class Busy(Invalid):
    pass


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

    def __init__(self, store, shelves, raw, embed=None, now=time.time, cache=None):
        self.store, self.shelves, self.raw, self.now = store, shelves, raw, now
        self.embed, self.cache = embed, cache


class EmbedCache:
    """The embedding cache in the adapter's table (items `emb#<hash of model, size and text>`, the same keys as the class knowledge cache): a passage that was embedded before, in
    any book of any business, is not paid for again, so a new version of a book pays only for the passages that changed. Forgotten after knowledge.cacheDays."""

    def __init__(self, store, now):
        self.store, self.now = store, int(now)

    def get_many(self, keys):
        found = {}
        for key in keys:
            row = self.store.get(key)
            if row and row.get("v"):
                found[key] = row["v"]
        return found

    def put_many(self, items):
        expires = self.now + CACHE_DAYS * 86400
        for key, value in items.items():
            self.store.put(key, {"v": value, "ttl": expires})


def default_deps():
    import boto3
    import chatwoot_media as media
    import chatwoot_store as cs
    import knowledge_store as ks
    table = boto3.resource("dynamodb").Table(os.environ["CHATWOOT_TABLE"])
    store = cs.DynamoStore(table)
    return Deps(store, ks.Store(ks.S3Bucket()), media.S3Files(), cache=EmbedCache(store, time.time()) if CACHE_DAYS else None)


def embedding_choice():
    return platform_settings.value("knowledge.embeddingModel"), platform_settings.value("knowledge.embeddingDims")


def log(what, **details):
    print(json.dumps({"chatwoot_books": what, **details}))


def ingest(event, deps, now):
    """Read one book into its shelf, or only keep it (an upload in store mode). The pending record (made by the upload form, or by request_embed for a stored book) is the
    instruction: nothing in the event but ids is trusted. Returns {"status": "done" | "failed" | "skipped"}."""
    import knowledge_ingest as ki
    import knowledge_store as ks
    tenant_id, book_id = event.get("tenant_id"), event.get("book_id")
    pending = (deps.store.get(index_key(tenant_id)) or {}).get("pending", {}).get(book_id)
    if not pending or pending.get("status") != "queued":
        return {"status": "skipped"}
    if pending.get("mode") == "store":
        return store_upload(tenant_id, book_id, pending, deps, now)
    shelf, name, stored_doc = pending["shelf"], pending["name"], pending.get("stored_doc")
    base = ks.base_of("tenant", tenant_id, shelf)
    key = pending.get("key")
    mark(deps.store, tenant_id, book_id, "reading", now)
    started = time.monotonic()

    def fail(message, code):
        mark(deps.store, tenant_id, book_id, "failed", now, error=message[:300])
        log("book_failed", tenant=tenant_id, book=book_id, code=code)
        return {"status": "failed", "error": message}
    try:
        if stored_doc:  # a stored book the owner asked to be read: its kept copy, which stays until it is read
            data = stored_original(deps, base, stored_doc)
            if data is None:
                return fail("The stored file is gone. Upload it again.", "no_file")
        else:
            data = deps.raw.get(key, max_file_mb() * 1024 * 1024)
            if data is None:
                return fail("The file did not arrive or is too large. Upload it again.", "no_file")
        import chatwoot_api as api
        tenant = deps.store.get(f"tenant#{tenant_id}") or {}
        usage_key = api.usage_key(tenant_id, now)
        if deps.store.usage(usage_key) >= api.monthly_cap_micro(tenant):
            return fail("This business has used its spend limit for the month.", "cap_reached")
        meta = deps.shelves.meta(base)
        if meta is None:
            model, dims = embedding_choice()
            meta = deps.shelves.create_collection(base, shelf, model=model, dims=dims)
        existing = {d["id"]: d for d in meta.get("docs", [])}
        doc_id = "d" + hashlib.sha256(data).hexdigest()[:20]
        # a book this one updates is removed once the new content is read: a changed file with the same name (the quiet case), or the
        # book the owner chose to replace (works whatever the new file is named, so the two most likely give the same target).
        source_name = os.path.basename(str(name))[:120]
        same_name = next((d["id"] for d in existing.values() if d.get("source") == source_name and d["id"] != doc_id), None)
        chosen = pending.get("replace") if isinstance(pending.get("replace"), str) and pending["replace"] in existing and pending["replace"] != doc_id else None
        targets = sorted({t for t in (same_name, chosen) if t})
        if doc_id in existing:
            result_meta, cost = meta, 0  # the same content is already on the shelf: nothing to read or pay
            for target in targets:
                result_meta = deps.shelves.delete_document(base, target)
        else:
            embed = deps.embed or ki.embed_prepared
            prepared = ki.prepare(data, name)
            done = embed(prepared, meta["embedding"], cache=deps.cache)
            # the new book and the removal of the one it updates are one change of the shelf: its search index is built once, not twice
            result_meta = deps.shelves.put_document(base, {**done["doc"], "id": doc_id}, done["passages"], done["vectors"], remove=targets)
            cost = int(done.get("cost_micro") or 0)
            log("book_embedded", tenant=tenant_id, book=book_id, passages=len(done["passages"]), cached=int(done.get("cached") or 0))
        keep_original(deps, base, doc_id, name, data)
        for kept in list_stored(deps, base):  # a stored copy of this content, or of the same file name, is now searchable: it goes
            if kept.get("id") in (stored_doc, doc_id) or kept.get("name") == source_name:
                deps.shelves.bucket.delete_prefix(f"{base}/stored/{kept['id']}/")
        if cost:
            deps.store.usage_add(usage_key, cost, now)
        summary = shelf_summary(result_meta, list_stored(deps, base))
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
        if key and not stored_doc:
            try:
                deps.raw.delete(key)
            except Exception as error:
                log("raw_not_deleted", error=type(error).__name__)


def store_upload(tenant_id, book_id, pending, deps, now):
    """Keep an uploaded book without reading it into the shelf (upload mode "store"): its file and a doc.json with what reading it would cost. The text is extracted to count the
    tokens (the same work as reading, without the embedding model): nothing is paid. A file whose text cannot be read is still kept, with the reason, so it can be opened and
    downloaded. The same content already searchable on the shelf is not kept twice."""
    import embeddings as em
    import knowledge_ingest as ki
    import knowledge_store as ks
    shelf, name, key = pending["shelf"], pending["name"], pending["key"]
    base = ks.base_of("tenant", tenant_id, shelf)
    mark(deps.store, tenant_id, book_id, "storing", now)
    try:
        data = deps.raw.get(key, max_file_mb() * 1024 * 1024)
        if data is None:
            mark(deps.store, tenant_id, book_id, "failed", now, error="The file did not arrive or is too large. Upload it again.")
            return {"status": "failed"}
        doc_id = "d" + hashlib.sha256(data).hexdigest()[:20]
        meta = deps.shelves.meta(base)
        searchable = {d["id"]: d for d in (meta or {}).get("docs", [])}
        stored = {s["id"]: s for s in list_stored(deps, base)}
        source_name = os.path.basename(str(name))[:120]
        if doc_id not in searchable:
            record = {"id": doc_id, "name": source_name, "type": original_ext(name), "size": len(data), "added": now}
            model = ((meta or {}).get("embedding") or {}).get("model") or embedding_choice()[0]
            try:
                prepared = ki.prepare(data, name)
                record.update(pages=prepared["doc"]["pages"], tokens=prepared["doc"]["tokens"], estimate_micro=em.cost_micro(model, prepared["doc"]["tokens"]))
            except ki.IngestError as error:
                record["problem"] = str(error)[:300]
            # which searchable book this one is a new version of: the one the owner chose, or (the quiet case) the one with the same file name
            chosen = pending.get("replace") if pending.get("replace") in searchable else None
            replaces = chosen or next((d["id"] for d in searchable.values() if d.get("source") == source_name), None)
            if replaces:
                record["replaces"] = replaces
            # an older stored copy this one supersedes: the one the owner chose, or the same file name
            for old in {s["id"] for s in stored.values() if s["id"] != doc_id and (s["id"] == pending.get("replace") or s.get("name") == source_name)}:
                deps.shelves.bucket.delete_prefix(f"{base}/stored/{old}/")
            ext = original_ext(name)
            if ext:
                deps.shelves.bucket.put(f"{base}/stored/{doc_id}/original.{ext}", data)
            deps.shelves.bucket.put(f"{base}/stored/{doc_id}/doc.json", json.dumps(record, separators=(",", ":")).encode())
        summary = shelf_summary(meta, list_stored(deps, base))
        change_index(deps.store, tenant_id, lambda index: (index["shelves"].__setitem__(shelf, summary), index["pending"].pop(book_id, None)), now)
        log("book_stored", tenant=tenant_id, shelf=shelf, book=book_id, already_searchable=doc_id in searchable)
        return {"status": "done"}
    except Exception as error:
        log("store_error", tenant=tenant_id, book=book_id, error=type(error).__name__)
        mark(deps.store, tenant_id, book_id, "failed", now, error="The book could not be kept. Try again.")
        return {"status": "failed"}
    finally:
        try:
            deps.raw.delete(key)
        except Exception as error:
            log("raw_not_deleted", error=type(error).__name__)


def list_stored(deps, base):
    """The doc.json records of a shelf's stored books (one list call and one small read each)."""
    found = []
    for key in deps.shelves.bucket.list(f"{base}/stored/"):
        if key.endswith("/doc.json"):
            raw = deps.shelves.bucket.get(key)
            if raw:
                found.append(json.loads(raw))
    return found


def stored_original(deps, base, doc_id):
    """The bytes of a stored book's kept file, or None."""
    keys = [k for k in deps.shelves.bucket.list(f"{base}/stored/{doc_id}/original.") if original_ext(k)]
    return deps.shelves.bucket.get(keys[0]) if keys else None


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
    """Put one shelf's present state in the index (or take it out when the shelf is gone: no search index and no stored book)."""
    import knowledge_store as ks
    base = ks.base_of("tenant", tenant_id, shelf)
    meta, stored = deps.shelves.meta(base), list_stored(deps, base)
    change_index(deps.store, tenant_id, lambda index: index["shelves"].__setitem__(shelf, shelf_summary(meta, stored)) if meta or stored else index["shelves"].pop(shelf, None), now)


def delete_book(event, deps, now):
    """Remove a book: a searchable one from the shelf's search index (with its kept original), or a stored one (its kept file)."""
    import knowledge_store as ks
    tenant_id, shelf, doc_id = event.get("tenant_id"), event.get("shelf"), event.get("doc_id")
    if not isinstance(doc_id, str) or not DOC_ID.fullmatch(doc_id):
        return {"error": "bad_event"}
    base = ks.base_of("tenant", tenant_id, clean_shelf(shelf))
    meta = deps.shelves.meta(base)
    if doc_id in {s.get("id") for s in list_stored(deps, base)}:
        deps.shelves.bucket.delete_prefix(f"{base}/stored/{doc_id}/")
    elif meta:
        deps.shelves.delete_document(base, doc_id)
    else:
        return {"status": "gone"}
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
    names = set(deps.shelves.collections("tenant", tenant_id)) | {n for n in deps.shelves.bucket.list_dirs(f"{ks.ROOT}/tenant/{tenant_id}/") if SHELF.fullmatch(n)}
    for shelf in sorted(names):
        base = ks.base_of("tenant", tenant_id, shelf)
        meta, stored = deps.shelves.meta(base), list_stored(deps, base)
        if meta or stored:
            found[shelf] = shelf_summary(meta, stored)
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
    base = ks.base_of("tenant", tenant_id, shelf)
    data = deps.shelves.bucket.get(f"{base}/docs/{doc_id}/passages.json.gz")
    if data is None:
        if doc_id in {s.get("id") for s in list_stored(deps, base)}:
            return {"error": "not_read", "message": "This book is only stored: it has no passages yet. Make it searchable to read it into the shelf."}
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
    folder = "docs"
    if doc is None:  # a stored book: its kept file is in stored/<doc>/
        kept = next((s for s in list_stored(deps, base) if s.get("id") == doc_id), None)
        if kept is None:
            return {"error": "not_found", "message": "That book is no longer on this shelf."}
        doc, folder = {"source": kept.get("name")}, "stored"
    bucket = deps.shelves.bucket
    keys = [k for k in bucket.list(f"{base}/{folder}/{doc_id}/original.") if original_ext(k)]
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
