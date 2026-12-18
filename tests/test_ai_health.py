"""Health memory and daily counters of the AI routes (lambda/ai_health.py): failures per route per minute, red after 5 in two minutes, a red route
asked last and tried again after a quiet minute, the day's answers, failures, fallbacks and final failures, the metric line the alarms read, a 400 and
a route test never counted, health in the teacher's view, and bookkeeping that never changes an answer when the table cannot be reached."""
import contextlib
import io
import json
import os
import sys
import time

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", ORIGIN_SECRET="s3cr3t", AI_SECRET_NAME="openrouter")
os.environ.pop("AI_ROUTER_ENABLED", None)
os.environ.pop("AI_BEDROCK_ENABLED", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import ai_health  # noqa: E402
import ai_router  # noqa: E402
import ai_routes  # noqa: E402
import gemini  # noqa: E402
import portal  # noqa: E402

FLASH = gemini.DEFAULT_MODEL
portal._store = portal.MemoryStore()
gemini._secret.update(value={"GOOGLE_API_KEY": "g-main-secret-1", "OPENROUTER_API_KEY": "or-key-secret-3"}, at=10**12)
T0 = 1_800_000_020  # 20 s into a minute
tick = {"t": float(T0)}
ai_health.clock = lambda: tick["t"]
ai_router.rand = lambda: 0.0
G = f"gemini:{FLASH}"
OR = f"openrouter:google/{FLASH}"
DAY = time.strftime("%Y-%m-%d", time.gmtime(T0))
answers = {}


def fake(url, headers, body):
    provider = "openrouter" if "openrouter" in url else "gemini"
    status = answers.get(provider, 200)
    if status == 200:
        return 200, {"choices": [{"message": {"content": "hi"}}], "usage": {"prompt_tokens": 1, "total_tokens": 2}}
    return status, {"error": {"message": "busy" if status != 400 else "bad request"}}


gemini.transport = fake


def ask(routes=None):
    routes = routes or ai_router.build(None, ai_router.default_routes(), health=True)
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        try:
            result = ai_router.chat({"messages": [{"role": "user", "content": "x"}]}, routes, time.monotonic() + 60, sleep=lambda s: None,
                                    on_attempt=ai_router.on_attempt, on_finish=ai_router.on_finish)
        except ai_router.RouterError as e:
            result = e
    lines = [json.loads(line) for line in out.getvalue().splitlines() if line.startswith("{")]
    return result, [line for line in lines if "_aws" in line]


def stat(rid):
    return portal._store.get(f"aistat#{DAY}#{rid}") or {}


# ---------- a good answer ----------
result, metrics = ask()
assert result["route"]["provider"] == "gemini" and not result["fallback"]
assert stat(G) == {"pk": f"aistat#{DAY}#{G}", "answers": 1, "updated_at": T0, "ttl": T0 + 35 * 86400}
assert len(metrics) == 1 and metrics[0]["_aws"]["CloudWatchMetrics"][0]["Namespace"] == "ClassPlatform/AI"
assert metrics[0]["FinalFailures"] == 0 and metrics[0]["FallbackAnswers"] == 0
assert ai_health.state(G) == "green"
print("  ok  an answer: the day's answers + 1, green, one metric line with nothing to alarm on")

# ---------- Gemini fails: OpenRouter answers as a fallback ----------
answers["gemini"] = 503
result, metrics = ask()
assert result["route"]["provider"] == "openrouter" and result["fallback"]
assert portal._store.get(f"aihealth#{G}#{T0 // 60}")["count"] == 2, "a try and its retry"
assert stat(G)["failures"] == 2 and stat(OR) == {**stat(OR), "answers": 1, "fallbacks": 1}
assert metrics[0]["FallbackAnswers"] == 1 and metrics[0]["FinalFailures"] == 0 and metrics[0]["route"] == OR
tick["t"] += 11  # past the 10 s cache
assert ai_health.state(G) == "amber"
assert [ai_router.route_id(r) for r in ai_router.build(None, ai_router.default_routes(), health=True)][0] == G, "amber keeps its place"
print("  ok  a fallback: failures counted per minute and per day, the answer counted as a fallback, amber keeps its place")

# ---------- five failures in two minutes: red, asked last ----------
tick["t"] = T0 + 30  # still the same minute
ask()
assert portal._store.get(f"aihealth#{G}#{T0 // 60}")["count"] == 4
tick["t"] = T0 + 45  # the next minute: the last minute's failures still count
ask()
assert ai_health.state(G) == "red"
order = [ai_router.route_id(r) for r in ai_router.build(None, ai_router.default_routes(), health=True)]
assert order[-1] == G and order[0] == OR, order
assert [ai_router.route_id(r) for r in ai_router.build(None, ai_router.default_routes())][0] == G, "without health the order stays"
assert [ai_router.route_id(r) for r in ai_router.build({"provider": "gemini", "model": FLASH}, ai_router.default_routes(), pinned=True, health=True)] == [G], \
    "a pin keeps its one route, red or not"
result, metrics = ask()
assert result["route"]["provider"] == "openrouter" and not result["fallback"] and result["attempts"][0]["route"] == OR, "red Gemini is not tried first"
print("  ok  red after 5 failures in two minutes: asked last (a pin keeps its route), so OpenRouter answers first")

# ---------- a quiet minute: the probe ----------
answers.pop("gemini")
tick["t"] = T0 + 45 + 61
assert ai_health.state(G) != "red", "no new failure for a minute: tried again in its place"
result, _ = ask()
assert result["route"]["provider"] == "gemini" and not result["fallback"]
tick["t"] = T0 + 240
ai_health.forget()
assert ai_health.state(G) == "green"
print("  ok  after a quiet minute the red route is tried again in its place, and its answer brings it back")

# ---------- every route fails: a final failure; a 400 is not counted ----------
answers.update(gemini=503, openrouter=503)
before = stat(G).get("failures", 0)
result, metrics = ask()
assert isinstance(result, ai_router.RouterError) and metrics[0]["FinalFailures"] == 1 and metrics[0]["FallbackAnswers"] == 0
assert portal._store.get(f"aistat#{DAY}#all")["final"] == 1
answers.update(gemini=400, openrouter=200)
failures_before = stat(G)["failures"]
result, metrics = ask()
assert isinstance(result, ai_router.RouterError) and result.status == 400
assert stat(G)["failures"] == failures_before and metrics == [] and portal._store.get(f"aistat#{DAY}#all")["final"] == 1, \
    "a refusal of the request is the caller's, not a failure of the route"
answers.clear()
print("  ok  no route answers: a final failure and a metric line for the alarm; a 400 counts nothing")

# ---------- a route test counts nothing ----------
snapshot = json.dumps(portal._store.items, sort_keys=True)
out = io.StringIO()
with contextlib.redirect_stdout(out):
    tested = ai_routes.test_route({"provider": "gemini", "model": FLASH}, T0)
assert tested["answered"] and json.dumps(portal._store.items, sort_keys=True) == snapshot and "_aws" not in out.getvalue()
print("  ok  a teacher's route test changes no counter and prints no metric")

# ---------- the teacher's view ----------
ai_routes.forget()
report = ai_routes.view()["health"]
assert report["day"] == DAY and report["final_failures_today"] == 1
assert set(report["routes"]) >= {G, OR} and report["routes"][OR]["fallbacks_today"] == 3 and report["routes"][G]["answers_today"] >= 2
assert report["routes"][G]["state"] in ("green", "amber", "red")
print("  ok  the teacher's view (API and terminal) shows each route's state and today's counts")

# ---------- no table: answers unchanged ----------


class Broken(portal.MemoryStore):
    def get(self, pk):
        raise RuntimeError("AccessDenied")

    def counter_add(self, *a, **k):
        raise RuntimeError("AccessDenied")

    def add_fields(self, *a, **k):
        raise RuntimeError("AccessDenied")


saved_store = portal._store
portal._store = Broken()
ai_health.forget()
result, metrics = ask()
assert result["route"]["provider"] == "gemini" and metrics[0]["FinalFailures"] == 0
assert ai_health.state(G) == "green" and ai_health.report([G])["routes"][G]["state"] == "unknown"
portal._store = saved_store
print("  ok  when the table cannot be read or written, answers are unchanged and the view says unknown")

# ---------- add_fields ----------
m = portal.MemoryStore()
m.add_fields("x", {"a": 1, "b": 2}, ttl=9, now=5)
m.add_fields("x", {"a": 3}, now=6)
assert m.get("x") == {"pk": "x", "a": 4, "b": 2, "ttl": 9, "updated_at": 6}
print("  ok  add_fields adds to each field and keeps the rest")

gemini.transport = None
print("test_ai_health.py: all passed")
