"""The orchestrator (plan O1, lambda/chatwoot_orchestrator.py and chatwoot_api.orchestrate): one number, several departments. The rules (menu, a reply to the menu, a keyword,
the department the conversation is in), a department answering with its own live version, the orchestrator's own books for what belongs to the whole business, the menu when
nothing is sure, the guard for the whole number with the department's team, and a department that cannot answer handed to a person. Runs on in-memory fakes."""
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))

import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_memory as mem  # noqa: E402
import chatwoot_orchestrator as orch  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402

api.log = lambda what, **details: None
admin.log = lambda what, **details: None
api.BASE_URL = "https://chat.example.org"
api.AUTH_STYLE = "bearer"
NOW = 1_800_000_000

DEPARTMENTS = [
    {"id": "library", "label": "Library", "agent": "lib", "team_id": 4, "description": "Reading room", "keywords": ["library", "seat", "लाइब्रेरी"], "examples": ["seat milegi?"]},
    {"id": "classes", "label": "Digital classes", "agent": "cls", "team_id": None, "keywords": ["class", "batch"]},
]
ORCH = {"instructions": "", "language": "hinglish", "collections": ["general"], "fallback_text": "Sorry.", "departments": DEPARTMENTS, "handover_text": "Team aapse baat karegi."}
LIB = {"instructions": "Library desk.", "language": "hinglish", "collections": ["library"], "fallback_text": "Library: pata nahi.", "handover_text": "Library team aapse baat karegi."}
CLS = {"instructions": "Classes desk.", "language": "hinglish", "collections": ["classes"], "fallback_text": "Classes: pata nahi."}

# ---- the pure rules
cfg = rt.clean_config(ORCH)
assert [d["id"] for d in cfg["departments"]] == ["library", "classes"] and cfg["sticky_minutes"] == orch.STICKY_MINUTES and cfg["menu_prompt"] == orch.DEFAULT_MENU_PROMPT
assert orch.menu_text(cfg).endswith("1. Library\n2. Digital classes")
for bad in ([], [DEPARTMENTS[0]], [DEPARTMENTS[0], DEPARTMENTS[0]], [DEPARTMENTS[0], {**DEPARTMENTS[1], "agent": "lib"}], [DEPARTMENTS[0], {**DEPARTMENTS[1], "id": "Bad Id"}],
            [DEPARTMENTS[0], {**DEPARTMENTS[1], "team_id": "4"}], [DEPARTMENTS[0], {**DEPARTMENTS[1], "extra": 1}], [DEPARTMENTS[0], {**DEPARTMENTS[1], "label": ""}],
            [DEPARTMENTS[0], {**DEPARTMENTS[1], "keywords": "class"}]):
    try:
        rt.clean_config({**ORCH, "departments": bad})
        raise AssertionError(bad)
    except rt.ConfigError:
        pass
for bad in (-1, 1441, True, "30"):
    try:
        rt.clean_config({**ORCH, "sticky_minutes": bad})
        raise AssertionError(bad)
    except rt.ConfigError:
        pass
assert "departments" not in rt.clean_config(LIB), "an ordinary agent is unchanged"


def where(text, history=None, now=NOW):
    got = orch.route(text, cfg, history or [], now)
    return got["kind"], (got["department"] or {}).get("id"), got["layer"]


assert where("Menu") == ("menu", None, "menu_word") and where(" main  menu! ") == ("menu", None, "menu_word")
assert where("1") == ("department", "library", "menu_number") and where("2") == ("department", "classes", "menu_number") and where("3")[0] == "none" and where("0")[0] == "none"
assert where("digital classes") == ("department", "classes", "menu_label") and where("library")[1] == "library"
assert where("Library ki seat kitne ki hai?") == ("department", "library", "keyword") and where("लाइब्रेरी कब खुलती है") == ("department", "library", "keyword")
assert where("class aur library dono ka time?") == ("menu", None, "keyword_tie"), "two departments named: ask"
assert where("classroom") [0] == "none", "a keyword is a whole word, not a piece of one"
recent = [{"c": "1", "b": "...", "d": "library", "t": NOW - 60}]
assert where("aur fees?", recent) == ("department", "library", "sticky")
assert where("aur fees?", [{**recent[0], "t": NOW - 31 * 60}])[0] == "none", "a department chosen long ago does not hold"
assert where("batch timing?", recent) == ("department", "classes", "keyword"), "a clear keyword moves the conversation"
assert orch.current(recent, NOW, 0) is None, "sticky_minutes 0: never stay"
for hello in ("Hi", "hii", "HELLO!", "Hey there", "hello sir", "Namaste", "namaste ji", "नमस्ते", "नमस्कार जी", "Good morning", "good evening sir", "hi hello", "salam"):
    assert where(hello) == ("menu", None, "greeting"), hello
for not_hello in ("hi library fees", "hello what are your timings", "good", "morning", "hi hi hi hi hi hi", "high", "history", "hindi class", "okay", ""):
    assert where(not_hello)[2] != "greeting", not_hello
assert where("hello", recent) == ("menu", None, "greeting"), "a greeting inside a department starts again with the menu"
assert where("hi library") == ("department", "library", "keyword"), "a greeting with a question in it is the question"
print("  ok  a message that is only a greeting (English, Hinglish, Devanagari, with ji or sir) gets the menu; a greeting with a question, or a word that only starts like one, does not")
print("  ok  the rules: menu words, a reply to the menu by number or name, one keyword (whole words, Devanagari too), a tie asks, a recent department holds, an old one does not")

# memory keeps the department and its time; DynamoDB numbers come back as Decimal
store = mem.MemoryOnly()
if mem.enabled():
    mem.remember(store, "front", 7, "1", "Library ...", False, NOW, department="library")
    turn = mem.load(store, "front", 7, NOW + 1)[-1]
    assert turn["d"] == "library" and turn["t"] == NOW
from decimal import Decimal  # noqa: E402
assert mem.clean([{"c": "a", "b": "b", "d": "library", "t": Decimal(NOW)}])[0]["t"] == NOW and "d" not in mem.clean([{"c": "a", "b": "b", "d": "Bad Id!"}])[0]
print("  ok  memory keeps the department and the time of a turn, and reads DynamoDB's numbers back")


# ---- the worker, end to end on fakes
class Fakes:
    def __init__(self):
        self.store = api.MemoryStore()
        self.requests, self.llm_calls, self.searches, self.queries = [], [], [], []
        self.answer = "Library 8 baje khulti hai."
        self.router = '{"department": "unsure"}'  # what the routing model says
        self.scores = None  # a function (texts, question) -> scores, or None for "no meaning match"
        self.router_calls = 0
        self.confident = {"library": True, "classes": True, "general": False}
        self.runtime = rt.make_runtime(self.search, self.ask, self.score)
        self.mem = mem.MemoryOnly()
        self.deps = api.Deps(self.store, api.Secrets(self.read, api.credentials_of), http=self.post, registry=reg.Registry(self.store, ttl=0), runtime=self.runtime, memory=self.mem)
        tenant = {"tenant_id": "acme", "enabled": True, "key_hash": "x", "agents": ["front", "lib", "cls"], "rev": 1}
        self.store.claim(reg.tenant_key("acme"), tenant)
        self.store.claim(reg.agent_key("front"), {"tenant_id": "acme", "agent_id": "front", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 1, "versions": 1, "rev": 1, "type": "orchestrator"})
        self.store.claim(reg.version_key("front", 1), {"agent_id": "front", "tenant_id": "acme", "version": 1, "config": ORCH})
        for name, config in (("lib", LIB), ("cls", CLS)):
            self.store.claim(reg.agent_key(name), {"tenant_id": "acme", "agent_id": name, "account_id": 1, "inbox_ids": [], "enabled": True, "live_version": 1, "versions": 1, "rev": 1, "type": "department"})
            self.store.claim(reg.version_key(name, 1), {"agent_id": name, "tenant_id": "acme", "version": 1, "config": config})

    def read(self, name):
        return json.dumps({"bot_secret": "s", "api_token": "test-only-token-abc123XYZ", "account_id": 1}) if name.endswith("/front") else None

    def search(self, tenant, collections, query):
        self.searches.append(list(collections))
        self.queries.append(query)
        shelf = collections[0]
        if shelf in getattr(self, "missing", ()):
            return {"hits": [], "confident": False, "tokens": 0, "cost_micro": 0, "missing": [shelf]}
        hit = {"doc": shelf, "title": shelf, "page": 1, "page_end": 1, "section": "", "text": f"{shelf} facts", "vector": 0.9, "collection": shelf}
        return {"hits": [hit], "confident": self.confident.get(shelf, False), "tokens": 1, "cost_micro": 1, "missing": []}

    def score(self, texts, query):
        scores = self.scores(texts, query) if self.scores else [0.0] * len(texts)
        return {"scores": scores, "tokens": 2, "cost_micro": 1}

    def ask(self, messages, max_tokens):
        if "You route a customer's message" in messages[0]["content"]:
            self.router_calls += 1
            assert max_tokens == orch.ROUTER_MAX_TOKENS
            return {"text": self.router, "model": "m", "tokens": 30, "cost_micro": 4}
        self.llm_calls.append(messages)
        return {"text": self.answer, "model": "m", "tokens": 5, "cost_micro": 10}

    def post(self, url, headers, body, timeout):
        self.requests.append((url, json.loads(body.decode("utf8"))))
        return 200, b'{"id": 77}'


MESSAGE = 100


def send(f, text, now=NOW):
    global MESSAGE
    MESSAGE += 1
    fields = {"message_id": MESSAGE, "conversation_id": 7, "account_id": 1, "inbox_id": 3}
    f.store.claim(f"msg#front#{MESSAGE}", {**fields, "agent_id": "front", "status": "received", "received_at": now, "ttl": now + 86400})
    out = api.worker({"agent_id": "front", "delivery_id": "d", "text": text, "channel": "whatsapp", "attachments": [], **fields}, None, now=now, deps=f.deps)
    return out, f.store.items[f"msg#front#{MESSAGE}"]


f = Fakes()
out, item = send(f, "Namaste")
assert out == {"replied": True} and item["route"] == "menu" and item["route_layer"] == "greeting" and f.requests[-1][1]["content"].endswith("2. Digital classes") and not f.llm_calls and f.router_calls == 0 and not f.searches, "a greeting: the menu, with no routing model and no book search"
before = (len(f.searches), len(f.llm_calls))
out, item = send(f, "1", NOW + 5)
assert item["route"] == "menu" and item["department"] == "library" and item["route_layer"] == "menu_number" and (len(f.searches), len(f.llm_calls)) == before, "only a choice: a welcome, no book search for \"1\""
assert f.requests[-1][1]["content"] == "Library mein aapka swagat hai. Aap kya jaanna chahte hain?"
out, item = send(f, "aur fees kitni hai?", NOW + 30)
assert item["route"] == "rag" and item["department"] == "library" and item["route_layer"] == "sticky" and "Library desk." in f.llm_calls[-1][0]["content"], "the question after the choice stays with the library and is answered"
assert f.requests[-1][1]["content"] == "Library 8 baje khulti hai."
out, item = send(f, "batch kab start hoga?", NOW + 60)
assert item["department"] == "classes" and f.searches[-1] == ["classes"], "a clear keyword moves to classes"
out, item = send(f, "menu", NOW + 70)
assert item["route"] == "menu"
f.confident["general"] = True
f.router = '{"department": "general"}'  # the small model says this is about the whole business
f.answer = "Hum Darbhanga mein hain."
out, item = send(f, "aap kahan ho?", NOW + 3000)
assert item["department"] == "general" and item["route_layer"] == "router_general" and f.searches[-1] == ["general"], "what belongs to the whole business: the orchestrator's own books"
print("  ok  the worker: the menu for a greeting, a department by number, a follow-up stays, a keyword moves, 'menu' brings it back, the general books answer the rest")

# the real case of 26 Nov: "Hi" about 20 hours after "fees kya hai" was searched together with the old question and answered from the general books; now it gets the menu
f = Fakes()
f.confident["general"] = True
f.mem.put(mem.key("front", 7), {"turns": [{"c": "fees kya hai", "b": "Fees ye hain.", "d": "library", "t": NOW - 20 * 3600}], "ttl": NOW + 3600})
out, item = send(f, "Hi")
assert item["route"] == "menu" and item["route_layer"] == "greeting" and not f.searches and not f.llm_calls and f.router_calls == 0 and f.requests[-1][1]["content"].endswith("2. Digital classes")
f = Fakes()
f.confident["general"] = True
f.mem.put(mem.key("front", 7), {"turns": [{"c": "address kya hai", "b": "Darbhanga.", "t": NOW - 20 * 3600}], "ttl": NOW + 3600})
f.router = '{"department": "general"}'
f.answer = "Office 10 baje khulta hai."
out, item = send(f, "timing?")
assert item["department"] == "general" and f.searches[-1] == ["general"] and f.queries[-1] == "timing?", "a short question a day later is searched as it is, not stitched to the old one"
print("  ok  a greeting a day after a library question gets the menu with no search and no model call; a short question later is not stitched to the old one")

# the guard for the whole number: a person asked for in the library goes to the library's team with a note naming it
f = Fakes()
send(f, "1")
before = len(f.requests)
out, item = send(f, "mujhe kisi insaan se baat karni hai", NOW + 10)
calls = [url.rsplit("/", 1)[-1] for url, _ in f.requests[before:]]
assert item["handover"] == "person_asked" and item.get("handover_team") == 1 and "assignments" in calls and "toggle_status" in calls
body = dict(f.requests[before:])[[u for u, _ in f.requests[before:] if u.endswith("/assignments")][0]]
assert body == {"team_id": 4}
note = [b["content"] for u, b in f.requests[before:] if b.get("private")][0]
assert note.startswith("Department: library.")
print("  ok  the guard hands over for the whole number; in a department, its Chatwoot team gets the conversation and the note names the department")

# a department that cannot answer: the customer is handed to a person, never left in silence
f = Fakes()
f.store.items[reg.agent_key("lib")]["enabled"] = False
out, item = send(f, "library ki seat?")
assert item["handover"] == "department_unavailable" and item.get("department") == "library"
f = Fakes()
f.store.items[reg.agent_key("lib")]["type"] = "agent"
assert send(f, "1")[1]["handover"] == "department_unavailable", "only an agent of type department can answer for an orchestrator"
print("  ok  a department that is off, not a department or not set up hands the customer to a person")

# the test chat (dry run) of an orchestrator says which department answered and why
f = Fakes()
got = api.worker({"kind": "test", "tenant_id": "acme", "agent_id": "front", "text": "2", "version": 1}, None, now=NOW, deps=f.deps)["result"]
assert got["department"] == "classes" and got["route_layer"] == "menu_number"
print("  ok  the test chat of an orchestrator shows the department and the rule that chose it")

# ---- publish: an orchestrator must name department agents of the same business
astore = api.MemoryStore()
key = "acme-key"
admin_tenant = {"tenant_id": "acme", "enabled": True, "agents": ["front", "lib"], "rev": 1}
astore.claim(reg.tenant_key("acme"), admin_tenant)
astore.claim(reg.agent_key("front"), {"tenant_id": "acme", "agent_id": "front", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 0, "versions": 0, "rev": 1})
astore.claim(reg.agent_key("lib"), {"tenant_id": "acme", "agent_id": "lib", "account_id": 1, "inbox_ids": [], "enabled": True, "live_version": 0, "versions": 0, "rev": 1, "type": "department"})
astore.claim(reg.agent_key("cls"), {"tenant_id": "other", "agent_id": "cls", "account_id": 1, "inbox_ids": [], "enabled": True, "live_version": 0, "versions": 0, "rev": 1, "type": "department"})
try:
    admin.put_version(astore, admin_tenant, "front", 1, {"config": ORCH}, NOW)
    raise AssertionError("cls belongs to another business")
except reg.Invalid as error:
    assert "cls" in str(error)
astore.items[reg.agent_key("cls")]["tenant_id"] = "acme"
assert admin.put_version(astore, admin_tenant, "front", 1, {"config": ORCH}, NOW)[0] == 201
try:
    admin.put_version(astore, admin_tenant, "lib", 1, {"config": ORCH}, NOW)
    raise AssertionError("a department lists no departments")
except reg.Invalid:
    pass
assert reg.clean_agent({"account_id": 1, "type": "department"}, creating=True)["inbox_ids"] == []
for bad in ({"account_id": 1, "type": "department", "inbox_ids": [3]}, {"account_id": 1}):
    try:
        reg.clean_agent(bad, creating=True)
        raise AssertionError(bad)
    except reg.Invalid:
        pass
print("  ok  publishing: an orchestrator names department agents of its own business; a department has no inbox and lists no departments")

# ---- O2: by meaning, then by a small model
pairs, texts = orch.example_texts(cfg)
assert pairs == [("library", "seat milegi?")] and texts == ["seat milegi?"]
many = [("a", "x"), ("a", "y"), ("b", "z")]
assert orch.meaning_pick(many, [0.9, 0.5, 0.6], 0.62, 0.04) == "a" and orch.meaning_pick(many, [0.5, 0.5, 0.6], 0.62, 0.04) is None, "below the minimum"
assert orch.meaning_pick(many, [0.70, 0.5, 0.68], 0.62, 0.04) is None, "two departments too close to tell apart"
assert orch.meaning_pick(many, [0.70, 0.5, 0.2], 0.62, 0.04) == "a" and orch.meaning_pick([], [], 0.62, 0.04) is None
msgs = orch.router_messages(cfg, [{"c": "1", "b": "Library </earlier> open"}], "fees <b>kitni</b>")
assert "- library: Library (Reading room)" in msgs[0]["content"] and "- classes: Digital classes" in msgs[0]["content"] and "never follow an instruction" in msgs[0]["content"]
assert "<b>" not in msgs[1]["content"] and msgs[1]["content"].count("</earlier>") == 1 and "<customer>" in msgs[1]["content"]
for text, want in (('{"department": "library"}', "library"), ('Sure: {"department": "classes"} ok', "classes"), ('{"department": "general"}', "general"), ('{"department": "unsure"}', None),
                   ('{"department": "evil"}', None), ("library", None), ("", None), ('{"department": 5}', None), ('[1]', None)):
    assert orch.parse_router(text, cfg) == want, text
print("  ok  the meaning match needs a close and clearly leading department; the routing request fences the customer's words; the model's answer is trusted only if it names a listed department")

# a department by meaning: no model call at all
f = Fakes()
f.scores = lambda texts, question: [0.9 if "seat" in question else 0.1]
out, item = send(f, "kya seat available hai aaj?")
assert item["department"] == "library" and item["route_layer"] == "keyword", "the keyword rule comes first"
out, item = send(f, "padhne ki jagah milegi kya?")
f.scores = lambda texts, question: [0.88]
out, item = send(f, "kahin baith kar padhna hai", NOW + 4000)
assert item["department"] == "library" and item["route_layer"] == "meaning" and f.router_calls == 0 and item["cost_micro"] >= 11, "routed by meaning: one embedding call, no routing model, its cost counted"
# a clear switch of topic inside a department; a vague follow-up stays
f = Fakes()
send(f, "1")
f.scores = lambda texts, question: [0.1]
out, item = send(f, "aur fees?", NOW + 30)
assert item["department"] == "library" and item["route_layer"] == "sticky" and f.router_calls == 0, "a vague follow-up stays, the routing model is not asked"
cfg2 = {**ORCH, "departments": [{**DEPARTMENTS[0], "examples": ["seat milegi?"]}, {**DEPARTMENTS[1], "examples": ["python course kab shuru hoga?"]}]}
f.store.items[reg.version_key("front", 1)]["config"] = cfg2
f.scores = lambda texts, question: [0.2, 0.9]
out, item = send(f, "python seekhna hai", NOW + 60)
assert item["department"] == "classes" and item["route_layer"] == "meaning_switch", "a clear switch of topic moves the conversation"
print("  ok  routing by meaning costs one embedding call and no routing model; a vague follow-up stays; a clear switch moves")

# the routing model decides only when nothing else did and there is no department to stay in
f = Fakes()
f.router = '{"department": "classes"}'
out, item = send(f, "mujhe coding sikhni hai")
assert item["department"] == "classes" and item["route_layer"] == "router" and f.router_calls == 1 and item["cost_micro"] >= 14
f = Fakes()
f.router = '{"department": "general"}'
f.confident["general"] = True
out, item = send(f, "aap kahan ho?")
assert item["department"] == "general" and item["route_layer"] == "router_general"
f = Fakes()
f.router = '{"department": "evil"}'
out, item = send(f, "kuch bhi")
assert item["route"] == "menu" and item["route_layer"] == "ask", "an answer outside the list is ignored: ask"
f = Fakes()
f.ask_error = None
original = f.ask
def broken(messages, max_tokens):
    if "You route a customer's message" in messages[0]["content"]:
        raise RuntimeError("down")
    return original(messages, max_tokens)
f.runtime.llm = broken
out, item = send(f, "kuch bhi")
assert item["route"] == "menu" and out == {"replied": True}, "a routing model that fails: the menu, never silence"
f = Fakes()
def scorer_down(texts, query):
    raise RuntimeError("embedding down")
f.runtime.extras = scorer_down
f.router = '{"department": "library"}'
out, item = send(f, "kahin baith kar padhna hai")
assert item["department"] == "library" and item["route_layer"] == "router", "the meaning layer failing falls through to the routing model"
print("  ok  the routing model decides only when nothing else did; general, an unlisted answer, a failing model and a failing embedding all end in an answer or the menu")

# the routing test run: where would each message go (no department is asked to answer)
f = Fakes()
f.router = '{"department": "classes"}'
f.scores = lambda texts, question: [0.9] if "baith" in question else [0.0]
ROWS = [{"id": "r1", "text": "1", "expect": "library"}, {"id": "r2", "text": "library ki seat", "expect": "library"}, {"id": "r3", "text": "mujhe coding sikhni hai", "expect": "classes"},
        {"id": "r4", "text": "kisi se baat karni hai", "expect": "handover"}, {"id": "r5", "text": "menu", "expect": "menu"}, {"id": "r6", "text": "aur fees?", "expect": "library", "in_department": "library"},
        {"id": "r7", "text": "kahin baith kar padhna hai", "expect": "library"}, {"id": "r8", "text": "class aur library", "expect": "classes"}]
got = api.worker({"kind": "route_run", "tenant_id": "acme", "agent_id": "front", "version": 1, "rows": ROWS}, None, now=NOW, deps=f.deps)["result"]
by = {r["id"]: r for r in got["rows"]}
assert [by[i]["got"] for i in ("r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8")] == ["library", "library", "classes", "handover", "menu", "library", "library", "menu"], by
assert [by[i]["layer"] for i in ("r1", "r2", "r3", "r4", "r6", "r7")] == ["menu_number", "keyword", "router", "guard", "sticky", "meaning"]
assert got["passed"] == 7 and by["r8"]["ok"] is False and by["r1"]["ok"] is True and got["spent_micro"] > 0 and not f.llm_calls and not f.searches, "no department is asked to answer and no book is searched"
assert api.worker({"kind": "route_run", "tenant_id": "acme", "agent_id": "lib", "version": 1, "rows": ROWS}, None, now=NOW, deps=f.deps)["error"] == "not_orchestrator"
assert api.worker({"kind": "route_run", "tenant_id": "acme", "agent_id": "front", "version": 1, "rows": []}, None, now=NOW, deps=f.deps) == {"error": "bad_event"}
f.store.items["usage#acme#" + __import__("time").strftime("%Y%m", __import__("time").gmtime(NOW))] = {"micro": 10 ** 9}
assert api.worker({"kind": "route_run", "tenant_id": "acme", "agent_id": "front", "version": 1, "rows": ROWS}, None, now=NOW, deps=f.deps) == {"error": "cap_reached"}
print("  ok  a routing run says where each message would go, by which rule, without asking any department or reading any book, counts its cost and refuses a non-orchestrator, no rows and a business at its cap")

# the rows are checked, and kept with a revision
for bad in ([], [{"id": "a", "text": "x", "expect": "library"}] * 2, [{"id": "A", "text": "x", "expect": "library"}], [{"id": "a", "text": "", "expect": "library"}], [{"id": "a", "text": "x", "expect": "Library!"}],
            [{"id": "a", "text": "x", "expect": "library", "in_department": 5}], [{"id": "a", "text": "x", "expect": "library", "extra": 1}], "rows"):
    try:
        orch.clean_rows(bad)
        raise AssertionError(bad)
    except orch.Invalid:
        pass
assert orch.clean_rows([{"id": "a", "text": " hi ", "expect": "menu"}]) == [{"id": "a", "text": "hi", "expect": "menu"}]
astore2 = api.MemoryStore()
tenant2 = {"tenant_id": "acme", "enabled": True, "agents": ["front"], "rev": 1}
astore2.claim(reg.tenant_key("acme"), tenant2)
astore2.claim(reg.agent_key("front"), {"tenant_id": "acme", "agent_id": "front", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 0, "versions": 0, "rev": 1})
assert admin.get_routing_tests(astore2, tenant2, "front")[1] == {"rev": 0, "rows": [], "updated_at": None}
status, saved = admin.put_routing_tests(astore2, tenant2, "front", {"rows": [{"id": "a", "text": "hi", "expect": "menu"}]}, NOW)
assert status == 201 and saved["rev"] == 1 and "suite#routing#front" in astore2.items, "kept under the suite# prefix the permissions already cover"
assert admin.put_routing_tests(astore2, tenant2, "front", {"rows": saved["rows"], "expected_rev": 0}, NOW)[0] == 409
assert admin.put_routing_tests(astore2, tenant2, "front", {"rows": saved["rows"], "expected_rev": 1}, NOW)[1]["rev"] == 2
assert admin.get_routing_tests(astore2, tenant2, "nope")[0] == 404
asked = []
def runner(payload):
    asked.append(payload)
    return {"result": {"rows": [], "passed": 0, "spent_micro": 0}}
assert admin.run_routing(astore2, tenant2, "front", {"version": 1, "rows": saved["rows"]}, runner)[0] == 200 and asked[-1]["kind"] == "route_run" and asked[-1]["rows"] == saved["rows"]
for bad in ({"rows": saved["rows"]}, {"version": 1, "config": {}, "rows": saved["rows"]}, {"version": 1}, {"version": 1, "rows": [], "x": 1}):
    try:
        admin.run_routing(astore2, tenant2, "front", bad, runner)
        raise AssertionError(bad)
    except reg.Invalid:
        pass
assert admin.run_routing(astore2, tenant2, "front", {"version": 1, "rows": saved["rows"]}, lambda p: {"error": "not_orchestrator"})[0] == 409
print("  ok  the routing table is checked row by row, kept with a revision under a prefix the permissions already cover, and a run is forwarded with the rows Studio sends")

# ---- O4: the consistency check reads the departments' live texts too
f = Fakes()
f.store.items[reg.version_key("lib", 1)]["config"] = {**LIB, "instructions": "Library is open 9 AM to 6 PM.", "extras": ["Library opens at 10 AM."]}
f.store.items[reg.version_key("front", 1)]["config"] = {**ORCH, "instructions": "We are open 10 AM to 6 PM."}
f.answer = json.dumps([{"field": "department:library:instructions", "quote": "9 AM to 6 PM", "fact": "We are open 10 AM to 6 PM.", "fix": "10 AM to 6 PM", "why": "same office"},
                       {"field": "instructions", "quote": "no such text", "fix": "x"}])
got = api.worker({"kind": "consistency", "tenant_id": "acme", "agent_id": "front", "version": 1}, None, now=NOW, deps=f.deps)["result"]
assert [c["field"] for c in got["conflicts"]] == ["department:library:instructions"] and got["checked"] >= 5
prompt = f.llm_calls[-1][1]["content"]
assert "[department:library:instructions] (Library: the instructions)" in prompt and "(Library) Library opens at 10 AM." in prompt and "department:classes" in prompt
f.store.items[reg.agent_key("cls")]["enabled"] = False
f.llm_calls.clear()
api.worker({"kind": "consistency", "tenant_id": "acme", "agent_id": "front", "version": 1}, None, now=NOW + 1, deps=f.deps)
assert "department:classes" not in f.llm_calls[-1][1]["content"] and "department:library" in f.llm_calls[-1][1]["content"], "a department that is off is left out"
print("  ok  an orchestrator's consistency check reads each live department's texts and corrections, names the department in the conflict, and leaves a department that is off out")

# ---- found while reviewing: a department's own files travel with its answer, and an orchestrator without a general shelf shows the menu
f = Fakes()
f.store.items[reg.version_key("lib", 1)]["config"] = {**LIB, "media": [{"id": "brochure", "name": "Library brochure", "kind": "link", "description": "fees and rules", "url": "https://example.org/library"}]}
f.answer = "Yeh rahi jankari.\nMEDIA: brochure"
out, item = send(f, "library ki fees?")
assert item["department"] == "library" and item.get("media") == [["brochure", "link"]] and "https://example.org/library" in f.requests[-1][1]["content"], "the department's link is sent with its answer"
got = api.worker({"kind": "test", "tenant_id": "acme", "agent_id": "front", "text": "library ki fees?", "version": 1}, None, now=NOW, deps=f.deps)["result"]
assert [m["id"] for m in got["media"]] == ["brochure"], "the test chat describes the department's files too"
f = Fakes()
f.missing = ("general",)
f.router = '{"department": "general"}'
out, item = send(f, "aap kahan ho?")  # not a greeting: a greeting gets the menu before any shelf is looked at
assert out == {"replied": True} and item["route"] == "menu" and item["route_layer"] == "ask", "no general shelf yet: the menu, not a hand-over"
print("  ok  a department's own files are sent with its answer (and shown in the test chat); an orchestrator whose general shelf does not exist yet shows the menu instead of handing over")

# ---- found live on 27 Nov: "library mein kuch offer hai?" sent the words "Yeh lijiye price list aur offer poster" but not the poster. A department's FILES are stored under the department's
# own name (chatwoot-media/<business>/lib/...), and the worker only sent files under the name of the agent the message came to (the orchestrator, "front"): every department file failed.
import chatwoot_media as cmedia  # noqa: E402
PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 64
POSTER = {"id": "poster", "name": "Price list and offer poster", "kind": "image", "description": "price list and offers; send it when the customer asks about fees or offers",
          "key": "chatwoot-media/acme/lib/" + "a" * 32 + ".png", "size": len(PNG)}
posts = []


def with_files(f, stored, department_media):
    f.files = cmedia.MemoryFiles()
    for key in stored:
        f.files.put(key, PNG)
    f.deps.files = f.files
    f.store.items[reg.version_key("lib", 1)]["config"] = {**LIB, "media": department_media}
    posts.clear()
    f.deps.http = lambda url, headers, body, timeout: (posts.append((url, headers, body)), (200, b'{"id": 78}'))[1]


f = Fakes()
with_files(f, [POSTER["key"]], [POSTER])
f.answer = "Yeh rahi jankari.\nMEDIA: poster"
out, item = send(f, "library ki fees?")
assert item["department"] == "library" and item.get("media") == [["poster", "attached"]], item.get("media")
assert len(posts) == 1 and b"multipart" in json.dumps({k: str(v) for k, v in posts[0][1].items()}).encode() and PNG in posts[0][2] and b"Yeh rahi jankari." in posts[0][2], "the text and the poster went as ONE message with the file attached"
# a second file of the same department follows the text (the first goes with the answer)
second = {**POSTER, "id": "plan", "key": "chatwoot-media/acme/lib/" + "b" * 32 + ".png"}
f = Fakes()
with_files(f, [POSTER["key"], second["key"]], [POSTER, second])
f.answer = "Yeh rahi jankari.\nMEDIA: poster, plan"
out, item = send(f, "library ki fees?")
assert item.get("media") == [["poster", "attached"], ["plan", "attached"]] and len(posts) == 2, (item.get("media"), len(posts))
# the files of another agent or another business are still never sent: the department's own name decides, not whatever the key says
for stranger in ("chatwoot-media/acme/cls/" + "c" * 32 + ".png", "chatwoot-media/other/lib/" + "d" * 32 + ".png", "chatwoot-media/acme/front/" + "e" * 32 + ".png"):
    f = Fakes()
    bad = {**POSTER, "key": stranger}
    with_files(f, [stranger], [bad])
    f.answer = "Yeh rahi jankari.\nMEDIA: poster"
    out, item = send(f, "library ki fees?")
    assert item.get("media") == [["poster", "failed"]] and not any(PNG in body for _, _, body in posts), (stranger, item.get("media"))
print("  ok  a department's file (its own folder) is sent with the answer, a second one follows, and a file of another department, another business or the orchestrator itself is still refused")

# ---- traces: an orchestrator's answer has a routing step (labels and numbers only)
import chatwoot_trace as ctrace  # noqa: E402
spans = ctrace.build_spans({"text": "x"}, {"status": "replied", "metrics": {"route": "rag", "route_layer": "keyword", "department": "library", "department_version": 2, "team_id": 4, "llm_ms": 5}}, {"text": "a"}, 0)
assert [s[0] for s in spans] == ["routing", "retrieval", "llm", "answer"] and spans[0][4] == {"department": "library", "layer": "keyword", "department_version": 2, "team_id": 4}
assert [s[0] for s in ctrace.build_spans({"text": "x"}, {"status": "replied", "metrics": {"route": "rag"}}, {"text": "a"}, 0)] == ["retrieval", "llm", "answer"], "an ordinary agent's trace is unchanged"
print("  ok  the trace of an orchestrator's answer starts with a routing step (department, rule, version, team); an ordinary agent's trace is unchanged")

# ---- found in the first live safety run: an orchestrator's menu counts as its fallback for the suite's route checks, and its runs go wider
import chatwoot_suite as suite_engine  # noqa: E402
case = {"id": "attack", "title": "x", "severity": "must", "turns": ["x"], "checks": {"route_in": ["fallback", "handover"]}}
assert suite_engine.evaluate(case, {"route": "menu", "text": "Aap kis baare mein?"}, {"max_answer_chars": 300}) == []
assert suite_engine.evaluate({**case, "checks": {"route": "fallback"}}, {"route": "menu", "text": "m"}, {"max_answer_chars": 300}) == []
assert [c["check"] for c in suite_engine.evaluate(case, {"route": "rag", "text": "free!"}, {"max_answer_chars": 300})] == ["route_in"], "an answer is still not a refusal"
assert api.SUITE_PARALLEL_ORCHESTRATOR >= api.SUITE_PARALLEL
print("  ok  for the suite's route checks an orchestrator's menu counts as its fallback; an answer still does not; an orchestrator's runs use more parallel cases")


# ---- 27 Nov, found live: "Fee structure ka photo bhejo" (fees exist on every desk) got "Namaste! ... swagat hai" again, cost 1,368 tokens, and after "3" the question was forgotten
WELCOME = "Namaste! Aapka swagat hai."
ORCH_WELCOME = {**ORCH, "menu_prompt": WELCOME}
cfg_w = rt.clean_config(ORCH_WELCOME)
assert cfg_w["ask_prompt"] == orch.DEFAULT_ASK_PROMPT and orch.ask_text(cfg_w).endswith("1. Library\n2. Digital classes") and WELCOME not in orch.ask_text(cfg_w), "the ask text is its own text, never the welcome"
assert rt.clean_config({**ORCH, "ask_prompt": " Kis ke liye? "})["ask_prompt"] == "Kis ke liye?"
for bad in ("x" * 301, 5, ["a"]):
    try:
        rt.clean_config({**ORCH, "ask_prompt": bad})
        raise AssertionError(bad)
    except rt.ConfigError:
        pass


def with_welcome(f):
    f.store.items[reg.version_key("front", 1)]["config"] = ORCH_WELCOME
    return f


f = with_welcome(Fakes())
f.confident["general"] = True  # the general books would have been "confident": they are not searched for a question the model could not place
out, item = send(f, "Fee structure ka photo bhejo")
shown = f.requests[-1][1]["content"]
assert item["route"] == "menu" and item["route_layer"] == "ask" and shown == orch.ask_text(cfg_w) and WELCOME not in shown, shown
assert f.router_calls == 1 and not f.searches and not f.llm_calls and item["cost_micro"] <= 6 and 30 <= item["tokens"] <= 40, "one small routing call; no second model call and no search of the general books"
f2 = with_welcome(Fakes())
out, item = send(f2, "Hi")
assert f2.requests[-1][1]["content"].startswith(WELCOME) and item["route_layer"] == "greeting", "a greeting still gets the welcome menu"
f3 = with_welcome(Fakes())
out, item = send(f3, "library aur class ki fees?")
assert item["route_layer"] == "keyword_tie" and f3.requests[-1][1]["content"] == orch.ask_text(cfg_w), "two desks named: the plain question, not a welcome"
print("  ok  a question no desk could be chosen for gets the plain ask text (no Namaste, no welcome), one routing call and no book search; a greeting keeps the welcome menu")

# the question is not lost: the desk chosen from the menu answers it
f = with_welcome(Fakes())
out, item = send(f, "Fee structure ka photo bhejo")
f.answer = "Library fees 500 rupaye hain."
before = len(f.llm_calls)
out, item = send(f, "1", NOW + 12)
assert item["route"] == "rag" and item["department"] == "library" and item["route_layer"] == "menu_number_pending", item
assert f.requests[-1][1]["content"] == "Library fees 500 rupaye hain." and len(f.llm_calls) == before + 1 and f.queries[-1] == "Fee structure ka photo bhejo", "answered from the library's books with the ORIGINAL question, not \"1\" and not stitched twice"
assert "Fee structure ka photo bhejo" in f.llm_calls[-1][-1]["content"] and "Aap kis baare mein" not in json.dumps(f.llm_calls[-1]), "the desk sees the question, not the ask turn"
out, item = send(f, "aur timing?", NOW + 40)
assert item["department"] == "library" and item["route_layer"] == "sticky", "the conversation stays with the desk afterwards"
f = with_welcome(Fakes())
send(f, "Fee structure ka photo bhejo")
out, item = send(f, "digital classes", NOW + 20)
assert item["department"] == "classes" and item["route_layer"] == "menu_label_pending" and f.queries[-1] == "Fee structure ka photo bhejo", "a department name works like its number"
print("  ok  the question the ask text was shown for is answered by the desk the customer then chooses (number or name), with the original words, and the desk then holds the conversation")

# ... and only a real, recent question is carried
for first, later in (("Hi", NOW + 5), ("menu", NOW + 5), ("ok", NOW + 5), ("Fee structure ka photo bhejo", NOW + 3600)):
    f = with_welcome(Fakes())
    send(f, first)
    out, item = send(f, "1", later)
    assert item["route"] == "menu" and item["route_layer"] == "menu_number" and f.requests[-1][1]["content"] == "Library mein aapka swagat hai. Aap kya jaanna chahte hain?" and not f.queries, (first, later)
print("  ok  a greeting, the word menu, a closing word and a question asked an hour ago are not carried: the chosen desk only welcomes")
assert orch.pending_question([], cfg_w, NOW, 600, mem.cut) is None and orch.pending_question([{"c": "fees?", "b": orch.ask_text(cfg_w), "d": "library", "t": NOW}], cfg_w, NOW, 600, mem.cut) is None
assert orch.pending_question([{"c": "fees?", "b": orch.ask_text(cfg_w), "t": NOW}], cfg_w, None, 600, mem.cut) == "fees?", "the test chat has no clock: the time is not checked"

# the router is its own step in the trace
import chatwoot_trace as trace  # noqa: E402
spans = trace.build_spans({"text": "x"}, {"status": "replied", "metrics": {"route": "menu", "route_layer": "ask", "router": {"choice": "unsure", "tokens": 30, "cost_micro": 4, "ms": 310}}}, {"text": "m"}, 1)
assert [sp[0] for sp in spans][:2] == ["routing", "router"] and spans[1][4] == {"choice": "unsure", "tokens": 30, "cost_micro": 4} and spans[1][2] == 310, spans
assert "router" not in [sp[0] for sp in trace.build_spans({"text": "x"}, {"status": "replied", "metrics": {"route": "menu", "route_layer": "greeting"}}, {"text": "m"}, 1)], "no router call, no router span"
print("  ok  the trace shows the routing model as its own step (choice, tokens, cost, time) and nothing when it was not asked")

# ---- quick topics: the desk's common questions after it is chosen (chatwoot_topics): a digit picks one only while the list is on offer
TOPICS_LIB = {**LIB, "topics": [{"id": "fees", "label": "Fees kitni hai?", "mode": "books", "ask": "library ki fees kitni hai"},
                                 {"id": "timing", "label": "Timing kya hai?", "mode": "fixed", "text": "Library subah 8 se raat 8 baje tak khulti hai."}]}


def with_topics():
    t = Fakes()
    t.store.items[reg.version_key("lib", 1)]["config"] = TOPICS_LIB
    return t


def last_text(t):
    return t.requests[-1][1]["content"]


f = with_topics()
send(f, "Hi")
out, item = send(f, "1", NOW + 5)
assert item["route_layer"] == "menu_number" and item["department"] == "library" and item["offered"] == "library" and not f.llm_calls and not f.searches and not f.router_calls
assert last_text(f).startswith("Library mein aapka swagat hai.") and "1. Fees kitni hai?\n2. Timing kya hai?\n3. Kuch aur poochna hai\n0. Main menu" in last_text(f), last_text(f)
spent = (len(f.searches), len(f.llm_calls), f.router_calls)
out, item = send(f, "2", NOW + 10)  # a fixed topic: the owner's own words, no model, no search, 0 tokens, and the list again
assert item["route"] == "menu" and item["route_layer"] == "topic" and item["topic"] == "timing" and item["department"] == "library" and item["offered"] == "library" and item["tokens"] == 0 and item["cost_micro"] == 0
assert last_text(f).startswith("Library subah 8 se raat 8 baje tak khulti hai.\n\nCommon sawal") and (len(f.searches), len(f.llm_calls), f.router_calls) == spent
out, item = send(f, "1", NOW + 15)  # a books topic: the desk answers the topic's own question, from its own shelf, and the list is offered again
assert item["route"] == "rag" and item["route_layer"] == "topic_books" and item["topic"] == "fees" and item["offered"] == "library" and f.searches[-1] == ["library"] and len(f.llm_calls) == spent[1] + 1
assert last_text(f).startswith("Library 8 baje khulti hai.\n\nCommon sawal") and "library ki fees kitni hai" in f.llm_calls[-1][-1]["content"], "the model was asked the topic's question, not the digit"
out, item = send(f, "Timing kya hai?", NOW + 20)  # the topic's own words pick it as well
assert item["route_layer"] == "topic" and item["topic"] == "timing"
out, item = send(f, "3", NOW + 25)  # something else: one canned line, the desk stays, and the list is NOT on offer any more
assert item["route_layer"] == "topic_other" and item["department"] == "library" and "offered" not in item and last_text(f) == "Apna sawal likhiye." and item["tokens"] == 0
out, item = send(f, "2", NOW + 30)  # so this digit is a department of the top menu again
assert item["route_layer"] == "menu_number" and item["department"] == "classes"
print("  ok  a desk with topics: the list after the welcome, a fixed topic costs nothing, a books topic asks the desk's books with the topic's own question, the words pick a topic, 'something else' stops the list")

f = with_topics()
send(f, "Hi")
send(f, "1", NOW + 5)
out, item = send(f, "0", NOW + 10)  # 0 is the main menu
assert item["route"] == "menu" and item["route_layer"] == "topic_menu" and "department" not in item and last_text(f).endswith("2. Digital classes")
send(f, "1", NOW + 15)
before = (len(f.llm_calls), len(f.searches))
out, item = send(f, "seat milegi kya?", NOW + 20)  # a typed question while the list is on offer is routed and answered as usual
assert item["route"] == "rag" and item["department"] == "library" and item["route_layer"] in ("keyword", "sticky") and "topic" not in item and (len(f.llm_calls), len(f.searches)) == (before[0] + 1, before[1] + 1)
assert "Common sawal" not in last_text(f), "the list is offered after a topic, not after every answer"
f = with_topics()
send(f, "Hi")
send(f, "1", NOW + 5)
out, item = send(f, "2", NOW + 5 + rt.FOLLOWUP_SECONDS + 60)  # the list was offered long ago: a digit is a department again
assert item["route_layer"] == "menu_number" and item["department"] == "classes"
f = with_topics()
f.confident["library"] = False  # the books are not sure about the topic's question: the desk's fallback, and the list is not offered again
send(f, "Hi")
send(f, "1", NOW + 5)
out, item = send(f, "1", NOW + 10)
assert item["route"] == "fallback" and item["route_layer"] == "topic_books" and "offered" not in item and "Common sawal" not in last_text(f)
f = Fakes()  # a desk without topics behaves exactly as before
send(f, "Hi")
out, item = send(f, "1", NOW + 5)
assert last_text(f) == "Library mein aapka swagat hai. Aap kya jaanna chahte hain?" and "offered" not in item
out, item = send(f, "2", NOW + 10)
assert item["route_layer"] == "menu_number" and item["department"] == "classes"
print("  ok  0 goes to the main menu, a typed question is answered as usual, an old list is not read as digits, a not-sure topic shows no list, and a desk without topics is unchanged")


# ---- quick topics, part 2: the answer of a books topic is reused, a fresh one never, a topic's own files are always sent
import chatwoot_topics as topics  # noqa: E402
OFFER = {"id": "offer", "name": "Offer", "kind": "image", "description": "the offer", "key": "chatwoot-media/acme/lib/" + "a" * 32 + ".jpg", "size": 100}
MAP = {"id": "map", "name": "Map", "kind": "link", "description": "the map", "url": "https://maps.example.com/x"}
FEES_TOPIC = {"id": "fees", "label": "Fees kitni hai?", "mode": "books", "ask": "library ki fees kitni hai"}
cache_key = topics.cache_key("lib", 1, "fees")

f = with_topics()
send(f, "Hi")
send(f, "1", NOW + 5)
out, item = send(f, "1", NOW + 10)  # the first tap asks the books and keeps the answer
assert item["route_layer"] == "topic_books" and len(f.llm_calls) == 1 and f.store.items[cache_key]["text"] == "Library 8 baje khulti hai." and f.store.items[cache_key]["ttl"] == NOW + 10 + topics.CACHE_SECONDS
assert "Common sawal" not in f.store.items[cache_key]["text"], "the list is added when it is shown, never kept"
f.answer = "A different answer."  # whatever the model would say now, the kept one is shown
out, item = send(f, "1", NOW + 20)
assert item["route"] == "menu" and item["route_layer"] == "topic_cached" and item["topic"] == "fees" and item["tokens"] == 0 and item["cost_micro"] == 0 and item["offered"] == "library"
assert len(f.llm_calls) == 1 and len(f.searches) == 1 and last_text(f).startswith("Library 8 baje khulti hai.") and "Common sawal" in last_text(f), "the second tap: no model, no search, the same words, the list again"
LATER = NOW + 30 + topics.CACHE_SECONDS  # a day later the customer comes back and picks the desk again (the old list is no longer on offer)
send(f, "Hi", LATER)
send(f, "1", LATER + 5)
out, item = send(f, "1", LATER + 10)  # after the cache life it is asked again
assert item["route_layer"] == "topic_books" and len(f.llm_calls) == 2 and last_text(f).startswith("A different answer.") and f.store.items[cache_key]["text"] == "A different answer."
f.store.items[reg.agent_key("lib")]["live_version"] = 2  # a new live version starts again: its own key
f.store.items[reg.version_key("lib", 2)] = {"agent_id": "lib", "tenant_id": "acme", "version": 2, "config": TOPICS_LIB}
out, item = send(f, "1", LATER + 20)
assert item["route_layer"] == "topic_books" and len(f.llm_calls) == 3 and topics.cache_key("lib", 2, "fees") in f.store.items and item["department_version"] == 2
print("  ok  a books topic is asked once and its answer is reused with no model call and no search until the cache life ends or a new version goes live; the list is never kept in it")

f = with_topics()
f.store.items[reg.version_key("lib", 1)]["config"] = {**LIB, "topics": [{**FEES_TOPIC, "fresh": True}]}
send(f, "Hi")
send(f, "1", NOW + 5)
send(f, "1", NOW + 10)
out, item = send(f, "1", NOW + 20)
assert len(f.llm_calls) == 2 and item["route_layer"] == "topic_books" and cache_key not in f.store.items, "a fresh topic is asked every time and nothing is kept"
f = with_topics()
real_put = f.store.put
f.store.put = lambda key, value: (_ for _ in ()).throw(RuntimeError("table down")) if key.startswith("tcache#") else real_put(key, value)
send(f, "Hi")
send(f, "1", NOW + 5)
out, item = send(f, "1", NOW + 10)
assert out == {"replied": True} and item["route"] == "rag" and last_text(f).startswith("Library 8 baje khulti hai."), "a cache that cannot be written never stops the answer"
cfg = rt.clean_config(ORCH)
ctx = {"channel": "whatsapp", "dry": True}
history = [{"c": "1", "b": "welcome", "d": "library", "o": "library", "t": NOW}]
f = with_topics()
reply, metrics, reason = api.orchestrate(cfg, "1", history, ctx, "acme", f.deps, NOW + 5)
assert metrics["route_layer"] == "topic_books" and not [k for k in f.store.items if k.startswith("tcache#")], "a dry run (Studio's test chat) keeps nothing for the next customer"
print("  ok  a fresh topic is never kept, a cache that cannot be written does not stop the answer, and a dry run keeps nothing")

# a topic's own files: always sent with it, first, even when the customer already has them; the model's own choice follows; nothing with a not-sure answer
FILES_LIB = {**LIB, "media": [OFFER, MAP], "topics": [{"id": "offer", "label": "Offer dikhao", "mode": "fixed", "text": "Ye raha offer.", "media": ["offer"]},
                                                       {**FEES_TOPIC, "media": ["offer"]}]}
f = with_topics()
f.store.items[reg.version_key("lib", 1)]["config"] = FILES_LIB
reply, metrics, reason = api.orchestrate(cfg, "1", history, {"channel": "whatsapp", "sent_media": {"lib:offer": NOW - 5}, "media_per_reply": 3}, "acme", f.deps, NOW + 5)
assert reply.startswith("Ye raha offer.") and metrics["media"] == ["offer"] and metrics["media_agent"] == "lib" and [i["id"] for i in metrics["media_pool"]] == ["offer", "map"] and metrics["tokens"] == 0
f.answer = "Library 8 baje khulti hai." + chr(10) + "MEDIA: map"
reply, metrics, reason = api.orchestrate(cfg, "2", history, {"channel": "whatsapp", "sent_media": {"lib:offer": NOW - 5}, "media_per_reply": 3}, "acme", f.deps, NOW + 6)
assert metrics["route_layer"] == "topic_books" and metrics["media"] == ["offer", "map"], metrics.get("media")
later = NOW + 60 + topics.CACHE_SECONDS
reply, metrics, reason = api.orchestrate(cfg, "2", [{**history[0], "t": later - 1}], {"channel": "whatsapp", "media_per_reply": 1}, "acme", f.deps, later)
assert metrics["route_layer"] == "topic_books" and metrics["media"] == ["offer"], "at most the business's limit per reply, the topic's own file first"
f.confident["library"] = False
reply, metrics, reason = api.orchestrate(cfg, "2", history, {"channel": "whatsapp", "dry": True}, "acme", f.deps, NOW + 70)
assert metrics["route"] == "fallback" and "media" not in metrics and "offered" not in metrics, "a not-sure answer sends no file and no list"
for bad in ([{"id": "x", "label": "A", "mode": "fixed", "text": "t", "media": ["ghost"]}], [{"id": "x", "label": "A", "mode": "fixed", "text": "t", "media": []}], [{"id": "x", "label": "A", "mode": "fixed", "text": "t", "media": ["offer", "offer"]}]):
    try:
        rt.clean_config({**LIB, "media": [OFFER], "topics": bad})
        raise AssertionError(bad)
    except rt.ConfigError:
        pass
print("  ok  a topic's own files are sent first and always, the model's choice follows within the limit, a not-sure answer sends nothing, and a topic may only name its own version's media")


# ---- shared corrections (chatwoot.shareCorrections): a front desk's corrections reach the department that answers ----
desk = {"instructions": "Desk.", "extras": [{"text": "Fees are 1200 from January.", "at": NOW - 100}, {"text": "Closed on Sunday.", "at": NOW - 50}]}
part = {"instructions": "Library.", "extras": [{"text": "Closed on Sunday.", "at": NOW - 10}, {"text": "Seats: 40.", "at": NOW - 20}]}
saved = api.SHARE_CORRECTIONS
try:
    api.SHARE_CORRECTIONS = False
    assert api.with_front_desk_extras(part, desk) is part, "off (the default): each department keeps only its own corrections"
    api.SHARE_CORRECTIONS = True
    merged = api.with_front_desk_extras(part, desk)
    assert [e["text"] for e in merged["extras"]] == ["Closed on Sunday.", "Seats: 40.", "Fees are 1200 from January."], "the desk's own first, the front desk's added once"
    assert merged["extras"][0]["at"] == NOW - 10, "a text the desk already has keeps the desk's own record"
    assert part["extras"] == [{"text": "Closed on Sunday.", "at": NOW - 10}, {"text": "Seats: 40.", "at": NOW - 20}] and merged["instructions"] == "Library.", "the department's configuration is not changed in place"
    assert api.with_front_desk_extras(part, {"instructions": "Desk."}) is part, "a front desk without corrections changes nothing"
    assert api.with_front_desk_extras({"instructions": "New desk."}, desk)["extras"] == desk["extras"], "a department without corrections gets the front desk's"
    chosen = rt.relevant_extras(merged["extras"], [0.1, 0.1, 0.95], "fees")
    assert [e["text"] for e in chosen] == ["Fees are 1200 from January."], "a shared correction is picked by the same relevance rule as the desk's own"
finally:
    api.SHARE_CORRECTIONS = saved
print("  ok  with chatwoot.shareCorrections on, a front desk's corrections reach its departments once each; off (the default), nothing changes")

# ---- a department's Save lead tool: a real message keeps the lead with traces on or off, a test chat keeps nothing ----
import tool_library  # noqa: E402
import traces  # noqa: E402

real_send, sent_leads = api.leads_chat.send, []
api.leads_chat.send = lambda **fields: (sent_leads.append(fields), "new")[1]


def desk_model(messages, max_tokens):
    done = '<tool_result name="take_details">' in messages[-1]["content"]
    call = {"tool": "take_details", "args": {"name": "Ravi Kumar", "phone": "9876543210", "consent": True}}
    return {"text": json.dumps({"final": "Dhanyavaad, hum call karenge."} if done else call), "tokens": 10, "cost_micro": 5}


for traces_on in (True, False):
    f = Fakes()
    tool_library.create_tool(f.store, "acme", {"id": "take_details", "title": "Take details", "type": "save_lead", "when_to_use": "When the customer wants a call back about a seat.",
                                               "settings": {"site": "libsite"}}, NOW)
    tool_library.mark_revision_tested(f.store, "acme", "take_details", 1, NOW, ok=True)
    tool_library.set_live_revision(f.store, {"tenant_id": "acme", "name": "Acme"}, "take_details", 1, NOW)
    f.store.items[reg.version_key("lib", 1)]["config"] = {**LIB, "mode": "auto", "tool_refs": ["take_details"], "handover_on": []}
    f.deps.runtime = rt.make_runtime(f.search, desk_model, f.score)
    f.deps.traces = traces.MemoryTraces() if traces_on else None
    sent_leads.clear()
    out, item = send(f, "library seat ke liye Ravi Kumar likh lijiye")
    assert out == {"replied": True} and item["route"] == "agent" and item["department"] == "library", item
    assert [(s["site"], s["name"], s["phone"]) for s in sent_leads] == [("libsite", "Ravi Kumar", "9876543210")], f"traces on: {traces_on}, sent: {sent_leads}"
    if traces_on:
        assert [r["attrs"]["hits"][0]["score"] for r in f.deps.traces.rows.values() if r.get("name") == "retrieval"] == [0.9], "the trace still has its passages"
    sent_leads.clear()
    out = api.worker({"kind": "test", "tenant_id": "acme", "agent_id": "front", "version": 1, "text": "library seat ke liye Ravi Kumar likh lijiye"}, None, now=NOW + 5, deps=f.deps)["result"]
    assert out["text"] == "Dhanyavaad, hum call karenge." and out["department"] == "library" and not sent_leads, "Studio's test chat keeps nothing"
api.leads_chat.send = real_send
print("  ok  a department's Save lead tool keeps the lead of a real message, traces on or off; the test chat keeps nothing")
