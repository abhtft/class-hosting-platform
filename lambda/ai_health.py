"""Health memory and daily counters of the AI routes (docs/AI_CONNECTOR.md, section 14, "Health").

Every try the router makes is heard here (ai_router.on_attempt), and every finished call (ai_router.on_finish):

  aihealth#<route>#<minute>   failures of one route in one minute (count, updated_at, ttl three minutes later)
  aistat#<day>#<route>        one route's day: answers, failures, fallbacks (answers given as a fallback), final (calls that failed on every route)

A route is red when this minute or the last one has RED_FAILURES failures or more and the newest failure is under PROBE_SECONDS old: the router
then asks it last instead of first. Once PROBE_SECONDS pass without a new failure, the next call tries it again in its place (the probe), and its
answer decides. Amber: 1 to RED_FAILURES - 1 failures in those two minutes. Green: none.

A failure is a temporary error, a refusal of the route (401, 402, 403, 404), a timeout or a network error. A refusal of the request itself (400) is
not the route's fault and is not counted.

Every finished call also prints one CloudWatch metric line (namespace ClassPlatform/AI): FinalFailures (no route answered) and FallbackAnswers (a
route after Priority 1 answered). The stack's alarms read them. Bookkeeping never changes an answer: every read or write that fails is ignored.
Route names only: nothing here sees a key or a message's text.
"""
import json
import time

RED_FAILURES = 5  # failures in two minutes that make a route red (plan D11): a fixed rule of the router, not a teacher's knob
PROBE_SECONDS = 60  # a red route is tried again after a quiet minute
BUCKET_SECONDS = 60  # one failure counter per minute
CACHE_SECONDS = 10  # a function re-reads a route's health at most every 10 s
DAY_TTL_SECONDS = 35 * 86400  # daily counters are kept five weeks
NAMESPACE = "ClassPlatform/AI"
FAILED = ("retry", "next", "timeout")
_cache = {}
clock = time.time  # tests: a fake clock


def store():
    import portal
    return portal.db()


def _day(now):
    return time.strftime("%Y-%m-%d", time.gmtime(now))


def record(route_id, kind, now=None):
    """One try of one route: a failure adds to this minute's counter and the day's failures; an answer adds to the day's answers."""
    now = int(clock() if now is None else now)
    try:
        db = store()
        if kind == "done":
            db.add_fields(f"aistat#{_day(now)}#{route_id}", {"answers": 1}, ttl=now + DAY_TTL_SECONDS, now=now)
        elif kind in FAILED:
            db.counter_add(f"aihealth#{route_id}#{now // BUCKET_SECONDS}", 1, ttl=now + 3 * BUCKET_SECONDS, now=now)
            db.add_fields(f"aistat#{_day(now)}#{route_id}", {"failures": 1}, ttl=now + DAY_TTL_SECONDS, now=now)
            _cache.pop(route_id, None)
    except Exception:  # no permission or no table: health is a help, never a need
        pass


def finish(answered_by=None, fallback=False, failed=False, now=None):
    """One finished call: the day's fallbacks or final failures, and the metric line the alarms read."""
    now = int(clock() if now is None else now)
    try:
        if fallback and answered_by:
            store().add_fields(f"aistat#{_day(now)}#{answered_by}", {"fallbacks": 1}, ttl=now + DAY_TTL_SECONDS, now=now)
        if failed:
            store().add_fields(f"aistat#{_day(now)}#all", {"final": 1}, ttl=now + DAY_TTL_SECONDS, now=now)
    except Exception:
        pass
    print(json.dumps({"_aws": {"Timestamp": now * 1000, "CloudWatchMetrics": [{"Namespace": NAMESPACE, "Dimensions": [[]], "Metrics": [
        {"Name": "FinalFailures", "Unit": "Count"}, {"Name": "FallbackAnswers", "Unit": "Count"}]}]},
        "FinalFailures": 1 if failed else 0, "FallbackAnswers": 1 if fallback and not failed else 0, "route": answered_by or ""}))


def failures(route_id, now=None):
    """(failures in this minute and the last one, time of the newest failure or 0)."""
    now = int(clock() if now is None else now)
    total, newest = 0, 0
    for bucket in (now // BUCKET_SECONDS, now // BUCKET_SECONDS - 1):
        item = store().get(f"aihealth#{route_id}#{bucket}") or {}
        total += int(item.get("count") or 0)
        newest = max(newest, int(item.get("updated_at") or 0))
    return total, newest


def state(route_id, now=None):
    """green | amber | red for one route (cached CACHE_SECONDS; "green" when health cannot be read)."""
    now = int(clock() if now is None else now)
    cached = _cache.get(route_id)
    if cached and now - cached[0] < CACHE_SECONDS:
        return cached[1]
    try:
        count, newest = failures(route_id, now)
    except Exception:
        return "green"
    if count >= RED_FAILURES and newest + PROBE_SECONDS > now:
        found = "red"
    elif count:
        found = "amber"
    else:
        found = "green"
    _cache[route_id] = (now, found)
    return found


def order(routes, route_id, now=None):
    """The same routes with every red one moved to the end (kept, so a call still has a route when all are red)."""
    marks = [state(route_id(r), now) == "red" for r in routes]
    return [r for r, red in zip(routes, marks) if not red] + [r for r, red in zip(routes, marks) if red]


def report(route_ids, now=None):
    """{route: {"state", "failures", "answers_today", "failures_today", "fallbacks_today"}} and today's final failures, for the teacher's view."""
    now = int(clock() if now is None else now)
    day, found = _day(now), {}
    for rid in route_ids:
        entry = {"state": "green", "failures": 0, "answers_today": 0, "failures_today": 0, "fallbacks_today": 0}
        try:
            count, newest = failures(rid, now)
            entry["failures"] = count
            entry["state"] = "red" if count >= RED_FAILURES and newest + PROBE_SECONDS > now else ("amber" if count else "green")
            stat = store().get(f"aistat#{day}#{rid}") or {}
            entry.update(answers_today=int(stat.get("answers") or 0), failures_today=int(stat.get("failures") or 0),
                         fallbacks_today=int(stat.get("fallbacks") or 0))
        except Exception:
            entry["state"] = "unknown"
        found[rid] = entry
    try:
        final = int((store().get(f"aistat#{day}#all") or {}).get("final") or 0)
    except Exception:
        final = None
    return {"day": day, "routes": found, "final_failures_today": final}


def forget():
    _cache.clear()
