"""The shared AI router: one way to ask a model, for the Gemini proxy (ai_proxy.py) and the site chat worker (chatwoot_runtime.llm_gemini).

  chat(body, routes, deadline) --> {"data", "route", "model", "cost_micro", "attempts", "fallback", "via"}  or raises RouterError

A route is one way to get an answer: {"provider": "gemini" | "openrouter" | "bedrock", "model": "...", "wait": seconds?, "keys": [names]?,
"price": [in, out]?}. The routes are tried in order (Priority 1, Fallback 1, ...). The rules (docs/AI_CONNECTOR.md, "The AI router"):

  * One deadline for the whole call (a time.monotonic() value). A try waits the smaller of its route's wait (ai.routeWaitSeconds) and the time left,
    so a slow route leaves time for the next one, and the call never runs past its caller's own limit.
  * Each answer is sorted into one of four outcomes:
      done      a usable answer (an answer that the model itself blocked for safety is returned as it is: it never falls back)
      retry     429 rate limit, 408, 500, 502, 503, 504 or a network error: the next key of the route, then the same route once more after a
                random pause (full jitter, 0.5 s base, 4 s cap) or the provider's Retry-After when it fits the time left
      next      401, 402, 403, 404 (model gone), a 429 that says the credit or quota is used up, a timeout, or a second temporary error: the next route
      stop      400 and every other refusal of the request itself: raised at once. Shopping for a model that will say yes is not a fallback.
  * Keys are names only in everything this module returns or logs (the "via" and the attempts); a provider's message is cleaned of every key.
  * The cost is the price of the route that answered: OpenRouter's own figure when it sends one, else the route's price, else Gemini's table.

Nothing here reads the caller's cap: the caller checks it before asking, so a fallback never spends past a student's or a business's cap.
Everything that reaches outside goes through gemini._post's transport (tests: gemini.transport), or bedrock.chat for a Bedrock route.
"""
import json
import math
import os
import random
import socket
import time
import urllib.error
import urllib.request

import gemini
import platform_settings

WAIT_SECONDS = platform_settings.value("ai.routeWaitSeconds")
RETRY_STATUSES = (408, 429, 500, 502, 503, 504)  # temporary: the same route may answer a moment later
NEXT_STATUSES = (401, 402, 403, 404)  # this route cannot answer (key refused, no credit, not allowed, model gone): move on at once
USED_UP_WORDS = ("insufficient_quota", "credit", "billing", "per day", "perday")  # a 429 that will not pass with a pause
PAUSE_BASE = 0.5  # full jitter: random between 0 and min(PAUSE_CAP, PAUSE_BASE * 2^(try-1)), docs/AI_CONNECTOR.md
PAUSE_CAP = 4.0
RESERVE_SECONDS = 1.0  # kept free at the end of the call for the caller's own work after the answer
MIN_TRY_SECONDS = 2.0  # a try shorter than this cannot get an answer: the call stops instead
PROVIDERS = ("gemini", "openrouter", "bedrock")
OPENROUTER_URL = os.environ.get("AI_BASE_URL", "https://openrouter.ai/api/v1")
rand = random.random  # tests: a fixed number


class RouterError(gemini.GeminiError):
    """Every route failed, or the request itself was refused. `attempts` lists what was tried (names, statuses, times; never a key or text)."""

    def __init__(self, status, message, attempts=None):
        super().__init__(status, message)
        self.attempts = attempts or []


def enabled():
    """The AiRouterEnabled switch (setting ai.routerEnabled), off by default: while it is off the callers run their own code, unchanged."""
    return platform_settings.value("ai.routerEnabled") == "true"


def bedrock_enabled():
    return platform_settings.value("ai.bedrockEnabled") == "true"


def route_id(route):
    """A route's name: provider:model (also the name its health and its daily counters are kept under)."""
    return f"{route['provider']}:{route['model']}"


def default_routes(model=None):
    """The default list (D19 of the plan): Gemini direct with every Google key in turns, OpenRouter with the same Gemini model, then OpenRouter with
    the platform's default model (ai.defaultModel, a non-Google family, so a Google outage still has an answer)."""
    google = model if model in gemini.models() else gemini.DEFAULT_MODEL
    return [{"provider": "gemini", "model": google}, {"provider": "openrouter", "model": "google/" + google},
            {"provider": "openrouter", "model": platform_settings.value("ai.defaultModel")}]


def routes_for(use="default", model=None):
    """The list for one use ("default", or "images" for photo captions): the teacher's saved list (ai_routes.py), else the built-in list above."""
    import ai_routes
    saved = ai_routes.routes(use)
    return [dict(r) for r in saved] if saved else default_routes(model)


def on_attempt(route, status, kind):
    """Hears every try (see chat): the route's health memory and its daily counters (ai_health.py)."""
    import ai_health
    ai_health.record(route_id(route), kind)


def on_finish(result=None, error=None):
    """Hears every finished call (see chat): the day's fallbacks and final failures, and the metric line the alarms read (ai_health.py).
    A refusal of the request itself (400) is the caller's, not a failure of the routes, so it is not counted as one."""
    import ai_health
    if result is not None:
        ai_health.finish(answered_by=route_id(result["route"]), fallback=result["fallback"])
    elif error is not None and outcome(error.status, str(error)) != "stop":
        ai_health.finish(failed=True)


def healthy_order(routes):
    """The routes with every red one (ai_health.py) moved to the end: kept, so a call still has a route when all are red."""
    import ai_health
    try:
        return ai_health.order(routes, route_id)
    except Exception:  # health is a help, never a need
        return routes


def usable(route):
    """A route this server can ask: a known provider, a model name, and Bedrock only while its switch is on."""
    return isinstance(route, dict) and route.get("provider") in PROVIDERS and isinstance(route.get("model"), str) and bool(route["model"]) and \
        (route["provider"] != "bedrock" or bedrock_enabled())


def build(first=None, routes=None, pinned=False, health=False):
    """The routes of one call: the site's own choice first (a student's or an agent version's provider and model), then the list without a repeat
    of it. `pinned` (the site's "no fallback") keeps only the first. A route this server cannot ask is left out. With `health`, a red route is
    asked last (healthy_order)."""
    chosen = [first] if usable(first) else []
    if pinned and chosen:
        return chosen
    seen = {route_id(r) for r in chosen}
    for route in routes if routes is not None else default_routes():
        if usable(route) and route_id(route) not in seen:
            chosen.append(route)
            seen.add(route_id(route))
    return healthy_order(chosen) if health and len(chosen) > 1 else chosen


def pause(attempt, retry_after=None):
    """The wait before trying a route again: the provider's Retry-After when it gave one, else full jitter."""
    if retry_after is not None:
        return float(retry_after)
    return rand() * min(PAUSE_CAP, PAUSE_BASE * 2 ** (attempt - 1))


def outcome(status, message=""):
    """retry | next | stop for a failed answer (status 0 means a network error, 504 with kind timeout is handled by the caller)."""
    text = (message or "").lower()
    if status == 429 and any(word in text for word in USED_UP_WORDS):
        return "next"
    if status in RETRY_STATUSES or status == 0:
        return "retry"
    if status in NEXT_STATUSES:
        return "next"
    return "stop"


def _secret():
    return gemini._secret_values()


def keys_of(route):
    """[(name, key)] a route may use, in the order to try them. Gemini: the Google keys in turns (only the named ones when the route names some);
    OpenRouter: OPENROUTER_API_KEY; Bedrock: the function's own role (no key)."""
    if route["provider"] == "bedrock":
        return [("role", None)]
    if route["provider"] == "openrouter":
        value = _secret().get("OPENROUTER_API_KEY")
        return [("OPENROUTER_API_KEY", value)] if isinstance(value, str) and value.strip() else []
    keys = gemini.google_keys()
    wanted = route.get("keys")
    if wanted:
        keys = [k for k in keys if k[0] in wanted]
    if not keys:
        return []
    start = gemini._turn["n"] % len(keys)
    gemini._turn["n"] += 1
    return keys[start:] + keys[:start]


def _hidden():
    try:
        values = _secret()
    except gemini.GeminiError:
        return []
    return [v for v in values.values() if isinstance(v, str) and len(v) >= 8]


def _post(url, headers, body, timeout):
    """(status, data, retry_after) of one POST. A timeout raises TimeoutError; a network error returns status 0."""
    if gemini.transport is not None:
        answer = gemini.transport(url, headers, body)
        return (answer[0], answer[1], answer[2] if len(answer) > 2 else None)
    request = urllib.request.Request(url, method="POST", data=json.dumps(body).encode(), headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            status, text, retry_after = response.status, response.read().decode().strip(), None
    except urllib.error.HTTPError as e:
        status, text, retry_after = e.code, e.read().decode().strip(), e.headers.get("Retry-After") if e.headers else None
    except (socket.timeout, TimeoutError):
        raise TimeoutError()
    except urllib.error.URLError as e:
        if isinstance(e.reason, (socket.timeout, TimeoutError)):
            raise TimeoutError()
        return 0, {}, None
    except OSError:
        return 0, {}, None
    try:
        data = json.loads(text) if text else {}
    except ValueError:
        data = {}
    try:
        retry_after = max(0.0, float(retry_after)) if retry_after is not None else None
    except (TypeError, ValueError):
        retry_after = None
    return status, data, retry_after


def _ask(route, key, body, timeout):
    """(status, data, retry_after) of one try on one route with one key; a timeout raises TimeoutError."""
    sent = {**body, "model": route["model"]}
    if route["provider"] == "bedrock":
        import bedrock
        try:
            return 200, bedrock.chat(sent, timeout=timeout), None
        except gemini.GeminiError as e:
            return e.status, {"error": {"message": str(e)}}, None
    url = (gemini.BASE_URL if route["provider"] == "gemini" else OPENROUTER_URL) + "/chat/completions"
    headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "student-deploy/1"}
    return _post(url, headers, sent, timeout)


def _message(data):
    err = data[0] if isinstance(data, list) and data else data
    message = ((err or {}).get("error") or {}).get("message") if isinstance(err, dict) else None
    return message if isinstance(message, str) else ""


def _clean(message, hidden):
    for secret in hidden:
        message = message.replace(secret, "***")
    return message


def price_of(route):
    """(in, out) USD per million tokens of a route: its own price when it names one, else Gemini's table for a Gemini model (also through OpenRouter)."""
    price = route.get("price")
    if isinstance(price, (list, tuple)) and len(price) == 2 and all(isinstance(p, (int, float)) and not isinstance(p, bool) for p in price):
        return float(price[0]), float(price[1])
    table = gemini.prices()
    model = route["model"].split("/", 1)[1] if route["provider"] == "openrouter" and route["model"].startswith("google/") else route["model"]
    if route["provider"] in ("gemini", "openrouter") and model in table:
        return table[model]
    if route["provider"] == "bedrock":
        import bedrock
        if route["model"] in bedrock.models():
            return bedrock.table()[route["model"]][1:]
    return None, None


def cost_micro(route, usage):
    """Micro-dollars for one answer, at the price of the route that answered (rounded up: never under-count)."""
    usage = usage if isinstance(usage, dict) else {}
    if route["provider"] == "openrouter" and isinstance(usage.get("cost"), (int, float)) and not isinstance(usage.get("cost"), bool):
        return math.ceil(usage["cost"] * 1_000_000)  # OpenRouter's own figure for this answer, in US dollars
    if route["provider"] == "bedrock":
        import bedrock
        return bedrock.cost_micro(route["model"], usage) if route["model"] in bedrock.models() else 0
    price_in, price_out = price_of(route)
    if price_in is None:
        return 0
    prompt = int(usage.get("prompt_tokens") or 0)
    output = max(int(usage.get("total_tokens") or 0) - prompt, int(usage.get("completion_tokens") or 0))
    return math.ceil(prompt * price_in + output * price_out)


def chat(body, routes, deadline, clock=time.monotonic, sleep=time.sleep, on_attempt=None, on_finish=None):
    """Ask the routes in order within `deadline`. Returns {"data", "route", "model", "cost_micro", "attempts", "fallback", "via"}; raises RouterError.
    `on_attempt(route, status, outcome)`, if given, hears every try, and `on_finish(result=..., error=...)` the end of the call (the health memory,
    the daily counters and the alarms' metric use them). A route test (ai_routes.test_route) passes neither, so a test never counts."""

    def finished(**kw):
        if on_finish is not None:
            try:
                on_finish(**kw)
            except Exception:  # bookkeeping must never change an answer
                pass

    try:
        result = _chat(body, routes, deadline, clock, sleep, on_attempt)
    except RouterError as e:
        finished(error=e)
        raise
    finished(result=result)
    return result


def _chat(body, routes, deadline, clock, sleep, on_attempt):
    attempts, last = [], None
    hidden = _hidden()

    def note(route, name, status, kind, started):
        attempts.append({"route": route_id(route), "key": name, "status": status, "outcome": kind, "ms": int((clock() - started) * 1000)})
        if on_attempt is not None:
            try:
                on_attempt(route, status, kind)
            except Exception:  # bookkeeping must never change an answer
                pass

    for position, route in enumerate(routes):
        try:
            keys = keys_of(route)
        except gemini.GeminiError as e:  # the secret cannot be read: no route of this server can answer
            last = RouterError(e.status, str(e), attempts)
            continue
        if not keys:
            attempts.append({"route": route_id(route), "key": None, "status": 0, "outcome": "no_key", "ms": 0})
            continue
        tries, retried, index = list(keys), False, 0
        while index < len(tries):
            left = deadline - clock() - RESERVE_SECONDS
            if left < MIN_TRY_SECONDS:
                raise RouterError(504, "The AI did not answer in time.", attempts)
            name, key = tries[index]
            started = clock()
            try:
                status, data, retry_after = _ask(route, key, body, min(float(route.get("wait") or WAIT_SECONDS), left))
            except TimeoutError:
                note(route, name, 504, "timeout", started)
                last = RouterError(504, "The AI did not answer in time.", attempts)
                break  # a slow route used its share: the next route gets the rest
            if 200 <= status < 300 and isinstance(data, dict) and data.get("choices"):
                note(route, name, status, "done", started)
                usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
                return {"data": data, "route": dict(route), "model": route["model"], "cost_micro": cost_micro(route, usage), "attempts": attempts,
                        "fallback": position > 0, "via": name}
            if 200 <= status < 300:  # an answer with nothing in it: the provider's fault, worth one more try
                status, data = 502, {"error": {"message": "The model sent an empty answer."}}
            message = _clean(_message(data), hidden) or f"The model answered HTTP {status}."
            kind = outcome(status, message)
            note(route, name, status, kind, started)
            last = RouterError(status or 502, message if status else "Could not reach the model.", attempts)
            if kind == "stop":
                raise last
            if kind == "next" and status in (402, 404):
                break  # no credit or no such model: the other keys of this route cannot help
            index += 1
            if index < len(tries):
                continue  # this route's next key
            if kind == "retry" and not retried:
                wait = pause(1, retry_after)
                if retry_after is not None and wait > PAUSE_CAP:
                    break  # the provider asks for a longer wait than a call can give: move on
                if deadline - clock() - RESERVE_SECONDS - wait >= MIN_TRY_SECONDS:
                    sleep(wait)
                    retried = True
                    tries.append(tries[0])  # the same route once more, with its first key
    if last is None:
        last = RouterError(503, gemini.KEYS_MISSING, attempts)
    last.attempts = attempts
    raise last
