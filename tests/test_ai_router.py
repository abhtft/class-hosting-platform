"""The shared AI router (lambda/ai_router.py): the four outcomes, one deadline, jitter and Retry-After, keys in turns, the site's choice first and the
"no fallback" pin, the price of the route that answered, no key in any message; and both callers (the Gemini proxy and the site chat) with the switch on."""
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))

os.environ.pop("AI_ROUTER_ENABLED", None)
os.environ.pop("AI_BEDROCK_ENABLED", None)
import ai_router  # noqa: E402
import gemini  # noqa: E402
import platform_settings  # noqa: E402

KEYS = {"GOOGLE_API_KEY": "g-main-secret-1", "GOOGLE_API_KEY_B": "g-bee-secret-2", "OPENROUTER_API_KEY": "or-key-secret-3"}
gemini._secret.update(value=dict(KEYS), at=10**12)
GOOD = {"choices": [{"message": {"content": "ok"}}], "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1100}}
FLASH = gemini.DEFAULT_MODEL

assert not ai_router.enabled(), "off by default"
os.environ["AI_ROUTER_ENABLED"] = "true"
assert ai_router.enabled()
os.environ.pop("AI_ROUTER_ENABLED")
assert platform_settings.value("ai.routeWaitSeconds") == 12
print("  ok  the switch is off by default; one try waits 12 seconds at most")


class Clock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.now += seconds

    slept = None


def run(answers, routes=None, deadline=30.0, on_attempt=None):
    """answers: a list of (status, data[, retry_after]) or "timeout", used in order. Returns (result or error, calls, clock)."""
    clock, calls, queue = Clock(), [], list(answers)
    clock.slept = []

    def fake(url, headers, body):
        calls.append((url, headers["Authorization"].split()[1], body["model"]))
        answer = queue.pop(0)
        if answer == "timeout":
            raise TimeoutError()
        clock.now += 0.5
        return answer

    gemini.transport = fake
    gemini._turn["n"] = 0
    try:
        result = ai_router.chat({"messages": [{"role": "user", "content": "hi"}]}, ai_router.build(None, routes) if routes is not None else ai_router.build(),
                                clock.now + deadline, clock=clock, sleep=clock.sleep, on_attempt=on_attempt)
    except ai_router.RouterError as e:
        result = e
    return result, calls, clock


# ---------- the list and its order ----------
assert [ai_router.route_id(r) for r in ai_router.default_routes()] == [f"gemini:{FLASH}", f"openrouter:google/{FLASH}", "openrouter:" + platform_settings.value("ai.defaultModel")]
first = {"provider": "openrouter", "model": "openai/gpt-5-mini"}
assert [ai_router.route_id(r) for r in ai_router.build(first)][0] == "openrouter:openai/gpt-5-mini" and len(ai_router.build(first)) == 4
assert ai_router.build(first, pinned=True) == [first], "no fallback keeps only the site's own choice"
assert len(ai_router.build({"provider": "gemini", "model": FLASH})) == 3, "the site's choice is not asked twice"
assert ai_router.build({"provider": "bedrock", "model": "claude-haiku-5-5"})[0]["provider"] == "gemini", "Bedrock is left out while its switch is off"
assert ai_router.build(None, [{"provider": "nope", "model": "x"}, {"provider": "gemini"}]) == []
print("  ok  the site's choice comes first, then the list without a repeat; the pin keeps only the first; Bedrock and broken routes are left out")

# ---------- outcomes ----------
assert ai_router.outcome(429) == "retry" and ai_router.outcome(429, "Insufficient_quota for this key") == "next" and ai_router.outcome(429, "requests per day") == "next"
assert [ai_router.outcome(s) for s in (408, 500, 502, 503, 504, 0)] == ["retry"] * 6
assert [ai_router.outcome(s) for s in (401, 402, 403, 404)] == ["next"] * 4
assert [ai_router.outcome(s) for s in (400, 413, 422)] == ["stop"] * 3
print("  ok  four outcomes: 408/429/5xx/network retry, 401-404 and a used-up 429 move on, 400 and the rest stop")

# ---------- done at once ----------
result, calls, _ = run([(200, GOOD)])
assert result["via"] == "GOOGLE_API_KEY" and result["fallback"] is False and result["model"] == FLASH and len(calls) == 1
price_in, price_out = gemini.prices()[FLASH]
import math  # noqa: E402
assert result["cost_micro"] == math.ceil(1000 * price_in + 100 * price_out) > 0
assert result["attempts"] == [{"route": f"gemini:{FLASH}", "key": "GOOGLE_API_KEY", "status": 200, "outcome": "done", "ms": 500}]
print("  ok  an answer from Priority 1: no fallback, the key's name only, the price of Gemini")

# ---------- keys in turns, then the next route ----------
result, calls, clock = run([(429, {}), (429, {}), (429, {}), (200, {**GOOD, "usage": {**GOOD["usage"], "cost": 0.000321}})])
assert [c[1] for c in calls] == ["g-main-secret-1", "g-bee-secret-2", "g-main-secret-1", "or-key-secret-3"], calls
assert len(clock.slept) == 1 and 0 <= clock.slept[0] <= ai_router.PAUSE_BASE, "one jittered pause before the route's second round"
assert result["fallback"] is True and result["model"] == "google/" + FLASH and result["via"] == "OPENROUTER_API_KEY" and result["cost_micro"] == 321
assert [a["outcome"] for a in result["attempts"]] == ["retry", "retry", "retry", "done"]
print("  ok  a busy route: every key, one jittered pause, one more try, then Fallback 1 answers at OpenRouter's own price")

# ---------- Retry-After ----------
result, calls, clock = run([(503, {}, 2.0), (503, {}, 2.0), (200, GOOD)])
assert clock.slept == [2.0] and result["via"] == "GOOGLE_API_KEY" and result["fallback"] is False
result, calls, clock = run([(503, {}, 30), (503, {}, 30), (200, GOOD)])
assert clock.slept == [] and result["fallback"] is True, "a Retry-After longer than a call can give moves on"
print("  ok  the provider's Retry-After is kept when it fits, and a long one moves to the next route")

# ---------- next at once ----------
result, calls, _ = run([(404, {"error": {"message": "model gone"}}), (200, GOOD)])
assert len(calls) == 2 and calls[1][2] == "google/" + FLASH, "404 skips the route's other keys"
result, calls, _ = run([(401, {}), (401, {}), (200, GOOD)])
assert [c[1] for c in calls] == ["g-main-secret-1", "g-bee-secret-2", "or-key-secret-3"], "a refused key tries the route's other key, then moves on"
result, calls, _ = run([(429, {"error": {"message": "Insufficient_quota"}}), (429, {"error": {"message": "credit"}}), (200, GOOD)])
assert len(calls) == 3 and result["fallback"]
print("  ok  401/403 try the next key, 402/404 and a used-up quota move to the next route at once")

# ---------- stop ----------
result, calls, _ = run([(400, {"error": {"message": "bad request g-main-secret-1"}})])
assert isinstance(result, ai_router.RouterError) and result.status == 400 and len(calls) == 1 and "g-main-secret-1" not in str(result), str(result)
print("  ok  400 stops at once (no shopping for a model that says yes), with the key cleaned out")

# ---------- timeouts and the deadline ----------
result, calls, _ = run(["timeout", (200, GOOD)])
assert result["fallback"] and len(calls) == 2, "a slow route moves on to the next route"
result, calls, _ = run([(503, {})] * 20, deadline=2.5)
assert isinstance(result, ai_router.RouterError) and result.status == 504 and len(calls) == 0, "too little time for one try"
result, calls, clock = run([(503, {})] * 20, deadline=6.0)
assert isinstance(result, ai_router.RouterError) and clock.now - 100.0 <= 6.0 - ai_router.RESERVE_SECONDS + 0.5
print("  ok  a timeout moves on; the call never runs past its deadline")

# ---------- every route fails ----------
result, calls, _ = run([(503, {"error": {"message": "busy or-key-secret-3"}})] * 10)
assert isinstance(result, ai_router.RouterError) and result.status == 503 and len(result.attempts) == len(calls) == 7, (len(calls), result.attempts)
blob = json.dumps(result.attempts) + str(result)
assert not any(secret in blob for secret in KEYS.values()), blob
print("  ok  every route failing raises the last error, with every try listed by name, never a key")

# ---------- no key ----------
gemini._secret.update(value={"GOOGLE_API_KEY": "g-main-secret-1"}, at=10**12)
result, calls, _ = run([(503, {}), (503, {}), (503, {})])
assert isinstance(result, ai_router.RouterError) and [a["outcome"] for a in result.attempts][-2:] == ["no_key", "no_key"]
gemini._secret.update(value=dict(KEYS), at=10**12)
print("  ok  a route with no key is noted and passed over")

# ---------- empty answer and on_attempt ----------
heard = []
result, calls, _ = run([(200, {"choices": []}), (200, GOOD)], on_attempt=lambda r, s, k: heard.append((ai_router.route_id(r), s, k)))
assert result["via"] == "GOOGLE_API_KEY_B" and heard == [(f"gemini:{FLASH}", 502, "retry"), (f"gemini:{FLASH}", 200, "done")]
result, calls, _ = run([(200, GOOD)], on_attempt=lambda *a: 1 / 0)
assert result["via"] == "GOOGLE_API_KEY", "bookkeeping never changes an answer"
print("  ok  an empty answer counts as 502; every try is heard; a failing listener is ignored")

# ---------- jitter and prices ----------
ai_router.rand = lambda: 1.0
assert [ai_router.pause(n) for n in (1, 2, 3, 4, 5)] == [0.5, 1.0, 2.0, 4.0, 4.0]
ai_router.rand = lambda: 0.0
assert ai_router.pause(3) == 0.0 and ai_router.pause(1, 2.5) == 2.5
import random  # noqa: E402
ai_router.rand = random.random
assert ai_router.price_of({"provider": "openrouter", "model": "x/y", "price": [1, 2]}) == (1.0, 2.0)
assert ai_router.price_of({"provider": "openrouter", "model": "x/y"}) == (None, None) and ai_router.cost_micro({"provider": "openrouter", "model": "x/y"}, {}) == 0
assert ai_router.price_of({"provider": "openrouter", "model": "google/" + FLASH}) == gemini.prices()[FLASH]
print("  ok  full jitter (0.5 s base, 4 s cap); a route's own price, Gemini's table through OpenRouter")

gemini.transport = None
print("ai router: all checks passed")
