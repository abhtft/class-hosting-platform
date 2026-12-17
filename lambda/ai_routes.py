"""The central AI route list: the order in which the platform's models are asked (docs/AI_CONNECTOR.md, section 14).

One item in the tokens table, `aicfg#platform`:
  {"pk", "version": int, "lists": {"default": [route, ...], "images": [route, ...]?}, "updated_at", "by", "history": [last 20 saves]}

A route is {"provider": "gemini" | "openrouter", "model", "wait"?, "keys"?, "price"?}: names only, never a key. "default" is every use's list;
"images" (photo captions) is optional and falls back to "default". The item is made by the first save. Until then, and whenever it cannot be read
(a function without the permission, a broken item), every reader uses the built-in list (ai_router.default_routes), so a read never breaks an answer.

Readers keep what they read for CACHE_SECONDS, so a save reaches every function within a minute. Saves use the version as a lock: a save made from
an older version is refused with 409, so two teachers' edits never silently replace each other.

Used by: ai_router.routes_for (every answer), the teacher's API (portal.py: /api/admin/ai-routes) and the terminal (`node setup.mjs ai-routes`,
through app.handler's direct call, see admin_command).
"""
import re
import time

import ai_router
import gemini
import platform_settings

PK = "aicfg#platform"
USES = ("default", "images")
CACHE_SECONDS = platform_settings.value("ai.routesCacheSeconds")
MAX_ROUTES = platform_settings.value("ai.maxRoutes")
HISTORY = 20  # saves kept on the item for "what changed": a record, not a limit a teacher tunes
OPENROUTER_MODEL = re.compile(r"^[a-z0-9][a-z0-9._-]{0,40}/[A-Za-z0-9][A-Za-z0-9._:-]{0,80}$")
KEY_NAME = re.compile(r"^(GOOGLE_API_KEY(_[A-Z0-9_]{1,40})?)$")
_cache = {"at": -1e18, "lists": None}
clock = time.monotonic  # tests: a fake clock


class RoutesError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def store():
    import portal
    return portal.db()


def _read():
    try:
        return store().get(PK)
    except Exception:  # no permission or no table here: the built-in list answers
        return None


def lists():
    """The saved lists ({"default": [...], "images": [...]?}), or None to use the built-in list. Cached for CACHE_SECONDS."""
    if clock() - _cache["at"] < CACHE_SECONDS:
        return _cache["lists"]
    item = _read()
    found = None
    if isinstance(item, dict) and isinstance(item.get("lists"), dict):
        try:
            found = validate(item["lists"])
        except RoutesError:  # a broken item never breaks an answer
            found = None
    _cache.update(at=clock(), lists=found)
    return found


def forget():
    """Drop the cached lists (after a save in this function, and in tests)."""
    _cache.update(at=-1e18, lists=None)


def routes(use="default"):
    """The saved list for one use (its own, else "default"), or None for the built-in list."""
    saved = lists()
    if not saved:
        return None
    return saved.get(use) or saved.get("default")


def _number(value, low, high, what):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise RoutesError(400, f"{what} must be a number from {low} to {high}.")
    return value


def clean_route(route, where):
    """One route, checked and reduced to the fields the router reads. Raises RoutesError(400) with a plain reason."""
    if not isinstance(route, dict):
        raise RoutesError(400, f"{where}: a route is an object with a provider and a model.")
    unknown = set(route) - {"provider", "model", "wait", "keys", "price"}
    if unknown:
        raise RoutesError(400, f"{where}: unknown field {sorted(unknown)[0]!r}. A route has provider, model and optionally wait, keys, price.")
    provider, model = route.get("provider"), route.get("model")
    if provider == "bedrock" and not ai_router.bedrock_enabled():
        raise RoutesError(400, f"{where}: Bedrock is not offered on this platform.")
    if provider not in ("gemini", "openrouter", "bedrock"):
        raise RoutesError(400, f"{where}: provider must be gemini or openrouter.")
    if not isinstance(model, str) or not model:
        raise RoutesError(400, f"{where}: model is missing.")
    if provider == "gemini" and model not in gemini.models():
        raise RoutesError(400, f"{where}: {model!r} is not a Gemini model this platform knows ({', '.join(gemini.models())}).")
    if provider == "openrouter" and not OPENROUTER_MODEL.match(model):
        raise RoutesError(400, f"{where}: an OpenRouter model is written family/name, for example google/{gemini.DEFAULT_MODEL}.")
    if provider == "bedrock":
        import bedrock
        if model not in bedrock.models():
            raise RoutesError(400, f"{where}: {model!r} is not a Bedrock model this platform knows.")
    clean = {"provider": provider, "model": model}
    if "wait" in route:
        clean["wait"] = _number(route["wait"], platform_settings.minimum("ai.routeWaitSeconds"), platform_settings.maximum("ai.routeWaitSeconds"), f"{where}: wait")
    if "keys" in route:
        names = route["keys"]
        if provider != "gemini":
            raise RoutesError(400, f"{where}: only a Gemini route chooses its keys (OpenRouter has one key).")
        if not isinstance(names, list) or not names or not all(isinstance(n, str) and KEY_NAME.match(n) for n in names) or len(set(names)) != len(names):
            raise RoutesError(400, f"{where}: keys is a list of key names such as GOOGLE_API_KEY or GOOGLE_API_KEY_B (names only, never a key).")
        clean["keys"] = names
    if "price" in route:
        price = route["price"]
        if not isinstance(price, list) or len(price) != 2:
            raise RoutesError(400, f"{where}: price is [input, output] in US dollars per million tokens.")
        clean["price"] = [_number(p, 0, 1000, f"{where}: price") for p in price]
    return clean


def validate(saved):
    """{"default": [...], "images": [...]?} checked. Each list has 1 to MAX_ROUTES routes and no route twice."""
    if not isinstance(saved, dict) or "default" not in saved:
        raise RoutesError(400, "The routes need a default list.")
    unknown = set(saved) - set(USES)
    if unknown:
        raise RoutesError(400, f"Unknown list {sorted(unknown)[0]!r}. The lists are: {', '.join(USES)}.")
    out = {}
    for use in USES:
        if use not in saved or (use != "default" and saved[use] in (None, [])):
            continue
        rows = saved[use]
        if not isinstance(rows, list) or not 1 <= len(rows) <= MAX_ROUTES:
            raise RoutesError(400, f"The {use} list holds 1 to {MAX_ROUTES} routes.")
        cleaned = [clean_route(r, f"{use} list, priority {n}") for n, r in enumerate(rows, 1)]
        ids = [ai_router.route_id(r) for r in cleaned]
        if len(set(ids)) != len(ids):
            raise RoutesError(400, f"The {use} list names the same route twice.")
        out[use] = cleaned
    return out


def view():
    """What the teacher sees: the saved lists (or the built-in one), the version, who saved last and the history (newest first), whether the
    router is on, and Gemini's price table (US dollars per million tokens, in and out) so the screen can compare a route's price with Priority 1."""
    item = store().get(PK) or {}
    saved = None
    if isinstance(item.get("lists"), dict):
        try:
            saved = validate(item["lists"])
        except RoutesError:
            saved = None
    built_in = {"default": ai_router.default_routes()}
    return {"version": int(item.get("version") or 0), "saved": saved is not None, "lists": saved or built_in, "built_in": built_in,
            "updated_at": item.get("updated_at"), "by": item.get("by"),
            "history": [{"version": h.get("version"), "at": h.get("at"), "by": h.get("by"), "lists": h.get("lists")} for h in reversed(item.get("history") or [])],
            "uses": list(USES), "max_routes": MAX_ROUTES, "gemini_models": gemini.models(), "health": health(saved or built_in),
            "enabled": ai_router.enabled(), "price_table": {m: list(p) for m, p in gemini.prices().items()}}


def health(shown):
    """Each shown route's health and today's counts (ai_health.report): green, amber, red, or unknown when the counters cannot be read."""
    import ai_health
    ids = []
    for routes in list(shown.values()) + [ai_router.default_routes()]:
        for route in routes:
            if ai_router.route_id(route) not in ids:
                ids.append(ai_router.route_id(route))
    return ai_health.report(ids)


def save(saved, version, by, now):
    """Save new lists made from `version` (0: the built-in list). Returns the new view. 409 when someone saved in between."""
    clean = validate(saved)
    if isinstance(version, bool) or not isinstance(version, int) or version < 0:
        raise RoutesError(400, "version is the number the list had when you opened it (0 for the built-in list).")
    db = store()
    current = db.get(PK)
    have = int((current or {}).get("version") or 0)
    if have != version:
        raise RoutesError(409, f"Someone saved the list after you opened it (now version {have}). Reload and make your change again.")
    history = list((current or {}).get("history") or [])
    if current and isinstance(current.get("lists"), dict):
        history.append({"version": have, "at": current.get("updated_at"), "by": current.get("by"), "lists": current["lists"]})
    item = {"pk": PK, "version": have + 1, "lists": clean, "updated_at": int(now), "by": str(by)[:40], "history": history[-HISTORY:]}
    done = db.put(item, if_absent=True) if current is None else db.replace_if(item, "version", have)
    if not done:
        raise RoutesError(409, "Someone saved the list at the same moment. Reload and make your change again.")
    forget()
    found = view()
    if ai_router.enabled():  # OpenRouter students carry the list's OpenRouter models as their fallbacks (ai.fallback_models)
        try:
            import ai
            found["students_updated"] = ai.reapply_fallbacks()
        except Exception:
            found["students_updated"] = None
    return found


def reset(version, by, now):
    """Save the built-in list as a new version (the old one stays in the history)."""
    return save({"default": ai_router.default_routes()}, version, by, now)


def test_route(route, now=None):
    """Ask one route a tiny question, with no fallback, and say how it went. Costs a fraction of a cent. Never shows a key."""
    clean = clean_route(route, "the route")
    body = {"messages": [{"role": "user", "content": "Reply with the single word: ok"}], "max_tokens": 8, "temperature": 0}
    started = time.monotonic()
    try:
        result = ai_router.chat(body, [clean], time.monotonic() + platform_settings.value("ai.routeWaitSeconds") + ai_router.RESERVE_SECONDS + 1)
    except gemini.GeminiError as e:
        return {"route": ai_router.route_id(clean), "answered": False, "status_code": e.status, "error": str(e), "ms": int((time.monotonic() - started) * 1000),
                "attempts": getattr(e, "attempts", [])}
    return {"route": ai_router.route_id(clean), "answered": True, "status_code": 200, "model": result["model"], "via": result["via"], "cost_micro": result["cost_micro"],
            "ms": int((time.monotonic() - started) * 1000), "attempts": result["attempts"]}


def admin_route(method, path, body, teacher, now):
    """The teacher's API. Returns (status, body) or None for another route."""
    try:
        if (method, path) == ("GET", "/api/admin/ai-routes"):
            return 200, view()
        if (method, path) == ("PUT", "/api/admin/ai-routes"):
            if body.get("reset") is True:
                return 200, reset(body.get("version"), teacher or "teacher", now)
            return 200, save(body.get("lists"), body.get("version"), teacher or "teacher", now)
        if (method, path) == ("POST", "/api/admin/ai-routes/test"):
            return 200, test_route(body.get("route"), now)
    except RoutesError as e:
        return e.status, {"error": str(e)}
    return None


def admin_command(event, now=None):
    """The terminal's direct call (`node setup.mjs ai-routes ...`): {"ai_routes": {"action": "list" | "set" | "test" | "reset", ...}}.
    Reached only by invoking the function with AWS credentials: a request through the public API cannot carry this shape."""
    now = int(now if now is not None else time.time())
    ask = event.get("ai_routes") if isinstance(event.get("ai_routes"), dict) else {}
    action = ask.get("action")
    try:
        if action == "list":
            return {"ok": True, **view()}
        if action == "set":
            return {"ok": True, **save(ask.get("lists"), ask.get("version"), "terminal", now)}
        if action == "reset":
            return {"ok": True, **reset(ask.get("version"), "terminal", now)}
        if action == "test":
            current = view()["lists"]["default"]
            n = ask.get("priority")
            if isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= len(current):
                raise RoutesError(400, f"priority is a number from 1 to {len(current)}.")
            return {"ok": True, **test_route(current[n - 1], now)}
    except RoutesError as e:
        return {"ok": False, "status": e.status, "error": str(e)}
    return {"ok": False, "status": 400, "error": "action is list, set, test or reset."}
