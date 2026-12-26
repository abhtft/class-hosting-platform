"""Studio chat on client sites, the public API (sitechat/site_chat_api.py; docs/SITE_CHAT.md) on in-memory fakes: every route, the origin check and
CORS headers, the switch, the limits (no model after a limit), the worker's errors, and that no visitor's words reach the log."""
import contextlib
import io
import json
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
os.environ.update(ROOT_DOMAIN="example.com", DISTRIBUTION_DOMAIN="d.cloudfront.net")
for name in ("SITE_CHAT_PER_VISITOR_HOUR", "SITE_CHAT_PER_SITE_DAY", "SITE_CHAT_MAX_CHARS", "SITE_CHAT_HISTORY_TURNS", "LEADS_URL", "OFFLINE_GRACE_DAYS"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(here, "..", "sitechat"))
import site_chat as rules  # noqa: E402
import site_chat_api as api  # noqa: E402

T0 = 1_800_000_000
TID = "a" * 64
ORIGIN = "https://basera.example.com"
SECRET = "my phone is 98765 43210"


class Fake:
    def __init__(self):
        self.tokens = {"slug#basera": {"token": TID}, f"tok#{TID}": {"slug": "basera", "expires_at": T0 + 86400 * 30, "site_chat": {"enabled": True}}}
        self.links = {"basera": {"tenant_id": "basera-co", "agent_id": "front-desk"}}
        self.counters, self.asked = {}, []
        self.answer = {"result": {"reply": "We open at 9.", "route": "books"}}
        self.deps = api.Deps(self.tokens.get, self.links.get, self.bump, self.ask)

    def bump(self, key, ttl):
        self.counters[key] = self.counters.get(key, 0) + 1
        return self.counters[key]

    def ask(self, event):
        self.asked.append(event)
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def call(fake, method, path, body=None, origin=ORIGIN, query=None, raw=None, ip="203.0.113.9"):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}}, "headers": {"Origin": origin} if origin else {}}
    if body is not None or raw is not None:
        event["body"] = raw if raw is not None else json.dumps(body)
    if query:
        event["queryStringParameters"] = query
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = api.handler(event, now=T0, deps=fake.deps)
    return result, out.getvalue()


def data(result):
    return json.loads(result["body"])


# ---------------------------------------------------------------- the script, the preflight, unknown routes
fake = Fake()
r, _ = call(fake, "GET", "/v1/chat.js")
assert r["statusCode"] == 200 and r["headers"]["content-type"].startswith("text/javascript") and "max-age=300" in r["headers"]["cache-control"]
assert "studio-chat" in r["body"] and "sessionStorage" in r["body"]
r, _ = call(fake, "OPTIONS", "/v1/chat")
assert r["statusCode"] == 204
r, _ = call(fake, "GET", "/v1/nope")
assert r["statusCode"] == 404
print("  ok  the script (cached five minutes), the preflight, unknown routes")

# ---------------------------------------------------------------- the config
r, _ = call(fake, "GET", "/v1/chat/config", query={"site": "basera"})
assert data(r)["enabled"] is True and r["headers"]["access-control-allow-origin"] == ORIGIN and data(r)["lead_form"] == ""
for case in ({"origin": "https://evil.example.org"}, {"query": {"site": "nobody"}}, {"origin": None}):
    r, _ = call(fake, "GET", "/v1/chat/config", **{"query": {"site": "basera"}, **case})
    assert data(r) == {"enabled": False} and "access-control-allow-origin" not in r["headers"], case
off = Fake()
off.tokens[f"tok#{TID}"]["site_chat"] = {"enabled": False}
assert data(call(off, "GET", "/v1/chat/config", query={"site": "basera"})[0]) == {"enabled": False}
nobot = Fake()
nobot.links.clear()
assert data(call(nobot, "GET", "/v1/chat/config", query={"site": "basera"})[0]) == {"enabled": False}
os.environ["LEADS_URL"] = "https://leads.example"
withlead = Fake()
withlead.tokens[f"tok#{TID}"]["leads"] = {"enabled": True}
assert data(call(withlead, "GET", "/v1/chat/config", query={"site": "basera"})[0])["lead_form"] == "https://leads.example"
os.environ.pop("LEADS_URL")
print("  ok  the config: on only for the site's own address, with the switch on and a bot chosen; CORS only for that address")

# ---------------------------------------------------------------- a message
fake = Fake()
msg = {"site": "basera", "text": SECRET, "history": [{"c": "hello", "b": "Hi!"}], "page": {"url": "/rooms?x=1", "title": "Rooms"}}
r, log = call(fake, "POST", "/v1/chat", msg)
assert r["statusCode"] == 200 and data(r) == {"reply": "We open at 9.", "route": "books"} and r["headers"]["access-control-allow-origin"] == ORIGIN
assert fake.asked == [{"kind": "site", "agent_id": "front-desk", "tenant_id": "basera-co", "site": "basera", "channel": "web_widget", "text": SECRET,
                       "history": [{"c": "hello", "b": "Hi!"}], "page": {"url": "/rooms", "title": "Rooms"}}], fake.asked
assert json.loads(log.strip().splitlines()[-1]) == {"site_chat": "message", "site": "basera", "outcome": "books"}
assert "98765" not in log and "hello" not in log and "rooms" not in log.lower() and "203.0.113.9" not in log
print("  ok  a message: the worker is asked with the bot Studio chose, the page path and title; the log has the site and an outcome only")

# ---------------------------------------------------------------- refusals before the model
fake = Fake()
r, log = call(fake, "POST", "/v1/chat", msg, origin="https://evil.example.org")
assert r["statusCode"] == 404 and "access-control-allow-origin" not in r["headers"] and not fake.asked and '"outcome": "origin"' in log
r, _ = call(fake, "POST", "/v1/chat", {**msg, "site": "nobody"})
assert r["statusCode"] == 404 and not fake.asked
r, log = call(off, "POST", "/v1/chat", msg)
assert data(r)["route"] == "off" and not off.asked and '"outcome": "off"' in log
r, _ = call(nobot, "POST", "/v1/chat", msg)
assert data(r)["route"] == "off" and not nobot.asked
r, _ = call(fake, "POST", "/v1/chat", raw="not json")
assert r["statusCode"] == 400
r, _ = call(fake, "POST", "/v1/chat", raw="x" * (rules.MAX_BODY_BYTES + 1))
assert r["statusCode"] == 413
r, _ = call(fake, "POST", "/v1/chat", {**msg, "text": "y" * 1001})
assert r["statusCode"] == 413 and r["headers"]["access-control-allow-origin"] == ORIGIN
r, _ = call(fake, "POST", "/v1/chat", {**msg, "text": " "})
assert r["statusCode"] == 400
assert not fake.asked
print("  ok  refused before the model: wrong address, unknown site, switch off, no bot, bad JSON, too large, too long, empty")

# ---------------------------------------------------------------- limits
fake = Fake()
for _ in range(20):
    assert data(call(fake, "POST", "/v1/chat", msg)[0])["route"] == "books"
r, log = call(fake, "POST", "/v1/chat", msg)
assert data(r) == {"reply": rules.LINES["limit"], "route": "limit", "lead": True} and len(fake.asked) == 20 and '"outcome": "limit_visitor"' in log
assert data(call(fake, "POST", "/v1/chat", msg, ip="198.51.100.7")[0])["route"] == "books"  # another visitor still gets answers
os.environ["SITE_CHAT_PER_SITE_DAY"] = "3"
fake = Fake()
for ip in ("10.0.0.1", "10.0.0.2", "10.0.0.3"):
    assert data(call(fake, "POST", "/v1/chat", msg, ip=ip)[0])["route"] == "books"
r, log = call(fake, "POST", "/v1/chat", msg, ip="10.0.0.4")
assert data(r)["route"] == "limit" and len(fake.asked) == 3 and '"outcome": "limit_site"' in log
os.environ.pop("SITE_CHAT_PER_SITE_DAY")
print("  ok  limits: 20 per visitor connection per hour and the site's day limit; over a limit one fixed line and the lead form, no model")

fake = Fake()
fake.links["basera"] = {**fake.links["basera"], "off": True}
r, log = call(fake, "POST", "/v1/chat", msg)
assert data(r) == {"reply": rules.LINES["off"], "route": "off", "lead": True} and not fake.asked and '"outcome": "bot_off"' in log
assert data(call(fake, "GET", "/v1/chat/config", query={"site": "basera"})[0])["enabled"] is False, "a bot switched off in Studio: no bubble"
print("  ok  a bot switched off in Studio: no bubble, and a cached page gets the off line with the enquiry form")

# ---------------------------------------------------------------- the worker's answers
for answer, route, outcome in (({"result": {"reply": "A person will reply.", "route": "books", "handover": True}}, "handover", "handover"),
                               ({"error": "cap_reached"}, "limit", "cap_reached"), ({"error": "no_live"}, "error", "no_live"),
                               (RuntimeError("down"), "error", "worker_error")):
    fake = Fake()
    fake.answer = answer
    r, log = call(fake, "POST", "/v1/chat", msg)
    assert data(r)["route"] == route and data(r)["lead"] is True, (answer, data(r))
    assert f'"outcome": "{outcome}"' in log, log
    assert "98765" not in log
fake = Fake()
fake.deps.bump = lambda key, ttl: (_ for _ in ()).throw(RuntimeError("table down"))
r, log = call(fake, "POST", "/v1/chat", msg)
assert data(r)["route"] == "error" and '"error": "RuntimeError"' in log and "table down" not in log
print("  ok  the worker: hand-over and errors offer the lead form, the monthly cap gives the contact line, a failed table gives a plain line")
print("test_site_chat_api.py: all passed")
