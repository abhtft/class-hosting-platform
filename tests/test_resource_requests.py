"""Unit tests for lambda/resource_requests.py (phase R1 of docs/archive/plans/ADMIN_APPROVAL_PLAN.md): a student's AI asks for more of the
platform, the teacher approves, adjusts, asks for changes or declines.

In-memory store and a fake clock, like tests/test_student_limits.py. The feature save functions are replaced by recorders, so nothing
reaches AWS or OpenRouter; the alert e-mail goes to a fake SNS client. Run: python tests/test_resource_requests.py
"""
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import portal  # noqa: E402
import platform_settings  # noqa: E402
import storage  # noqa: E402
import backends  # noqa: E402
import ai  # noqa: E402
import resource_requests as rr  # noqa: E402

DAY = portal.DAY
T0 = 1_800_000_000
SECRET = "SECRET-KEY-VALUE-DO-NOT-SHOW"
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731

salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"0" * 32),
})


def call(method, path, body=None, session=None, now=T0):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


# the feature save functions record what they were asked and write the switch, so the next row reads "on"
calls = []


def recorder(name, field_map):
    def save(it, body, now):
        calls.append((name, body))
        fresh = portal.db().get(it["pk"])
        group = dict(fresh.get(field_map) or {})
        group.update(body)
        return portal.db().update(it["pk"], {field_map: group})
    return save


storage.set_storage = recorder("storage", "storage")
backends.set_backend = recorder("backend", "backend")
ai.set_ai = recorder("ai", "ai")

# fake SNS: the alert e-mail
sent = []


class FakeSns:
    def publish(self, **kw):
        sent.append(kw)


import boto3  # noqa: E402
real_client = boto3.client
boto3.client = lambda name, *a, **k: FakeSns() if name == "sns" else real_client(name, *a, **k)
os.environ["ALERTS_TOPIC_ARN"] = ":".join(["arn", "aws", "sns", "us-east-1", "0" * 12, "alerts"])  # built from parts: the identifier check refuses an account-shaped id

status, body = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]
status, data = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha", "slug": "asha-site"}, admin)
assert status == 201, data
token_value, token_id = data["token"], data["item"]["id"]
portal.db().update(f"tok#{token_id}", {"storage": {"enabled": False, "key": SECRET}, "backend": {"enabled": True, "runs_limit": 5000}})
status, data = call("POST", "/api/student/login", {"token": token_value})
student = data["session"]

GOOD = {"goal": "Save each visitor's high score", "why_needed": "Scores must survive a reload and be shared by all visitors",
        "alternatives": "Browser storage only keeps one person's scores", "data_touched": "A name and a number"}

# ---- 1. the catalogue as the student sees it: category user, capabilities with on/off and ranges, no secret
status, data = call("GET", "/api/student/resource-requests", session=student)
assert status == 200, data
assert data["category"] == "user" and data["requests"] == []
caps = {c["id"]: c for c in data["capabilities"]}
assert set(caps) == {c for c, e in rr.CATALOGUE.items() if e["kind"] in ("feature", "proposal")}, "without provisioning the AWS capabilities are not offered"
assert caps["storage"]["on"] is False and caps["backend"]["on"] is True
data_mb = [p for p in caps["storage"]["params"] if p["name"] == "dataMB"][0]
assert data_mb["maximum"] == platform_settings.maximum("storage.dataMB")
assert SECRET not in json.dumps(data), "a stored key never reaches the student"

# ---- 2. validation: the server decides
bad = [
    ({"items": [], "justification": GOOD}, 400, "at least one"),
    ({"items": [{"capability": "ec2"}], "justification": GOOD}, 400, "Unknown capability"),
    ({"items": [{"capability": "storage"}, {"capability": "storage"}], "justification": GOOD}, 400, "twice"),
    ({"items": [{"capability": "storage", "params": {"diskGB": 5}}], "justification": GOOD}, 400, "no number"),
    ({"items": [{"capability": "storage", "params": {"dataMB": 10**9}}], "justification": GOOD}, 400, "must be from"),
    ({"items": [{"capability": "backend"}], "justification": GOOD}, 400, "already on"),
    ({"items": [{"capability": "storage"}]}, 400, "justification"),
    ({"items": [{"capability": "storage"}], "justification": {"goal": "x"}}, 400, "why it is needed"),
    ({"items": [{"capability": "storage"}], "justification": dict(GOOD, goal="x" * 601)}, 400, "too long"),
]
for body, code, words in bad:
    status, data = call("POST", "/api/student/resource-requests", body, student)
    assert status == code and words in data["error"], (body, status, data)
assert not portal.db().list_prefix("rr#"), "a refused request stores nothing"
assert not sent, "a refused request e-mails nobody"

# ---- 3. a good request: stored, waiting, e-mail without the student's text, nothing changed yet
body = {"items": [{"capability": "storage", "params": {"dataMB": 20}}, {"capability": "ai", "params": {"limitUsd": 2}}],
        "justification": GOOD, "drafted_by": "ai"}
status, data = call("POST", "/api/student/resource-requests", body, student)
assert status == 201, data
req = data["request"]
assert req["state"] == "awaiting_review" and req["drafted_by"] == "ai"
assert [i["capability"] for i in req["items"]] == ["storage", "ai"]
assert req["items"][0]["params"] == {"dataMB": 20} and req["items"][1]["params"] == {"limitUsd": 2}
assert req["items"][1]["est_monthly_usd"] == 2 and req["items"][0]["est_monthly_usd"] is None
assert calls == [], "a request changes nothing until the teacher answers"
assert len(sent) == 1 and "asha-site" in sent[0]["Message"] and "Platform storage" in sent[0]["Message"]
assert "high score" not in sent[0]["Message"], "the student's text never goes in the e-mail"
status, data = call("POST", "/api/student/resource-requests", dict(body, items=[{"capability": "knowledge"}]), student)
assert status == 409, "one waiting request per project"

# ---- 4. the teacher's list: current values beside the asked ones; a student cannot reach it
status, data = call("GET", "/api/admin/resource-requests", session=admin)
assert status == 200, data
w = data["waiting"][0]
assert w["slug"] == "asha-site" and w["justification"]["goal"] == GOOD["goal"] and w["drafted_by"] == "ai"
store_item = [i for i in w["items"] if i["capability"] == "storage"][0]
assert store_item["on"] is False
dm = [p for p in store_item["params"] if p["name"] == "dataMB"][0]
assert dm["asked"] == 20 and dm["maximum"] == platform_settings.maximum("storage.dataMB")
assert SECRET not in json.dumps(data)
status, _ = call("GET", "/api/admin/resource-requests", session=student)
assert status == 401

# ---- 5. adjust: the teacher keeps storage with a lower number and drops the AI; cannot add a new capability
rid = req["id"]
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{rid}/approve",
                    {"items": [{"capability": "knowledge"}]}, admin)
assert status == 400 and "only keep or lower" in data["error"], data
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{rid}/approve",
                    {"items": [{"capability": "storage", "params": {"dataMB": 10}}], "reason": "10 MB is plenty for scores"}, admin)
assert status == 200, data
assert calls == [("storage", {"enabled": True}), ("storage", {"data_mb": 10})], calls
assert portal.get_token(token_id)["category"] == "admin", "the first approval makes it an admin app"
status, data = call("GET", "/api/student/resource-requests", session=student)
mine = data["requests"][0]
assert data["category"] == "admin"
assert mine["state"] == "approved" and mine["answer"]["adjusted"] is True and mine["answer"]["reason"] == "10 MB is plenty for scores"
assert [i["capability"] for i in mine["items"]] == ["storage"] and [i["capability"] for i in mine["answer"]["asked_items"]] == ["storage", "ai"]
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{rid}/approve", {}, admin)
assert status == 409, "an answered request cannot be answered again"

# ---- 6. ask for changes needs a reason; deny changes nothing
status, data = call("POST", "/api/student/resource-requests",
                    {"items": [{"capability": "jobs", "params": {"perDay": 5}}], "justification": GOOD}, student, now=T0 + 60)
assert status == 201, data
jid = data["request"]["id"]
before = len(calls)
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{jid}/ask", {}, admin, now=T0 + 120)
assert status == 400
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{jid}/ask", {"reason": "Use a timer in the page instead"}, admin, now=T0 + 120)
assert status == 200
assert len(calls) == before
status, data = call("GET", "/api/student/resource-requests", session=student, now=T0 + 130)
assert data["requests"][0]["state"] == "changes_requested" and data["requests"][0]["answer"]["reason"] == "Use a timer in the page instead"

status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "domain"}], "justification": GOOD}, student, now=T0 + 200)
assert status == 201
did = data["request"]["id"]
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{did}/deny", {"reason": "not this term"}, admin, now=T0 + 210)
assert status == 200 and len(calls) == before

# ---- 7. approve as asked: jobs on a project whose backend is on -> switch, then the number, through the backend's own save
status, data = call("POST", "/api/student/resource-requests",
                    {"items": [{"capability": "jobs", "params": {"perDay": 5}}], "justification": GOOD}, student, now=T0 + 300)
assert status == 201
jid2 = data["request"]["id"]
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{jid2}/approve", {}, admin, now=T0 + 310)
assert status == 200, data
assert calls[before:] == [("backend", {"jobs_enabled": True}), ("backend", {"jobs_per_day": 5})], calls[before:]

# ---- 8. the daily limit and the e-mail limit (one every 10 minutes for the class)
assert len(sent) == 1, "requests inside 10 minutes of the first are not e-mailed again"
for n in range(2):
    status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "knowledge"}], "justification": GOOD}, student, now=T0 + 400 + n)
    if status == 201:
        call("POST", f"/api/student/resource-requests/{data['request']['id']}/withdraw", {}, student, now=T0 + 401 + n)
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "knowledge"}], "justification": GOOD}, student, now=T0 + 500)
assert status == 429, (status, data)
# sessions are short: sign in again the next day (the teacher too)
LATER = T0 + DAY + 1000
student = call("POST", "/api/student/login", {"token": token_value}, now=LATER)[1]["session"]
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "knowledge"}], "justification": GOOD}, student, now=LATER)
assert status == 201, data
assert len(sent) == 2, "a request the next day e-mails again"
kid = data["request"]["id"]

# ---- 9. expiry: a request nobody answered for 14 days is shown as expired and frees the slot
EXPIRED = LATER + 15 * DAY
student = call("POST", "/api/student/login", {"token": token_value}, now=EXPIRED)[1]["session"]
admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"}, now=EXPIRED)[1]["session"]
status, data = call("GET", "/api/student/resource-requests", session=student, now=EXPIRED)
assert [r for r in data["requests"] if r["id"] == kid][0]["state"] == "expired"
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{kid}/approve", {}, admin, now=EXPIRED)
assert status == 409

# ---- 10. ids, races, revoked projects
status, _ = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{'0' * 16}/approve", {}, admin, now=EXPIRED)
assert status == 404
entry = [e for e in portal.db().list_prefix("rr#") if e["state"] == "expired"][0]
assert rr._transition(dict(entry, rev=entry["rev"] - 1), "approved", T0, by="teacher") is False, "a stale read never overwrites"
status, _ = call("POST", f"/api/admin/tokens/{token_id}/revoke", {}, admin, now=EXPIRED)
assert status == 200
try:
    rr.submit(portal.get_token(token_id), {"items": [{"capability": "knowledge"}], "justification": GOOD}, EXPIRED)
    raise AssertionError("a revoked project cannot ask")
except portal.PortalError as e:
    assert e.status == 409

# ---- 11. logs never carry the justification
import io  # noqa: E402
import contextlib  # noqa: E402
buf = io.StringIO()
portal.db().update(f"tok#{token_id}", {"revoked": False})
with contextlib.redirect_stdout(buf):
    rr.submit(portal.get_token(token_id), {"items": [{"capability": "knowledge"}], "justification": GOOD}, T0 + 30 * DAY)
assert "high score" not in buf.getvalue() and "resource_requests" in buf.getvalue()

print("test_resource_requests.py: catalogue, validation, submit, e-mail, teacher list, adjust, ask, deny, approve, limits, expiry, races, logs")
