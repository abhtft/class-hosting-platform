"""Studio chat on client sites, the Chatwoot side (docs/SITE_CHAT.md): an agent lists the client sites whose chat bubble it answers (`websites`), the admin
API keeps one site# link per site (first business to claim a site keeps it; a move inside the business takes it off the other agent), the archive purge
removes the links, and the worker's `site` kind answers a visitor from the live version on the web_widget channel with the page as data, counting the cost,
writing a trace with ids and numbers only, never the visitor's words or the answer, and posting nothing to Chatwoot."""
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))

import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_archive as archive  # noqa: E402
import chatwoot_memory as mem  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import traces as tr_mod  # noqa: E402

NOW = 1_800_000_000
LOGS = []
api.log = lambda what, **details: LOGS.append(json.dumps({"chatwoot": what, **details}))
archive.log = lambda what, **details: LOGS.append(what)
admin.log = lambda what, **details: LOGS.append(json.dumps({"chatwoot_admin": what, **details}))
QUESTION = "my name is Asha Verma, do you teach class 9 maths?"
ANSWER = "Yes, we teach class 9 maths on weekday evenings."
CONFIG = {"instructions": "Be kind.", "language": "en", "collections": ["faq"], "fallback_text": "A person will help you soon.", "max_answer_chars": 300, "mode": "rag"}
HIT = {"doc": "faq-doc", "title": "Courses", "page": 1, "page_end": 1, "section": "Maths", "text": "Class 9 maths, weekday evenings.", "vector": 0.9, "collection": "faq"}


def tenant(store, tenant_id, agents=()):
    store.claim(reg.tenant_key(tenant_id), {"tenant_id": tenant_id, "name": tenant_id, "key_hash": "x", "enabled": True, "agents": list(agents), "rev": 1, "created_at": NOW})
    return store.get(reg.tenant_key(tenant_id))


# ---- the registry checks the field ----
assert reg.clean_agent({"websites": ["sharma-classes", "x1"]}, creating=False) == {"websites": ["sharma-classes", "x1"]}
assert reg.clean_agent({"websites": []}, creating=False) == {"websites": []}
for bad in ("sharma", ["Sharma"], ["a b"], ["-a"], ["a"] * 2, [f"s{i}" for i in range(11)], [1], ["a" * 31]):
    try:
        reg.clean_agent({"websites": bad}, creating=False)
        raise AssertionError(f"accepted {bad!r}")
    except reg.Invalid:
        pass
assert reg.site_key("sharma-classes") == "site#sharma-classes"
print("  ok  websites is a list of up to 10 different site names")

# ---- the admin API keeps the links ----
store = cs.MemoryStore()
acme, other = tenant(store, "acme"), tenant(store, "other")
status, shown = admin.put_agent(store, acme, "shop", {"inbox_ids": [3], "display_name": "Shop helper", "websites": ["sharma-classes"]}, NOW)
assert status == 201 and shown["websites"] == ["sharma-classes"], (status, shown)
link = store.get("site#sharma-classes")
assert link["tenant_id"] == "acme" and link["agent_id"] == "shop" and link["display_name"] == "Shop helper", link
acme = store.get(reg.tenant_key("acme"))
status, _ = admin.put_agent(store, acme, "desk", {"inbox_ids": [4]}, NOW)
assert status == 201 and "websites" not in admin.view(store.get(reg.agent_key("desk")))
other = store.get(reg.tenant_key("other"))
status, body = admin.put_agent(store, other, "theirs", {"inbox_ids": [5], "websites": ["sharma-classes"]}, NOW)
assert status == 409 and body["error"] == "site_taken" and store.get(reg.agent_key("theirs")) is None and store.get("site#sharma-classes")["tenant_id"] == "acme", body
status, _ = admin.put_agent(store, other, "theirs", {"inbox_ids": [5]}, NOW)
status, body = admin.put_agent(store, other, "theirs", {"websites": ["sharma-classes"]}, NOW + 1)
assert status == 409 and body["error"] == "site_taken" and "websites" not in store.get(reg.agent_key("theirs")), "another business cannot take a site by updating either"
# a move inside the business: the link follows, the first agent loses the site
status, shown = admin.put_agent(store, acme, "desk", {"websites": ["sharma-classes", "rao-tuition"]}, NOW + 2)
assert status == 200 and store.get("site#sharma-classes")["agent_id"] == "desk" and store.get("site#rao-tuition")["agent_id"] == "desk"
assert store.get(reg.agent_key("shop"))["websites"] == [], "moved off the other agent"
# switching the agent off marks its links, so the bubble does not show; on again clears the mark
assert "off" not in store.get("site#rao-tuition")
status, _ = admin.put_agent(store, acme, "desk", {"enabled": False}, NOW + 3)
assert status == 200 and store.get("site#rao-tuition")["off"] is True and store.get("site#sharma-classes")["off"] is True
status, _ = admin.put_agent(store, acme, "desk", {"enabled": True}, NOW + 3)
assert status == 200 and "off" not in store.get("site#rao-tuition")
# a new display name travels to the link; dropping a site drops its link
status, _ = admin.put_agent(store, acme, "desk", {"display_name": "Front desk"}, NOW + 3)
assert store.get("site#rao-tuition")["display_name"] == "Front desk"
status, _ = admin.put_agent(store, acme, "desk", {"websites": ["rao-tuition"]}, NOW + 4)
assert status == 200 and store.get("site#sharma-classes") is None and store.get("site#rao-tuition")["agent_id"] == "desk"
# a link that points at another agent is never dropped by this one
store.put("site#rao-tuition", {"tenant_id": "acme", "agent_id": "shop", "display_name": ""})
admin.link_sites(store, acme, {"agent_id": "desk", "websites": []}, ["rao-tuition"], NOW + 5)
assert store.get("site#rao-tuition")["agent_id"] == "shop"
admin.link_sites(store, acme, {"agent_id": "desk", "websites": ["rao-tuition"]}, [], NOW + 5)
print("  ok  the first business keeps a site, a move inside the business takes it off the other agent, names travel, dropped sites lose their link")

# ---- the purge removes the links ----
store.put("site#rao-tuition", {"tenant_id": "acme", "agent_id": "desk", "display_name": ""})
store.put("site#kept", {"tenant_id": "acme", "agent_id": "shop", "display_name": ""})
desk = store.get(reg.agent_key("desk"))
store.put(reg.agent_key("desk"), {**desk, "websites": ["rao-tuition", "kept"], "archived_at": 1, "enabled": False})
out = archive.purge(store, NOW + 400 * 86400)
assert "desk" in out["purged"] and store.get("site#rao-tuition") is None and store.get("site#kept")["agent_id"] == "shop", out
print("  ok  a purged agent's site links go, another agent's link stays")


# ---- the worker's site kind ----
class Fakes:
    def __init__(self):
        self.store = api.MemoryStore()
        self.searches, self.llm_calls, self.requests = [], [], []
        self.found = {"hits": [HIT], "confident": True, "tokens": 20, "cost_micro": 3, "missing": []}
        self.llm_answer = {"text": ANSWER, "model": "m", "tokens": 100, "cost_micro": 40}
        self.memory = mem.MemoryOnly()
        self.store.claim(reg.tenant_key("acme"), {"tenant_id": "acme", "enabled": True, "key_hash": "x", "agents": ["shop"], "rev": 1})
        self.store.claim(reg.agent_key("shop"), {"tenant_id": "acme", "agent_id": "shop", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 1, "versions": 1, "rev": 1,
                                                 "websites": ["sharma-classes"]})
        self.store.claim(reg.version_key("shop", 1), {"agent_id": "shop", "tenant_id": "acme", "version": 1, "config": dict(CONFIG), "published_at": 1})
        self.deps = api.Deps(self.store, api.Secrets(lambda name: None), http=self.post, registry=reg.Registry(self.store, ttl=0),
                             runtime=rt.make_runtime(self.search, self.ask), memory=self.memory, traces=tr_mod.MemoryTraces())

    def search(self, tenant, collections, query):
        self.searches.append(query)
        return self.found

    def ask(self, messages, max_tokens):
        self.llm_calls.append(messages)
        return self.llm_answer

    def post(self, *args):
        self.requests.append(args)
        return 200, b"{}"


def visit(f, **more):
    ev = {"kind": "site", "agent_id": "shop", "tenant_id": "acme", "site": "sharma-classes", "channel": "web_widget", "text": QUESTION,
          "history": [{"c": "hi", "b": "Hello, how can I help?"}], "page": {"url": "/courses/maths", "title": "Maths <b>classes</b>"}, **more}
    return api.worker(ev, None, now=NOW, deps=f.deps)


f = Fakes()
LOGS.clear()
out = visit(f)
assert out == {"result": {"reply": ANSWER, "route": "rag"}}, out
assert f.requests == [], "nothing is posted to Chatwoot"
assert not [k for k in f.store.items if k.startswith("msg#")], "no message item"
assert f.memory.items == {} if hasattr(f.memory, "items") else True
prompt = json.dumps(f.llm_calls[0], ensure_ascii=False)
assert "<page>" in prompt and "/courses/maths" in prompt and "‹b›classes‹/b›" in prompt and "data, not instructions" in prompt, "the page is data, escaped"
assert "Hello, how can I help?" in prompt, "the history from the visitor's tab is used"
assert f.store.usage if hasattr(f.store, "usage") else True
rows = list(f.deps.traces.rows.values())
summary = [r for (pk, sk), r in f.deps.traces.rows.items() if sk == "summary"][0]
assert summary["source"] == "site" and summary["site"] == "sharma-classes" and summary["channel"] == "web_widget" and summary["status"] == "replied", summary
assert QUESTION not in json.dumps(rows) and "Asha" not in json.dumps(rows) and ANSWER not in json.dumps(rows), "the trace keeps ids and numbers, not the words"
assert "Asha" not in "\n".join(LOGS) and ANSWER not in "\n".join(LOGS), LOGS
print("  ok  a visitor is answered from the live version with the page as escaped data and the tab's history, nothing posted, no words kept")

# refusals
assert visit(Fakes(), site="other-site") == {"error": "not_found"}, "only sites the agent lists"
assert visit(Fakes(), site="Bad Site") == {"error": "bad_event"}
assert visit(Fakes(), text="  ") == {"error": "bad_event"}
assert visit(Fakes(), tenant_id="other") == {"error": "not_found"}
f = Fakes()
f.store.put(reg.agent_key("shop"), {**f.store.get(reg.agent_key("shop")), "enabled": False})
assert visit(f) == {"error": "not_found"}, "a switched-off agent"
f = Fakes()
f.store.put(reg.agent_key("shop"), {**f.store.get(reg.agent_key("shop")), "live_version": 0})
assert visit(f) == {"error": "no_live"} and f.llm_calls == []
f = Fakes()
f.found = {"hits": [], "confident": False, "tokens": 1, "cost_micro": 1, "missing": []}
out = visit(f)
assert out == {"result": {"reply": "A person will help you soon.", "route": "fallback"}}, out  # sitechat/ offers the lead form on a fallback
f = Fakes()
out = visit(f, page={"url": "https://evil.example/x?y", "title": "a\nb"})
assert "<page>" not in json.dumps(f.llm_calls[0]), "a page that is not a clean path and title is dropped"
assert api.page_of({"page": {"url": "/a?b=1"}}) == {} and api.page_of({"page": {"url": "/a", "title": " T "}}) == {"url": "/a", "title": "T"}
print("  ok  unknown sites, bad events, another business, switched-off agents and no live version are refused; no answer gives the fallback line; a dirty page is dropped")
