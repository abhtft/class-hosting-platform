"""A client tries their bot in the client app (docs/CLIENT_CHAT.md): a bot lists the addresses that may try it (`testers`), the admin API keeps one
tester# item per address, the worker lists and answers only for a listed address and only as a dry run, and the portal side takes the address from the
session, counts messages per person per day and never logs words or addresses."""
import io
import json
import os
import sys
import time

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
os.environ.pop("CHATWOOT_WORKER_FUNCTION", None)

import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import client_chat  # noqa: E402
import portal  # noqa: E402

NOW = 1_800_000_000
LOGS = []
api.log = lambda what, **details: LOGS.append(json.dumps({"chatwoot": what, **details}))
admin.log = lambda what, **details: LOGS.append(json.dumps({"chatwoot_admin": what, **details}))
portal.log = lambda what, **details: LOGS.append(json.dumps({"portal": what, **details}))
AT = "@"  # addresses are built from parts: no e-mail address is committed (tests/test_template_ops.py)
ASHA, RAVI, OUT = "asha" + AT + "shop.example", "ravi" + AT + "shop.example", "nobody" + AT + "shop.example"
QUESTION = "what does a 1 kg cake cost for my cousin Meena?"


def tenant(store, tenant_id):
    store.claim(reg.tenant_key(tenant_id), {"tenant_id": tenant_id, "name": tenant_id, "key_hash": "x", "enabled": True, "agents": [], "rev": 1, "created_at": NOW})
    return store.get(reg.tenant_key(tenant_id))


# ---- the registry checks the field ----
assert reg.clean_agent({"testers": [" Asha" + AT + "Shop.example "]}, creating=False) == {"testers": [ASHA]}, "trimmed and lower case"
assert reg.clean_agent({"testers": []}, creating=False) == {"testers": []}
for bad in ("asha", ["asha"], [ASHA, ASHA.upper()], [f"p{i}{AT}shop.example" for i in range(11)], [1], ["a b" + AT + "shop.example"]):
    try:
        reg.clean_agent({"testers": bad}, creating=False)
        raise AssertionError(f"accepted {bad!r}")
    except reg.Invalid:
        pass
assert ASHA not in reg.tester_key(ASHA), "the key holds no address"

# ---- the admin API keeps one item per address ----
store = cs.MemoryStore()
acme = tenant(store, "acme")
status, shown = admin.put_agent(store, acme, "shop", {"inbox_ids": [], "display_name": "Shop helper", "testers": [ASHA, RAVI]}, NOW)
assert status == 201 and shown["testers"] == [ASHA, RAVI], (status, shown)
acme = store.get(reg.tenant_key("acme"))
status, _ = admin.put_agent(store, acme, "desk", {"inbox_ids": [], "testers": [ASHA]}, NOW)
assert status == 201
assert [b["agent_id"] for b in store.get(reg.tester_key(ASHA))["bots"]] == ["shop", "desk"]
status, shown = admin.put_agent(store, acme, "shop", {"testers": [ASHA]}, NOW + 1)
assert status == 200 and shown["testers"] == [ASHA] and store.get(reg.tester_key(RAVI))["bots"] == [], "a removed address loses the bot"
admin.put_agent(store, acme, "shop", {"testers": [ASHA, RAVI]}, NOW + 2)
assert [b["agent_id"] for b in store.get(reg.tester_key(RAVI))["bots"]] == ["shop"]


class Deps:
    def __init__(self, store):
        self.store = store


deps = Deps(store)
names = lambda email: [b["id"] for b in api.preview_bots({"email": email}, deps, NOW)["result"]["bots"]]  # noqa: E731
assert names(ASHA) == ["desk", "shop"], "sorted by the name people see"
assert api.preview_bots({"email": ASHA}, deps, NOW)["result"]["bots"][1] == {"id": "shop", "name": "Shop helper", "live": False}
assert names(RAVI) == ["shop"] and names(OUT) == []
assert api.preview_bots({"email": "nope"}, deps, NOW) == {"error": "bad_event"}
store.put(api.leads.intent_month_key("acme", "desk", time.strftime("%Y%m", time.gmtime(NOW))), {"tenant_id": "acme",
           "days": {time.strftime("%Y-%m-%d", time.gmtime(NOW)): {"messages": 4, "answered": 3, "handover": 1, "lead_signals": 2}}})
counted = {b["id"]: b.get("numbers") for b in api.preview_bots({"email": ASHA}, deps, NOW)["result"]["bots"]}
assert counted == {"desk": {"messages": 4, "answered": 3, "handover": 1, "lead_signals": 2}, "shop": None}, counted
print("  ok  a bot lists who may try it; each address sees only its own bots")

# ---- the worker answers only a listed address, from the live version, as a dry run ----
ask = {"email": RAVI, "agent_id": "shop", "text": QUESTION}
assert api.preview(ask, deps, NOW) == {"error": "no_live"}
assert api.preview({**ask, "email": OUT}, deps, NOW) == {"error": "not_found"}
assert api.preview({**ask, "agent_id": "desk"}, deps, NOW) == {"error": "not_found"}, "another bot of the same business"
assert api.preview({**ask, "agent_id": "no such bot"}, deps, NOW) == {"error": "not_found"}

agent = store.get(reg.agent_key("shop"))
store.put(reg.agent_key("shop"), {**agent, "live_version": 1, "versions": 1})
store.put(reg.version_key("shop", 1), {"config": {"instructions": "Be kind.", "language": "en", "collections": [], "fallback_text": "A person will help.", "mode": "rag"}})
asked = []


def fake_dry_turn(config, text, history, context, tenant_id, deps_, key, now):
    asked.append((text, history, context, tenant_id))
    return {"route": "rag", "text": "It costs 500 rupees.", "spent_micro": 12, "explain": [{"secret": "passage"}]}


real_dry_turn, api.dry_turn = api.dry_turn, fake_dry_turn
real_clean = api.engine.clean_config
api.engine.clean_config = lambda config: config
answered = api.preview({**ask, "history": [{"c": "hi", "b": "Hello!"}]}, deps, NOW)
assert answered == {"result": {"reply": "It costs 500 rupees.", "route": "rag"}}, "no passages, scores or costs"
assert asked[0][1] == [{"c": "hi", "b": "Hello!"}] and asked[0][3] == "acme" and asked[0][2]["channel"] == "web_widget"
assert store.get(reg.version_key("shop", 1)) and not any(k.startswith(("msg#", "lead#")) for k in store.items), "nothing of the chat is stored"
# removing the address, switching the bot off or archiving it ends access at once
for change in ({"testers": [ASHA]}, {"enabled": False}, {"archived_at": NOW}):
    before = store.get(reg.agent_key("shop"))
    store.put(reg.agent_key("shop"), {**before, **change})
    assert api.preview(ask, deps, NOW) == {"error": "not_found"}, change
    assert names(RAVI) == [], change
    store.put(reg.agent_key("shop"), before)
api.dry_turn, api.engine.clean_config = real_dry_turn, real_clean
assert not any(RAVI in line or "cousin" in line for line in LOGS), "no address or words in the logs"
print("  ok  answers come only to a listed address, from the live version; removal works at once")

# ---- the portal side ----
portal._store = portal.MemoryStore()
user = {"email": RAVI, "sub": "abc123"}
sent = []


def worker(event):
    sent.append(event)
    if event["kind"] == "preview_bots":
        return {"result": {"bots": [{"id": "shop", "name": "Shop helper", "live": True}]}}
    return {"result": {"reply": "Hello!", "route": "rag"}} if event["agent_id"] == "shop" else {"error": "not_found"}


assert client_chat.bots(RAVI, worker)[0]["id"] == "shop"
assert client_chat.bots(RAVI) == [], "no chat adapter installed: no bots"
out = client_chat.chat(user, {"bot": "shop", "text": "  hi  ", "email": OUT, "history": [{"c": "a", "b": "b"}] * 20 + [{"c": 1}]}, NOW, worker)
assert out == {"reply": "Hello!", "route": "rag"}
assert sent[-1]["email"] == RAVI and sent[-1]["text"] == "hi" and len(sent[-1]["history"]) <= client_chat.HISTORY_TURNS, "the address comes from the session"


def refused(body, want, now=NOW, ask_=worker):
    try:
        client_chat.chat(user, body, now, ask_)
    except portal.PortalError as error:
        assert error.status == want, (error.status, str(error), body)
        return str(error)
    raise AssertionError(f"not refused: {body}")


refused({"bot": "other", "text": "hi"}, 404)
refused({"bot": "../x", "text": "hi"}, 400)
refused({"bot": "shop", "text": "   "}, 400)
refused({"bot": "shop", "text": "x" * (client_chat.MAX_CHARS + 1)}, 400)


def broken(event):
    raise RuntimeError("arn:aws:lambda:secret")


assert "arn:" not in refused({"bot": "shop", "text": "hi"}, 503, ask_=broken)
portal._store = portal.MemoryStore()
for _ in range(client_chat.PER_PERSON_DAY):
    client_chat.chat(user, {"bot": "shop", "text": "hi"}, NOW, worker)
refused({"bot": "shop", "text": "hi"}, 429)
assert client_chat.chat(user, {"bot": "shop", "text": "hi"}, NOW + client_chat.DAY, worker)["reply"] == "Hello!", "a new day"
assert not any(RAVI in line for line in LOGS)
print("  ok  the portal takes the address from the session and limits messages per person per day")
