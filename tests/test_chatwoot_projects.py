"""Studio's projects on the platform (lambda/chatwoot_projects.py, reached through lambda/chatwoot_admin.py), on an in-memory table: one gateway key reaches every project Studio made, the
platform enforces MEMBERSHIP on every call (a stranger and a missing project are the same 404, a removed person is out at once), people are changed only by an owner or an operator (20 changes an
hour), a project is listed without a scan, every change made through Studio is recorded, spending is shown against the cap, and no key or e-mail is ever in a log line."""
import base64
import contextlib
import io
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))

import chatwoot_admin as admin  # noqa: E402
import chatwoot_projects as projects  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_store as cs  # noqa: E402

NOW = 1_800_000_000
AT = chr(64)
OP = "boss" + AT + "studio.test"
OLGA, EDNA, VIK, ZED = (n + AT + "team.test" for n in ("olga", "edna", "vik", "zed"))
LOGS = []
admin.log = lambda what, **details: LOGS.append(json.dumps({"chatwoot_admin": what, **details}))
projects.log = lambda what, **details: LOGS.append(json.dumps({"chatwoot_projects": what, **details}))

store = cs.MemoryStore()


def make_key_tenant(tenant_id, gateway=False):
    key, key_hash = reg.new_service_key(tenant_id)
    item = {"tenant_id": tenant_id, "name": tenant_id, "key_hash": key_hash, "enabled": True, "agents": [], "rev": 1, "created_at": NOW}
    if gateway:
        item["gateway"] = True
    assert store.claim(reg.tenant_key(tenant_id), item)
    return key


GATEWAY = make_key_tenant("studio", gateway=True)
LEGACY = make_key_tenant("legacy")  # a business made the old way, with a key of its own


def call(method, path, body=None, key=GATEWAY, user=None, operator=False, project=None, role=None, now=NOW):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    if user:
        headers["X-Studio-User"] = user
    if operator:
        headers["X-Studio-Operator"] = "1"
    if project:
        headers["X-Studio-Project"] = project
    if role:
        headers["X-Studio-Role"] = role
    event = {"rawPath": path, "requestContext": {"http": {"method": method}}, "headers": headers, "body": json.dumps(body) if body is not None else "", "isBase64Encoded": False}
    out = admin.handler(event, None, now=now, store=store)
    return out["statusCode"], json.loads(out["body"])


def op(method, path, body=None, **kw):
    return call(method, path, body, user=OP, operator=True, **kw)


MEMBERS = [{"email": OLGA, "role": "owner"}, {"email": EDNA, "role": "editor"}, {"email": VIK, "role": "viewer"}]

# ---- the gateway needs to know who is asking ----
assert call("GET", "/admin/projects")[0] == 400, "the gateway must say who is asking"
assert call("GET", "/admin/projects", user="not-an-email")[0] == 400
assert call("GET", "/admin/projects", key=LEGACY, user=OLGA)[0] == 404, "a business's own key has no project routes"
assert call("GET", "/admin/projects", key=None, user=OLGA)[0] == 401
print("  ok  the gateway key needs a signed-in e-mail; a business's own key has no project routes; no key is 401")

# ---- creating a project ----
status, body = op("POST", "/admin/projects", {"id": "team-b", "name": "Team B", "members": MEMBERS})
assert status == 201 and body["project"]["id"] == "team-b" and body["project"]["managed"] is True
item = store.get("tenant#team-b")
assert "key_hash" not in item and item["enabled"] is True and item["agents"] == [] and item["rev"] == 1 and len(item["members"]) == 3, "no key of its own: only the gateway reaches it"
assert store.get("projidx#all")["ids"] == ["team-b"] and store.get(projects.user_index_key(OLGA))["ids"] == ["team-b"] and store.get(projects.user_index_key(VIK))["ids"] == ["team-b"]
assert call("POST", "/admin/projects", {"id": "team-x", "name": "X", "members": MEMBERS}, user=OLGA)[0] == 403, "only an operator creates a project"
assert op("POST", "/admin/projects", {"id": "team-b", "name": "Again", "members": MEMBERS})[0] == 409
assert op("POST", "/admin/projects", {"id": "studio", "name": "Taken", "members": MEMBERS})[0] == 409, "an existing tenant (the gateway too) cannot be taken"
for bad in ({"id": "Bad_Id", "name": "x", "members": MEMBERS}, {"id": "ok-id", "name": "", "members": MEMBERS}, {"id": "ok-id", "name": "n" * 61, "members": MEMBERS}, {"id": "ok-id", "name": "x", "members": []},
            {"id": "ok-id", "name": "x", "members": [{"email": OLGA, "role": "editor"}]}, {"id": "ok-id", "name": "x", "members": [{"email": "nope", "role": "owner"}]},
            {"id": "ok-id", "name": "x", "members": [{"email": OLGA, "role": "boss"}]}, {"id": "ok-id", "name": "x", "members": [{"email": OLGA, "role": "owner"}, {"email": OLGA.upper(), "role": "viewer"}]},
            {"id": "ok-id", "name": "x", "members": MEMBERS, "extra": 1}, {"id": "ok-id", "name": "x", "members": "olga"}):
    assert op("POST", "/admin/projects", bad)[0] == 400, bad
assert store.get("tenant#ok-id") is None, "a refused project is never saved"
print("  ok  an operator makes a tenant with no key of its own; the lists are indexed; bad ids, names, roles and duplicates are refused and nothing is saved")

# ---- listing without a scan ----
assert [p["id"] for p in op("GET", "/admin/projects")[1]["projects"]] == ["team-b"]
mine = call("GET", "/admin/projects", user=EDNA)[1]["projects"]
assert [p["id"] for p in mine] == ["team-b"] and mine[0]["you"] == {"role": "editor", "via": "member"} and "members" not in mine[0], "only owners see the people"
assert call("GET", "/admin/projects", user=OLGA)[1]["projects"][0]["members"] == MEMBERS
assert call("GET", "/admin/projects", user=ZED)[1]["projects"] == []
op("POST", "/admin/projects", {"id": "team-c", "name": "Team C", "members": [{"email": ZED, "role": "owner"}, {"email": OLGA, "role": "viewer"}]})
assert [p["id"] for p in call("GET", "/admin/projects", user=OLGA)[1]["projects"]] == ["team-b", "team-c"], "one person in many projects"
assert [p["id"] for p in call("GET", "/admin/projects", user=ZED)[1]["projects"]] == ["team-c"]
print("  ok  each person lists only their projects (an operator lists all); the people are shown to owners only")

# ---- one project, the same 404 for 'missing' and 'not yours' ----
assert call("GET", "/admin/projects/team-b", user=EDNA)[1]["project"]["you"]["role"] == "editor"
assert call("GET", "/admin/projects/team-b", user=ZED) == call("GET", "/admin/projects/nothing-here", user=ZED) == (404, {"error": "not_found", "message": "No such project."})
assert call("GET", "/admin/projects/studio", user=OLGA)[0] == 404, "the gateway is nobody's project"
assert op("GET", "/admin/projects/team-b")[1]["project"]["you"] == {"role": "owner", "via": "support"}
assert call("DELETE", "/admin/projects/team-b", user=OLGA)[0] == 405
print("  ok  a stranger and a missing project get the same 404; an operator opens any project as support")

# ---- the people ----
rev = store.get("tenant#team-b")["members_rev"]
status, body = call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS + [{"email": ZED, "role": "viewer"}], "expected_rev": rev}, user=OLGA)
assert status == 200 and body["project"]["rev"] == rev + 1 and len(body["project"]["members"]) == 4
assert "team-b" in store.get(projects.user_index_key(ZED))["ids"]
for who in (EDNA, VIK):
    assert call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS, "expected_rev": rev + 1}, user=who)[0] == 403, who
assert call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS, "expected_rev": rev + 1}, user="nobody" + AT + "x.test")[0] == 404
assert call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS, "expected_rev": rev}, user=OLGA)[0] == 409, "a stale screen is refused"
assert call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS}, user=OLGA)[0] == 400, "the revision is required"
assert call("PUT", "/admin/projects/team-b/members", {"members": [{"email": OLGA, "role": "viewer"}], "expected_rev": rev + 1}, user=OLGA)[0] == 400, "a project keeps an owner"
assert call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS, "expected_rev": rev + 1, "extra": 1}, user=OLGA)[0] == 400
status, body = call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS, "expected_rev": rev + 1, "name": "Team B renamed"}, user=OLGA)
assert status == 200 and body["project"]["name"] == "Team B renamed"
assert "team-b" not in store.get(projects.user_index_key(ZED))["ids"], "a removed person's list is updated"
assert call("GET", "/admin/projects", user=ZED)[1]["projects"][0]["id"] == "team-c"
assert call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS, "expected_rev": rev + 2}, user=OP, operator=True)[0] == 200, "an operator may change any project's people"
print("  ok  owners and operators change the people; editors, viewers and strangers cannot; stale, missing-owner and unknown-field requests are refused; the lists follow")

# ---- the wall: every route of a project is behind membership, on every call ----
ROUTES = [("GET", "/admin/agents"), ("GET", "/admin/books"), ("GET", "/admin/usage"), ("GET", "/admin/audit"), ("GET", "/admin/central-suite"), ("PUT", "/admin/agents/shop")]
for method, path in ROUTES:
    for who in (ZED, "nobody" + AT + "x.test"):
        status, body = call(method, path, {} if method == "PUT" else None, user=who, project="team-b")
        assert (status, body["error"]) == (404, "not_found"), (method, path, who, status)
    assert call(method, path, {} if method == "PUT" else None, user=OLGA, project="nothing-here")[0] == 404
    assert call(method, path, {} if method == "PUT" else None, user=OLGA, project="studio")[0] == 404, "the gateway is not a project"
    assert call(method, path, {} if method == "PUT" else None, user=OLGA)[0] == 404, "no project named"
assert call("GET", "/admin/agents", user=EDNA, project="team-b")[0] == 200 and call("GET", "/admin/agents", user=OP, operator=True, project="team-b")[0] == 200
assert call("GET", "/admin/agents", user=OLGA, project="team-c")[0] == 200, "olga is a viewer of team-c: in"
# a removed person is out on the very next call
rev = store.get("tenant#team-b")["members_rev"]
call("PUT", "/admin/projects/team-b/members", {"members": [m for m in MEMBERS if m["email"] != EDNA], "expected_rev": rev}, user=OLGA)
assert call("GET", "/admin/agents", user=EDNA, project="team-b")[0] == 404
call("PUT", "/admin/projects/team-b/members", {"members": MEMBERS, "expected_rev": rev + 1}, user=OLGA)
assert call("GET", "/admin/agents", user=EDNA, project="team-b")[0] == 200
# one project cannot see another's agents
assert call("PUT", "/admin/agents/shop-b", {"account_id": 1, "inbox_ids": [1]}, user=OLGA, project="team-b")[0] in (200, 201)
assert [a["name"] for a in call("GET", "/admin/agents", user=OLGA, project="team-b")[1]["agents"]] == ["shop-b"]
tenant_now = store.get("tenant#team-b")
assert tenant_now["rev"] != tenant_now["members_rev"] and call("GET", "/admin/projects/team-b", user=OLGA)[1]["project"]["rev"] == tenant_now["members_rev"], "adding an agent must not make a screen of people stale"
assert call("GET", "/admin/agents", user=ZED, project="team-c")[1]["agents"] == []
assert call("GET", "/admin/agents/shop-b", user=ZED, project="team-c")[0] == 404
# a disabled project is nobody's
item = store.get("tenant#team-c")
store.put("tenant#team-c", {**item, "enabled": False})
assert call("GET", "/admin/agents", user=ZED, project="team-c")[0] == 404
store.put("tenant#team-c", item)
print("  ok  the wall: a stranger, a missing project, the gateway itself and a disabled project are the same 404 on every route; a removed person is out on the next call; projects never see each other's agents")

# ---- the rate limit on changing people ----
store.put("tenant#team-r", {"tenant_id": "team-r", "name": "R", "enabled": True, "agents": [], "rev": 1, "members_rev": 1, "created_at": NOW, "managed": True, "members": [{"email": OLGA, "role": "owner"}]})
rev = 1
for number in range(projects.CHANGES_PER_HOUR):
    status, body = call("PUT", "/admin/projects/team-r/members", {"members": [{"email": OLGA, "role": "owner"}], "expected_rev": rev}, user=OLGA, now=NOW + number)
    assert status == 200, (number, status, body)
    rev = body["project"]["rev"]
assert call("PUT", "/admin/projects/team-r/members", {"members": [{"email": OLGA, "role": "owner"}], "expected_rev": rev}, user=OLGA, now=NOW + 100)[0] == 429
assert call("PUT", "/admin/projects/team-r/members", {"members": [{"email": OLGA, "role": "owner"}], "expected_rev": rev}, user=OLGA, now=NOW + 3700)[0] == 200, "the hour passes"
too_many = [{"email": f"u{i}" + AT + "x.test", "role": "viewer"} for i in range(projects.MAX_MEMBERS)] + [{"email": OLGA, "role": "owner"}]
rev = store.get("tenant#team-r")["members_rev"]
assert call("PUT", "/admin/projects/team-r/members", {"members": too_many, "expected_rev": rev}, user=OP, operator=True, now=NOW + 9000)[0] == 400, "more than 50 people"
print("  ok  at most 20 changes of a project's people an hour (then 429), and 50 people")

# ---- an old business is adopted by an operator, and its own key still works ----
assert call("GET", "/admin/agents", user=OLGA, project="legacy")[0] == 404, "a business with no people listed is only for operators"
assert call("GET", "/admin/agents", user=OP, operator=True, project="legacy")[0] == 200
status, body = op("PUT", "/admin/projects/legacy/members", {"members": [{"email": OLGA, "role": "owner"}], "expected_rev": 0})
assert status == 200 and store.get("tenant#legacy")["key_hash"], "the key of the old business is untouched"
assert call("GET", "/admin/agents", user=OLGA, project="legacy")[0] == 200 and call("GET", "/admin/agents", key=LEGACY)[0] == 200
print("  ok  an operator adds people to an old business; its own key keeps working")

# ---- the audit trail ----
mark_events = len(call("GET", "/admin/audit", user=OLGA, project="team-b")[1]["events"])
call("PUT", "/admin/agents/shop-b", {"display_name": "Shop B"}, user=EDNA, project="team-b", now=NOW + 10)
call("POST", "/admin/agents/shop-b/live", {"version": 0}, user=OLGA, project="team-b", now=NOW + 20)
call("PUT", "/admin/agents/shop-b/versions/1", {"config": {"instructions": "x"}}, user=EDNA, project="team-b", now=NOW + 30)
call("GET", "/admin/agents", user=EDNA, project="team-b", now=NOW + 40)
call("POST", "/admin/agents/shop-b/test", {"text": "hi"}, user=EDNA, project="team-b", now=NOW + 41)
status, body = call("GET", "/admin/audit", user=OLGA, project="team-b", now=NOW + 50)
events = body["events"]
assert status == 200 and [e["at"] for e in events] == sorted([e["at"] for e in events], reverse=True), "newest first"
recent = [(e["what"], e.get("target"), e["who"], e["role"]) for e in events if e["at"] >= NOW + 10]
assert ("agent.update", "shop-b", EDNA, "editor") in recent and ("version.make_live", "shop-b", OLGA, "owner") in recent and ("version.publish", "shop-b", EDNA, "editor") in recent, recent
assert not [e for e in events if e["what"] in ("agent.list", "test") or e["at"] in (NOW + 40, NOW + 41)], "reads and tests are not recorded"
assert any(e["what"] == "members.change" for e in events) and any(e["what"] == "project.create" for e in events)
assert call("GET", "/admin/audit", user=EDNA, project="team-b")[0] == 403 and call("GET", "/admin/audit", user=VIK, project="team-b")[0] == 403, "only owners read the trail"
assert call("GET", "/admin/audit", user=OP, operator=True, project="team-b")[0] == 200
assert call("POST", "/admin/audit", {}, user=OLGA, project="team-b")[0] == 405
before = len(call("GET", "/admin/audit", user=OLGA, project="team-b")[1]["events"])
call("PUT", "/admin/agents/does-not-exist/versions/1", {"config": {}}, user=EDNA, project="team-b", now=NOW + 60)
assert len(call("GET", "/admin/audit", user=OLGA, project="team-b")[1]["events"]) == before, "a change that failed is not recorded"
# the business's own key plus Studio's headers (the default project) is recorded too, with Studio's word for the role
call("PUT", "/admin/agents/old-shop", {"account_id": 1, "inbox_ids": [1]}, key=LEGACY, user=OLGA, role="owner", now=NOW + 70)
trail = call("GET", "/admin/audit", key=LEGACY, now=NOW + 80)[1]["events"]
assert trail and trail[0]["what"] == "agent.update" and trail[0]["who"] == OLGA and trail[0]["role"] == "owner" and trail[0]["target"] == "old-shop"
count = len(call("GET", "/admin/audit", key=LEGACY, now=NOW + 85)[1]["events"])
call("PUT", "/admin/agents/old-shop", {"enabled": True}, key=LEGACY, now=NOW + 90)  # no Studio headers: nothing to say who, nothing recorded
assert len(call("GET", "/admin/audit", key=LEGACY, now=NOW + 95)[1]["events"]) == count
print("  ok  every change made through Studio is recorded with who, role and agent (newest first, owners and operators read it); reads, tests and failures are not; the old per-project key is recorded too")

# ---- the audit item is bounded and lasts a year ----
for number in range(projects.MAX_EVENTS + 20):
    projects.record(store, "team-b", {"email": OLGA, "role_hint": None}, "owner", "agent.update", "shop-b", NOW + 1000 + number)
month = store.get(projects.audit_key("team-b", NOW + 1000))
assert len(month["events"]) == projects.MAX_EVENTS and month["ttl"] > NOW + 300 * 86400
assert projects.classify("GET", "/admin/agents") is None and projects.classify("POST", "/admin/agents/x/test") is None and projects.classify("POST", "/admin/books/search") is None
assert projects.classify("DELETE", "/admin/books/faq/doc") == ("book.remove", None) and projects.classify("DELETE", "/admin/books/shelves/faq") == ("shelf.remove", None)
assert projects.classify("DELETE", "/admin/books/pending/abc") is None and projects.classify("PUT", "/admin/agents/x/connection") == ("connection.change", "x")
print("  ok  the trail keeps the last 200 changes of a month and expires after about a year")

# ---- spending ----
import chatwoot_api as api  # noqa: E402

status, body = call("GET", "/admin/usage", user=OLGA, project="team-b")
assert status == 200 and body["spent_micro"] == 0 and body["cap_micro"] == api.DEFAULT_CAP_USD * 1000000 and body["percent"] == 0 and body["warn"] is False and body["month"] == "202701"
assert call("PUT", "/admin/projects/team-b/cap", {"cap_usd": 10}, user=OLGA)[0] == 403, "only an operator sets the cap"
assert op("PUT", "/admin/projects/team-b/cap", {"cap_usd": 10}) == (200, {"cap_micro": 10_000_000})
store.usage_add(api.usage_key("team-b", NOW), 7_900_000, NOW)
assert call("GET", "/admin/usage", user=EDNA, project="team-b")[1]["percent"] == 79 and call("GET", "/admin/usage", user=EDNA, project="team-b")[1]["warn"] is False
store.usage_add(api.usage_key("team-b", NOW), 100_000, NOW)
status, body = call("GET", "/admin/usage", user=EDNA, project="team-b")
assert body["percent"] == 80 and body["warn"] is True and body["stopped"] is False
store.usage_add(api.usage_key("team-b", NOW), 2_500_000, NOW)
assert call("GET", "/admin/usage", user=EDNA, project="team-b")[1]["stopped"] is True
for bad in ({"cap_usd": -1}, {"cap_usd": 100001}, {"cap_usd": "ten"}, {"cap_usd": True}, {}, {"cap_usd": 5, "extra": 1}):
    assert op("PUT", "/admin/projects/team-b/cap", bad)[0] == 400, bad
assert op("PUT", "/admin/projects/team-b/cap", {"cap_usd": 0})[0] == 200 and call("GET", "/admin/usage", user=EDNA, project="team-b")[1]["percent"] == 100
assert op("PUT", "/admin/projects/nothing/cap", {"cap_usd": 5})[0] == 404 and op("PUT", "/admin/projects/studio/cap", {"cap_usd": 5})[0] == 404
assert call("GET", "/admin/usage", key=LEGACY)[0] == 200, "the business's own key reads its spend too"
print("  ok  spending is shown against the cap with a warning from 80 percent; only an operator sets the cap (0 to 100000 dollars)")

# ---- no key and no e-mail in any log line ----
blob = "\n".join(LOGS)
for secret in (GATEWAY, LEGACY, OLGA, EDNA, VIK, ZED, OP):
    assert secret not in blob, "a key or an e-mail is in a log line"
print("  ok  no key and no e-mail in any log line")

# ---- the index survives a busy table: a failed index write is logged, the project is still created ----
class BusyIndexStore(cs.MemoryStore):
    def claim(self, key, item):
        return False if key.startswith(("projidx#", "userproj#")) else super().claim(key, item)

    def replace_if(self, key, item, field, expected):
        return False if key.startswith(("projidx#", "userproj#")) else super().replace_if(key, item, field, expected)


busy = BusyIndexStore()
busy.items = json.loads(json.dumps(store.items))
event = {"rawPath": "/admin/projects", "requestContext": {"http": {"method": "POST"}}, "headers": {"Authorization": "Bearer " + GATEWAY, "X-Studio-User": OP, "X-Studio-Operator": "1"},
         "body": json.dumps({"id": "busy-one", "name": "B", "members": [{"email": OLGA, "role": "owner"}]}), "isBase64Encoded": False}
out = admin.handler(event, None, now=NOW, store=busy)
assert out["statusCode"] == 201 and busy.get("tenant#busy-one") is not None and any("index_stale" in line for line in LOGS)
print("  ok  a busy index table never loses a project (the tenant item is the truth); the stale entry is logged")

# ---- the e-mail for a new request ----
sent = []
real_publish = projects.publish
projects.publish = lambda subject, message: sent.append((subject, message)) or True
mark = len(LOGS)
assert call("POST", "/admin/notify/request", {"business": "Asha's\n  Shoes"}, user=ZED) == (200, {"sent": True}), "any signed-in person may ask: they have no project yet"
assert len(sent) == 1 and "Asha's Shoes" in sent[0][1] and ZED in sent[0][1] and "\n  " not in sent[0][1].split("Business: ")[1].split("\n")[0]
assert call("POST", "/admin/notify/request", {"business": "x"}, key=LEGACY, user=ZED)[0] == 404, "only through the gateway"
assert call("POST", "/admin/notify/request", {"business": "x"}, user=None)[0] == 400 and call("GET", "/admin/notify/request", user=ZED)[0] == 405
assert call("POST", "/admin/notify/request", {}, user=ZED)[0] == 400 and call("POST", "/admin/notify/request", {"business": "x", "to": "y"}, user=ZED)[0] == 400, "the caller cannot choose who is mailed"
assert len(call("POST", "/admin/notify/request", {"business": "n" * 200}, user=ZED)[1]) == 1 and len(sent[-1][1]) < 400
for _ in range(projects.NOTIFY_PER_DAY):
    call("POST", "/admin/notify/request", {"business": "again"}, user=ZED)
assert call("POST", "/admin/notify/request", {"business": "one more"}, user=ZED)[1] == {"sent": False, "why": "daily_limit"} and len(sent) == projects.NOTIFY_PER_DAY
assert call("POST", "/admin/notify/request", {"business": "next day"}, user=ZED, now=NOW + 86400)[1] == {"sent": True}


def broken(subject, message):
    raise RuntimeError("sns down")


projects.publish = broken
assert call("POST", "/admin/notify/request", {"business": "x"}, user=ZED, now=NOW + 2 * 86400) == (200, {"sent": False, "why": "failed"}), "a mail that cannot be sent is not an error"
projects.publish = real_publish
os.environ.pop("ALERTS_TOPIC_ARN", None)
assert projects.publish("s", "m") is False, "no alert e-mail set up: nothing is sent"
assert ZED not in "\n".join(LOGS[mark:]) and "Shoes" not in "\n".join(LOGS[mark:])
print("  ok  a new request e-mails the operators through the alert topic: gateway only, a fixed recipient, one short line from the stranger, at most 20 a day, failures are not errors, nothing private in a log")

print("all project platform tests passed")
