"""The shared retry helper (lambda/retrying.py) and its first user, a search question's embedding (lambda/knowledge_store.py).

A fake clock stands in for time, so the waits and the time limit are checked exactly and the test sleeps for nothing."""
import os
import sys
import time

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", AI_SECRET_NAME="secret", BUCKET="b")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lambda"))
import embeddings as em  # noqa: E402
import gemini  # noqa: E402
import knowledge_store as ks  # noqa: E402
import retrying  # noqa: E402

gemini._secret.update(value="google-test-key", at=time.time() + 10 ** 6)  # no Secrets Manager in a test


class Clock:
    def __init__(self):
        self.now, self.slept = 0.0, []

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.now += seconds


class Busy(Exception):
    def __init__(self, reason="503", retry_after=None):
        super().__init__(reason)
        self.reason, self.retry_after = reason, retry_after


def flaky(failures, clock=None, takes=0.0):
    """A call that fails `failures` times, then answers "ok"; each try takes `takes` seconds on the clock."""
    calls = []

    def fn():
        calls.append(clock() if clock else None)
        if clock:
            clock.now += takes
        if len(calls) <= failures:
            raise failures_with[len(calls) - 1] if failures_with else Busy()
        return "ok"
    failures_with = []
    fn.calls, fn.errors = calls, failures_with
    return fn


def reason(error):
    return error.reason if isinstance(error, Busy) else None


# ---------------------------------------------------------------- success, retries, final errors
clock = Clock()
fn = flaky(0)
assert retrying.call(fn, reason, "t", 3, sleep=clock.sleep, clock=clock) == "ok" and len(fn.calls) == 1 and clock.slept == []
retrying.rand = lambda: 1.0
fn = flaky(2)
assert retrying.call(fn, reason, "t", 3, sleep=clock.sleep, clock=clock) == "ok" and len(fn.calls) == 3
assert clock.slept == [1, 2], "growing waits: up to 1, then up to 2 seconds"
clock = Clock()
fn = flaky(5)
try:
    retrying.call(fn, reason, "t", 3, sleep=clock.sleep, clock=clock)
    raise AssertionError("expected Busy")
except Busy:
    assert len(fn.calls) == 3 and clock.slept == [1, 2], "gives up after the last try, with no wait after it"


def final():
    raise ValueError("bad input")


try:
    retrying.call(final, reason, "t", 3, sleep=clock.sleep, clock=clock)
    raise AssertionError("expected ValueError")
except ValueError:
    pass
print("  ok  a call is repeated only for errors marked retryable, at most the tries asked for, with growing waits")

# ---------------------------------------------------------------- full jitter and the cap
seen = []
for r in (0.0, 0.5, 1.0):
    retrying.rand = lambda r=r: r
    seen.append([retrying.wait_for(n) for n in range(1, 6)])
assert seen[0] == [0, 0, 0, 0, 0] and seen[1] == [0.5, 1, 2, 2, 2] and seen[2] == [1, 2, 4, 4, 4], seen
retrying.rand = __import__("random").random
waits = {round(retrying.wait_for(3), 3) for _ in range(50)}
assert len(waits) > 10 and all(0 <= w <= 4 for w in waits), "waits are spread out, so many callers do not retry at the same moment"
print("  ok  full jitter: each wait is random between 0 and min(4 s, 1 s x 2^(try-1))")

# ---------------------------------------------------------------- Retry-After
clock = Clock()
fn = flaky(1)
fn.errors.append(Busy("429", retry_after=2.5))
assert retrying.call(fn, reason, "t", 3, sleep=clock.sleep, clock=clock) == "ok" and clock.slept == [2.5], "the provider's wait is used"
fn = flaky(1)
fn.errors.append(Busy("429", retry_after=30))
try:
    retrying.call(fn, reason, "t", 3, sleep=clock.sleep, clock=clock)
    raise AssertionError("expected Busy")
except Busy:
    assert len(fn.calls) == 1, "a provider asking for more than the cap is not asked again early"
print("  ok  Retry-After: waited for when it fits under the cap, otherwise the call gives up at once")

# ---------------------------------------------------------------- the time limit
retrying.rand = lambda: 1.0
clock = Clock()
fn = flaky(5, clock, takes=8)
try:
    retrying.call(fn, reason, "t", 5, deadline=20, reserve=8, sleep=clock.sleep, clock=clock)
    raise AssertionError("expected Busy")
except Busy:
    pass
assert fn.calls == [0, 9] and clock.now == 17, f"8 s + 1 s wait + 8 s fits in 20 s; a third try would end at 27 s ({fn.calls}, {clock.now})"
clock = Clock()
fn = flaky(1, clock, takes=1)
assert retrying.call(fn, reason, "t", 3, deadline=None, reserve=100, sleep=clock.sleep, clock=clock) == "ok", "no deadline, no limit"
retrying.rand = __import__("random").random
print("  ok  time limit: a retry starts only if its wait and one more try end before the deadline")

# ---------------------------------------------------------------- one log format
records = []
retrying.log.handlers, retrying.log.propagate = [], False
retrying.log.addHandler(type("H", (__import__("logging").Handler,), {"emit": lambda self, record: records.append(record.getMessage())})())
retrying.rand = lambda: 0.5
clock = Clock()
fn = flaky(5)
try:
    retrying.call(fn, reason, "embed", 2, sleep=clock.sleep, clock=clock)
except Busy:
    pass
assert records == ["retry step=embed attempt=1/2 reason=503 wait=0.5", "retry step=embed gave_up attempt=2/2 reason=503 why=attempts"], records
retrying.rand = __import__("random").random
print("  ok  logs: one line per retry and one when it gives up, with the step, the try, the reason and the wait")

# ---------------------------------------------------------------- a search question fits in the search's 29 seconds
assert ks.SEARCH_EMBED_BUDGET + 4 < 29, "the question's embedding leaves time for loading the index and answering"
assert ks.SEARCH_EMBED_TIMEOUT <= ks.SEARCH_EMBED_BUDGET
asked = []
real_embed = em.embed


def recording_embed(texts, **kw):
    asked.append(kw)
    return real_embed(texts, **kw)


em.embed = recording_embed
try:
    em.transport = lambda provider, url, headers, body: (200, {"embeddings": [{"values": [1.0] * 64}]})
    meta = {"embedding": {"model": "gemini-embedding-001", "dims": 64, "task_types": False}}
    started = time.monotonic()
    vector, done = ks.Store(ks.MemoryBucket())._query_vector(ks.Loaded(meta, [], [], None), "what is inertia?", None)
    kw = asked[0]
    assert kw["timeout"] == ks.SEARCH_EMBED_TIMEOUT and kw["attempts"] == ks.SEARCH_EMBED_ATTEMPTS, kw
    assert started + ks.SEARCH_EMBED_BUDGET <= kw["deadline"] <= time.monotonic() + ks.SEARCH_EMBED_BUDGET, "the time budget starts with the question"
finally:
    em.embed = real_embed

# the same settings against a provider that hangs on every try: the question gives up inside its budget
clock = Clock()
tries = []


def hanging(provider, url, headers, body):
    tries.append(clock.now)
    clock.now += ks.SEARCH_EMBED_TIMEOUT  # the try waits its whole timeout, then fails as a timeout does
    return 502, {"error": {"message": "timed out"}}


em.transport = hanging
for r in (0.0, 1.0):
    retrying.rand = lambda r=r: r
    clock.now, tries[:] = 0.0, []
    try:
        em.embed(["what is inertia?"], task="query", timeout=ks.SEARCH_EMBED_TIMEOUT, attempts=ks.SEARCH_EMBED_ATTEMPTS, deadline=ks.SEARCH_EMBED_BUDGET,
                 sleep=clock.sleep, clock=clock)
        raise AssertionError("expected EmbeddingError")
    except em.EmbeddingError as e:
        assert e.status == 502
    assert len(tries) == ks.SEARCH_EMBED_ATTEMPTS and clock.now <= ks.SEARCH_EMBED_BUDGET, (tries, clock.now)
retrying.rand = __import__("random").random
print(f"  ok  search: a question gets {ks.SEARCH_EMBED_ATTEMPTS} tries of {ks.SEARCH_EMBED_TIMEOUT} s, all inside {ks.SEARCH_EMBED_BUDGET} s, so a hanging provider cannot hold a search past 29 s")

print("test_retrying.py: all passed")
