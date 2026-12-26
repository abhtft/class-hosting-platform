"""Tests for the owner and admins of the teacher portal (lambda/staff.py, docs/ADMINS.md, feature F-admin-emails).

No network and no AWS: the platform's sign-in client is a record in the in-memory table, and Google's ID tokens are signed here with a small
RSA key made by this test (pure Python), so the real token check runs. Alerts go to a list instead of the alerts topic."""
import base64
import hashlib
import json
import os
import random
import re
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d123.cloudfront.net", KEYS_PARAM="/k")
os.environ.pop("STAFF_ENABLED", None)
here = os.path.dirname(os.path.abspath(__file__))
root = os.path.join(here, "..")
sys.path[:0] = [os.path.join(root, "lambda")]
import auth  # noqa: E402
import identity  # noqa: E402
import jwtcheck  # noqa: E402
import portal  # noqa: E402
import staff  # noqa: E402

AT = chr(64)
T0 = 1_800_000_000
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"0" * 32),
})
db = portal.db
alerts = []
staff.publish = lambda subject, message: alerts.append((subject, message))
ensured = []
staff.ensure = lambda url: ensured.append(url)


def addr(local, domain="school.edu"):
    return local + AT + domain


ip_counter = [0]


def call(method, path, body=None, session=None, now=T0, ip=None, query=None):
    ip_counter[0] += 1
    ip = ip or f"10.9.{ip_counter[0] // 250}.{ip_counter[0] % 250}"
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    if query:
        event["queryStringParameters"] = query
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


def owner_login(now=T0):
    return call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"}, now=now)[1]["session"]


# ---------------------------------------------------------------- 0. the template and the switch
template = open(os.path.join(root, "template.yaml")).read()
params = template[template.index("\nParameters:"):template.index("\nRules:")]
assert re.search(r"  StaffEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "admins are off unless asked for"
assert "STAFF_ENABLED: !Ref StaffEnabled" in template[template.index("\nGlobals:"):template.index("\nResources:")]
assert staff.MAX_ADMINS == 5 and staff.ADMIN_SESSION_SECONDS == 8 * 3600 and staff.ACTIVITY_SECONDS == 365 * 86400 and staff.PASS_SECONDS == 300

# ---------------------------------------------------------------- 1. off by default: nothing changes
owner = owner_login()
status, tokens = call("POST", "/api/admin/tokens", {"days": 5, "student_name": "Ann Lee"}, owner)
assert status == 201, tokens
TID = tokens["item"]["id"]
assert call("GET", "/api/admin/tokens", session=owner)[0] == 200
assert call("GET", "/api/admin/staff/me", session=owner)[1] == {"role": "owner", "name": "teacher", "enabled": False, "owner_only": []}
for path in ("/api/admin/staff", "/api/admin/staff/activity"):
    status, data = call("GET", path, session=owner)
    assert status == 404 and "StaffEnabled" in data["error"], (path, status, data)
assert call("POST", "/api/admin/staff/pass", {"password": "correct horse", "action": "add", "target": addr("bea")}, owner)[0] == 404
assert call("GET", "/api/teacher/google/config")[1] == {"enabled": False}
assert call("POST", "/api/teacher/google/login", {"code": "code-abcdefgh", "verifier": "v" * 43})[0] == 404
# even a valid admin session (signed with the right key) opens nothing while the switch is off
forged_admin = portal.sign_session("admin", addr("bea"), 3600, T0)
db().put({"pk": "staff#" + addr("bea"), "email": addr("bea"), "role": "admin", "added_at": T0})
assert call("GET", "/api/admin/tokens", session=forged_admin)[0] == 401
db().delete("staff#" + addr("bea"))
assert not [k for k in db().items if k.startswith("act#")], "no activity is written while off"
print("  ok  off by default (StaffEnabled false): the owner works as before, the admin routes answer 404, no admin session opens anything, nothing is recorded")

# ---------------------------------------------------------------- 2. switched on: the owner adds an admin with a password pass
os.environ["STAFF_ENABLED"] = "true"
status, data = call("GET", "/api/admin/staff", session=owner)
assert status == 200 and data["owner"] is None and data["admins"] == [] and data["max_admins"] == 5 and data["google_ready"] is False


def make_pass(action, target, password="correct horse", session=None, ip=None):
    return call("POST", "/api/admin/staff/pass", {"password": password, "action": action, "target": target}, session or owner, ip=ip)


status, data = make_pass("add", addr("bea"))
assert status == 200 and data["expires_at"] == T0 + 300, data
p = data["pass"]
assert call("POST", "/api/admin/staff/admins", {"email": addr("bea"), "pass": "x" * 32}, owner)[0] == 403, "an unknown pass is refused"
assert call("POST", "/api/admin/staff/admins", {"email": addr("cal"), "pass": p}, owner)[0] == 403, "a pass covers one address"
status, data = call("POST", "/api/admin/staff/admins", {"email": addr("BEA").upper().replace("SCHOOL.EDU", "School.edu"), "pass": p}, owner)
assert status == 201 and data["admin"]["email"] == addr("bea") and [a["email"] for a in data["admins"]] == [addr("bea")], data
assert call("POST", "/api/admin/staff/admins", {"email": addr("bea"), "pass": p}, owner)[0] == 403, "a pass works once"
assert alerts and "added" in alerts[-1][0] and addr("bea") in alerts[-1][1]
p2 = make_pass("add", addr("cal"))[1]["pass"]
assert call("POST", "/api/admin/staff/admins", {"email": addr("cal"), "pass": p2}, owner, now=T0 + 301)[0] == 403, "a pass lasts 5 minutes"
p3 = make_pass("remove", addr("cal"))[1]["pass"]
assert call("POST", "/api/admin/staff/admins", {"email": addr("cal"), "pass": p3}, owner)[0] == 403, "a remove pass does not add"
assert make_pass("add", "not an address")[0] == 400
assert make_pass("delete-everything", addr("cal"))[0] == 400
assert make_pass("add", addr("bea"))[0] == 200 and call("POST", "/api/admin/staff/admins", {"email": addr("bea"), "pass": make_pass("add", addr("bea"))[1]["pass"]}, owner)[0] == 409
print("  ok  adding an admin: the owner's password gives a 5-minute pass for one change to one address; it works once; an alert e-mail is sent")

# a wrong password counts toward the same lockout as the sign-in page
for i in range(portal.MAX_FAILED_LOGINS - 1):
    assert make_pass("add", addr("cal"), password="wrong", ip="7.7.7.7")[0] == 401
assert make_pass("add", addr("cal"), password="wrong", ip="7.7.7.7")[0] == 401
assert make_pass("add", addr("cal"), ip="7.7.7.7")[0] == 429, "locked after too many wrong passwords, like the sign-in page"
assert call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"}, ip="7.7.7.7")[0] == 429, "the same lock"
print("  ok  a wrong password at the confirm step counts toward the sign-in lockout (same counter)")
assert owner_login(now=T0 + 61), "a right password after the slowdown wait clears the per-account lock"

# the most admins
for name in ("cal", "dee", "eve", "fay"):
    assert call("POST", "/api/admin/staff/admins", {"email": addr(name), "pass": make_pass("add", addr(name))[1]["pass"]}, owner)[0] == 201
status, data = call("POST", "/api/admin/staff/admins", {"email": addr("gus"), "pass": make_pass("add", addr("gus"))[1]["pass"]}, owner)
assert status == 409 and "5 admins" in data["error"]
assert len(call("GET", "/api/admin/staff", session=owner)[1]["admins"]) == 5
print("  ok  at most 5 admins besides the owner (staff.maxAdmins)")

# ---------------------------------------------------------------- 3. the owner e-mail
status, data = call("POST", "/api/admin/staff/owner", {"email": addr("ani", "gmail.com"), "pass": make_pass("owner", addr("ani", "gmail.com"))[1]["pass"],
                                                       "portal_url": "https://abc123.cloudfront.net"}, owner)
assert status == 200 and data["owner"]["email"] == addr("ani", "gmail.com") and data["owner"]["role"] == "owner", data
assert ensured == ["https://abc123.cloudfront.net"], "the platform's Google sign-in client is made when the owner e-mail is set"
bad_url = call("POST", "/api/admin/staff/owner", {"email": addr("ani", "gmail.com"), "pass": make_pass("owner", addr("ani", "gmail.com"))[1]["pass"],
                                                  "portal_url": "https://evil.example.com"}, owner)
assert bad_url[0] == 400
status, data = call("POST", "/api/admin/staff/owner", {"email": addr("bea"), "pass": make_pass("owner", addr("bea"))[1]["pass"]}, owner)
assert status == 409 and "admin" in data["error"], "an admin address cannot be the owner's"
status, data = call("POST", "/api/admin/staff/admins", {"email": addr("ani", "gmail.com"), "pass": make_pass("add", addr("ani", "gmail.com"))[1]["pass"]}, owner)
assert status == 409 and "owner" in data["error"]
print("  ok  the owner e-mail: set with the password, shown first, never also an admin; setting it makes the Google sign-in client")

# ---------------------------------------------------------------- 4. sign-in with Google for the owner and admins
rng = random.Random(20261218)


def is_prime(n):
    if n % 2 == 0:
        return n == 2
    d, r = n - 1, 0
    while d % 2 == 0:
        d, r = d // 2, r + 1
    for a in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def prime(bits):
    while True:
        p_ = rng.getrandbits(bits) | (1 << (bits - 1)) | 1
        if is_prime(p_) and (p_ - 1) % 65537 != 0:
            return p_


def make_key(bits=1024):
    a, b = prime(bits // 2), prime(bits // 2)
    return {"n": a * b, "e": 65537, "d": pow(65537, -1, (a - 1) * (b - 1))}


def b64u(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def make_token(key, claims):
    head = b64u(json.dumps({"alg": "RS256", "kid": "kid-1"}).encode())
    body = b64u(json.dumps(claims).encode())
    k = (key["n"].bit_length() + 7) // 8
    info = jwtcheck.SHA256_PREFIX + hashlib.sha256((head + "." + body).encode()).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(info) - 3) + b"\x00" + info
    return head + "." + body + "." + b64u(pow(int.from_bytes(em, "big"), key["d"], key["n"]).to_bytes(k, "big"))


KEY, OTHER = make_key(), make_key()
JWKS = json.dumps({"keys": [{"kty": "RSA", "kid": "kid-1", "alg": "RS256", "use": "sig",
                             "n": b64u(KEY["n"].to_bytes((KEY["n"].bit_length() + 7) // 8, "big")), "e": b64u((65537).to_bytes(3, "big"))}]})
ISS = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_POOL"
db().put({"pk": auth.PLATFORM_KEY, "pool_id": "us-east-1_POOL", "domain": "sd-class-abc", "portal_client_id": "client-portal",
          "portal_callback": "https://abc123.cloudfront.net/student.html"})
cfg = call("GET", "/api/teacher/google/config")[1]
assert cfg["enabled"] is True and cfg["client_id"] == "client-portal" and cfg["redirect_uri"].endswith("/student.html"), cfg
assert "secret" not in json.dumps(cfg).lower()
assert call("GET", "/api/admin/staff", session=owner)[1]["google_ready"] is True
state = {"key": KEY}


def google(email, now=T0, **over):
    claims = {"iss": ISS, "aud": "client-portal", "token_use": "id", "sub": "sub-" + email.split(AT)[0], "email": email, "email_verified": True,
              "iat": now - 10, "exp": now + 3000, **over}
    claims = {k: v for k, v in claims.items() if v is not None}
    post = lambda url, fields: json.dumps({"id_token": make_token(state["key"], claims)})  # noqa: E731
    jwtcheck.forget_keys()
    ip_counter[0] += 1
    event = {"requestContext": {"http": {"sourceIp": f"10.8.{ip_counter[0] // 250}.{ip_counter[0] % 250}"}}, "headers": {}}
    try:
        return 200, staff.google_login({"code": "code-abcdefgh", "verifier": "v" * 43}, event, now, post, lambda url: JWKS)
    except portal.PortalError as e:
        return e.status, str(e)


alerts.clear()
status, out = google(addr("bea"))
assert status == 200 and out["role"] == "admin" and out["expires_at"] == T0 + 8 * 3600, out
admin = out["session"]
assert alerts and "first time" in alerts[0][0], "the first sign-in sends one alert"
assert google(addr("bea"))[0] == 200 and len(alerts) == 1, "later sign-ins send none"
rec = db().get("staff#" + addr("bea"))
assert rec["first_signin_at"] == T0 and rec["last_signin_at"] == T0
status, out = google(addr("ani", "gmail.com"))
assert status == 200 and out["role"] == "owner", out
owner_google = out["session"]
assert call("GET", "/api/admin/staff/me", session=owner_google)[1]["role"] == "owner"
assert call("GET", "/api/admin/staff", session=owner_google)[0] == 200, "the owner's Google sign-in is the owner view"
for case, email, over, expected in (
    ("not on the list", addr("zed"), {}, 403),
    ("unverified", addr("bea"), {"email_verified": False}, 403),
    ("no verified fact", addr("bea"), {"email_verified": None}, 403),
    ("fake text", addr("bea"), {"email_verified": "yes"}, 403),
    ("a student app's token", addr("bea"), {"aud": "client-of-an-app"}, 401),
    ("expired", addr("bea"), {"exp": T0 - 500}, 401),
    ("look-alike", addr("bea", "school.edu.evil.com"), {}, 403),
):
    status, message = google(email, **over)
    assert status == expected, (case, status, message)
state["key"] = OTHER
assert google(addr("bea"))[0] == 401, "a token signed by someone else"
state["key"] = KEY
assert google(addr("bea"), email_verified="true")[0] == 200, "Cognito may write the fact as text"
print("  ok  Google sign-in for staff: an admin gets an admin session (8 hours), the owner e-mail gets the owner view; strangers, unverified addresses, "
      "a student app's token, expired or foreign tokens are refused; one alert on an admin's first sign-in")

# ---------------------------------------------------------------- 5. what an admin can and cannot do
assert call("GET", "/api/admin/tokens", session=admin)[0] == 200
assert call("GET", "/api/admin/staff/me", session=admin)[1]["role"] == "admin"
assert call("POST", f"/api/admin/tokens/{TID}/extend", {"days": 3}, admin)[0] == 200, "admins extend projects"
assert call("GET", "/api/admin/requests", session=admin)[0] == 200
assert call("GET", "/api/admin/feedback", session=admin)[0] == 200
for method, path in (
    ("POST", f"/api/admin/tokens/{TID}/revoke"), ("POST", f"/api/admin/tokens/{TID}/token"), ("POST", f"/api/admin/tokens/{TID}/student-session"),
    ("POST", f"/api/admin/tokens/{TID}/storage/clear"), ("POST", f"/api/admin/tokens/{TID}/knowledge/clear"),
    ("POST", f"/api/admin/tokens/{TID}/traces/clear"), ("POST", f"/api/admin/tokens/{TID}/playground/delete"),
    ("POST", f"/api/admin/tokens/{TID}/token/new"), ("GET", f"/api/admin/tokens/{TID}/backend/logs"),
    ("POST", f"/api/admin/tokens/{TID}/extras-cap"), ("POST", f"/api/admin/tokens/{TID}/extras/ses/revoke"),
    ("POST", "/api/admin/extras/class-cap"), ("POST", "/api/admin/extras/email-sender"), ("POST", "/api/admin/leads/forget"), ("DELETE", "/api/admin/leads/0123456789abcdef"),
    ("GET", "/api/admin/leads/export"), ("GET", "/api/admin/exports"), ("GET", "/api/admin/exports/tokens"), ("GET", "/api/admin/identity"),
    ("POST", "/api/admin/identity"), ("GET", "/api/admin/traces/export"), ("DELETE", "/api/admin/traces/ann/tr_0123456789abcdef"),
    ("DELETE", "/api/admin/knowledge/library/collections/x"), ("POST", "/api/admin/worker/start"), ("POST", "/api/admin/worker/stop"),
    ("POST", "/api/admin/worker/settings"), ("GET", "/api/admin/staff"), ("GET", "/api/admin/staff/activity"), ("POST", "/api/admin/staff/pass"),
    ("POST", "/api/admin/staff/admins"), ("POST", "/api/admin/staff/admins/remove"), ("POST", "/api/admin/staff/owner"),
):
    status, data = call(method, path, {}, admin)
    assert status == 403 and data["error"] == "Only the owner can do this.", (method, path, status, data)
assert call("POST", f"/api/admin/tokens/{TID}/leads", {"heading": "Hi", "origins": ["https://a.example"]}, admin)[0] == 403, "only the owner lets an outside site in"
assert "a.example" not in json.dumps(db().get("tok#" + TID))
assert db().get("tok#" + TID).get("revoked") is False, "nothing happened"
assert call("POST", "/api/admin/staff/pass", {"password": "correct horse", "action": "add", "target": addr("gus")}, admin)[0] == 403, "an admin cannot add admins"
print("  ok  admins work projects, requests and feedback; every owner-only action answers 403 and changes nothing; admins cannot add admins")

# a student, a Google student or a connector session never opens an admin route
student = call("POST", "/api/student/login", {"token": tokens["token"]})[1]["session"]
assert call("GET", "/api/admin/tokens", session=student)[0] == 401
user_session = portal.sign_session("user", "sub-bea", 3600, T0)
assert call("GET", "/api/admin/tokens", session=user_session)[0] == 401
assert call("GET", "/api/admin/tokens", session=portal.sign_session("connector", "x", 3600, T0))[0] == 401
assert call("GET", "/api/admin/tokens", session="garbage")[0] == 401
assert call("GET", "/api/admin/tokens")[0] == 401
assert call("GET", "/api/student/me", session=admin)[0] == 401, "an admin session is not a student session"
assert call("GET", "/api/student/google/me", session=admin)[0] == 401, "nor a Google student's"
assert call("GET", "/api/admin/tokens", session=admin, now=T0 + 8 * 3600 + 1)[0] == 401, "an admin session ends after sessions.adminHours"
print("  ok  student, Google student and connector sessions never open an admin route; an admin session opens no student route and ends after 8 hours")

# ---------------------------------------------------------------- 6. removing an admin ends access at the next click
assert call("POST", "/api/admin/staff/admins/remove", {"email": addr("bea"), "pass": make_pass("add", addr("bea"))[1]["pass"]}, owner)[0] == 403
status, data = call("POST", "/api/admin/staff/admins/remove", {"email": addr("bea"), "pass": make_pass("remove", addr("bea"))[1]["pass"]}, owner)
assert status == 200 and addr("bea") not in [a["email"] for a in data["admins"]], data
assert "removed" in alerts[-1][0]
status, data = call("GET", "/api/admin/tokens", session=admin)
assert status == 401 and "ended" in data["error"], "the open session stops at once"
assert google(addr("bea"))[0] == 403, "and the address cannot sign in again"
assert call("POST", "/api/admin/staff/admins/remove", {"email": addr("bea"), "pass": make_pass("remove", addr("bea"))[1]["pass"]}, owner)[0] == 404
print("  ok  removing an admin: the open session stops at its next request and the address can no longer sign in")

# the owner's Google session stops when the owner e-mail changes or the switch goes off
new_owner = addr("owner", "gmail.com")
call("POST", "/api/admin/staff/owner", {"email": new_owner, "pass": make_pass("owner", new_owner)[1]["pass"]}, owner)
assert call("GET", "/api/admin/tokens", session=owner_google)[0] == 401, "the old owner address's Google session stops"
assert google(addr("ani", "gmail.com"))[0] == 403
owner_google = google(new_owner)[1]["session"]
assert call("GET", "/api/admin/tokens", session=owner_google)[0] == 200
os.environ["STAFF_ENABLED"] = "false"
assert call("GET", "/api/admin/tokens", session=owner_google)[0] == 401, "switched off: the owner's Google session stops"
assert call("GET", "/api/admin/tokens", session=owner)[0] == 200, "the password session works whatever the switch"
os.environ["STAFF_ENABLED"] = "true"
print("  ok  the owner's Google session stops when the owner e-mail changes or admins are switched off; the password login always works")

# ---------------------------------------------------------------- 7. the activity record and who decided
cal = google(addr("cal"))[1]["session"]
assert call("POST", f"/api/admin/tokens/{TID}/offline", {}, cal)[0] == 200
assert call("POST", f"/api/admin/tokens/{TID}/online", {}, owner)[0] == 200
call("GET", "/api/admin/tokens", session=cal)
status, data = call("GET", "/api/admin/staff/activity", session=owner)
assert status == 200, data
actions = [(e["by"], e["who"], e["action"], e["target"]) for e in data["entries"]]
assert actions[0] == ("owner", "teacher", "POST /api/admin/tokens/{id}/online", tokens["item"]["slug"]), actions[:3]
assert actions[1] == ("admin", addr("cal"), "POST /api/admin/tokens/{id}/offline", tokens["item"]["slug"]), actions[:3]
assert ("admin", addr("cal"), "first sign-in", "") in actions
assert ("owner", "teacher", "admin removed", addr("bea")) in actions and ("owner", "teacher", "admin added", addr("bea")) in actions
assert not any(a[2].startswith("GET ") for a in actions), "reads are not recorded"
backend_env = f"/api/admin/tokens/{TID}/backend/env"
assert staff.action_name("GET", backend_env) == "GET /api/admin/tokens/{id}/backend/env"
staff.record_read({"role": "admin", "name": addr("cal")}, "GET", backend_env, T0)  # what portal.py does when the keys editor is opened (tests/test_backend.py)
newest = call("GET", "/api/admin/staff/activity", session=owner)[1]["entries"][0]
assert (newest["who"], newest["action"], newest["target"]) == (addr("cal"), "GET /api/admin/tokens/{id}/backend/env", tokens["item"]["slug"]), newest
assert not any("pass" in a[2] for a in actions), "the password step itself is not an entry"
first = call("GET", "/api/admin/staff/activity", session=owner, query={"limit": "2"})[1]
assert len(first["entries"]) == 2 and first["next"]
second = call("GET", "/api/admin/staff/activity", session=owner, query={"limit": "2", "before": first["next"]})[1]
assert second["entries"][0]["id"] < first["entries"][-1]["id"]
entry = db().get(first["entries"][0]["id"])
assert entry["ttl"] == T0 + 365 * 86400
assert portal.actor_by() == "teacher", "cleared after every request"
print("  ok  activity: every change by the owner or an admin is kept with who, what and which site (a year), newest first, in pages; reads are not kept, except opening a project's backend keys")

# access decisions record the real person (teacher side only)
import access  # noqa: E402
portal._actor["now"] = {"role": "admin", "name": addr("cal"), "label": "cal"}
assert portal.actor_by() == "admin:" + addr("cal")
portal._actor["now"] = None
# two requests at once (the dev server answers in threads): one ending never makes the other forget who asked, which would drop the project's tag
import threading  # noqa: E402
portal._actor["now"] = {"role": "owner", "name": "teacher", "label": "teacher"}
other = threading.Thread(target=lambda: portal._actor.__setitem__("now", None))
other.start()
other.join()
assert portal._actor["now"] and portal.store_view(db().get("tok#" + TID), T0), "each request has its own"
portal._actor["now"] = None
r = {"id": "r1", "kind": "new_site", "state": "rejected", "requested": {}, "created_at": T0, "requester": "sub-x", "decided_by": "admin:" + addr("cal")}
assert access.request_view(r, True)["decided_by"] == "admin:" + addr("cal")
assert "decided_by" not in access.request_view(r, False), "a student never sees who on the teacher's side decided"
print("  ok  access decisions record who decided (the owner as teacher, an admin by address), shown on the teacher's side only")

# ---------------------------------------------------------------- 8. logs never carry an address or a session
import io  # noqa: E402
import contextlib  # noqa: E402
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    google(addr("cal"))
    google(addr("zed"))
    call("POST", "/api/admin/staff/admins", {"email": addr("hal"), "pass": make_pass("add", addr("hal"))[1]["pass"]}, owner)
    call("POST", "/api/admin/staff/admins/remove", {"email": addr("hal"), "pass": make_pass("remove", addr("hal"))[1]["pass"]}, owner)
logged = buf.getvalue()
assert "staff_admin_added" in logged and "staff_signin_refused" in logged, logged
assert AT not in logged and "correct horse" not in logged and cal not in logged, logged
print("  ok  logs carry a short hash, never an address, a password or a session")
print("test_staff.py: owner and admins for the teacher portal")
