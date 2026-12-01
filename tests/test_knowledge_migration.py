"""Migrating a collection to new embedding settings (lambda/knowledge_store.py: start_migration, migrate_step, finish_migration, cancel_migration).

Same fake provider style as test_knowledge_store.py (a hash-of-words vector), so a search finds its passages by shared words. The point here is
not retrieval quality but the state machine: the live shelf must answer with the OLD settings for as long as even one document is not yet
re-embedded, one write must flip to the NEW settings only once every document is done, and a crash between that flip and the per-document
clean-up must resume correctly on a second call, never left half-migrated and never silently mixing two models' vectors in one search.
"""
import os
import sys
import time
import zlib

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", AI_SECRET_NAME="secret", BUCKET="b")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lambda"))
import embeddings as em  # noqa: E402
import gemini  # noqa: E402
import knowledge_core as kc  # noqa: E402
import knowledge_store as ks  # noqa: E402

gemini._secret.update(value="google-test-key", at=time.time() + 10 ** 6)
OLD_DIMS, NEW_DIMS = 256, 128
OLD_MODEL = "gemini-embedding-001"  # provider_of: no "/" -> Google
NEW_MODEL = "google/gemini-embedding-001"  # provider_of: "/" in the name -> OpenRouter (a real move-of-provider migration, not just a model bump)
fail_next = {"on": False}


def lexical(text, dims):
    row = [0.0] * dims
    for term in kc.tokenize(text):
        row[zlib.crc32(term.encode()) % dims] += 1.0
    return row


def google_transport(provider, url, headers, body):
    texts = [r["content"]["parts"][0]["text"] for r in body["requests"]]
    dims = body["requests"][0]["outputDimensionality"]
    return 200, {"embeddings": [{"values": lexical(t, dims)} for t in texts]}


def openrouter_transport(provider, url, headers, body):
    if fail_next["on"]:
        fail_next["on"] = False
        return 400, {"error": {"message": "rejected by the fake provider"}}  # 400: not retried, unlike 429/5xx
    dims = body["dimensions"]
    return 200, {"data": [{"index": i, "embedding": lexical(t, dims)} for i, t in enumerate(body["input"])], "usage": {"prompt_tokens": 7}}


def transport(provider, url, headers, body):
    return (openrouter_transport if provider == "openrouter" else google_transport)(provider, url, headers, body)


em.transport = transport
em._openrouter_secret.update(value="openrouter-test-key", at=time.time() + 10 ** 6)
emb_cache = em.MemoryCache()


def pages_of(topics, first=1):
    out, number = [], first
    for title, paragraphs in topics:
        for paragraph in paragraphs:
            out.append((number, f"Study Book\n{number}\n{title}\n{paragraph}"))
            number += 1
    return out


SCIENCE = [("Chapter 1: Photosynthesis", ["Photosynthesis is the process by which green plants make their own food. The leaves absorb sunlight using chlorophyll. Water from the soil and carbon dioxide from the air are combined. Glucose and oxygen are produced.",
                                           "The stomata are tiny pores on the surface of a leaf. They open and close to let gases pass in and out."])]
HISTORY = [("Chapter 1: The Mughal Empire", ["Akbar was the greatest of the Mughal emperors. He ruled from Agra and built Fatehpur Sikri. Akbar followed a policy of religious tolerance."])]
RIVERS = [("Chapter 1: The Water Cycle", ["Water evaporates from oceans and rivers when the sun heats it. The vapour rises and condenses into clouds."])]
WEATHER = [("Chapter 1: Weather", ["Clouds form when water vapour condenses around tiny particles of dust high in the atmosphere, each droplet far too small and light to fall as rain on its own."])]


def ingest(store, base, doc_id, title, topics, dims=OLD_DIMS):
    """What the ingestion worker does, in miniature: clean, chunk, embed (through the cache), pack — with the collection's CURRENT settings."""
    passages = kc.chunk_pages(kc.clean_pages(pages_of(topics)), target_words=60, overlap_words=10, min_words=10)
    vectors = em.embed([kc.embed_text(p) for p in passages], dims=dims, cache=emb_cache)["vectors"]
    doc = {"id": doc_id, "title": title, "type": "pdf", "pages": len(topics), "tokens": sum(kc.estimate_tokens(p["text"]) for p in passages)}
    return store.put_document(base, doc, passages, kc.pack_vectors(vectors))


def fails(fn, status, code=None):
    try:
        fn()
    except ks.StoreError as e:
        assert e.status == status and (code is None or e.code == code), (e.status, e.code, str(e))
        return
    raise AssertionError(f"expected StoreError {status} {code}")


ks.clear_cache()
bucket = ks.MemoryBucket()
store = ks.Store(bucket, now=lambda: 1_700_000_000)
base = ks.base_of("tenant", "acme", "shop")
store.create_collection(base, "Shop books", dims=OLD_DIMS)
ingest(store, base, "science", "Science", SCIENCE)
ingest(store, base, "history", "History", HISTORY)
before = store.search(base, "How do plants make their own food?", cache=emb_cache)
assert before["confident"] and before["hits"][0]["doc"] == "science"
print("  ok  two documents on the old settings, searchable")

# ---------------------------------------------------------------- starting a migration
fails(lambda: store.start_migration(base, OLD_MODEL, OLD_DIMS, False), 400, "same_settings")
meta = store.start_migration(base, NEW_MODEL, NEW_DIMS, False)
assert meta["migration"]["status"] == "running" and meta["migration"]["docs_total"] == 2 and meta["migration"]["docs_done"] == []
assert meta["embedding"] == {"model": OLD_MODEL, "dims": OLD_DIMS, "task_types": False}, "nothing about the live settings changed yet"
fails(lambda: store.start_migration(base, NEW_MODEL, NEW_DIMS, False), 409, "busy")
print("  ok  starting a migration records the target without touching the live settings; the same settings or a second start are refused")

# ---------------------------------------------------------------- the live shelf answers with the OLD settings while only some documents are done
meta = store.migrate_step(base, limit=1, cache=emb_cache)
assert len(meta["migration"]["docs_done"]) == 1 and meta["migration"]["tokens"] >= 0
fails(lambda: store.finish_migration(base), 409, "incomplete")
mid = store.search(base, "How do plants make their own food?", cache=emb_cache)
assert (mid["hits"], mid["confident"], mid["version"]) == (before["hits"], before["confident"], before["version"]), \
    "search is unaffected while the migration is only partly done: it still reads the old index (tokens/cost differ only because the question is now cached)"
assert bucket.get(f"{base}/docs/{meta['migration']['docs_done'][0]}/vectors.pending.f16") is not None, "the done document's new vectors are staged, not live"
print("  ok  one of two documents re-embedded: finish is refused as incomplete, search is unaffected, the new vectors are only staged")

# ---------------------------------------------------------------- a document that arrives DURING a migration is picked up by the next step
ingest(store, base, "rivers", "Geography", RIVERS)  # embedded with the OLD (still-live) settings, like any ordinary upload
meta = store.migrate_step(base, limit=10, cache=emb_cache)
assert set(meta["migration"]["docs_done"]) == {"science", "history", "rivers"} and meta["migration"]["docs_total"] == 3
print("  ok  a document added mid-migration is swept up by the next step, not left behind")

# ---------------------------------------------------------------- finishing: one atomic swap, then old per-document vectors are promoted
old_version = store.meta(base)["version"]
final = store.finish_migration(base)
assert final["embedding"] == {"model": NEW_MODEL, "dims": NEW_DIMS, "task_types": False} and "migration" not in final
assert final["version"] == old_version + 1 and final["bytes"] == final["passages"] * NEW_DIMS * 2
after = store.search(base, "How do plants make their own food?", cache=emb_cache)
assert after["confident"] and after["hits"][0]["doc"] == "science", "still finds the right passage after the swap"
for doc_id in store._doc_ids(base):
    assert bucket.get(f"{base}/docs/{doc_id}/vectors.pending.f16") is None, "staged files are cleaned up"
print("  ok  finishing swaps model, dims and index together; search keeps working; staged files are removed")

# ---------------------------------------------------------------- the next ordinary upload/delete proves the per-document vectors were really promoted
meta = store.delete_document(base, "rivers")  # a plain rebuild(): would raise "corrupt" if any document still had old-dims vectors
assert "rivers" not in {d["id"] for d in meta["docs"]}
meta = ingest(store, base, "extra", "Extra", RIVERS, dims=NEW_DIMS)  # a plain new upload at the new size
assert "extra" in {d["id"] for d in meta["docs"]}
print("  ok  a later delete and a later upload both rebuild cleanly: no document was left at the old vector size")

# ---------------------------------------------------------------- a failed embedding call during a step: recorded, old shelf untouched, no silent partial swap
store.create_collection(ks.base_of("tenant", "acme", "support"), "Support", dims=OLD_DIMS)
fbase = ks.base_of("tenant", "acme", "support")
ingest(store, fbase, "faq", "FAQ", WEATHER)  # content never embedded under NEW_MODEL/NEW_DIMS before: a real cache miss, so the fake failure is actually exercised
store.start_migration(fbase, NEW_MODEL, NEW_DIMS, False)
fail_next["on"] = True
fails(lambda: store.migrate_step(fbase, cache=emb_cache), 502, "embed_failed")
failed_meta = store.meta(fbase)
assert failed_meta["migration"]["status"] == "failed" and failed_meta["migration"]["error"]
assert failed_meta["embedding"] == {"model": OLD_MODEL, "dims": OLD_DIMS, "task_types": False}, "the live settings are untouched by a failed step"
fails(lambda: store.finish_migration(fbase), 409, "no_migration")
print("  ok  a failed embedding call is recorded on the migration, not on the collection; finishing a failed migration is refused")

# ---------------------------------------------------------------- cancelling: staged files are dropped, the live shelf never changed
cbase = ks.base_of("tenant", "acme", "trial")
store.create_collection(cbase, "Trial", dims=OLD_DIMS)
ingest(store, cbase, "one", "One", SCIENCE)
store.start_migration(cbase, NEW_MODEL, NEW_DIMS, False)
store.migrate_step(cbase, cache=emb_cache)
assert bucket.get(f"{cbase}/docs/one/vectors.pending.f16") is not None
cancelled = store.cancel_migration(cbase)
assert "migration" not in cancelled and cancelled["embedding"] == {"model": OLD_MODEL, "dims": OLD_DIMS, "task_types": False}
assert bucket.get(f"{cbase}/docs/one/vectors.pending.f16") is None
fails(lambda: store.cancel_migration(cbase), 409, "no_migration")
print("  ok  cancelling drops the staged vectors and clears the migration; the live settings were never touched")

# ---------------------------------------------------------------- a crash between the atomic swap and the per-document clean-up resumes correctly
class Interrupt(ks.MemoryBucket):
    trigger = None

    def put(self, key, data):
        if self.trigger and key.endswith(self.trigger):
            self.trigger = None
            raise RuntimeError("simulated crash")
        super().put(key, data)


ibucket = Interrupt()
istore = ks.Store(ibucket, now=lambda: 1_700_000_000)
ibase = ks.base_of("tenant", "acme", "resume")
istore.create_collection(ibase, "Resume", dims=OLD_DIMS)
ingest(istore, ibase, "aaa", "AAA", SCIENCE)
ingest(istore, ibase, "bbb", "BBB", HISTORY)
istore.start_migration(ibase, NEW_MODEL, NEW_DIMS, False)
istore.migrate_step(ibase, limit=10, cache=emb_cache)
ibucket.trigger = "docs/bbb/vectors.f16"  # let "aaa" be promoted, then crash promoting "bbb"
try:
    istore.finish_migration(ibase)
    raise AssertionError("expected the simulated crash to raise")
except RuntimeError:
    pass
mid_meta = istore.meta(ibase)
assert mid_meta["embedding"]["dims"] == NEW_DIMS and mid_meta["migration"]["status"] == "promoting", "the atomic swap already happened before the crash"
assert ibucket.get(f"{ibase}/docs/aaa/vectors.f16") is not None and len(ibucket.get(f"{ibase}/docs/aaa/vectors.f16")) % (NEW_DIMS * 2) == 0
assert ibucket.get(f"{ibase}/docs/bbb/vectors.pending.f16") is not None, "bbb was not promoted yet: its staged copy is still there"
still_works = istore.search(ibase, "Who built Fatehpur Sikri?", cache=emb_cache)
assert still_works["confident"] and still_works["hits"][0]["doc"] == "bbb", "the new index is already live and correct, independent of per-document files"
fails(lambda: istore.cancel_migration(ibase), 409, "too_late")
resumed = istore.finish_migration(ibase)  # no index rebuild the second time: it only finishes promoting
assert "migration" not in resumed
bbb_record = next(d for d in resumed["docs"] if d["id"] == "bbb")
assert ibucket.get(f"{ibase}/docs/bbb/vectors.pending.f16") is None
assert len(ibucket.get(f"{ibase}/docs/bbb/vectors.f16")) == NEW_DIMS * 2 * bbb_record["passages"]
# a plain rebuild proves every document, including the one whose promotion crashed, is now at the new size
rebuilt = istore.delete_document(ibase, "aaa")
assert rebuilt["passages"] == bbb_record["passages"]
print("  ok  a crash between the atomic swap and the per-document clean-up resumes on the next call; cancelling after the swap is refused")

print("test_knowledge_migration.py: all passed")
