"""The central AI route list (lambda/ai_routes.py): checked routes (names only, never a key), the version lock and its history, the one-minute
cache, the built-in list while nothing is saved or the item cannot be read, the router using the saved list, the teacher's API, the terminal's
direct call, and the two "no fallback" pins (a student, a site chat version)."""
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
import ai_router  # noqa: E402
import ai_routes  # noqa: E402
import app  # noqa: E402
import gemini  # noqa: E402
import portal  # noqa: E402
import platform_settings  # noqa: E402

FLASH = gemini.DEFAULT_MODEL
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"1" * 32)})
KEYS = {"GOOGLE_API_KEY": "g-main-secret-1", "GOOGLE_API_KEY_B": "g-bee-secret-2", "OPENROUTER_API_KEY": "or-key-secret-3"}
gemini._secret.update(value=dict(KEYS), at=10**12)
now = int(time.time())
tick = {"t": 1000.0}
ai_routes.clock = lambda: tick["t"]


def call(method, path, body=None, session=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, lambda s: f"https://{s}.example.com/", now=now)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]
assert platform_settings.value("ai.routesCacheSeconds") == 60 and platform_settings.value("ai.maxRoutes") == 6

# ---------- nothing saved: the built-in list ----------
assert ai_routes.lists() is None and ai_routes.routes("images") is None
assert [ai_router.route_id(r) for r in ai_router.routes_for("default")] == [ai_router.route_id(r) for r in ai_router.default_routes()]
status, body = call("GET", "/api/admin/ai-routes", session=admin)
assert status == 200 and body["version"] == 0 and body["saved"] is False and body["lists"]["default"] == ai_router.default_routes() and body["history"] == []
assert body["enabled"] is ai_router.enabled() and body["price_table"][gemini.DEFAULT_MODEL] == list(gemini.prices()[gemini.DEFAULT_MODEL]), "the screen's switch and prices"
assert "key" not in json.dumps(body["price_table"]).lower()
assert call("GET", "/api/admin/ai-routes")[0] == 401, "teacher only"
print("  ok  nothing saved: every reader and the teacher's view use the built-in list; teacher only")

# ---------- checks ----------
good = {"default": [{"provider": "openrouter", "model": "anthropic/claude-haiku-5.5"}, {"provider": "gemini", "model": FLASH, "keys": ["GOOGLE_API_KEY_B"], "wait": 8}]}
bad = [
    ({}, "default list"), ({"default": []}, "1 to 6"), ({"default": [{"provider": "gemini", "model": FLASH}] * 2}, "twice"),
    ({"default": [{"provider": "x", "model": "y"}]}, "provider"), ({"default": [{"provider": "gemini", "model": "gpt-4"}]}, "Gemini model"),
    ({"default": [{"provider": "openrouter", "model": "no-slash"}]}, "family/name"), ({"default": [{"provider": "bedrock", "model": "claude-haiku-5-5"}]}, "Bedrock"),
    ({"default": [{"provider": "gemini", "model": FLASH, "keys": ["AIzaSyREALKEYVALUE123"]}]}, "names only"),
    ({"default": [{"provider": "openrouter", "model": "a/b", "keys": ["GOOGLE_API_KEY"]}]}, "only a Gemini route"),
    ({"default": [{"provider": "gemini", "model": FLASH, "wait": 99}]}, "wait"), ({"default": [{"provider": "gemini", "model": FLASH, "key": "x"}]}, "unknown field"),
    ({"default": [{"provider": "gemini", "model": FLASH}], "chat": []}, "Unknown list"),
    ({"default": [{"provider": "openrouter", "model": f"a/m{n}"} for n in range(7)]}, "1 to 6"),
    ({"default": [{"provider": "openrouter", "model": "a/b", "price": [1]}]}, "price"),
]
for lists, words in bad:
    status, body = call("PUT", "/api/admin/ai-routes", {"version": 0, "lists": lists}, admin)
    assert status == 400 and words in body["error"], (lists, status, body)
assert "AIzaSyREALKEYVALUE123" not in json.dumps(call("PUT", "/api/admin/ai-routes", {"version": 0, "lists": bad[7][0]}, admin)[1]), "a key typed by mistake is never echoed"
assert portal.db().get(ai_routes.PK) is None, "a refused save writes nothing"
print("  ok  every route is checked: known providers and models, names only for keys, waits in range, no repeat, at most 6, no Bedrock while it is off")

# ---------- save, version lock, history ----------
status, body = call("PUT", "/api/admin/ai-routes", {"version": 0, "lists": good}, admin)
assert status == 200 and body["version"] == 1 and body["saved"] and body["lists"]["default"][1] == {"provider": "gemini", "model": FLASH, "wait": 8, "keys": ["GOOGLE_API_KEY_B"]}, body
assert call("PUT", "/api/admin/ai-routes", {"version": 0, "lists": good}, admin)[0] == 409, "a save from an older version is refused"
for n in range(2, 25):
    status, body = call("PUT", "/api/admin/ai-routes", {"version": n - 1, "lists": {"default": [{"provider": "openrouter", "model": f"x/m{n}"}]}}, admin)
    assert status == 200 and body["version"] == n
assert len(body["history"]) == 20 and body["history"][0]["version"] == 23 and body["history"][-1]["version"] == 4, [h["version"] for h in body["history"]]
assert ai_routes.lists()["default"] == [{"provider": "openrouter", "model": "x/m24"}], "a save in this function is seen at once"
print("  ok  a save needs the version it was made from (409 otherwise); the last 20 saves are kept, newest first")

# ---------- cache: other functions see a save within a minute ----------
portal.db().replace_if({**portal.db().get(ai_routes.PK), "version": 25, "lists": {"default": [{"provider": "openrouter", "model": "y/z"}]}}, "version", 24)
assert ai_routes.lists()["default"][0]["model"] == "x/m24", "within the minute the cached list answers"
tick["t"] += 61
assert ai_routes.lists()["default"][0]["model"] == "y/z", "after a minute the new list is read"
print("  ok  each function keeps the list for 60 seconds, then reads the saved one")

# ---------- the router uses the saved list, the site's choice first; images falls back to default ----------
status, body = call("PUT", "/api/admin/ai-routes", {"version": 25, "lists": {**good, "images": [{"provider": "gemini", "model": FLASH}]}}, admin)
assert status == 200
built = ai_router.build({"provider": "gemini", "model": FLASH}, ai_router.routes_for("default", FLASH))
assert [ai_router.route_id(r) for r in built] == [f"gemini:{FLASH}", "openrouter:anthropic/claude-haiku-5.5"], built
assert [ai_router.route_id(r) for r in ai_router.routes_for("images")] == [f"gemini:{FLASH}"]
gemini._turn["n"] = 0
used = []


def fake(url, headers, body):
    used.append(headers["Authorization"].split()[1])
    return 503, {}


gemini.transport = fake
ai_router.rand = lambda: 0.0
try:
    ai_router.chat({"messages": []}, [ai_router.routes_for("default")[1]], time.monotonic() + 30, sleep=lambda s: None)
except gemini.GeminiError:
    pass
assert set(used) == {"g-bee-secret-2"}, "a route's own key names limit the keys it uses"
print("  ok  the router asks the site's choice, then the saved list without a repeat; the images list; a route's own keys")

# ---------- a broken or unreadable item never breaks an answer ----------
portal.db().replace_if({**portal.db().get(ai_routes.PK), "version": 99, "lists": {"default": "nonsense"}}, "version", 26)
ai_routes.forget()
assert ai_routes.lists() is None and ai_router.routes_for("default") == ai_router.default_routes()
real_store = ai_routes.store
ai_routes.store = lambda: (_ for _ in ()).throw(RuntimeError("AccessDeniedException"))
ai_routes.forget()
assert ai_routes.lists() is None, "no permission: the built-in list"
ai_routes.store = real_store
print("  ok  a broken item or a function without the permission uses the built-in list")

# ---------- test a route, reset ----------
gemini.transport = lambda url, headers, body: (200, {"choices": [{"message": {"content": "ok"}}], "usage": {"prompt_tokens": 5, "completion_tokens": 1, "total_tokens": 6, "cost": 0.000002}})
status, body = call("POST", "/api/admin/ai-routes/test", {"route": {"provider": "openrouter", "model": "anthropic/claude-haiku-5.5"}}, admin)
assert status == 200 and body["answered"] and body["via"] == "OPENROUTER_API_KEY" and body["cost_micro"] == 2 and len(body["attempts"]) == 1, body
gemini.transport = lambda url, headers, body: (401, {"error": {"message": "bad key g-main-secret-1"}})
status, body = call("POST", "/api/admin/ai-routes/test", {"route": {"provider": "gemini", "model": FLASH}}, admin)
assert status == 200 and not body["answered"] and body["status_code"] == 401 and not any(v in json.dumps(body) for v in KEYS.values()), body
assert call("POST", "/api/admin/ai-routes/test", {"route": {"provider": "gemini", "model": "nope"}}, admin)[0] == 400
status, body = call("PUT", "/api/admin/ai-routes", {"version": 99, "reset": True}, admin)
assert status == 200 and body["version"] == 100 and body["lists"] == {"default": ai_router.default_routes()}
print("  ok  Test asks one route only and shows its outcome by key name; Reset saves the built-in list as a new version")

# ---------- the terminal's direct call ----------
assert app.handler({"ai_routes": {"action": "list"}}, None)["version"] == 100
done = app.handler({"ai_routes": {"action": "set", "version": 100, "lists": good}}, None)
assert done["ok"] and done["version"] == 101 and done["by"] == "terminal"
assert app.handler({"ai_routes": {"action": "set", "version": 100, "lists": good}}, None) == {"ok": False, "status": 409, "error": app.handler({"ai_routes": {"action": "set", "version": 100, "lists": good}}, None)["error"]}
gemini.transport = lambda url, headers, body: (200, {"choices": [{"message": {"content": "ok"}}], "usage": {}})
assert app.handler({"ai_routes": {"action": "test", "priority": 2}}, None)["route"] == f"gemini:{FLASH}"
assert app.handler({"ai_routes": {"action": "test", "priority": 9}}, None)["status"] == 400
assert app.handler({"ai_routes": {"action": "nope"}}, None)["ok"] is False
over_api = call("POST", "/api/admin/ai-routes", {"ai_routes": {"action": "reset", "version": 101}}, admin)
assert over_api[0] == 404 and portal.db().get(ai_routes.PK)["version"] == 101, "a request through the public API cannot reach the direct call"
print("  ok  node setup.mjs ai-routes: list, set (with the version lock), test a priority; the public API cannot reach it")

# ---------- the pins ----------
import ai  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
try:
    ai._parse({"no_fallback": "yes"}, {"slug": "a"})
    raise AssertionError("no_fallback must be a boolean")
except portal.PortalError as e:
    assert e.status == 400
assert ai._parse({"no_fallback": True}, {"slug": "a"}) == {"no_fallback": True}
base = {"collections": ["faq"], "fallback_text": "Sorry."}
assert "no_fallback" not in rt.clean_config(base) and rt.clean_config({**base, "no_fallback": True})["no_fallback"] is True
try:
    rt.clean_config({**base, "no_fallback": "on"})
    raise AssertionError("a version's no_fallback must be a boolean")
except rt.ConfigError:
    pass
print("  ok  the pins: a student's AI setting and a site chat version may say no_fallback (true or false only)")

gemini.transport = None
print("test_ai_routes.py: all passed")
