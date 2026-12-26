"""Studio chat on client sites, the rules (sitechat/site_chat.py; docs/SITE_CHAT.md): the request is cleaned, the site check (origin, switch, active
project, bot link), the limit keys, the worker's answer reduced to what the browser may see, and that the folder stays on its own: it imports nothing
from lambda/, and its copies of the portal rules behave like the originals."""
import ast
import json
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.join(here, "..")
os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("SITE_CHAT_PER_VISITOR_HOUR", "SITE_CHAT_PER_SITE_DAY", "SITE_CHAT_MAX_CHARS", "SITE_CHAT_HISTORY_TURNS", "LEADS_URL", "OFFLINE_GRACE_DAYS"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(root, "sitechat"))
import site_chat as rules  # noqa: E402

T0 = 1_800_000_000
DAY = 86400
ENV = {"ROOT_DOMAIN": "example.com"}
item = {"slug": "basera", "expires_at": T0 + 30 * DAY, "site_chat": {"enabled": True}}
link = {"tenant_id": "basera-co", "agent_id": "front-desk", "display_name": "Front desk"}


def raises(fn, code):
    try:
        fn()
    except rules.Bad as bad:
        assert bad.code == code, (bad.code, code)
        return bad
    raise AssertionError(f"expected Bad({code})")


# ---------------------------------------------------------------- limits: the template's values, else the registry's defaults
lim = rules.limits({})
assert lim == {"per_visitor_hour": 20, "per_site_day": 300, "max_chars": 1000, "history_turns": 6}, lim
assert rules.limits({"SITE_CHAT_PER_VISITOR_HOUR": "5", "SITE_CHAT_MAX_CHARS": "abc", "SITE_CHAT_PER_SITE_DAY": "0"})["per_visitor_hour"] == 5
assert rules.limits({"SITE_CHAT_MAX_CHARS": "abc"})["max_chars"] == 1000 and rules.limits({"SITE_CHAT_PER_SITE_DAY": "0"})["per_site_day"] == 300
assert rules.limit("OFFLINE_GRACE_DAYS", {"OFFLINE_GRACE_DAYS": "0"}) == 0
registry = {s["key"]: s for s in json.load(open(os.path.join(root, "config", "settings.json"), encoding="utf8"))["settings"]}
for key, env in (("siteChat.perVisitorHour", "SITE_CHAT_PER_VISITOR_HOUR"), ("siteChat.perSiteDay", "SITE_CHAT_PER_SITE_DAY"),
                 ("siteChat.maxChars", "SITE_CHAT_MAX_CHARS"), ("siteChat.historyTurns", "SITE_CHAT_HISTORY_TURNS"), ("tokens.graceDays", "OFFLINE_GRACE_DAYS")):
    assert registry[key]["env"] == env, key
    assert registry[key]["default"] == rules.DEFAULTS[env], f"{key}: the registry default {registry[key]['default']} differs from sitechat's {rules.DEFAULTS[env]}"
print("  ok  limits: the template's environment, else the registry's defaults (which match config/settings.json)")

# ---------------------------------------------------------------- the request
raises(lambda: rules.clean_request([], lim), "bad_json")
raises(lambda: rules.clean_request({"site": "Bad Site", "text": "hi"}, lim), "bad_site")
raises(lambda: rules.clean_request({"site": "basera", "text": "   "}, lim), "empty")
assert raises(lambda: rules.clean_request({"site": "basera", "text": "x" * 1001}, lim), "too_long").status == 413
site, text, history, page = rules.clean_request({"site": "basera", "text": "  When are you open?\x00 ", "history": [
    {"c": f"q{i}", "b": f"a{i}"} for i in range(9)] + [{"c": 5, "b": "x"}, "junk", {"c": "", "b": "x"}],
    "page": {"url": "https://basera.example.com/rooms?phone=98765#top", "title": "  Rooms \n and   rates  "}}, lim)
assert (site, text) == ("basera", "When are you open?")
assert history == [{"c": f"q{i}", "b": f"a{i}"} for i in range(3, 9)], history  # the newest six, odd turns dropped
assert page == {"url": "/rooms", "title": "Rooms and rates"}, page  # path only: the query and fragment can carry personal details
assert rules.clean_page({"url": "/a/b?x=1", "title": "t" * 500}) == {"url": "/a/b", "title": "t" * 120}
assert rules.clean_page({"url": "javascript:alert(1)"}) == {} and rules.clean_page("nope") == {} and rules.clean_page({"url": "/" + "p" * 400})["url"] == "/" + "p" * 199
assert rules.clean_history([{"c": "x" * 5000, "b": "y" * 5000}], 6, 1000) == [{"c": "x" * 1000, "b": "y" * 2000}]
assert rules.clean_history([{"c": "a", "b": "b"}], 0, 1000) == []
print("  ok  the request: site name, text required and capped, history trimmed to the newest turns, page path only and title trimmed")

# ---------------------------------------------------------------- the site check
ok = "https://basera.example.com"
assert rules.refusal(item, link, ok, T0, ENV) is None
assert rules.refusal(None, link, ok, T0, ENV) == "no_site"
assert rules.refusal(item, link, "https://other.example.com", T0, ENV) == "origin"
assert rules.refusal(item, link, "", T0, ENV) == "origin"
assert rules.refusal({**item, "site_chat": {"enabled": False}}, link, ok, T0, ENV) == "off"
assert rules.refusal({k: v for k, v in item.items() if k != "site_chat"}, link, ok, T0, ENV) == "off"
assert rules.refusal({**item, "revoked": True}, link, ok, T0, ENV) == "not_active"
assert rules.refusal({**item, "expires_at": T0 - 1}, link, ok, T0, ENV) == "not_active"
assert rules.refusal(item, None, ok, T0, ENV) == "no_bot"
assert rules.refusal(item, {"tenant_id": "Bad!", "agent_id": "x"}, ok, T0, ENV) == "no_bot"
assert rules.refusal({**item, "alias": "stay"}, link, "https://stay.example.com", T0, ENV) is None
assert rules.refusal({**item, "domain": "basera.in"}, link, "https://basera.in", T0, ENV) is None
assert rules.refusal(item, link, "https://d.cloudfront.net", T0, {"DISTRIBUTION_DOMAIN": "d.cloudfront.net"}) is None
assert rules.refusal(item, {**link, "off": True}, ok, T0, ENV) == "bot_off"
assert rules.answer_of({"error": "not_found"}) == ({"reply": rules.LINES["off"], "route": "off", "lead": True}, "not_found")
assert rules.clean_link(link) == {"tenant_id": "basera-co", "agent_id": "front-desk", "name": "Front desk"}
print("  ok  the site check: own address, public name, custom domain; switch on; active project; a bot chosen in Studio")

# the copies behave like the portal's rules (portal.status_of, leads.allowed_origins)
sys.path.insert(0, os.path.join(root, "lambda"))
import leads  # noqa: E402
import portal  # noqa: E402
for sample in (item, {**item, "revoked": True}, {**item, "archived": True}, {**item, "expires_at": T0 - DAY}, {**item, "expires_at": T0 - 40 * DAY},
               {**item, "alias": "stay", "domain": "basera.in"}):
    assert rules.status_of(sample, T0, {"OFFLINE_GRACE_DAYS": str(portal.GRACE_DAYS)}) == portal.status_of(sample, T0), sample
    assert rules.allowed_origins(sample) == leads.allowed_origins(sample), sample
print("  ok  sitechat's copies of status_of and allowed_origins agree with portal.py and leads.py")

# ---------------------------------------------------------------- the lead form and the public config
assert rules.lead_form(item, {"LEADS_URL": "https://leads.example"}) == ""  # the Lead card is off for this project
on = {**item, "leads": {"enabled": True}}
assert rules.lead_form(on, {"LEADS_URL": "https://leads.example/"}) == "https://leads.example"
assert rules.lead_form(on, {}) == ""
config = rules.public_config(on, {"LEADS_URL": "https://leads.example"})
assert config["enabled"] is True and config["lead_form"] == "https://leads.example" and set(config) == {"enabled", "title", "greeting", "lead_form", "lines"}
print("  ok  the config: title, greeting, the Lead card's address only when that card is on")

# ---------------------------------------------------------------- the limit keys hold no address
key = rules.visitor_key("basera", "203.0.113.9", T0)
assert key.startswith("chatrate#basera#") and "203.0.113.9" not in key and key.endswith(f"#{T0 // 3600}")
assert rules.visitor_key("basera", "203.0.113.9", T0) != rules.visitor_key("other", "203.0.113.9", T0)
assert rules.day_key("basera", T0) == "chatday#basera#" + __import__("time").strftime("%Y%m%d", __import__("time").gmtime(T0))
print("  ok  the counters: per visitor connection per hour (a salted hash, never the address) and per site per day")

# ---------------------------------------------------------------- the worker's answer, reduced
event = rules.worker_event(rules.clean_link(link), "basera", "hi", [], {"url": "/"})
assert event == {"kind": "site", "agent_id": "front-desk", "tenant_id": "basera-co", "site": "basera", "channel": "web_widget", "text": "hi", "history": [], "page": {"url": "/"}}
answer, outcome = rules.answer_of({"result": {"reply": "We open at 9.", "route": "books", "passages": ["secret"], "spent_micro": 5}})
assert answer == {"reply": "We open at 9.", "route": "books"} and outcome == "books"
answer, outcome = rules.answer_of({"result": {"reply": "Let me get someone.", "route": "books", "handover": True}})
assert answer == {"reply": "Let me get someone.", "route": "handover", "lead": True} and outcome == "handover"
answer, outcome = rules.answer_of({"result": {"reply": "Not sure.", "route": "fallback"}})
assert answer["lead"] is True and outcome == "fallback"
assert rules.answer_of({"error": "cap_reached"}) == ({"reply": rules.LINES["contact"], "route": "limit", "lead": True}, "cap_reached")
assert rules.answer_of({"error": "no_live"})[0]["route"] == "error" and rules.answer_of({"error": "no_live"})[1] == "no_live"
assert rules.answer_of(None)[1] == "worker_error" and rules.answer_of({"error": "<script>"})[1] == "worker_error"
print("  ok  the answer: reply and route only (no passages, scores or cost); hand-over and not-sure offer the lead form; the cap gives the contact line")

# ---------------------------------------------------------------- the folder stands alone
allowed = {"base64", "hashlib", "json", "os", "re", "time", "urllib.parse", "boto3", "site_chat"}
for name in sorted(os.listdir(os.path.join(root, "sitechat"))):
    if name.endswith(".py"):
        tree = ast.parse(open(os.path.join(root, "sitechat", name), encoding="utf8").read())
        for node in ast.walk(tree):
            names = [a.name for a in node.names] if isinstance(node, ast.Import) else [node.module] if isinstance(node, ast.ImportFrom) else []
            for imported in names:
                assert imported in allowed, f"sitechat/{name} imports {imported}: the folder is packaged on its own and may use only the standard library and boto3"
print("  ok  sitechat/ imports nothing from lambda/")
print("test_site_chat.py: all passed")
