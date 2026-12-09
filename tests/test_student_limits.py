"""Unit tests for lambda/student_limits.py: the student's read-only settings table, their requests, and the teacher's answers.

Runs with an in-memory store and a fake clock, like tests/test_portal.py. The feature save functions (storage, backends, ai, ...)
are replaced by recorders, so nothing reaches AWS or OpenRouter. Run: python tests/test_student_limits.py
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
import student_limits  # noqa: E402

DAY = portal.DAY
T0 = 1_800_000_000
SECRET = "SECRET-KEY-VALUE-DO-NOT-SHOW"
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731

salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal.token_vault._store = portal.token_vault.MemoryVault()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"0" * 32),
})


def call(method, path, body=None, session=None, now=T0, ip="1.1.1.1"):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


def expect_error(status, fn):
    """Runs fn; it must raise PortalError with this status."""
    try:
        fn()
    except portal.PortalError as e:
        assert e.status == status, (e.status, str(e))
        return str(e)
    raise AssertionError(f"expected PortalError {status}")


def set_teacher_values(item, **fields):
    """Stands in for the teacher's buttons: writes the per-student settings straight to the item."""
    return portal.db().update(item["pk"], fields)


# ---- setup: one project with the teacher's settings, plus a second one that is revoked
status, body = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]
status, data = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha", "slug": "asha-site"}, admin)
assert status == 201, data
token_value, token_id = data["token"], data["item"]["id"]
item = portal.get_token(token_id)
item = set_teacher_values(
    item,
    storage={"enabled": True, "key": SECRET, "data_mb": 5, "files_mb": 50, "ops_limit": 10000, "ops_period": "day"},
    backend={"enabled": True, "runs_limit": 5000, "runs_period": "month", "jobs_enabled": False},
    domain_enabled=False,
)

# ---- 1. the table: teacher values, registry ranges, switches, no secret
table = student_limits.rows(item, T0)
by_key = {r["key"]: r for r in table if r["key"]}
assert SECRET not in json.dumps(table), "a stored key must never reach the table"
assert by_key["storage.dataMB"]["value"] == 5 and by_key["storage.dataMB"]["requestable"] is True
assert by_key["storage.dataMB"]["maximum"] == platform_settings.maximum("storage.dataMB")
assert by_key["feature.storage"]["value"] is True and by_key["feature.storage"]["requestable"] is False, "a switch that is on is not requested"
assert by_key["feature.jobs"]["value"] is False and by_key["feature.jobs"]["requestable"] is True, "an off switch may be asked for"
assert by_key["backend.runs"]["value"] == 5000
assert by_key["ai.defaultLimitUsd"]["value"] == platform_settings.default("ai.defaultLimitUsd"), "no AI cap set: the default"
assert by_key["traces.dailyLimit"]["requestable"] is True
assert all(r["kind"] in ("switch", "number", "info", "date") for r in table)
assert [r for r in table if r["label"] == "Expires on"][0]["kind"] == "date"

# ---- 2. requests: checked, stored as the student asked, one pending per setting
status, data = call("POST", "/api/student/login", {"token": token_value})
assert status == 200, data
student = data["session"]
status, data = call("POST", "/api/student/limit-requests", {"setting": "storage.dataMB", "value": 20, "note": "more photos"}, student)
assert status == 200, data
assert data["token"]["settings"]["requests"][0]["state"] == "pending"
assert data["token"]["settings"]["requests"][0]["value"] == 20
shown = {r["key"]: r for r in data["token"]["settings"]["rows"] if r["key"]}
assert shown["storage.dataMB"]["pending"]["value"] == 20, "the row shows its waiting request"
status, data = call("POST", "/api/student/limit-requests", {"setting": "storage.dataMB", "value": 30}, student)
assert status == 409, "a second pending request for the same setting is refused"
status, data = call("POST", "/api/student/limit-requests", {"setting": "storage.dataMB", "value": 500}, student)
assert status == 400, "above the registry maximum"
status, data = call("POST", "/api/student/limit-requests", {"setting": "storage.dataMB", "value": 5}, student)
assert status == 400, "the value already set is not a change"
status, data = call("POST", "/api/student/limit-requests", {"setting": "storage.dataMB", "value": True}, student)
assert status == 400, "a boolean is not a number"
status, data = call("POST", "/api/student/limit-requests", {"setting": "storage.dataMB", "value": 7.5}, student)
assert status == 400, "a whole number is needed"
status, data = call("POST", "/api/student/limit-requests", {"setting": "feature.storage", "value": False}, student)
assert status == 400, "a switch that is on cannot be asked to switch off"
status, data = call("POST", "/api/student/limit-requests", {"setting": "portal.admin_password", "value": 1}, student)
assert status == 400, "only settings in the table can be requested"
status, data = call("POST", "/api/student/limit-requests", {"setting": "jobs.perDay", "value": 50, "note": "x" * 301}, student)
assert status == 400, "a note of at most 300 characters"
status, data = call("POST", "/api/student/limit-requests", {"setting": "ai.defaultLimitUsd", "value": 0.5}, student)
assert status == 200, data
ai_request = [r for r in data["token"]["settings"]["requests"] if r["setting"] == "ai.defaultLimitUsd"][0]
assert ai_request["value"] == 0.5, "AI spend is stored as micro-dollars and read back in dollars"
status, data = call("POST", "/api/student/limit-requests", {"setting": "feature.jobs", "value": True}, student)
assert status == 200 and [r for r in data["token"]["settings"]["requests"] if r["setting"] == "feature.jobs"][0]["value"] is True
jobs_request = [r for r in data["token"]["settings"]["requests"] if r["setting"] == "feature.jobs"][0]

# ---- 3. the teacher's inbox shows the waiting requests with the value set now
status, data = call("GET", "/api/admin/requests", session=admin)
assert status == 200
waiting = [w for w in data["limit_requests"] if w["token_id"] == token_id]
assert len(waiting) == 3, waiting
storage_waiting = [w for w in waiting if w["request"]["setting"] == "storage.dataMB"][0]
assert storage_waiting["current"] == 5 and storage_waiting["request"]["value"] == 20
assert storage_waiting["slug"] == "asha-site" and storage_waiting["student_name"] == "Asha"
assert storage_waiting["label"] == "Database space (MB)" and storage_waiting["maximum"] == platform_settings.maximum("storage.dataMB")
assert SECRET not in json.dumps(data), "the inbox never shows a stored key"

# ---- 4. the teacher approves with an edited value: the feature's own save function runs with exactly that field
calls = []
storage.set_storage = lambda it, body, now: calls.append(("storage", body)) or it
backends.set_backend = lambda it, body, now: calls.append(("backend", body)) or it
ai.set_ai = lambda it, body, now: calls.append(("ai", body)) or it
req_id = storage_waiting["request"]["id"]
status, data = call("POST", f"/api/admin/tokens/{token_id}/limit-requests/{req_id}/approve", {"value": 30}, admin)
assert status == 200, data
assert calls == [("storage", {"data_mb": 30})], calls
answered = [e for e in portal.get_token(token_id)["limit_requests"] if e["id"] == req_id][0]
assert answered["state"] == "approved" and answered["value"] == 30
status, data = call("POST", f"/api/admin/tokens/{token_id}/limit-requests/{req_id}/approve", {}, admin)
assert status == 409, "an answered request cannot be answered again"

jobs_id = jobs_request["id"]
status, data = call("POST", f"/api/admin/tokens/{token_id}/limit-requests/{jobs_id}/approve", {}, admin)
assert status == 200, data
assert calls[-1] == ("backend", {"jobs_enabled": True}), calls[-1]

ai_id = ai_request["id"]
status, data = call("POST", f"/api/admin/tokens/{token_id}/limit-requests/{ai_id}/approve", {}, admin)
assert status == 200, data
assert calls[-1] == ("ai", {"limit_usd": 0.5}), calls[-1]

# ---- 5. deny changes nothing and records the reason
call("POST", "/api/student/limit-requests", {"setting": "backend.runs", "value": 9000}, student)
runs_id = [e for e in portal.get_token(token_id)["limit_requests"] if e["setting"] == "backend.runs"][0]["id"]
before = len(calls)
status, data = call("POST", f"/api/admin/tokens/{token_id}/limit-requests/{runs_id}/deny", {"reason": "not this term"}, admin)
assert status == 200, data
assert len(calls) == before, "deny must not change a setting"
denied = [e for e in portal.get_token(token_id)["limit_requests"] if e["id"] == runs_id][0]
assert denied["state"] == "declined" and denied["reason"] == "not this term"

# ---- 6. a student cannot answer a request, and an unknown request is 404
status, _ = call("POST", f"/api/admin/tokens/{token_id}/limit-requests/{runs_id}/approve", {}, student)
assert status == 401, "a student session never reaches the teacher's routes"
status, _ = call("POST", f"/api/admin/tokens/{token_id}/limit-requests/{'0' * 16}/approve", {}, admin)
assert status == 404

# ---- 7. a revoked project takes no requests and is left out of the inbox
status, data = call("POST", "/api/student/limit-requests", {"setting": "backend.runs", "value": 9001}, student)
assert status == 200
status, _ = call("POST", f"/api/admin/tokens/{token_id}/revoke", {}, admin)
assert status == 200
status, data = call("GET", "/api/admin/requests", session=admin)
assert not [w for w in data["limit_requests"] if w["token_id"] == token_id], "revoked projects are not listed"
expect_error(409, lambda: student_limits.request(portal.get_token(token_id), {"setting": "backend.runs", "value": 9002}, T0))

# ---- 8. answered and old requests leave the student's list after the registry's request life
other = call("POST", "/api/admin/tokens", {"days": 30, "slug": "old-site"}, admin)[1]
old = portal.get_token(other["item"]["id"])
old = set_teacher_values(old, backend={"enabled": True, "runs_limit": 5000, "runs_period": "month", "jobs_enabled": False},
                         limit_requests=[{"id": "a" * 16, "setting": "backend.runs", "value": 6000, "note": "", "state": "pending",
                                          "created_at": T0 - 400 * DAY}])
assert student_limits.view(old, T0)["requests"] == [], "a request older than the registry's request life is not shown"

print(json.dumps({"student_limits": "tests passed"}))
