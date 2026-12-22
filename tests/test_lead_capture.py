"""Every chat person becomes one lead with a level and an interest (docs/LEADS.md, "Level and interest").

Checks: the level and interest rules; one lead per phone on a site, raised by later messages and never lowered; a returning closed lead is marked;
a form merges into the chat lead; the customer's words are never stored or logged; the bot's Save lead tool names the site.
"""
import contextlib
import io
import json
import os
import sys
import types

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("LEADS_URL", "META_SECRET_NAME", "ALERTS_TOPIC_ARN", "LEADS_FUNCTION"):
    os.environ.pop(name, None)
os.environ["LEADS_TABLE"] = "leads"
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import chatwoot_api  # noqa: E402
import chatwoot_core  # noqa: E402
import chatwoot_registry as registry  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import lead_intent  # noqa: E402
import leads  # noqa: E402
import leads_chat  # noqa: E402
import portal  # noqa: E402
import tool_library as lib  # noqa: E402

T0 = 1_800_000_000
DAY = 86400

assert lead_intent.read("hello") == {"level": "neutral", "needs_reply": False, "interest": ""}
assert lead_intent.read("what is the fee")["level"] == "interested"
assert lead_intent.read("I want to visit tomorrow")["level"] == "hot"
assert lead_intent.read("please call me")["level"] == "hot" and lead_intent.read("please call me")["needs_reply"]
assert lead_intent.read("this is a complaint")["needs_reply"] and lead_intent.read("delete my number")["needs_reply"]
assert lead_intent.read("tell me about ADCA course", ["Tally", "ADCA"]) == {"level": "interested", "needs_reply": False, "interest": "ADCA"}
assert lead_intent.match_interest("साड़ी दिखाइए", ["Sarees / साड़ी"]) == "Sarees / साड़ी"
assert lead_intent.match_interest("maths for class 10", ["Class 10 Maths"]) == "Class 10 Maths"
assert lead_intent.match_interest("my tally", ["Tally Prime"]) == ""
print("  ok  level and interest rules")

portal._store = portal.MemoryStore()
TOKEN = "a" * 64
portal._store.put({"pk": "slug#shop", "token": TOKEN})
portal._store.put({"pk": f"tok#{TOKEN}", "slug": "shop", "expires_at": T0 + 999 * DAY, "leads": {"enabled": True, "interests": ["Sarees", "Kids wear"]}})
leads._store = portal.MemoryStore()


def seen(text, now, **more):
    event = {"kind": "chat_contact", "site": "shop", "tenant_id": "mds", "agent_id": "desk", "contact_id": 9, "name": "Asha", "phone": "+919876543210",
             "email": "", "channel": "whatsapp", "text": text, "handover": None, **more}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = leads_chat.handle(event, now)
    assert text not in out.getvalue() and "9876543210" not in out.getvalue()
    return result["outcome"]


def kept():
    return [v for k, v in leads._store.items.items() if k.startswith("lead#")]


assert seen("namaste zzq", T0) == "new"
(lead,) = kept()
assert lead["level"] == "neutral" and lead["channel"] == "whatsapp" and lead["phone"] == "+919876543210" and lead["chat"]["agent"] == "desk"
assert "zzq" not in json.dumps(leads._store.items), "the message is not kept"
assert seen("price of sarees?", T0 + 60) == "merged"
assert seen("ok", T0 + 120) == "merged"
(lead,) = kept()
assert lead["level"] == "interested" and lead["interest"] == "Sarees" and lead["messages"] == 3 and lead["visits"] == 1
assert lead["ttl"] == T0 + 120 + leads.RETENTION_DAYS * DAY, "kept from the last message"
with contextlib.redirect_stdout(io.StringIO()):
    leads.update_lead(leads.lead_id(lead["pk"]), {"status": "lost"}, T0 + 200)
assert seen("I want to buy", T0 + 3 * DAY) == "merged"
(lead,) = kept()
view = leads._lead_view(lead)
assert view["level"] == "hot" and view["returned"] and view["status"] == "lost" and view["last_at"] == T0 + 3 * DAY
print("  ok  one lead per phone, raised and never lowered, a returning closed lead is marked, no words stored")

with contextlib.redirect_stdout(io.StringIO()):
    status, _, outcome = leads.keep_lead({"slug": "shop", "leads": {}}, name="Asha", phone="+919876543210", email="a-at-x", interest="", note="", source={},
                                         consent={}, channel="form", now=T0 + 4 * DAY)
assert (status, outcome) == (200, "merged") and len(kept()) == 1 and kept()[0]["channels"] == ["whatsapp", "form"]
assert seen("hi", T0, phone="", contact_id=77, channel="instagram") == "new" and seen("hi", T0 + 5, phone="", contact_id=77, channel="instagram") == "merged"
assert len(kept()) == 2
print("  ok  a form joins the chat lead; a contact with no phone is still kept once")

assert seen("zzq?", T0 + 10, phone="", contact_id=88, missed=True) == "new" and seen("zzq again", T0 + 20, phone="", contact_id=88, missed=True) == "merged"
assert [leads._lead_view(x)["unanswered"] for x in kept() if x.get("contact", "").endswith(":88")] == [2]
assert chatwoot_api._bot_missed({"route": "fallback"}) and chatwoot_api._bot_missed({"handover": "stuck"}) and chatwoot_api._bot_missed({"handover": "provider_error"})
assert not chatwoot_api._bot_missed({"route": "answer"}) and not chatwoot_api._bot_missed({"handover": "person_asked"})
print("  ok  a message the bot had no answer for is counted on the lead, without its words")

# ---- which site a bot's customers belong to ----
store = cs.MemoryStore()
tool = {"id": "take_details", "title": "Take details", "type": "save_lead", "when_to_use": "When the customer wants a call back.", "settings": {"site": "shop"}}
with contextlib.redirect_stdout(io.StringIO()):
    lib.create_tool(store, "mds", tool, T0)
    lib.mark_revision_tested(store, "mds", "take_details", 1, T0, ok=True)
    lib.set_live_revision(store, {"tenant_id": "mds", "name": "MDS"}, "take_details", 1, T0)
agents = {"front": {"tenant_id": "mds", "live_version": 1}, "sales": {"tenant_id": "mds", "live_version": 1}, "plain": {"tenant_id": "mds", "live_version": 1}}
store.put(registry.version_key("front", 1), {"config": {"departments": [{"id": "s", "agent": "sales"}]}})
store.put(registry.version_key("sales", 1), {"config": {"tool_refs": ["take_details"]}})
store.put(registry.version_key("plain", 1), {"config": {}})
deps = types.SimpleNamespace(store=store, registry=types.SimpleNamespace(load=lambda name: (agents[name], {})))
assert chatwoot_api.lead_site({"agent_id": "front"}, deps) is None, "lead analytics not installed: nothing is captured"
os.environ["LEADS_FUNCTION"] = "leads-fn"
assert chatwoot_api.lead_site({"agent_id": "front"}, deps) == {"site": "shop", "tenant_id": "mds"}
assert chatwoot_api.lead_site({"agent_id": "sales"}, deps, "s") == {"site": "shop", "tenant_id": "mds"}
assert chatwoot_api.lead_site({"agent_id": "plain"}, deps) is None, "a bot with no Save lead tool keeps nothing"
assert chatwoot_core.contact_of({"sender": {"type": "contact", "name": "A", "phone_number": "+91999"}}) == {"name": "A", "phone": "+91999"}
assert chatwoot_core.contact_of({"sender": {"type": "agent_bot", "name": "B"}}) == {}
print("  ok  the Save lead tool names the site; without it, or without lead analytics, nothing is captured")
print("lead capture: all checks passed")
