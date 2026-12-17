"""Unit tests for the new portal's lead summaries (lambda/leads_summary.py and its routes in lambda/leads.py). Off unless LeadsSummaryEnabled."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", LEADS_TABLE="leads")
os.environ.pop("LEADS_SUMMARY_ENABLED", None)
os.environ.pop("SITE_CHAT_URL", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import leads  # noqa: E402
import leads_summary  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
DAY = 86400
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
leads._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})


def call(method, path, body=None, session=None, now=T0, query=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    if query:
        event["queryStringParameters"] = query
    with contextlib.redirect_stdout(io.StringIO()):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


_, body = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]


def put(n, slug, created, status="new", utm=None, ref=None):
    leads._store.put({"pk": f"lead#{slug}#{created:010d}#cafe{n:04d}", "kind": "lead", "slug": slug, "created_at": created, "updated_at": created,
                      "name": f"Lead {n}", "phone": "", "email": "", "status": status, "utm": utm or {}, "ref": ref, "tags": [], "notes": "", "visits": 1})
    return f"{slug}~{created:010d}~cafe{n:04d}"


first = put(1, "asha", T0 - 2 * DAY, utm={"utm_source": "instagram"})
put(2, "asha", T0 - 2 * DAY + 60, status="won")
put(3, "ben", T0 - 40 * DAY, ref="google.com")
put(4, "ben", T0 - 3600)

# ---- off by default: both routes say so, and a status change is not stamped ----
assert call("GET", "/api/admin/leads/summary", session=admin) == (200, {"enabled": False})
assert call("GET", "/api/admin/leads/chat", session=admin) == (200, {"enabled": False})
status, out = call("POST", f"/api/admin/leads/{first}", {"status": "contacted"}, admin, now=T0 - DAY)
assert status == 200 and out["lead"]["status"] == "contacted" and out["lead"]["status_at"] is None, out
call("POST", f"/api/admin/leads/{first}", {"status": "new"}, admin, now=T0 - DAY)
status, _ = call("GET", "/api/admin/leads/summary")
assert status == 401, "teacher only"

# ---- on: a real status change is stamped (the same status again is not) ----
os.environ["LEADS_SUMMARY_ENABLED"] = "true"
status, out = call("POST", f"/api/admin/leads/{first}", {"status": "contacted"}, admin, now=T0 - DAY)
assert out["lead"]["status_at"] == {"contacted": T0 - DAY}, out
status, out = call("POST", f"/api/admin/leads/{first}", {"status": "contacted", "notes": "called"}, admin, now=T0)
assert out["lead"]["status_at"] == {"contacted": T0 - DAY}, "no change of status, no new stamp"
status, out = call("POST", f"/api/admin/leads/{first}", {"tags": "hot"}, admin, now=T0)
assert out["lead"]["status_at"] == {"contacted": T0 - DAY}
status, listed = call("GET", "/api/admin/leads", session=admin)
assert next(lead for lead in listed["leads"] if lead["id"] == first)["status_at"] == {"contacted": T0 - DAY}

# ---- the summary: exact counts, per day for the window, sources, first contact time ----
status, s = call("GET", "/api/admin/leads/summary", session=admin, query={"days": "7"})
assert status == 200 and s["enabled"] and s["available"], s
assert s["total"] == 4
assert s["statuses"]["contacted"] == 1 and s["statuses"]["won"] == 1 and s["statuses"]["new"] == 2 and s["statuses"]["spam"] == 0
assert s["sources"] == {"instagram": 1, "direct": 2, "google.com": 1}, s["sources"]
assert len(s["days"]) == 7 and s["days"] == sorted(s["days"], key=lambda d: d["day"])
assert sum(d["count"] for d in s["days"]) == 3, "the lead 40 days ago is outside the window"
assert s["contact"] == {"measured": 1, "median_hours": 24.0}, s["contact"]
status, s = call("GET", "/api/admin/leads/summary", session=admin, query={"slug": "ben"})
assert s["total"] == 2 and len(s["days"]) == 30
assert call("GET", "/api/admin/leads/summary", session=admin, query={"days": "0"})[0] == 400
assert call("GET", "/api/admin/leads/summary", session=admin, query={"days": str(leads_summary.MAX_DAYS + 1)})[0] == 400
assert call("GET", "/api/admin/leads/summary", session=admin, query={"days": "x"})[0] == 400
assert call("GET", "/api/admin/leads/summary", session=admin, query={"slug": "Bad Name"})[0] == 400

# ---- site chat counters: none without the chat installed ----
status, c = call("GET", "/api/admin/leads/chat", session=admin)
assert c == {"enabled": True, "available": False, "agents": []}, c

# ---- with the chat: one row per agent, counts by status from the hashed index, only sites with the bubble on ----
os.environ["SITE_CHAT_URL"] = "https://chat.example.com"
_, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha"}, admin)
_, made2 = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Ben"}, admin)
_, made3 = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Chitra"}, admin)
for m in (made, made2):
    item = portal.db().get(f"tok#{m['item']['id']}") or next(i for i in portal.db().list_prefix("tok#") if i["id"] == m["item"]["id"])
    portal.db().update(item["pk"], {"site_chat": {"enabled": True}})
links = {"asha": {"tenant_id": "t1", "agent_id": "a1", "name": "Front desk"}, "ben": {"tenant_id": "t1", "agent_id": "a1", "name": "Front desk"},
         "chitra": {"tenant_id": "t1", "agent_id": "a2", "name": "Other"}}
indexes = {("t1", "a1"): {"tenant_id": "t1", "ttl": T0 + DAY, "entries": {"ch_1": {"status": "hot", "last_seen": T0 - 50}, "ch_2": {"status": "new", "last_seen": T0 - 900},
                                                                          "ch_3": {"status": "odd"}}}}
leads_summary.read_index = lambda tenant, agent: indexes.get((tenant, agent))
out = leads_summary.chat(portal.db().list_prefix("tok#"), T0, link_of=lambda slug: links.get(slug))
assert out == {"enabled": True, "available": True, "agents": [
    {"agent": "Front desk", "sites": ["asha", "ben"], "total": 3, "new": 1, "warm": 1, "hot": 1, "last_at": T0 - 50}]}, out
indexes[("t1", "a1")]["ttl"] = T0 - 1
out = leads_summary.chat(portal.db().list_prefix("tok#"), T0, link_of=lambda slug: links.get(slug))
assert out["agents"][0]["total"] == 0, "an expired index counts nothing"
leads_summary.read_index = lambda tenant, agent: (_ for _ in ()).throw(RuntimeError("down"))
with contextlib.redirect_stdout(io.StringIO()):
    out = leads_summary.chat(portal.db().list_prefix("tok#"), T0, link_of=lambda slug: links.get(slug))
assert out["agents"][0]["total"] == 0, "an unreadable index shows as no leads"
assert "ch_1" not in json.dumps(out), "no contact hashes leave the server"

print("leads summary tests passed")
