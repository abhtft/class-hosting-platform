"""A number typed into a website chat is never lost (docs/SITE_CHAT.md, "A number typed into the chat"): the platform keeps it before any hand-over and without the model, the
reply promises a call, "do not save it" is respected, a repeat updates the same person, a failed save is never called saved, and WhatsApp and bots that collect no leads behave as before.
The worker talks to the real leads function code here (in memory), so what is checked is the lead itself."""
import contextlib
import io
import json
import os
import sys
import time
import types

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
os.environ.setdefault("ROOT_DOMAIN", "example.com")
os.environ["LEADS_TABLE"] = "leads"

import chatwoot_api as api  # noqa: E402
import chatwoot_memory as mem  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
import leads  # noqa: E402
import leads_chat  # noqa: E402
import portal  # noqa: E402
import tool_library as lib  # noqa: E402
import website_lead as wl  # noqa: E402

NOW = int(time.time())
api.BASE_URL, api.AUTH_STYLE = "https://chat.example.org", "bearer"
NUMBER = "9876543210"
WARM = ["person_asked", "complaint", "warm_lead", "distress", "stuck"]
OLD_LINE = "A person will write to you here."
CONFIG = {"instructions": "Be kind.", "language": "en", "collections": ["faq"], "fallback_text": "Not sure.", "max_answer_chars": 300, "mode": "rag", "handover_text": OLD_LINE, "handover_on": WARM}
HIT = {"doc": "d", "title": "Courses", "page": 1, "page_end": 1, "section": "", "text": "Class 9 maths.", "vector": 0.9, "collection": "faq"}

# ---- the rules ----
for text, phone, name in ((f"Ravi {NUMBER}", NUMBER, "Ravi"), ("my name is Asha Verma, 98765 43210", "98765 43210", "Asha Verma"), ("mera naam Ravi hai number 09876543210", "0" + NUMBER, "Ravi"),
                          ("मेरा नाम रवि है ९८७६५४३२१०", NUMBER, "रवि"), (f"call me {NUMBER}", NUMBER, ""), (f"I am interested {NUMBER}", NUMBER, ""), ("+44 7700 900123", "+44 7700 900123", ""),
                          (NUMBER, NUMBER, ""), ("6000 9876543210", NUMBER, "")):
    assert (wl.phone_in(text), wl.name_in(text)) == (phone, name), (text, wl.phone_in(text), wl.name_in(text))
for text in ("order 123456789012 status", "my pin is 846003", "5000 rupees", "", None):
    assert wl.phone_in(text) == "", text
asked = [{"c": "demo chahiye", "b": wl.LINES["ask"]["en"]}, {"c": "Asha", "b": "And your number?"}]
assert wl.name_in(NUMBER, asked) == "Asha" and wl.name_in(NUMBER, [{"c": "hi", "b": "Hello"}, {"c": "timing", "b": "9 to 5"}]) == "", "a name is taken from before only when it was asked for"
for text in ("number save mat karo", "save mat karna", "mat save karo", "save nahi karna", "number save na karein", "don't save my number", "Don’t save it", "please do not keep my number",
             "I don't want my number saved", "save karne ki zaroorat nahi", "नंबर सेव मत करो", "मेरा नंबर सेव न करें", "नंबर मत रखना"):
    assert wl.refusal(text) == "refused", text
for text in ("please save my number", "save kar lo na", "don't keep me waiting", "why did you not save my number", "save nahi hua", "save nahi kar paya", "do not forget to save my number",
             "no need to call, note my number", "सेव कर लो", "सेव नहीं हुआ", "सेव नहीं कर पाया"):
    assert wl.refusal(text) == "", text
assert wl.refusal("delete my number") == wl.refusal("mera number hata do") == "delete"
assert all(set(line) == set(rt.LANGUAGES) for line in wl.LINES.values()), "every sentence in every language of the bots"
print("  ok  numbers, names and refusals are read in English, Hindi and Hinglish; other numbers and ordinary sentences are not")


# ---- the worker with the real leads code behind it ----
class World:
    def __init__(self, config=None, tool="", websites=("shop",), card=True):
        portal._store, leads._store = portal.MemoryStore(), portal.MemoryStore()
        for slug, token, on in (("shop", "a" * 64, card), ("branch", "b" * 64, True)):
            portal._store.put({"pk": f"slug#{slug}", "token": token})
            portal._store.put({"pk": f"tok#{token}", "slug": slug, "expires_at": NOW + 999 * 86400, "leads": {"enabled": on, "interests": ["Maths"]}})
        self.store, self.calls, self.order, self.logs, self.broken = api.MemoryStore(), [], [], io.StringIO(), False
        self.posts, self.llm = [], []
        tenant = {"tenant_id": "acme", "name": "Acme", "enabled": True, "key_hash": "x", "agents": ["bot"], "rev": 1}
        self.store.claim(reg.tenant_key("acme"), tenant)
        config = {**CONFIG, **(config or {})}
        if tool:
            with contextlib.redirect_stdout(self.logs):
                lib.create_tool(self.store, "acme", {"id": "details", "title": "Details", "type": "save_lead", "when_to_use": "Call back.", "settings": {"site": tool}}, NOW)
                lib.mark_revision_tested(self.store, "acme", "details", 1, NOW, ok=True)
                lib.set_live_revision(self.store, tenant, "details", 1, NOW)
            config["tool_refs"] = ["details"]
        self.agent("bot", config, websites=list(websites))
        os.environ["LEADS_FUNCTION"] = "leads-fn"
        leads_chat._client["c"] = types.SimpleNamespace(invoke=self.invoke)
        self.deps = api.Deps(self.store, types.SimpleNamespace(credentials=lambda name: {"api_token": "test-token-abcdefgh", "account_id": 1}), http=self.http, registry=reg.Registry(self.store, ttl=0),
                             runtime=rt.make_runtime(lambda *a: {"hits": [HIT], "confident": True, "tokens": 1, "cost_micro": 1, "missing": []}, self.ask), memory=mem.MemoryOnly())

    def agent(self, name, config, **more):
        self.store.put(reg.agent_key(name), {"tenant_id": "acme", "agent_id": name, "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 1, "versions": 1, "rev": 1, **more})
        self.store.put(reg.version_key(name, 1), {"agent_id": name, "tenant_id": "acme", "version": 1, "config": config})

    def ask(self, messages, max_tokens, **_):
        self.llm.append(json.dumps(messages, ensure_ascii=False))
        return {"text": "We teach maths.", "model": "m", "tokens": 1, "cost_micro": 1}

    def http(self, url, headers, body, timeout, method="POST"):
        self.order.append("chatwoot")
        self.posts.append((url, json.loads(body)))
        return 200, b'{"id": 7}'

    def invoke(self, **k):
        payload = json.loads(k["Payload"])
        self.calls.append(payload)
        self.order.append(payload["kind"])
        if self.broken:
            raise RuntimeError("down")
        return {"Payload": io.BytesIO(json.dumps(leads_chat.handle(payload, NOW)).encode())}

    def bubble(self, text, history=(), site="shop"):
        """What a visitor sees in the chat bubble of a client's site."""
        with contextlib.redirect_stdout(self.logs):
            return api.worker({"kind": "site", "agent_id": "bot", "tenant_id": "acme", "site": site, "text": text, "history": list(history), "page": {"url": "/fees"}}, now=NOW, deps=self.deps)["result"]

    def chatwoot(self, text, number=501, channel="web_widget", contact=None):
        """A message that came through Chatwoot. Returns its item and the first thing the customer was told."""
        self.store.put(f"msg#bot#{number}", {"status": "received", "message_id": number})
        before = len(self.posts)
        with contextlib.redirect_stdout(self.logs):
            api.worker({"agent_id": "bot", "message_id": number, "conversation_id": 12, "account_id": 1, "inbox_id": 3, "contact_id": 9, "channel": channel, "text": text,
                        **({"contact": contact} if contact else {})}, now=NOW, deps=self.deps)
        return self.store.get(f"msg#bot#{number}"), self.posts[before][1]["content"]

    def leads(self):
        return [v for k, v in leads._store.items.items() if k.startswith("lead#")]


SAVED, ASK = wl.LINES["saved"], wl.LINES["ask"]

# the bubble: with only the hand-over, only the tool, or both, the number is a hot lead and no model is asked
for config, tool in (({}, ""), ({"handover_on": []}, "branch"), ({}, "branch")):
    w = World(config, tool)
    out = w.bubble(f"my name is Ravi, {NUMBER}, for maths")
    (lead,) = w.leads()
    assert out == {"reply": SAVED["en"], "route": "lead_saved"}, out
    assert (lead["slug"], lead["phone"], lead["name"], lead["level"], lead["channel"], lead["interest"], lead["page"]) == ("shop", "+91" + NUMBER, "Ravi", "hot", "web_chat", "Maths", "/fees"), lead
    assert lead["note"] == f"my name is Ravi, {NUMBER}, for maths" and lead["utm"] == {"utm_source": "chat", "utm_medium": "studio_agent", "utm_campaign": "bot"}, lead
    assert w.llm == [] and w.posts == []
    assert NUMBER not in w.logs.getvalue() and "Ravi" not in w.logs.getvalue(), "no words in the logs"
print("  ok  a number typed into the bubble is a hot lead of that site with its message, page and campaign, whether the bot has the hand-over, the tool or both; no model call")

# a repeat updates the same person, however often
for _ in range(6):
    assert w.bubble(f"please call {NUMBER}")["reply"] == SAVED["en"]
(lead,) = w.leads()
assert lead["note"] == f"please call {NUMBER}" and lead["name"] == "Ravi" and lead["level"] == "hot"
print("  ok  the same number again updates the same person, also after more than three in a day")

# the visitor says not to save it: nothing is kept, the bot answers and never sees the number
for text in (f"{NUMBER} number save mat karo, maths hai kya?", f"don't save {NUMBER}, do you teach maths?".replace("save ", "save my number "), f"{NUMBER} नंबर सेव मत करो, गणित है?"):
    w = World({}, "shop")
    out = w.bubble(text)
    assert out == {"reply": "We teach maths.", "route": "rag"} and w.leads() == [] and w.calls == [], (text, out)
    assert NUMBER not in w.llm[0] and wl.MASK in w.llm[0]
    w.bubble("and science?", [{"c": text, "b": out["reply"]}])
    assert NUMBER not in w.llm[1], "nor in the earlier turns"
w = World()
assert w.bubble(f"mujhe demo chahiye, {NUMBER} save mat karna") == {"reply": "We teach maths.", "route": "rag"}
assert w.bubble(f"baat karni hai, {NUMBER} save mat karna") == {"reply": wl.LINES["refused"]["en"], "route": "lead_refused"} and w.leads() == []
assert w.bubble(f"delete my number {NUMBER}") == {"reply": wl.LINES["delete"]["en"], "route": "lead_delete"} and w.leads() == []
print("  ok  a refusal keeps nothing and is answered, in three languages; a request to delete is not a new lead")

# every hand-over on the website asks for a number and promises a call, in the bot's language
for language in rt.LANGUAGES:
    for text, reason in (("demo chahiye", "warm_lead"), ("can I talk to a person", "person_asked"), ("this is a fraud", "complaint"), ("I want to die", "distress")):
        w = World({"language": language})
        out = w.bubble(text)
        assert out["handover"] is True and out["reply"] == wl.sentence("ask", language, reason) and out["reply"].endswith(ASK[language]) and OLD_LINE not in out["reply"], out
    assert World({"language": language}).bubble(NUMBER)["reply"] == SAVED[language]
history = [{"c": NUMBER, "b": SAVED["en"]}]
assert World().bubble("please call me", history)["reply"] == SAVED["en"], "a number we already have is not asked for again"
w = World()
assert w.bubble(f"this is a fraud, {NUMBER}")["reply"] == wl.sentence("saved", "en", "complaint") and w.leads()[0]["needs_reply"] is True
print("  ok  a warm word, a person asked for, a complaint and distress ask for name and number and promise a call, in the bot's language")

# a save that did not work is never called saved; a number is not asked for when it could not be kept
w = World()
w.broken = True
assert w.bubble(NUMBER) == {"reply": wl.LINES["not_saved"]["en"], "route": "handover", "handover": True}
w = World(card=False)
assert w.bubble(NUMBER)["reply"] == wl.LINES["not_saved"]["en"] and w.bubble("demo chahiye")["reply"] == wl.LINES["contact"]["en"]
w = World(tool="branch", card=False)
assert w.bubble(NUMBER)["reply"] == SAVED["en"] and [x["slug"] for x in w.leads()] == ["branch"], "the site of the bubble collects no leads: the Save lead tool's site gets it"
w = World()
w.store.put(reg.tenant_key("acme"), {**w.store.get(reg.tenant_key("acme")), "monthly_cap_micro": 0})
assert w.bubble(NUMBER)["reply"] == SAVED["en"] and len(w.leads()) == 1, "a spent month does not lose a number"
print("  ok  a failed save is said plainly, the tool's site is the second choice, and the monthly limit does not lose a number")

# Chatwoot's own web widget: kept first, then the hand-over with its note and record as before; one person, also for what they wrote before and after
w = World(tool="shop")
w.chatwoot("hello", 500)
assert [x["level"] for x in w.leads()] == ["neutral"]
w.order.clear()
item, said = w.chatwoot(f"Ravi {NUMBER}")
assert w.order[0] == "chat_number" and "chatwoot" in w.order, w.order
assert said == SAVED["en"] and item["handover"] == "warm_lead" and item["handover_note"] == 1 and item["handover_open"] == 1 and item["lead"] == "saved", item
assert any(body.get("private") and NUMBER in body["content"] for _url, body in w.posts), "the team's note has the message"
(lead,) = w.leads()
assert (lead["phone"], lead["name"], lead["level"]) == ("+91" + NUMBER, "Ravi", "hot")
w.chatwoot("what is the fee", 502)
assert len(w.leads()) == 1, "the next message without the number is the same person"
w = World(tool="shop")
w.chatwoot(NUMBER)
w.chatwoot("what is the fee", 502)
assert len(w.leads()) == 1
w = World({"handover_on": []}, "shop")
item, said = w.chatwoot(NUMBER)
assert said == SAVED["en"] and "handover" not in item and item["route"] == "lead_saved", "a bot that does not hand over warm leads keeps the conversation"
w = World(tool="shop")
item, said = w.chatwoot(f"{NUMBER} save mat karna")
assert w.leads() == [] and w.calls == [] and "handover" not in item
w = World()
item, said = w.chatwoot("can I talk to a person")
assert said == wl.sentence("ask", "en", "person_asked") and item["handover"] == "person_asked" and item["handover_open"] == 1
print("  ok  Chatwoot's web widget: the lead is kept before the hand-over, the note and the open status stay, and one visitor is one lead")

# WhatsApp is as before: the agent's own sentence, the contact's own number, no new kind of call
w = World(tool="shop")
item, said = w.chatwoot(f"my number is {NUMBER}", channel="whatsapp", contact={"name": "Asha", "phone": "+919123456789"})
assert said.startswith(OLD_LINE) and item["handover"] == "warm_lead" and "lead" not in item and [c["kind"] for c in w.calls] == ["chat_contact"], (said, w.calls)
assert [x["phone"] for x in w.leads()] == ["+919123456789"]
# a bot that collects no leads is as before
w = World({"handover_on": ["person_asked", "complaint"]})
assert w.bubble(f"Ravi {NUMBER}") == {"reply": "We teach maths.", "route": "rag"} and NUMBER in w.llm[0]
assert w.bubble("can I talk to a person") == {"reply": OLD_LINE, "route": "handover", "handover": True} and w.calls == [] and w.leads() == []
print("  ok  WhatsApp and a bot that collects no leads behave as before")

# an orchestrator: a department's Save lead tool is enough, and the site is the bubble's
w = World(tool="branch")
desk = w.store.get(reg.version_key("bot", 1))["config"]
w.agent("sales", {**desk, "handover_on": []}, type="department")
w.agent("bot", {**CONFIG, "handover_on": [], "departments": [{"id": "sales", "label": "Sales", "agent": "sales", "keywords": ["fees"], "team_id": None},
                                                                                                 {"id": "help", "label": "Help", "agent": "gone", "keywords": ["help"], "team_id": None}]}, websites=["shop"], type="orchestrator")
assert w.bubble(f"Ravi {NUMBER}") == {"reply": SAVED["en"], "route": "lead_saved"} and [x["slug"] for x in w.leads()] == ["shop"]
print("  ok  an orchestrator whose department collects leads keeps the number before routing")
# before a department is chosen, "demo chahiye" gets the request for a number, not the list of departments; a plain question the rules cannot place still gets the list
w.agent("sales", {**desk, "handover_on": ["warm_lead"]}, type="department")
unsure = rt.make_runtime(lambda *a: {"hits": [], "confident": False, "tokens": 0, "cost_micro": 0, "missing": []}, lambda *a, **k: {"text": "unsure", "model": "m", "tokens": 1, "cost_micro": 1})
w.deps.runtime = unsure
out = w.bubble("demo chahiye")
assert out == {"reply": ASK["en"], "route": "handover", "handover": True}, out
assert "Sales" in w.bubble("what about the thing")["reply"]
assert "Sales" in w.chatwoot("demo chahiye", number=601, channel="whatsapp")[1], "WhatsApp keeps the list"
item, said = w.chatwoot("demo chahiye", number=602)
assert said == ASK["en"] and item["handover"] == "warm_lead", (said, item)
w.agent("sales", {**desk, "handover_on": []}, type="department")
assert "Sales" in w.bubble("demo chahiye")["reply"], "no department hands over a warm lead: the list, as before"
print("  ok  a front desk asks for the number on 'demo chahiye' before a department is chosen; WhatsApp keeps the list")

# a test chat shows the same and keeps nothing; the model is told that nobody writes in a website chat
w = World(tool="shop")
with contextlib.redirect_stdout(w.logs):
    out = api.worker({"kind": "test", "agent_id": "bot", "tenant_id": "acme", "version": 1, "channel": "web_widget", "text": NUMBER}, now=NOW, deps=w.deps)["result"]
assert out["text"] == SAVED["en"] and out["reason"] == "warm_lead" and w.calls == [] and w.leads() == []
assert "Nobody from the team reads or writes in this chat" in rt.channel_rule("web_widget") and "The team replies in this same chat" in rt.channel_rule("whatsapp")
seen = []
runtime = rt.make_runtime(lambda *a: {"hits": [], "confident": False, "tokens": 0, "cost_micro": 0, "missing": []}, w.ask)
runtime.agent = lambda config, *a, **k: seen.append(config.get("_channel_rule")) or {"text": "", "route": "fallback", "metrics": {}}
for channel in ("web_widget", "whatsapp"):
    rt.respond(rt.clean_config({**CONFIG, "mode": "auto"}), "hi there", "acme", runtime, [], {"channel": channel})
assert seen == [rt.channel_rule("web_widget"), None], seen
print("  ok  a test chat keeps nothing; the model on both routes is told that nobody writes in a website chat")
print("website lead: all checks passed")
