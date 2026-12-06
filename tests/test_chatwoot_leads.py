"""Lead & intent analytics (P1 classifier, P2 DynamoDB aggregates + lead records + Chatwoot sync, P4 DPDP deletion & alarm)."""
import hashlib
import io
import json
import os
import re
import sys
import time
from contextlib import redirect_stdout

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
sys.path.insert(0, os.path.join(root, "tools"))

import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_core as core  # noqa: E402
import chatwoot_ctl as ctl  # noqa: E402
import chatwoot_leads as leads  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
from chatwoot_store import MemoryStore  # noqa: E402

NOW = 1_800_000_000
TOKEN = "test-only-token-lead123XYZ"
SECRET = "test-only-secret-lead123XYZ"
EMAIL_DOMAIN = "example.org"
api.BASE_URL = "https://chat.example.org"
api.AUTH_STYLE = "bearer"


# ---- 1. P1 deterministic classifier across English, Hindi script, and Hinglish ----
cases = [
    ("What is the fee for class 10?", "price", False),
    ("फीस कितनी है सर?", "price", False),
    ("Kitna paisa lagega monthly?", "price", False),
    ("What are the batch timings tomorrow?", "availability", False),
    ("कितने बजे क्लास होती है?", "availability", False),
    ("Kal class kab hai?", "availability", False),
    ("Where is your institute address?", "info", False),
    ("सिलेबस क्या है इस कोर्स का?", "info", False),
    ("Jaankari chahiye kaun se documents lagenge", "info", False),
    ("I want to book a demo seat tomorrow", "visit_or_book", True),
    ("मुझे कल एडमिशन लेना है", "visit_or_book", True),
    ("Mujhe kal visit karna hai", "visit_or_book", True),
    ("Call me at 9876543210 please", "contact_share", True),
    ("मेरा नंबर 9876543210 है", "contact_share", True),
    ("Mera number le lo: asha" + chr(64) + EMAIL_DOMAIN, "contact_share", True),
    ("This service is worst, no response", "complaint", False),
    ("आपने गलत जानकारी दी है शिकायत करनी है", "complaint", False),
    ("Bekar service hai paise barbad", "complaint", False),
    ("Can I talk to a human agent?", "human_request", False),
    ("मुझे किसी इंसान से बात करनी है", "human_request", False),
    ("Sir se baat karwa dijiye", "human_request", False),
    ("Namaste", "other", False),
    ("Thanks!", "other", False),
]
for text, expected_label, expected_lead in cases:
    out = leads.classify_message(text)
    assert out["label"] == expected_label and out["is_lead_signal"] is expected_lead, (text, out, expected_label)
print("  ok  classifier handles all 8 labels across English, Hindi, and Hinglish")


# ---- 2. Core webhook contact_id extraction and contact custom attributes request ----
assert core.contact_id_of({"sender": {"id": 42, "type": "contact"}}) == 42
assert core.contact_id_of({"sender": {"id": 42, "type": "agent_bot"}}) is None
assert core.contact_id_of({"conversation": {"contact_inbox": {"contact_id": 77}}}) == 77
assert core.contact_id_of({"conversation": {"meta": {"sender": {"id": 88}}}}) == 88
url, headers, body = core.contact_attributes_request("https://chat.example.org", "bearer", TOKEN, 1, 42, {"interest": "visit_or_book", "last_topic": "demo", "lead_status": "warm"})
assert url == "https://chat.example.org/api/v1/accounts/1/contacts/42"
assert headers["Authorization"] == "Bearer " + TOKEN
assert json.loads(body) == {"custom_attributes": {"interest": "visit_or_book", "last_topic": "demo", "lead_status": "warm"}}
print("  ok  contact_id extraction and Chatwoot custom_attributes request shape")


# ---- 3. Salted hashing, cross-tenant isolation, window aggregation, zero text in ChatwootTable ----
store = MemoryStore()
h1 = leads.contact_hash_for(store, "acme", 9, NOW)
h2 = leads.contact_hash_for(store, "acme", 9, NOW)
h_other = leads.contact_hash_for(store, "beta", 9, NOW)
assert re.fullmatch(r"ch_[0-9a-f]{12}", h1) and h1 == h2 and h1 != h_other, "per-tenant salted hash differs across tenants"

# Write turns across month boundary and non-lead vs warm vs hot progression
day_prev = NOW - 10 * 86400
leads.record_turn(store, "acme", "shop", 9, "What are the batch timings?", route="rag", trace_id="tr_1111222233334444", now=day_prev)
leads.record_turn(store, "acme", "shop", 9, "I want to book a demo tomorrow", route="handover", handover_reason="warm_lead", trace_id="tr_aaaabbbbccccdddd", now=NOW - 2 * 86400)
leads.record_turn(store, "acme", "shop", 15, "Where is the fee details?", route="fallback", now=NOW - 10)
leads.record_turn(store, "acme", "shop", 9, "My number is 9876543210", route="handover", handover_reason="warm_lead", trace_id="tr_0000111122223333", now=NOW)

dumped = json.dumps(store.items)
assert "9876543210" not in dumped and "What are the batch timings?" not in dumped and "I want to book" not in dumped, "raw message text and phone never enter ChatwootTable"

a30 = leads.get_analytics(store, "acme", "shop", days=30, now=NOW)
assert a30["source"] == "platform" and a30["platform_ready"] is True
assert a30["totals"] == {"messages": 4, "answered": 1, "fallback": 1, "handover": 2, "lead_signals": 2}, a30["totals"]
assert a30["unanswered"][0]["label"] == "contact_share" and a30["unanswered"][0]["question"] == ""

a7 = leads.get_analytics(store, "acme", "shop", days=7, now=NOW)
assert a7["totals"]["messages"] == 3, "7-day filter excludes turn from 10 days ago"

# Fake traces table join restores masked question text cleanly
class FakeTraces:
    def get(self, pk, sk):
        if pk == "t#cw:acme#tr_0000111122223333" and sk == "summary":
            return {"s": pk, "app": "cw:acme", "agent": "shop", "route": "handover", "status": "replied"}
        return None

    def spans(self, pk):
        if pk == "t#cw:acme#tr_0000111122223333":
            return [{"name": "retrieval", "attrs": {"query": "My number is [phone]"}}]
        return []


a7_joined = leads.get_analytics(store, "acme", "shop", days=7, now=NOW, trace_store=FakeTraces())
assert a7_joined["unanswered"][0]["question"] == "My number is [phone]"

listed = leads.list_leads(store, "acme", "shop", now=NOW)
assert len(listed["leads"]) == 1 and listed["leads"][0]["contact_hash"] == h1
assert listed["leads"][0]["status"] == "hot" and listed["leads"][0]["chatwoot_contact_id"] == 9
assert "visit_or_book" in listed["leads"][0]["labels"] and "contact_share" in listed["leads"][0]["labels"]
assert not leads.list_leads(store, "beta", "shop", now=NOW)["leads"], "tenant isolation enforced"
assert not leads.list_leads(store, "acme", "shop", status="new", now=NOW)["leads"]
assert len(leads.list_leads(store, "acme", "shop", status="hot", now=NOW)["leads"]) == 1
print("  ok  salted lead hashing, window totals, traces question join, and tenant isolation")


# ---- 4. Worker post-reply flow + Chatwoot contact attribute sync + non-fatal resilience ----
class WorkerFakes:
    def __init__(self):
        self.store = MemoryStore()
        self.store.claim(reg.tenant_key("acme"), {"tenant_id": "acme", "enabled": True, "key_hash": "x", "agents": ["shop"], "rev": 1})
        self.store.claim(reg.agent_key("shop"), {"tenant_id": "acme", "agent_id": "shop", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 1, "versions": 1, "rev": 1})
        self.store.claim(reg.version_key("shop", 1), {"agent_id": "shop", "tenant_id": "acme", "version": 1,
                                                      "config": {"instructions": "Be brief.", "language": "en", "collections": ["faq"], "fallback_text": "Sorry", "max_answer_chars": 300, "mode": "rag"},
                                                      "published_at": 1})
        self.requests = []
        self.answers = []
        self.runtime = rt.make_runtime(
            lambda t, c, q: {"hits": [{"doc": "d", "title": "FAQ", "page": 1, "page_end": 1, "section": "Fees", "text": "Course fee is 1000.", "vector": 0.9, "collection": "faq"}],
                             "confident": True, "tokens": 10, "cost_micro": 2, "missing": []},
            lambda msgs, max_tokens: {"text": "The fee is 1000.", "model": "m", "tokens": 20, "cost_micro": 5},
        )
        self.deps = api.Deps(self.store, api.Secrets(lambda n: json.dumps({"api_token": TOKEN, "account_id": 1}), api.credentials_of),
                             http=self.http, registry=reg.Registry(self.store, ttl=0), runtime=self.runtime)

    def http(self, url, headers, body, timeout, method="POST"):
        self.requests.append((method, url, headers, body, timeout))
        if self.answers:
            ans = self.answers.pop(0)
            if isinstance(ans, Exception):
                raise ans
            return ans
        return 200, b'{"id": 9001}'


wf = WorkerFakes()
wf.store.items["msg#shop#501"] = {"pk": "msg#shop#501", "status": "received", "message_id": 501}
wf.answers = [(200, b'{"id": 9001}'), (200, b'{"id": 9002}'), (200, b'{}'), (403, b'{"error": "forbidden"}')]
# Warm lead handover triggers 3 handover requests + 1 PATCH contact custom_attributes (rejected 403 -> still replies OK!)
res = api.worker({"agent_id": "shop", "message_id": 501, "conversation_id": 12, "account_id": 1, "inbox_id": 3, "contact_id": 55,
                  "text": "I want to book a demo tomorrow"}, None, now=NOW, deps=wf.deps)
assert res == {"replied": True}
assert len(wf.requests) == 4 and wf.requests[-1][0] == "PATCH" and wf.requests[-1][1].endswith("/api/v1/accounts/1/contacts/55")
attrs_sent = json.loads(wf.requests[-1][3])["custom_attributes"]
assert attrs_sent["interest"] == "visit_or_book" and attrs_sent["lead_status"] == "warm"

# Broken lead store write emits LeadWriteErrors metric without breaking reply
wf2 = WorkerFakes()
wf2.store.items["msg#shop#502"] = {"pk": "msg#shop#502", "status": "received", "message_id": 502}
orig_record = leads.record_turn
leads.record_turn = lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("ddb down"))
captured = io.StringIO()
try:
    with redirect_stdout(captured):
        res2 = api.worker({"agent_id": "shop", "message_id": 502, "conversation_id": 12, "account_id": 1, "inbox_id": 3, "contact_id": 55,
                           "text": "What is the fee?"}, None, now=NOW, deps=wf2.deps)
finally:
    leads.record_turn = orig_record
assert res2 == {"replied": True} and "LeadWriteErrors" in captured.getvalue()
print("  ok  worker updates Chatwoot contact attributes safely and emits LeadWriteErrors metric on write error")


# ---- 5. Admin HTTP routes (/analytics, /leads, DELETE /leads/<hash>) + DPDP audit + CLI leads-delete ----
key, khash = reg.new_service_key("acme")
store.put(reg.tenant_key("acme"), {"tenant_id": "acme", "enabled": True, "key_hash": khash, "agents": ["shop"], "rev": 1, "gateway": False,
                                   "members": [{"email": "owner" + chr(64) + EMAIL_DOMAIN, "role": "owner"}]})
store.put(reg.agent_key("shop"), {"tenant_id": "acme", "agent_id": "shop", "account_id": 1, "inbox_ids": [3], "enabled": True, "live_version": 1, "versions": 1, "rev": 1})

other_key, other_hash = reg.new_service_key("beta")
store.put(reg.tenant_key("beta"), {"tenant_id": "beta", "enabled": True, "key_hash": other_hash, "agents": [], "rev": 1})


def admin_call(method, path, auth_key=key, query=None):
    ev = {
        "rawPath": path,
        "requestContext": {"http": {"method": method}},
        "headers": {"Authorization": f"Bearer {auth_key}"},
        **({"queryStringParameters": query} if query else {}),
    }
    resp = admin.handler(ev, None, now=NOW, store=store, trace_store=FakeTraces())
    return resp["statusCode"], json.loads(resp["body"])


st, body = admin_call("GET", "/admin/agents/shop/analytics", query={"days": "7"})
assert st == 200 and body["totals"]["messages"] == 3 and body["source"] == "platform"
assert admin_call("GET", "/admin/agents/shop/analytics", query={"days": "abc"})[0] == 400
assert admin_call("GET", "/admin/agents/shop/analytics", auth_key=other_key)[0] == 404

st, lbody = admin_call("GET", "/admin/agents/shop/leads", query={"status": "hot"})
assert st == 200 and len(lbody["leads"]) == 1 and lbody["leads"][0]["contact_hash"] == h1
assert admin_call("GET", "/admin/agents/shop/leads", query={"status": "bad"})[0] == 400

assert admin_call("DELETE", f"/admin/agents/shop/leads/{h1}", auth_key=other_key)[0] == 404
assert admin_call("DELETE", "/admin/agents/shop/leads/badhash")[0] == 400
st, dbody = admin_call("DELETE", f"/admin/agents/shop/leads/{h1}")
assert st == 200 and dbody == {"deleted": h1}
assert admin_call("DELETE", f"/admin/agents/shop/leads/{h1}")[0] == 404
assert not admin_call("GET", "/admin/agents/shop/leads")[1]["leads"]

# CLI leads-delete dry-run vs --yes for tenant wipe
lines = []
assert ctl.main(["leads-delete", "acme", "--agent", "shop"], store=store, out=lines.append, now=NOW) == 0
assert "would be removed" in lines[-1]
assert any(k.startswith("intentagg#acme#shop#") for k in store.items)
assert ctl.main(["leads-delete", "acme", "--agent", "shop", "--yes"], store=store, out=lines.append, now=NOW) == 0
assert not any(k.startswith("intentagg#acme#shop#") or k.startswith("lead#acme#shop#") or k.startswith("leadidx#acme#shop") for k in store.items)
print("  ok  admin analytics/leads/DELETE routes and CLI DPDP leads-delete work with strict tenant isolation")
