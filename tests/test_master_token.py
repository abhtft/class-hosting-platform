"""Unit tests for lambda/master_token.py: the teacher can show a project's master token again (docs/archive/plans/MASTER_TOKEN_PLAN.md)."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import master_token  # noqa: E402
import portal  # noqa: E402

DAY = portal.DAY
T0 = 1_800_000_000
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
SECRET_A = portal.b64(b"0" * 32)
SECRET_B = portal.b64(b"1" * 32)


def use_secret(secret):
    portal._teacher.update(loaded_at=10**12, value={
        "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": secret})


portal._store = portal.MemoryStore()
use_secret(SECRET_A)


def call(method, path, body=None, session=None, now=T0):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"]), result["headers"], out.getvalue()


def login(now=T0):
    status, body, _, _ = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"}, now=now)
    assert status == 200, body
    return body["session"]


admin = login()

# ---- a new project's token is derived, looks the same as before, and its hash is still the project's id ----
status, made, _, _ = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha"}, admin)
assert status == 201, made
token, pid = made["token"], made["item"]["id"]
assert token.startswith("mds_") and len(token) == 4 + 22, token
assert portal.token_hash(token) == pid
item = portal.db().get("tok#" + pid)
assert item["token_v"] == 1 and len(item["token_nonce"]) == 32
assert token not in json.dumps(item), "the token text is never stored"
assert master_token.derive(item["token_nonce"]) == token
assert made["item"]["token_viewable"] is True and made["item"]["token_stored"] is True and made["item"]["token_shown_at"] is None

# two projects never share a token
status, other, _, _ = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Ben"}, admin)
assert other["token"] != token

# the student signs in with it exactly as before
status, body, _, _ = call("POST", "/api/student/login", {"token": token})
assert status == 200 and body.get("session"), body

# ---- the list never carries a token ----
status, listing, _, _ = call("GET", "/api/admin/tokens", session=admin)
assert status == 200
assert token not in json.dumps(listing) and other["token"] not in json.dumps(listing)
assert all(t["token_viewable"] for t in listing["tokens"])

# ---- the teacher shows it: same token, no-store, a log line without the token, "last shown" recorded ----
status, shown, headers, logs = call("POST", f"/api/admin/tokens/{pid}/token", session=admin, now=T0 + 60)
assert status == 200 and shown == {"token": token, "shown_at": T0 + 60}, shown
assert headers.get("cache-control") == "no-store"
line = json.loads(logs.strip().splitlines()[-1])
assert line == {"portal": "master_token_shown", "teacher": "teacher", "slug": made["item"]["slug"], "request_id": "req-1"}, line
assert token not in logs and item["token_nonce"] not in logs
after = portal.db().get("tok#" + pid)
assert after["token_shown_at"] == T0 + 60 and after["token_shown_count"] == 1
status, listing, _, _ = call("GET", "/api/admin/tokens", session=admin)
assert next(t for t in listing["tokens"] if t["id"] == pid)["token_shown_at"] == T0 + 60

# ---- only a teacher session can ask ----
assert call("POST", f"/api/admin/tokens/{pid}/token")[0] == 401
student_session = call("POST", "/api/student/login", {"token": token})[1]["session"]
assert call("POST", f"/api/admin/tokens/{pid}/token", session=student_session)[0] == 401, "a student session is not a teacher session"
assert call("GET", f"/api/admin/tokens/{pid}/token", session=admin)[0] == 404, "GET is not a route: a reveal is never a cacheable read"
assert call("POST", f"/api/admin/tokens/{'0' * 64}/token", session=admin)[0] == 404

# ---- a project made before tokens were kept: 404 with a plain reason, and the view says so ----
legacy_token = "mds_" + "x" * 22
lid = portal.token_hash(legacy_token)
portal.db().put({"pk": f"tok#{lid}", "id": lid, "slug": "old-site", "student_name": "Old", "hint": legacy_token[-4:], "created_at": T0 - DAY,
                 "expires_at": T0 + 30 * DAY, "revoked": False, "regen": {"state": "none"}})
status, body, _, _ = call("POST", f"/api/admin/tokens/{lid}/token", session=admin)
assert status == 404 and "not stored" in body["error"], body
legacy_view = next(t for t in call("GET", "/api/admin/tokens", session=admin)[1]["tokens"] if t["id"] == lid)
assert legacy_view["token_viewable"] is False and legacy_view["token_stored"] is False

# ---- a Google-made (personal) project has no master token to show ----
personal = {"pk": f"tok#{'a' * 64}", "id": "a" * 64, "slug": "pers", "student_name": "P", "hint": "pair", "created_at": T0, "expires_at": T0 + DAY,
            "revoked": False, "regen": {"state": "none"}, "kind": "personal", "owner_sub": "sub-1"}
portal.db().put(personal)
assert call("POST", f"/api/admin/tokens/{'a' * 64}/token", session=admin)[0] == 404

# ---- revoked: not shown, and the view says it cannot be ----
status, _, _, _ = call("POST", f"/api/admin/tokens/{other['item']['id']}/revoke", session=admin)
assert status == 200
status, body, _, _ = call("POST", f"/api/admin/tokens/{other['item']['id']}/token", session=admin)
assert status == 409 and "revoked" in body["error"], body
revoked_view = next(t for t in call("GET", "/api/admin/tokens", session=admin)[1]["tokens"] if t["id"] == other["item"]["id"])
assert revoked_view["token_viewable"] is False and revoked_view["token_stored"] is True

# ---- extend, take offline and bring online do not change the token ----
assert call("POST", f"/api/admin/tokens/{pid}/extend", {"days": 10}, admin)[0] == 200
assert call("POST", f"/api/admin/tokens/{pid}/token", session=admin, now=T0 + 120)[1]["token"] == token

# ---- the signing secret changed: the token still signs in but cannot be shown ----
use_secret(SECRET_B)
admin_b = login()
status, body, _, logs = call("POST", f"/api/admin/tokens/{pid}/token", session=admin_b, now=T0 + 180)
assert status == 409 and "can no longer be shown" in body["error"], body
assert "master_token_unshowable" in logs and token not in logs
assert call("POST", "/api/student/login", {"token": token})[0] == 200, "the token itself keeps working"
use_secret(SECRET_A)

# ---- the hourly cap: at most REVEALS_PER_HOUR shows per teacher per hour, then 429; the next hour is fresh ----
cap = master_token.REVEALS_PER_HOUR
hour_start = (T0 // 3600 + 5) * 3600
for i in range(cap):
    assert call("POST", f"/api/admin/tokens/{pid}/token", session=login(hour_start), now=hour_start + i)[0] == 200
status, body, _, logs = call("POST", f"/api/admin/tokens/{pid}/token", session=login(hour_start), now=hour_start + cap)
assert status == 429 and str(cap) in body["error"], body
assert "master_token_capped" in logs
assert call("POST", f"/api/admin/tokens/{pid}/token", session=login(hour_start + 3600), now=hour_start + 3600)[0] == 200

# ---- New token: the old one and everything signed in with it stops at once; the new one opens the same project ----
new_route = f"/api/admin/tokens/{pid}/token/new"
hint, before_first = portal.db().get("tok#" + pid)["hint"], call("POST", "/api/student/login", {"token": token})[1]["session"]
_, connector_subject, _ = portal.token_owner(token, T0)  # what a Claude connector sign-in keeps
assert connector_subject == pid, "a project that never had a new token signs in as before, so old sign-ins keep working after this version"
assert call("GET", "/api/student/me", session=before_first)[0] == 200
assert call("POST", new_route)[0] == 401 and call("POST", new_route, session=before_first)[0] == 401, "only the owner"
status, body, _, logs = call("POST", new_route, session=admin, now=T0 + 200)
assert status == 200 and body["token"]["id"] == pid and body["token"]["slug"] == made["item"]["slug"] and body["token"]["token_shown_at"] is None, body
item = portal.db().get("tok#" + pid)
assert "master_token_renewed" in logs and item["token_nonce"] not in logs and body["token"]["hint"] != hint
assert not {"token_hash", "token_nonce"} & set(body["token"]), "the view never holds them"
second = call("POST", f"/api/admin/tokens/{pid}/token", session=admin, now=T0 + 201)[1]["token"]
assert second != token and second.startswith("mds_") and portal.token_hash(second) == item["token_hash"] and second.endswith(body["token"]["hint"])
assert second not in json.dumps(item)
assert call("POST", "/api/student/login", {"token": token})[0] == 401, "the first token opens nothing"
status, body, _, _ = call("GET", "/api/student/me", session=before_first)
assert status == 401 and "new token" in body["error"], body
for subject in (connector_subject,):
    try:
        portal.site_for_subject(subject, T0)
        raise SystemExit("an old connector sign-in still opens the project")
    except portal.PortalError as e:
        assert e.status == 401
status, body, _, _ = call("POST", "/api/student/login", {"token": second})
assert status == 200 and body["token"]["id"] == pid
second_session = body["session"]
assert call("GET", "/api/student/me", session=second_session)[0] == 200
preview = call("POST", f"/api/admin/tokens/{pid}/student-session", session=admin)[1]["session"]
assert call("GET", "/api/student/me", session=preview)[0] == 200, "the owner's user view works on a project with a new token"

# a second time: the same again, and no record of the token before is left
assert call("POST", new_route, session=admin, now=T0 + 300)[0] == 200
third = call("POST", f"/api/admin/tokens/{pid}/token", session=admin, now=T0 + 301)[1]["token"]
assert call("POST", "/api/student/login", {"token": second})[0] == 401 and call("GET", "/api/student/me", session=second_session)[0] == 401
assert call("GET", "/api/student/me", session=preview)[0] == 401
assert call("POST", "/api/student/login", {"token": third})[0] == 200
assert [r["hash"] for r in portal.db().list_prefix(master_token.RENEWED)] == [portal.token_hash(third)]

# a project from before tokens were kept gets one that can be shown; its old token stops
assert call("POST", "/api/student/login", {"token": legacy_token})[0] == 200
status, body, _, _ = call("POST", f"/api/admin/tokens/{lid}/token/new", session=admin)
assert status == 200 and body["token"]["token_viewable"] is True, body
kept = call("POST", f"/api/admin/tokens/{lid}/token", session=admin)[1]["token"]
assert call("POST", "/api/student/login", {"token": legacy_token})[0] == 401 and call("POST", "/api/student/login", {"token": kept})[1]["token"]["id"] == lid

# not for a revoked project, nor one people open with Google (there is no shared token)
status, body, _, _ = call("POST", f"/api/admin/tokens/{other['item']['id']}/token/new", session=admin)
assert status == 409 and "revoked" in body["error"], body
status, body, _, _ = call("POST", f"/api/admin/tokens/{'a' * 64}/token/new", session=admin)
assert status == 409 and "Google" in body["error"], body

# the id printed on the new token's record is no way in: only a token whose own hash is the current one counts
assert master_token.site_of(pid) is None and master_token.site_of("f" * 64) is None

print("test_master_token.py: all passed")
