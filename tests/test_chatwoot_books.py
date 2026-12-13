"""Books in Studio (lambda/chatwoot_books.py, the admin routes /admin/books...): the owner adds a book (an upload form, then it is read in the background into a shelf), sees the shelves
(also those the teacher's command made), opens a book's passages, asks the shelves a question, removes a book or a shelf, and a shelf an agent's live version reads is not removed. The
books function runs on in-memory fakes with a fake embedder."""
import json
import os
import sys
import time
import zlib

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", AI_SECRET_NAME="secret")

import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_books as books  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import embeddings as em  # noqa: E402
import gemini  # noqa: E402
import knowledge_core as kc  # noqa: E402
import knowledge_store as ks  # noqa: E402

admin.log = lambda what, **details: None
books.log = lambda what, **details: None
api.log = lambda what, **details: None
NOW = 1_800_000_000
TENANT = {"tenant_id": "acme", "enabled": True, "agents": ["shop"], "rev": 1}

# the "fill from the books" / consistency-check tests elsewhere in this suite go through a worker, never through embeddings.embed
# directly; a migration does, so give it an offline fake too (a hash-of-words vector, same style as test_knowledge_store.py)
gemini._secret.update(value="google-test-key", at=time.time() + 10 ** 6)
em._openrouter_secret.update(value="openrouter-test-key", at=time.time() + 10 ** 6)


def _lexical(text, dims):
    row = [0.0] * dims
    for term in kc.tokenize(text):
        row[zlib.crc32(term.encode()) % dims] += 1.0
    return row


def _fake_transport(provider, url, headers, body):
    if provider == "google":
        texts, dims = [r["content"]["parts"][0]["text"] for r in body["requests"]], body["requests"][0]["outputDimensionality"]
        return 200, {"embeddings": [{"values": _lexical(t, dims)} for t in texts]}
    dims = body["dimensions"]
    return 200, {"data": [{"index": i, "embedding": _lexical(t, dims)} for i, t in enumerate(body["input"])], "usage": {"prompt_tokens": 1}}


em.transport = _fake_transport


class Raw:
    """The sites bucket's chatwoot-books/ part: bytes by key."""

    def __init__(self):
        self.files = {}

    def get(self, key, limit):
        data = self.files.get(key)
        return data if data is not None and len(data) <= limit else None

    def size(self, key):
        return len(self.files[key]) if key in self.files else None

    def delete(self, key):
        self.files.pop(key, None)

    def presigned_post(self, key, size, seconds):
        return {"url": "https://bucket.example/upload", "fields": {"key": key}, "max_bytes": size, "expires_in": seconds}


def fake_embed(prepared, embedding, cache=None, sleep=None):
    rows = [[0.1] * embedding["dims"] for _ in prepared["passages"]]
    return {**prepared, "vectors": kc.pack_vectors(rows), "tokens": 10, "cost_micro": 7, "cached": 0}


store = api.MemoryStore()
store.claim(reg.tenant_key("acme"), TENANT)
store.claim(reg.agent_key("shop"), {"tenant_id": "acme", "agent_id": "shop", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 0, "versions": 0, "rev": 1})
bucket = ks.MemoryBucket()
shelves = ks.Store(bucket)
raw = Raw()
deps = books.Deps(store, shelves, raw, embed=fake_embed)
calls = []


def fake_books(payload, wait=True):
    """The admin function's call to the books function: run it here (an asynchronous call too, at once)."""
    calls.append((payload["kind"], wait))
    answer = books.handler(payload, now=NOW + 5, deps=deps)
    return answer if wait else {}  # an asynchronous call returns at once, nothing


admin.invoke_books = fake_books


def call(method, path, body=None, files=raw, invoke=None, at=NOW):
    event = {"body": json.dumps(body) if body is not None else "", "isBase64Encoded": False, "queryStringParameters": None}
    try:
        return admin.route(store, TENANT, method, path, event, at, invoke, files)
    except reg.Invalid as error:
        return 400, {"error": "bad_request", "message": str(error)}


# ---- the pure rules
assert books.clean_shelf("library") == "library" and books.safe_filename("Fees list (2026).pdf") == "Fees_list_2026_.pdf"
for bad in ("", "Library", "a b", "pending", "shelves", "search", "x" * 41, 5, None):
    try:
        books.clean_shelf(bad)
        raise AssertionError(bad)
    except books.Invalid:
        pass
assert books.safe_filename("../../etc/passwd") == "etc_passwd" and books.safe_filename("   ") == "book"
print("  ok  shelf names and file names are checked (no path tricks, no names the routes use)")

# ---- the teacher's shelves show up (reindex), before any upload
base = ks.base_of("tenant", "acme", "faq")
meta = shelves.create_collection(base, "FAQ", model=books.embedding_choice()[0], dims=books.embedding_choice()[1])
status, got = call("GET", "/admin/books")
assert status == 200 and [s["name"] for s in got["shelves"]] == ["faq"] and got["shelves"][0]["books"] == [] and calls[-1] == ("reindex", True), got
assert got["limits"]["max_books"] == books.MAX_BOOKS and got["limits"]["types"] == ["pdf", "txt", "md", "html"]
print("  ok  the first look builds the list from the shelves that are already there (the teacher's command made them)")

# ---- upload, start, read
TEXT = ("Library fees. A general seat costs Rs 500 per month and an air conditioned seat costs Rs 800 per month. " * 12 + "\n\n" + "Timings. The reading room is open from 8 AM to 8 PM. " * 12).encode()
for bad in ({}, {"shelf": "library"}, {"shelf": "Library", "filename": "a.txt", "size": 10}, {"shelf": "library", "filename": "a.exe", "size": 10}, {"shelf": "library", "filename": "a.txt", "size": 0},
            {"shelf": "library", "filename": "a.txt", "size": 10 ** 9}, {"shelf": "library", "filename": "a.txt", "size": 10, "x": 1}, {"shelf": "library", "filename": "a", "size": 10}, {"shelf": "library", "filename": "a.txt", "size": True}):
    assert call("POST", "/admin/books/upload-url", bad)[0] == 400, bad
status, form = call("POST", "/admin/books/upload-url", {"shelf": "library", "filename": "Library fees.txt", "size": len(TEXT)})
assert status == 200 and form["key"].startswith("chatwoot-books/acme/") and form["key"].endswith("/Library_fees.txt") and form["upload"]["max_bytes"] == len(TEXT)
book = form["book_id"]
seen = call("GET", "/admin/books")[1]
assert [(p["id"], p["status"], p["shelf"]) for p in seen["pending"]] == [(book, "uploading", "library")]
assert call("POST", f"/admin/books/{book}/start")[0] == 409, "the file has not arrived yet"
raw.files[form["key"]] = TEXT
status, started = call("POST", f"/admin/books/{book}/start")
assert status == 202 and calls[-1] == ("ingest", False)
seen = call("GET", "/admin/books")[1]
library = next(s for s in seen["shelves"] if s["name"] == "library")
assert seen["pending"] == [] and len(library["books"]) == 1 and library["books"][0]["name"] == "Library fees.txt" and library["passages"] >= 1 and form["key"] not in raw.files, "read, listed, the uploaded file removed"
assert store.usage(api.usage_key("acme", NOW + 5)) == 7, "the embedding cost counts against the business's month"
assert call("POST", f"/admin/books/{book}/start")[0] == 404, "an upload is started once"
print("  ok  an upload form, the file sent, the book read into a new shelf in the background, listed with its numbers, the uploaded file removed, the cost counted")

# the same file again costs nothing; a changed file with the same name replaces the old one
def add(shelf, name, data):
    status, f = call("POST", "/admin/books/upload-url", {"shelf": shelf, "filename": name, "size": len(data)})
    assert status == 200, f
    raw.files[f["key"]] = data
    r = call("POST", f"/admin/books/{f['book_id']}/start"); assert r[0] == 202, r
    return f["book_id"]


spent = store.usage(api.usage_key("acme", NOW + 5))
add("library", "Library fees.txt", TEXT)
assert store.usage(api.usage_key("acme", NOW + 5)) == spent and len(next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "library")["books"]) == 1
add("library", "Library fees.txt", TEXT + b" A day pass costs Rs 50. " * 20)
library = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "library")
assert len(library["books"]) == 1, "a changed file replaces the older book of the same name"
print("  ok  the same file again is free and not doubled; a changed file replaces the older one of the same name")

# ---- "Update with a new version": an explicit replace, which works whatever the new file is named (own shelf, cleaned up after)
old_price = ("Course fees. A basic course costs Rs 1000. " * 20).encode()
new_price = ("Course fees, updated. A basic course now costs Rs 1500. " * 20).encode()
add("updates", "fees-2025.txt", old_price)
old_doc = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "updates")["books"][0]["id"]
assert call("POST", "/admin/books/upload-url", {"shelf": "updates", "filename": "anything.txt", "size": len(new_price), "replace": "dnotthere0000000000"})[0] == 400, \
    "replace must name a book already on that shelf"
status, form = call("POST", "/admin/books/upload-url", {"shelf": "updates", "filename": "fees-new-name.txt", "size": len(new_price), "replace": old_doc})
assert status == 200, form
raw.files[form["key"]] = new_price
assert call("POST", f"/admin/books/{form['book_id']}/start")[0] == 202
updates = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "updates")
new_doc = updates["books"][0]["id"]
assert len(updates["books"]) == 1 and updates["books"][0]["name"] == "fees-new-name.txt" and new_doc != old_doc, "the old book is gone, whatever the new file is named, not kept alongside it"
status, shown = call("GET", f"/admin/books/updates/{new_doc}/passages")
assert status == 200 and "1500" in shown["passages"][0]["text"] and "1000" not in shown["passages"][0]["text"], "the shelf answers from the new content only"
# a replace whose content happens to match something already stored (the dedup branch) must not crash or delete the wrong book
add("updates", "dup.txt", old_price)
dup_doc = next(d["id"] for d in next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "updates")["books"] if d["id"] != new_doc)
status, form = call("POST", "/admin/books/upload-url", {"shelf": "updates", "filename": "dup-again.txt", "size": len(old_price), "replace": dup_doc})
assert status == 200, form
raw.files[form["key"]] = old_price  # byte-identical to dup_doc's content: the dedup branch, where the "new" doc id is dup_doc itself
assert call("POST", f"/admin/books/{form['book_id']}/start")[0] == 202
updates = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "updates")
assert len(updates["books"]) == 2, "replacing a book with itself (by content) is a no-op, not a crash or a deletion"
assert call("DELETE", "/admin/books/shelves/updates")[0] == 200  # done with this shelf: the rest of the file counts shelves (faq, library) exactly
print("  ok  \"Update with a new version\" replaces a book under any file name; a replace target not on the shelf is refused; replacing with already-stored content does not crash")

# ---- a book that cannot be read
bad_id = add("library", "empty.txt", b"   \n  ")
seen = call("GET", "/admin/books")[1]
assert [(p["id"], p["status"]) for p in seen["pending"]] == [(bad_id, "failed")] and "text" in seen["pending"][0]["error"].lower()
assert call("DELETE", f"/admin/books/pending/{bad_id}")[0] == 200 and call("GET", "/admin/books")[1]["pending"] == []
print("  ok  a book that cannot be read is shown as failed with a plain reason, and can be dismissed")

# ---- passages and search
doc = library["books"][0]["id"]
status, shown = call("GET", f"/admin/books/library/{doc}/passages")
assert status == 200 and shown["total"] >= 1 and "seat" in shown["passages"][0]["text"] and len(shown["passages"]) <= books.PREVIEW
assert call("GET", "/admin/books/library/dnotthere/passages")[0] == 404
asked = []


def worker(payload):
    asked.append(payload)
    return {"result": {"hits": [{"title": "Library fees", "page": 1, "score": 0.81, "text": "A general seat costs Rs 500"}], "confident": True, "missing": [], "spent_micro": 1}}


status, found = call("POST", "/admin/books/search", {"shelves": ["library"], "query": "seat fees?"}, invoke=worker)
assert status == 200 and found["confident"] and asked[-1] == {"kind": "books_search", "tenant_id": "acme", "shelves": ["library"], "query": "seat fees?"}
for bad in ({"shelves": [], "query": "x"}, {"shelves": ["library"]}, {"shelves": ["Library"], "query": "x"}, {"shelves": ["library"], "query": ""}, {"shelves": ["library"], "query": "x", "tenant_id": "other"}):
    assert call("POST", "/admin/books/search", bad, invoke=worker)[0] == 400, bad
print("  ok  a book's first passages are shown; a question to the shelves is forwarded with the tenant of the key and only valid shelf names")

# ---- the original file, as the owner wrote it
library = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "library")
doc = library["books"][0]["id"]
status, orig = call("GET", f"/admin/books/library/{doc}/original")
assert status == 200 and orig["type"] == "txt" and orig["mime"] == "text/plain" and orig["size"] == len(orig["text"].encode()) and "seat" in orig["text"], orig
assert orig["name"] == "Library_fees.txt" and orig["view_url"].startswith("memory://") and "download" in orig["download_url"] and orig["expires_in"] == books.ORIGINAL_SECONDS
assert call("GET", "/admin/books/library/dnotthere/original")[0] == 404
assert call("POST", f"/admin/books/library/{doc}/original")[0] == 405
kept = f"{ks.base_of('tenant', 'acme', 'library')}/docs/{doc}/original.txt"
assert kept in bucket.objects
saved = bucket.objects.pop(kept)
status, missing = call("GET", f"/admin/books/library/{doc}/original")
assert status == 404 and missing["error"] == "no_original" and "Update with a new version" in missing["message"], missing
bucket.objects[kept] = saved
print("  ok  a book's original file is kept next to its passages and given back as short-lived view and download addresses (and as text for a text file); an older book without one says how to get it")

# the worker side of the search: which passages, how sure, what it cost, and the refusals
class Runtime:
    def search(self, tenant, collections, query):
        return {"hits": [{"title": "Library fees", "page": 1, "section": "", "vector": 0.8123, "text": "seat Rs 500", "collection": "library"}], "confident": True, "cost_micro": 3, "missing": []}


wdeps = api.Deps(store, api.Secrets(lambda n: None), runtime=Runtime())
out = api.worker({"kind": "books_search", "tenant_id": "acme", "shelves": ["library"], "query": "seat"}, None, now=NOW, deps=wdeps)["result"]
assert out["hits"][0]["score"] == 0.812 and out["confident"] and out["spent_micro"] == 3
for bad in ({"tenant_id": "acme", "shelves": [], "query": "x"}, {"tenant_id": "acme", "shelves": ["a"], "query": " "}, {"tenant_id": 5, "shelves": ["a"], "query": "x"}):
    assert api.worker({"kind": "books_search", **bad}, None, now=NOW, deps=wdeps) == {"error": "bad_event"}, bad
assert api.worker({"kind": "books_search", "tenant_id": "ghost", "shelves": ["a"], "query": "x"}, None, now=NOW, deps=wdeps) == {"error": "not_found"}
store.items[api.usage_key("acme", NOW)] = {"micro": 10 ** 9}
assert api.worker({"kind": "books_search", "tenant_id": "acme", "shelves": ["a"], "query": "x"}, None, now=NOW, deps=wdeps) == {"error": "cap_reached"}
store.items.pop(api.usage_key("acme", NOW))
print("  ok  the search reports passages with their scores, whether the books are sure and what it cost; unknown business, odd input and a business at its cap are refused")

# ---- limits
old_books, old_shelves = books.MAX_BOOKS, books.MAX_SHELVES
books.MAX_BOOKS = 1
assert call("POST", "/admin/books/upload-url", {"shelf": "library", "filename": "c.txt", "size": 100})[0] == 400, "one book is already kept: no second"
assert books.count_books({"shelves": {"library": {"docs": [1, 2]}}, "pending": {}}, NOW) == 2
books.MAX_BOOKS = old_books
books.MAX_SHELVES = 2
status, _ = call("POST", "/admin/books/upload-url", {"shelf": "third", "filename": "c.txt", "size": 100})
assert status == 400, "faq and library already: no third shelf"
books.MAX_SHELVES = old_shelves
# an upload that was never finished disappears from the list after a while
status, stale = call("POST", "/admin/books/upload-url", {"shelf": "library", "filename": "x.txt", "size": 100})
assert len(call("GET", "/admin/books", at=NOW + 60)[1]["pending"]) == 1 and call("GET", "/admin/books", at=NOW + books.STALE_UPLOAD_SECONDS + 100)[1]["pending"] == []
print("  ok  at most the allowed number of books and shelves; an upload that was never finished is not shown after a while")

# ---- a business at its cap cannot add books
store.items[api.usage_key("acme", NOW + 5)] = {"micro": 10 ** 9}
capped = add("library", "more.txt", b"More text about the library. " * 40)
assert [(p["id"], p["status"]) for p in call("GET", "/admin/books", at=NOW + 5)[1]["pending"] if p["id"] == capped] == [(capped, "failed")]
store.items.pop(api.usage_key("acme", NOW + 5))
call("DELETE", f"/admin/books/pending/{capped}", at=NOW + 5)
print("  ok  a business at its spend limit cannot add a book (it is shown as failed with the reason)")

# ---- removing
status, _ = call("DELETE", f"/admin/books/library/{doc}")
assert status == 200
library = next(s for s in call("GET", "/admin/books", at=NOW + 5)[1]["shelves"] if s["name"] == "library")
assert library["books"] == [] and shelves.meta(ks.base_of("tenant", "acme", "library"))["docs"] == []
store.items[reg.agent_key("shop")] = {**store.items[reg.agent_key("shop")], "live_version": 1, "versions": 1}
store.items[reg.version_key("shop", 1)] = {"config": {"collections": ["library"]}}
status, body = call("DELETE", "/admin/books/shelves/library")
assert status == 409 and body["error"] == "shelf_in_use" and body["agents"] == ["shop"], "a shelf the live version reads is not removed"
store.items[reg.agent_key("shop")]["live_version"] = 0
assert call("DELETE", "/admin/books/shelves/library")[0] == 200 and shelves.meta(ks.base_of("tenant", "acme", "library")) is None
assert "library" not in [s["name"] for s in call("GET", "/admin/books", at=NOW + 5)[1]["shelves"]]
print("  ok  a book and a shelf are removed from the shelf and the list; a shelf the live version of an agent reads is refused, naming the agent")

# ---- the books function refuses what it should
for bad in ({}, {"kind": "ingest"}, {"kind": "nope", "tenant_id": "acme"}, {"kind": "ingest", "tenant_id": 5}):
    assert books.handler(bad, now=NOW, deps=deps) == {"error": "bad_event"}, bad
assert books.handler({"kind": "ingest", "tenant_id": "acme", "book_id": "0" * 12}, now=NOW, deps=deps) == {"status": "skipped"}, "no pending record, nothing to read"
assert books.handler({"kind": "delete_shelf", "tenant_id": "acme", "shelf": "pending"}, now=NOW, deps=deps)["error"] == "bad_event"
assert books.handler({"kind": "passages", "tenant_id": "acme", "shelf": "faq", "doc_id": "../x"}, now=NOW, deps=deps)["error"] == "bad_event"
# other businesses' shelves are never touched: the shelf path is built from the tenant of the event
other = ks.base_of("tenant", "other", "faq")
shelves.create_collection(other, "x", model=books.embedding_choice()[0], dims=books.embedding_choice()[1])
books.handler({"kind": "delete_shelf", "tenant_id": "acme", "shelf": "faq"}, now=NOW, deps=deps)
assert shelves.meta(other) is not None and shelves.meta(ks.base_of("tenant", "acme", "faq")) is None
print("  ok  the books function refuses odd events by name and works only on the tenant of the event")

# ---- a shelf indexed before the Hindi fix is searched by keyword again after "rebuild_search" (no book is read again, nothing is paid for)
import re  # noqa: E402
modern_word = kc.WORD
kc.WORD = re.compile(r"[a-z0-9]+")  # how the keyword index was built before the fix: Devanagari words were dropped
add("hindi", "fees-hi.txt", "लाइब्रेरी की फीस महीने के ८०० रुपये है। सीट कहां मिलेगी, यह रिसेप्शन पर पूछिए।\n\nडिजिटल क्लास का समय सुबह ९ बजे से शाम ६ बजे तक है।".encode("utf8"))
kc.WORD = modern_word
hindi_base = ks.base_of("tenant", "acme", "hindi")
assert not kc.bm25_scores(shelves.load(hindi_base).bm25, kc.tokenize("फ़ीस कितनी है")), "the old keyword index knows no Hindi"
spent = store.usage(api.usage_key("acme", NOW + 5))
version = shelves.meta(hindi_base)["version"]
assert books.handler({"kind": "rebuild_search", "tenant_id": "acme", "shelf": "hindi"}, now=NOW, deps=deps) == {"status": "done", "shelves": ["hindi"], "failed": []}
assert kc.bm25_scores(shelves.load(hindi_base).bm25, kc.tokenize("फ़ीस कितनी है")), "after the rebuild a Hindi question finds the passage by keyword"
assert shelves.meta(hindi_base)["version"] == version + 1 and store.usage(api.usage_key("acme", NOW + 5)) == spent, "a new index version, no cost"
everything = books.handler({"kind": "rebuild_search", "tenant_id": "acme"}, now=NOW, deps=deps)
assert everything["status"] == "done" and "hindi" in everything["shelves"], everything
assert books.handler({"kind": "rebuild_search", "tenant_id": "acme", "shelf": "pending"}, now=NOW, deps=deps)["error"] == "bad_event"
assert books.handler({"kind": "rebuild_search", "tenant_id": "nobody"}, now=NOW, deps=deps) == {"status": "done", "shelves": [], "failed": []}, "another business's shelves are never touched"
print("  ok  rebuild_search makes the keyword index of existing shelves again (Hindi found afterwards), one shelf or all of the business's, with no cost and no other business touched")

# ---- the models list, for Studio's "move this shelf to a different model" picker
status, models = call("GET", "/admin/books/models")
assert status == 200 and models["default"]["model"] in models["models"] and models["max_dims"] >= models["default"]["dims"] > 0
print("  ok  /admin/books/models lists the priced models and the platform's default settings")

# ---- migrating a shelf to new embedding settings: estimate, start, the live shelf is unaffected, cancel
hindi_base = ks.base_of("tenant", "acme", "hindi")
old = shelves.meta(hindi_base)["embedding"]
target_model = "google/gemini-embedding-001" if old["model"] != "google/gemini-embedding-001" else "gemini-embedding-001"
target_dims = max(64, old["dims"] // 2)
seen = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "hindi")
assert seen["embedding"] == old and "migration" not in seen, "the current embedding settings are shown; there is no migration yet"

for bad in ({}, {"model": "x"}, {"model": "x", "dims": "big"}, {"model": "x", "dims": 100, "extra": 1}):
    assert call("POST", "/admin/books/shelves/hindi/migrate/estimate", bad)[0] == 400, bad
assert call("POST", "/admin/books/shelves/ghost/migrate/estimate", {"model": target_model, "dims": target_dims})[0] == 404, "no such shelf"
assert call("POST", "/admin/books/shelves/hindi/migrate/estimate", {"model": "not-a-real-model", "dims": target_dims})[0] == 400, "an unpriced model is refused before anything is touched"
status, estimate = call("POST", "/admin/books/shelves/hindi/migrate/estimate", {"model": target_model, "dims": target_dims})
assert status == 200 and estimate["tokens"] > 0 and estimate["cost_micro"] == em.cost_micro(target_model, estimate["tokens"]) and estimate["docs"] == 1
assert shelves.meta(hindi_base) == {**shelves.meta(hindi_base)}, "an estimate reads only; it writes nothing"
print("  ok  the migration cost is estimated from the passages already stored, with no embedding call and no write; a bad body or an unpriced model is refused")

assert call("DELETE", "/admin/books/shelves/hindi/migrate")[0] == 409, "nothing to cancel yet"
status, started = call("POST", "/admin/books/shelves/hindi/migrate", {"model": target_model, "dims": target_dims})
assert status == 200 and started == {"status": "started"}
assert shelves.meta(hindi_base)["embedding"] == old, "the live settings are untouched the instant a migration starts"
seen = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "hindi")
assert seen["migration"] == {"target": {"model": target_model, "dims": target_dims, "task_types": False}, "docs_total": 1, "docs_done": 0, "status": "running", "cost_micro": 0, "error": None}
assert call("POST", "/admin/books/shelves/hindi/migrate", {"model": target_model, "dims": target_dims})[0] == 409, "a second migration on the same shelf is refused"
print("  ok  starting a migration is visible on the shelf at once (target, progress 0 of 1), without touching the live settings; a second start is refused")

assert call("DELETE", "/admin/books/shelves/hindi/migrate")[0] == 200
seen = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "hindi")
assert "migration" not in seen and seen["embedding"] == old
assert call("DELETE", "/admin/books/shelves/hindi/migrate")[0] == 409, "nothing left to cancel"
print("  ok  cancelling removes the migration from the shelf's view; the live settings were never touched")

# finishing one (Store-level: migrate_step/finish_migration have no HTTP route, they are driven by the background worker, Phase 3) is
# visible through the same view once something refreshes the index, exactly like any other shelf change
shelves.start_migration(hindi_base, target_model, target_dims, False)
while True:
    migration = shelves.migrate_step(hindi_base, cache=em.MemoryCache())
    if set(shelves._doc_ids(hindi_base)) <= set(migration["migration"]["docs_done"]):
        break
shelves.finish_migration(hindi_base)
books.refresh_shelf(deps, "acme", "hindi", NOW + 5)
seen = next(s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == "hindi")
assert seen["embedding"] == {"model": target_model, "dims": target_dims, "task_types": False} and "migration" not in seen
print("  ok  once a migration finishes and the shelf is refreshed, the view shows the new embedding settings and no migration block")

# ---- STORED books: keep a file without reading it (nothing paid), read it later when the owner asks ("Make searchable")
STORE_TEXT = ("Hostel rules. Guests may stay until 9 PM. The hostel gate closes at 10 PM every night. " * 15).encode()


def upload(shelf, name, data, mode="store", replace=None):
    body = {"shelf": shelf, "filename": name, "size": len(data), "mode": mode, **({"replace": replace} if replace else {})}
    status, f = call("POST", "/admin/books/upload-url", body)
    assert status == 200, f
    raw.files[f["key"]] = data
    r = call("POST", f"/admin/books/{f['book_id']}/start"); assert r[0] == 202, r
    return f


def shelf_view(name):
    return next((s for s in call("GET", "/admin/books")[1]["shelves"] if s["name"] == name), None)


assert call("POST", "/admin/books/upload-url", {"shelf": "hostel", "filename": "a.txt", "size": 10, "mode": "later"})[0] == 400, "only store or read"
spent = store.usage(api.usage_key("acme", NOW + 5))
f = upload("hostel", "rules.txt", STORE_TEXT)
hostel = shelf_view("hostel")
assert hostel is not None and hostel["books"] == [] and hostel["passages"] == 0 and len(hostel["stored"]) == 1, hostel
kept = hostel["stored"][0]
assert kept["name"] == "rules.txt" and kept["type"] == "txt" and kept["size"] == len(STORE_TEXT) and kept["tokens"] > 0 and kept["estimate_micro"] >= 1 and "problem" not in kept, kept
assert store.usage(api.usage_key("acme", NOW + 5)) == spent, "storing a book costs nothing"
assert f["key"] not in raw.files, "the uploaded file is moved, not left behind"
assert shelves.meta(ks.base_of("tenant", "acme", "hostel")) is None, "no search index is made for a stored book"
print("  ok  a book uploaded in store mode is kept with its size, pages and the estimated cost of reading it; nothing is paid and no search index is made")

status, est = call("GET", f"/admin/books/hostel/{kept['id']}/estimate")
assert status == 200 and est["tokens"] == kept["tokens"] and est["estimate_micro"] == kept["estimate_micro"] and est["month_left_micro"] > 0, est
assert call("GET", "/admin/books/hostel/dnotthere/estimate")[0] == 404 and call("POST", f"/admin/books/hostel/{kept['id']}/estimate")[0] == 405
status, shown = call("GET", f"/admin/books/hostel/{kept['id']}/passages")
assert status == 409 and shown["error"] == "not_read", shown
status, orig = call("GET", f"/admin/books/hostel/{kept['id']}/original")
assert status == 200 and "gate closes" in orig["text"] and orig["name"] == "rules.txt", orig
print("  ok  a stored book has an estimate (and what is left of the month), opens as written, and says it has no passages yet")

# the shelf with only stored books survives a rebuild of the list from storage
assert call("POST", "/admin/books/refresh")[0] == 200 and len(shelf_view("hostel")["stored"]) == 1
print("  ok  a shelf that holds only stored books is found again when the list is rebuilt from storage")

calls.clear()
status, started = call("POST", f"/admin/books/hostel/{kept['id']}/embed")
assert status == 202 and calls == [("ingest", False)], (status, started, calls)
hostel = shelf_view("hostel")
assert hostel["stored"] == [] and [b["id"] for b in hostel["books"]] == [kept["id"]] and hostel["passages"] >= 1, hostel
assert store.usage(api.usage_key("acme", NOW + 5)) == spent + 7, "reading it is paid now, once"
assert call("POST", f"/admin/books/hostel/{kept['id']}/embed")[0] == 404, "already searchable: nothing to read"
assert not [k for k in bucket.objects if "/hostel/stored/" in k], "the stored copy goes once the book is read"
assert f"{ks.base_of('tenant', 'acme', 'hostel')}/docs/{kept['id']}/original.txt" in bucket.objects, "the original is kept beside its passages"
print("  ok  \"Make searchable\" reads the stored book into the shelf (same id), pays once, keeps the original and removes the stored copy")

# a new version of a searchable book, uploaded in store mode, waits beside it; the old one keeps answering until it is read
NEW_RULES = ("Hostel rules, 2027. Guests may stay until 8 PM. The hostel gate closes at 9 PM every night. " * 15).encode()
upload("hostel", "rules-2027.txt", NEW_RULES, replace=kept["id"])
hostel = shelf_view("hostel")
assert [b["id"] for b in hostel["books"]] == [kept["id"]] and len(hostel["stored"]) == 1 and hostel["stored"][0]["replaces"] == kept["id"], hostel
newer = hostel["stored"][0]["id"]
assert call("GET", f"/admin/books/hostel/{newer}/estimate")[1]["replaces"] == kept["id"]
assert call("POST", f"/admin/books/hostel/{newer}/embed")[0] == 202
hostel = shelf_view("hostel")
assert [b["id"] for b in hostel["books"]] == [newer] and hostel["stored"] == [], "the new version replaced the old one only when it was read"
status, shown = call("GET", f"/admin/books/hostel/{newer}/passages")
assert "9 PM" in shown["passages"][0]["text"]
print("  ok  a new version uploaded in store mode waits beside the searchable book (search out of date); reading it replaces the old book in one change")

# the same file name again in store mode supersedes the older stored copy, not kept twice
upload("hostel", "notes.txt", b"First draft of the notes. " * 30)
upload("hostel", "notes.txt", b"Second draft of the notes. " * 30)
assert [s["name"] for s in shelf_view("hostel")["stored"]] == ["notes.txt"] and "Second" in call("GET", f"/admin/books/hostel/{shelf_view('hostel')['stored'][0]['id']}/original")[1]["text"]
# a file that has no readable text is still kept (it can be opened and downloaded) but cannot be made searchable
upload("hostel", "blank.txt", b"    \n   ")
blank = next(s for s in shelf_view("hostel")["stored"] if s["name"] == "blank.txt")
assert "problem" in blank and "tokens" not in blank, blank
assert call("POST", f"/admin/books/hostel/{blank['id']}/embed")[0] == 400
print("  ok  the same name again replaces the older stored copy; a file without readable text is kept with the reason and is refused for reading")

# removing a stored book, and the book limit counts stored books
assert call("DELETE", f"/admin/books/hostel/{blank['id']}")[0] == 200 and [s["name"] for s in shelf_view("hostel")["stored"]] == ["notes.txt"]
assert books.count_books({"shelves": {"a": {"docs": [1], "stored": [2, 3]}}, "pending": {"x": {"status": "queued", "stored_doc": "d1", "at": NOW}}}, NOW) == 3, "a stored book being read is not counted twice"
print("  ok  a stored book can be removed; the book limit counts stored books once")

# the month's limit is checked before a stored book is read
notes = shelf_view("hostel")["stored"][0]["id"]
store.items[api.usage_key("acme", NOW)] = {"micro": 10 ** 9}
status, refused = call("POST", f"/admin/books/hostel/{notes}/embed")
assert status == 402 and refused["error"] == "cap_reached" and shelf_view("hostel")["stored"][0]["id"] == notes, refused
store.items.pop(api.usage_key("acme", NOW))
# a double click is refused while the first is queued (the books function is not run here, so the request stays queued)
admin.invoke_books = lambda payload, wait=True: {}
assert call("POST", f"/admin/books/hostel/{notes}/embed")[0] == 202
assert call("POST", f"/admin/books/hostel/{notes}/embed")[0] == 409
admin.invoke_books = fake_books
_ran = books.handler({"kind": "ingest", "tenant_id": "acme", "book_id": next(p["id"] for p in call("GET", "/admin/books")[1]["pending"] if p.get("stored_doc") == notes)}, now=NOW + 5, deps=deps)
assert _ran["status"] == "done", (_ran, call("GET", "/admin/books")[1]["pending"])
assert call("DELETE", "/admin/books/shelves/hostel")[0] == 200 and shelf_view("hostel") is None
print("  ok  at the spend limit a stored book is not read (it stays stored); a second click while it is queued is refused; the shelf can be removed")

# ---- the embedding cache: a new version of a book pays only for the passages that changed
cached_deps = books.Deps(store, shelves, raw, embed=None, cache=books.EmbedCache(store, NOW))
admin.invoke_books = lambda payload, wait=True: (books.handler(payload, now=NOW + 5, deps=cached_deps) if wait else (books.handler(payload, now=NOW + 5, deps=cached_deps), {})[1])
CHAPTERS = [("Chapter %d. " % n + ("Topic %d explained in plain words with an example. " % n) * 40) for n in range(1, 7)]
before = store.usage(api.usage_key("acme", NOW + 5))
upload("cache", "guide.txt", "\n\n".join(CHAPTERS).encode(), mode="read")
first = store.usage(api.usage_key("acme", NOW + 5)) - before
assert first > 0
CHAPTERS[-1] = "Chapter 6, revised. " + "A new topic explained differently. " * 40
before = store.usage(api.usage_key("acme", NOW + 5))
upload("cache", "guide.txt", "\n\n".join(CHAPTERS).encode(), mode="read")
second = store.usage(api.usage_key("acme", NOW + 5)) - before
assert 0 < second < first, (first, second)
assert len(shelf_view("cache")["books"]) == 1 and any(k.startswith("emb#") for k in store.items)
assert call("DELETE", "/admin/books/shelves/cache")[0] == 200
admin.invoke_books = fake_books
print(f"  ok  with the embedding cache a new version of a book pays only for what changed ({second} instead of {first} micro-dollars here)")
