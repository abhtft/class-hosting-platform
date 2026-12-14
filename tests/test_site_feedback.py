"""The Feedback form on student sites (lambda/site_feedback.py): the gateway's reserved /_feedback path, validation, honeypot,
rate limits, the teacher's per-project switch (on by default), the teacher inbox and the student's own list."""
import json
import os
import sys
import time

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", BACKEND_ENABLED="true",
                  ORIGIN_SECRET="s3cr3t", GATEWAY_CACHE_SECONDS="0", GATEWAY_NEGATIVE_CACHE_SECONDS="0", PER_IP_PER_MINUTE="1000")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import gateway  # noqa: E402
import portal  # noqa: E402
import site_feedback  # noqa: E402

now = int(time.time())
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"3" * 32)})


def call(method, path, body=None, session=None, query=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}}, "queryStringParameters": query,
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


def gw(slug, method="GET", body=None, ip="9.9.9.9", path="/_feedback", secret="s3cr3t"):
    event = {"rawPath": f"/b/{slug}{path}", "rawQueryString": "", "headers": {"x-viewer-ip": ip, "x-origin-secret": secret},
             "body": json.dumps(body) if body is not None else None, "requestContext": {"http": {"method": method, "sourceIp": "10.0.0.1"}}}
    out = gateway.handler(event, None, now=now)
    return out["statusCode"], json.loads(out["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]


def new_student(name):
    _, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": name}, admin)
    return made["item"]["id"], call("POST", "/api/student/login", {"token": made["token"]})[1]["session"], made["item"]["slug"]


a_id, a_sess, a_slug = new_student("Asha")
b_id, b_sess, b_slug = new_student("Bilal")

# ---- 1. on by default, works with no backend at all ----
assert call("GET", "/api/student/me", session=a_sess)[1]["token"]["site_feedback"] == {"available": True, "enabled": True}
s, b = gw(a_slug)
assert (s, b) == (200, {"enabled": True}), (s, b)
s, b = gw("nobody-here")
assert s == 404 and b["error"] == "no_backend", (s, b)  # an unknown site is not answered as a feedback site
assert gw(a_slug, secret="wrong")[0] == 403  # the origin secret is still checked first

good = {"type": "bug", "area": "Home page", "summary": "The search button does nothing", "details": "On my phone.\nTwice.",
        "context": {"path": "/search", "viewport": "390x844", "lang": "hi", "kit": "2.21.0", "evil": "x" * 500}}
s, b = gw(a_slug, "POST", good)
assert s == 201 and b["ok"] and len(b["id"]) == 16, (s, b)
row = [r for r in portal.db().list_prefix(f"afb#{a_slug}#")][0]
assert row["type"] == "bug" and row["summary"] == good["summary"] and row["details"] == "On my phone.\nTwice."
assert row["context"] == {"path": "/search", "viewport": "390x844", "lang": "hi", "kit": "2.21.0"}, row["context"]  # unknown keys dropped
assert "ip" not in json.dumps(row) and "9.9.9.9" not in json.dumps(row)  # the visitor's address is never stored
assert row["ttl"] > now + 170 * portal.DAY

# ---- 2. validation ----
for bad, why in [({}, "summary"), ({"summary": "   "}, "summary"), ({"summary": "x" * 141}, "140"), ({"summary": "ok", "details": "y" * 2001}, "2000")]:
    s, b = gw(a_slug, "POST", bad, ip="8.8.8.1")
    assert s == 400 and why in b["message"], (bad, s, b)
s, b = gw(a_slug, "POST", {"type": "weird", "summary": "Old style\x00 message", "area": "a" * 99}, ip="8.8.8.2")
assert s == 201
weird = [r for r in portal.db().list_prefix(f"afb#{a_slug}#") if r["summary"].startswith("Old style")][0]
assert weird["type"] == "other" and "\x00" not in weird["summary"] and len(weird["area"]) == 40
assert gw(a_slug, "POST", {"message": "the old one-box shape still works"}, ip="8.8.8.3")[0] == 201
event = {"rawPath": f"/b/{a_slug}/_feedback", "headers": {"x-origin-secret": "s3cr3t"}, "body": "not json", "requestContext": {"http": {"method": "POST"}}}
assert gateway.handler(event, None, now=now)["statusCode"] == 400
assert gw(a_slug, "DELETE")[0] == 405

# ---- 3. honeypot: a bot gets ok, nothing is stored ----
before = len(portal.db().list_prefix("afb#"))
s, b = gw(a_slug, "POST", {**good, "website": "http://spam"}, ip="7.7.7.7")
assert s == 200 and b == {"ok": True}
assert len(portal.db().list_prefix("afb#")) == before

# ---- 4. rate limits: 5 per visitor per 10 minutes, 200 per site per day ----
for i in range(5):
    assert gw(b_slug, "POST", {"summary": f"note {i}"}, ip="6.6.6.6")[0] == 201
s, b = gw(b_slug, "POST", {"summary": "one more"}, ip="6.6.6.6")
assert s == 429 and b["error"] == "feedback_limit"
assert gw(b_slug, "POST", {"summary": "someone else"}, ip="6.6.6.7")[0] == 201
portal.db().put({"pk": f"afbday#{b_slug}#{now // portal.DAY}", "count": site_feedback.PER_SITE_PER_DAY})
s, b = gw(b_slug, "POST", {"summary": "too many today"}, ip="6.6.6.8")
assert s == 429 and "today" in b["message"]
assert gw(a_slug, "POST", {"summary": "another site is not affected"}, ip="6.6.6.8")[0] == 201

# ---- 5. the teacher's switch ----
s, b = call("POST", f"/api/admin/tokens/{a_id}/site-feedback", {"enabled": False}, admin)
assert s == 200 and b["token"]["site_feedback"]["enabled"] is False
assert gw(a_slug) == (200, {"enabled": False})
s, b = gw(a_slug, "POST", {"summary": "while off"}, ip="5.5.5.5")
assert s == 403 and b["error"] == "feedback_off"
assert call("POST", f"/api/admin/tokens/{a_id}/site-feedback", {"enabled": "yes"}, admin)[0] == 400
assert call("POST", f"/api/admin/tokens/{a_id}/site-feedback", {"enabled": False}, a_sess)[0] in (401, 403)  # a student cannot switch it
s, b = call("POST", f"/api/admin/tokens/{a_id}/site-feedback", {"enabled": True}, admin)
assert b["token"]["site_feedback"]["enabled"] is True and "site_feedback_off" not in portal.db().get(f"tok#{a_id}")
assert gw(a_slug, "POST", {"summary": "back on"}, ip="5.5.5.5")[0] == 201

# ---- 6. a revoked or offline site does not take feedback ----
c_id, c_sess, c_slug = new_student("Chen")
assert call("POST", f"/api/admin/tokens/{c_id}/revoke", {}, admin)[0] == 200
assert gw(c_slug)[0] == 404

# ---- 7. the teacher inbox: every site, open first, filter by site, mark done ----
s, b = call("GET", "/api/admin/site-feedback", session=admin)
assert s == 200 and b["open"] == len(b["items"]) and {i["slug"] for i in b["items"]} == {a_slug, b_slug}
assert all(i["student_name"] in ("Asha", "Bilal") and i["token_id"] in (a_id, b_id) for i in b["items"])
assert [i["created_at"] for i in b["items"]] == sorted([i["created_at"] for i in b["items"]], reverse=True)
only_b = call("GET", "/api/admin/site-feedback", session=admin, query={"slug": b_slug})[1]
assert only_b["items"] and all(i["slug"] == b_slug for i in only_b["items"])
assert call("GET", "/api/admin/site-feedback", session=a_sess)[0] in (401, 403)
first = b["items"][0]["id"]
assert call("POST", f"/api/admin/site-feedback/{first}/done", {}, admin)[1]["done"] is True
after = call("GET", "/api/admin/site-feedback", session=admin)[1]
assert after["open"] == b["open"] - 1 and after["items"][-1]["id"] == first  # done items go to the end
assert call("POST", f"/api/admin/site-feedback/{first}/done", {"done": False}, admin)[1]["done"] is False
assert call("POST", "/api/admin/site-feedback/zzzz/done", {}, admin)[0] == 404  # not a feedback id: no such route
assert call("POST", f"/api/admin/site-feedback/{'0' * 16}/done", {}, admin)[0] == 404

# ---- 8. the student sees only their own site's feedback ----
s, mine = call("GET", "/api/student/site-feedback", session=a_sess)
assert s == 200 and mine["enabled"] is True and mine["items"] and all(i["slug"] == a_slug for i in mine["items"])
b_item = only_b["items"][0]["id"]
assert call("POST", f"/api/student/site-feedback/{b_item}/done", {}, a_sess)[0] == 404  # another student's item
a_item = mine["items"][0]["id"]
assert call("POST", f"/api/student/site-feedback/{a_item}/done", {}, a_sess)[1]["done"] is True
assert call("GET", "/api/student/site-feedback")[0] == 401

print("site feedback: all checks passed")
