"""The preview side of a student's backend (docs/PREVIEW.md, step 1b): off unless preview sites are on, its own function sd-<slug>_preview with
the plain sandbox role, the student's own variables copied from the live function, class storage under its own key and namespace, sign-in with
the preview host's addresses, the gateway sends only x-class-side: preview requests to it, jobs and feedback stay live-only, the allowance is
shared, and it goes away with the live backend. Lambda, S3, logs and Cognito are in-memory fakes; the student's Python code really runs."""
import io
import json
import os
import sys
import time
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", BACKEND_ENABLED="true",
                  SANDBOX_ROLE_ARN="arn:aws:iam::1:role/sandbox", ORIGIN_SECRET="s3cr3t", GATEWAY_CACHE_SECONDS="0", GATEWAY_NEGATIVE_CACHE_SECONDS="0",
                  INFLIGHT_GLOBAL="3", INFLIGHT_STUDENT="2", PER_IP_PER_MINUTE="1000",
                  STORAGE_ENABLED="true", STORAGE_URL="https://storage.example.com")
os.environ.pop("PREVIEW_ENABLED", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
from botocore.exceptions import ClientError  # noqa: E402
import backends  # noqa: E402
import gateway  # noqa: E402
import portal  # noqa: E402
import preview_backend  # noqa: E402
import storage  # noqa: E402
import storage_api  # noqa: E402
from fakes import FakeLambda, FakeLogs, FakeS3, store  # noqa: E402

site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"3" * 32)})
logs, s3 = FakeLogs(), FakeS3()
lam = FakeLambda(logs)


class FakeCognito:
    """Only the two calls the preview side makes: read a client, write it back."""

    def __init__(self):
        self.clients, self.calls, self.fail = {}, [], None

    def describe_user_pool_client(self, UserPoolId, ClientId):
        if self.fail:
            raise ClientError({"Error": {"Code": self.fail, "Message": ""}}, "DescribeUserPoolClient")
        return {"UserPoolClient": dict(self.clients[ClientId])}

    def update_user_pool_client(self, UserPoolId, ClientId, **kw):
        self.calls.append(("update_user_pool_client", ClientId, kw))
        self.clients[ClientId] = {**kw, "UserPoolId": UserPoolId, "ClientId": ClientId}


cognito = FakeCognito()
backends._clients.update({"lambda": lam, "logs": logs, "s3": s3, "cognito-idp": cognito})
now = int(time.time())
db = portal.db

APP = '''
import json, os
def handler(event, context):
    return {"statusCode": 200, "headers": {"content-type": "application/json"},
            "body": json.dumps({"side": os.environ.get("SIDE_MARK"), "path": event["rawPath"], "greeting": os.environ.get("GREETING"),
                                "storage_key": os.environ.get("CLASS_STORAGE_KEY"), "redirect": os.environ.get("CLASS_AUTH_REDIRECT"),
                                "leaked": [h for h in event["headers"] if h in ("x-origin-secret", "x-viewer-ip", "x-class-side")]})}
'''


def zip_bytes(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


def call(method, path, body=None, session=None, at=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=at if at is not None else now)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]


def new_student(name):
    _, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": name}, admin)
    return made["item"]["id"], call("POST", "/api/student/login", {"token": made["token"]})[1]["session"], made["item"]["slug"]


def gw(path, side=None, method="GET", at=None):
    head = {"x-viewer-ip": "9.9.9.9", "x-origin-secret": "s3cr3t", **({"x-class-side": side} if side else {})}
    event = {"rawPath": path, "rawQueryString": "", "headers": head, "body": None, "requestContext": {"http": {"method": method, "sourceIp": "10.0.0.1"}}}
    out = gateway.handler(event, None, now=at if at is not None else now)
    try:
        return out["statusCode"], json.loads(out["body"])
    except ValueError:
        return out["statusCode"], out["body"]


def deploy_live(session, slug, source):
    """A live backend as projects made it before the platform had preview sites (with them on, the token can't publish live)."""
    was = os.environ.pop("PREVIEW_ENABLED", None)
    try:
        _deploy_live(session, slug, source)
    finally:
        if was is not None:
            os.environ["PREVIEW_ENABLED"] = was


def _deploy_live(session, slug, source):
    lam.polls_until_active = 1
    assert call("POST", "/api/student/backend/upload-url", session=session)[0] == 200
    store[f"uploads/{slug}-backend.zip"] = {"Body": zip_bytes({"app.py": source})}
    status, body = call("POST", "/api/student/backend/publish", session=session)
    assert status == 200, body
    for _ in range(5):
        if call("GET", "/api/student/backend", session=session)[1]["token"]["backend"]["state"] == "ready":
            return
    raise AssertionError("live backend never became ready")


def publish_preview(session, slug, source):
    status, body = call("POST", "/api/student/backend/preview/upload-url", session=session)
    if status != 200:
        return status, body
    assert body["uploadUrl"] and body["maxBytes"] == backends.MAX_ZIP_BYTES
    store[f"uploads/{slug}-backend-preview.zip"] = {"Body": zip_bytes({"app.py": source})}
    return call("POST", "/api/student/backend/preview/publish", session=session)


def poll_preview(session, times=6):
    state = None
    for _ in range(times):
        state = call("GET", "/api/student/backend/preview", session=session)[1]["token"]["backend"]["preview"]["state"]
        if state in ("ready", "failed"):
            break
    return state


def env(name):
    return dict((lam.functions[name]["config"].get("Environment") or {}).get("Variables") or {})


def item_of(tid):
    return db().get(f"tok#{tid}")


# ===================== off by default =====================
alice_id, alice, a_slug = new_student("alice")
call("POST", f"/api/admin/tokens/{alice_id}/backend", {"enabled": True}, admin)
deploy_live(alice, a_slug, APP)
assert "preview" not in call("GET", "/api/student/me", session=alice)[1]["token"]["backend"], "no preview block while preview sites are off"
status, body = publish_preview(alice, a_slug, APP)
assert status == 404 and "not switched on" in body["error"], body
assert gw(f"/b/{a_slug}/x", side="preview") == (404, {"error": "not_found"}), "a preview request is refused while preview sites are off"
assert gw(f"/b/{a_slug}/x")[0] == 200, "the live side is unchanged"
print("  ok  off by default: no preview publish, no preview routing")

os.environ["PREVIEW_ENABLED"] = "true"

# ===================== the teacher switch and the allowance stay in charge =====================
bob_id, bob, b_slug = new_student("bob")
status, body = publish_preview(bob, b_slug, APP)
assert status == 403 and body["error"] == backends.NOT_ENABLED, "a student whose backend is off cannot publish a preview either"
assert call("GET", "/api/student/me", session=bob)[1]["token"]["backend"]["preview"]["state"] == "none"
print("  ok  the teacher's backend switch also covers the preview side")

# ===================== publish: own function, sandbox role, the student's variables =====================
assert call("PUT", "/api/student/backend/env", {"name": "GREETING", "value": "hello-live"}, alice)[0] == 200
lam.polls_until_active = 2
status, body = publish_preview(alice, a_slug, APP)
assert status == 200 and body["token"]["backend"]["preview"]["state"] == "creating", body
name = f"sd-{a_slug}_preview"
assert name == preview_backend.function_name(a_slug)
fn = lam.functions[name]
assert fn["config"]["Role"] == "arn:aws:iam::1:role/sandbox" and fn["config"]["MemorySize"] == backends.MEMORY_MB
assert fn["tags"] == {"managed-by": "student-deploy", "slug": a_slug, "side": "preview"}
assert env(name)["GREETING"] == "hello-live", "the student's own variables come along"
assert "CLASS_STORAGE_KEY" not in env(name), "class storage is off for alice: no storage key"
assert poll_preview(alice) == "ready"
assert len([n for n in lam.functions if n.startswith(f"sd-{a_slug}")]) == 2, "the live function is untouched, the preview is a second one"
print("  ok  publish makes sd-<slug>_preview with the sandbox role and the student's own variables")

# ===================== the gateway =====================
PREVIEW_APP = APP.replace('os.environ.get("SIDE_MARK")', '"preview"')
LIVE_APP = APP.replace('os.environ.get("SIDE_MARK")', '"live"')
deploy_live(alice, a_slug, LIVE_APP)
lam.polls_until_active = 1
assert publish_preview(alice, a_slug, PREVIEW_APP)[0] == 200
assert poll_preview(alice) == "ready"
status, live = gw(f"/b/{a_slug}/hello")
assert status == 200 and live["side"] == "live" and live["leaked"] == [], live
status, prev = gw(f"/b/{a_slug}/hello", side="preview")
assert status == 200 and prev["side"] == "preview" and prev["path"] == "/hello" and prev["leaked"] == [], prev
assert gw(f"/b/{a_slug}/hello", side="other")[1]["side"] == "live", "any other value means live"
for path in ("/_jobs/report", "/_feedback", "/_jobs", "/_feedback/x"):
    status, body = gw(f"/b/{a_slug}{path}", side="preview", method="POST")
    assert status == 404 and body["error"] == "live_only", (path, body)
status, body = gw(f"/b/{b_slug}/x", side="preview")
assert status == 404 and body["error"] == "no_backend" and "preview" in body["message"], body
print("  ok  the gateway sends only preview-side requests to the preview function; jobs and feedback stay live-only")

# ===================== the update path writes the variables after the code update =====================
assert call("PUT", "/api/student/backend/env", {"name": "GREETING", "value": "second"}, alice)[0] == 200
lam.polls_until_active = 2
assert publish_preview(alice, a_slug, PREVIEW_APP)[0] == 200
assert ("update_function_code", name) in lam.calls
assert backends.settings(item_of(alice_id))["preview"]["env_pending"] is True
assert poll_preview(alice) == "ready"
assert env(name)["GREETING"] == "second", "the newest variables reach the preview once the code update has finished"
assert backends.settings(item_of(alice_id))["preview"]["env_pending"] is False
print("  ok  a republish writes the variables after the code update finishes")

# a different runtime needs the preview removed first
store[f"uploads/{a_slug}-backend-preview.zip"] = {"Body": zip_bytes({"index.mjs": "export const handler = async () => ({statusCode: 200, body: 'x'});"})}
status, body = call("POST", "/api/student/backend/preview/publish", session=alice)
assert status == 400 and "runtime" in body["error"], body

# ===================== the allowance is shared =====================
call("POST", f"/api/admin/tokens/{alice_id}/backend", {"runs_limit": 0}, admin)
assert gw(f"/b/{a_slug}/x", side="preview")[1]["error"] == "allowance_exhausted", "a preview run counts against the same allowance"
call("POST", f"/api/admin/tokens/{alice_id}/backend", {"runs_limit": 5000}, admin)
period = backends.period_info("month", now)[0]
before = db().get(f"runs#{a_slug}#{period}")["count"]
assert gw(f"/b/{a_slug}/x", side="preview")[0] == 200
assert db().get(f"runs#{a_slug}#{period}")["count"] == before + 1, "one counter for both sides"
print("  ok  preview runs count against the live allowance")

# the teacher's off switch reaches the preview function too
call("POST", f"/api/admin/tokens/{alice_id}/backend", {"enabled": False}, admin)
assert lam.functions[name]["concurrency"] == 0
call("POST", f"/api/admin/tokens/{alice_id}/backend", {"enabled": True}, admin)
assert lam.functions[name]["concurrency"] is None
print("  ok  the teacher's switch reaches the preview function")

# ===================== class storage: its own key and namespace, one allowance =====================
carol_id, carol, c_slug = new_student("carol")
call("POST", f"/api/admin/tokens/{carol_id}/backend", {"enabled": True}, admin)
assert call("POST", f"/api/admin/tokens/{carol_id}/storage", {"enabled": True}, admin)[0] == 200
deploy_live(carol, c_slug, LIVE_APP)
lam.polls_until_active = 1
assert publish_preview(carol, c_slug, PREVIEW_APP)[0] == 200 and poll_preview(carol) == "ready"
live_key = storage.settings(item_of(carol_id))["key"]
preview_key = storage.settings(item_of(carol_id))["preview_key"]
assert preview_key.startswith(f"cs_{c_slug}_p.") and preview_key != live_key
assert env(f"sd-{c_slug}_preview")["CLASS_STORAGE_KEY"] == preview_key and env(f"sd-{c_slug}")["CLASS_STORAGE_KEY"] == live_key
assert "preview_key" not in json.dumps(call("GET", "/api/student/me", session=carol)[1]) and preview_key not in json.dumps(call("GET", "/api/student/me", session=carol)[1])


def api(key, method, path, body=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method}}, "headers": {"Authorization": f"Bearer {key}"},
             "queryStringParameters": None, "body": json.dumps(body) if body is not None else None}
    result = storage_api.handler(event, now=now)
    return result["statusCode"], json.loads(result["body"])


assert api(live_key, "PUT", "/v1/data/notes/a", {"value": "live note"})[0] == 200
assert api(preview_key, "PUT", "/v1/data/notes/a", {"value": "preview note"})[0] == 200
assert api(live_key, "GET", "/v1/data/notes/a")[1]["value"] == "live note", "the preview never overwrites live data"
assert api(preview_key, "GET", "/v1/data/notes/a")[1]["value"] == "preview note"
assert len(api(live_key, "GET", "/v1/data/notes")[1]["items"]) == 1 and len(api(preview_key, "GET", "/v1/data/notes")[1]["items"]) == 1
forged = f"cs_{c_slug}_p." + live_key.split(".", 1)[1]
assert api(forged, "GET", "/v1/data/notes/a")[0] == 401, "the live secret is no good as a preview key"
assert api(f"cs_{a_slug}_p." + preview_key.split(".", 1)[1], "GET", "/v1/data/notes/a")[0] == 401, "a key is only good for its own student"
period = backends.period_info(storage.limits(item_of(carol_id))["ops_period"], now)[0]
ops = db().get(f"sops#{c_slug}#{period}")["count"]
assert ops == 6 and db().get(f"sops#{c_slug}_p#{period}") is None, "one operations allowance for both sides"
print("  ok  preview storage has its own key and data, and shares the operations allowance")

assert call("POST", f"/api/admin/tokens/{carol_id}/storage/clear", {"scope": "data"}, admin)[0] == 200
assert api(live_key, "GET", "/v1/data/notes/a")[0] == 404 and api(preview_key, "GET", "/v1/data/notes/a")[0] == 404, "clearing a student clears both sides"
print("  ok  the teacher's clear empties both sides")

# ===================== sign-in: the preview host's addresses =====================
cognito.clients["c1"] = {"ClientName": "app-carol", "AllowedOAuthFlows": ["code"], "AllowedOAuthScopes": ["openid"],
                         "CallbackURLs": [f"https://{c_slug}.example.com/api/auth/callback"], "LogoutURLs": [f"https://{c_slug}.example.com/"],
                         "SupportedIdentityProviders": ["Google"], "ExplicitAuthFlows": ["ALLOW_REFRESH_TOKEN_AUTH"], "EnableTokenRevocation": True}
db().update(f"tok#{carol_id}", {"auth": {"enabled": True, "client_id": "c1", "pool_id": "pool1", "domain": "dom",
                                          "callback": f"https://{c_slug}.example.com/api/auth/callback", "logout": f"https://{c_slug}.example.com/",
                                          "session_key": "k" * 40}})
assert publish_preview(carol, c_slug, PREVIEW_APP)[0] == 200 and poll_preview(carol) == "ready"
saved = cognito.clients["c1"]
assert saved["CallbackURLs"] == sorted([f"https://{c_slug}.example.com/api/auth/callback", f"https://{c_slug}-preview.example.com/api/auth/callback"])
assert saved["LogoutURLs"] == sorted([f"https://{c_slug}.example.com/", f"https://{c_slug}-preview.example.com/"])
assert saved["AllowedOAuthFlows"] == ["code"] and saved["SupportedIdentityProviders"] == ["Google"], "the client keeps its own settings"
penv = env(f"sd-{c_slug}_preview")
assert penv["CLASS_AUTH_REDIRECT"] == f"https://{c_slug}-preview.example.com/api/auth/callback"
assert penv["CLASS_AUTH_HOME"] == f"https://{c_slug}-preview.example.com/" and penv["CLASS_AUTH_CLIENT_ID"] == "c1"
assert gw(f"/b/{c_slug}/x", side="preview")[1]["redirect"] == penv["CLASS_AUTH_REDIRECT"]
updates = len(cognito.calls)
assert publish_preview(carol, c_slug, PREVIEW_APP)[0] == 200 and poll_preview(carol) == "ready"
assert len(cognito.calls) == updates, "the addresses are added once"
print("  ok  sign-in on the preview side uses the preview host's return addresses on the same client")

# a sign-in client that cannot be read does not stop a preview publish
dave_id, dave, d_slug = new_student("dave")
call("POST", f"/api/admin/tokens/{dave_id}/backend", {"enabled": True}, admin)
db().update(f"tok#{dave_id}", {"auth": {"enabled": True, "client_id": "missing", "pool_id": "pool1", "domain": "dom",
                                         "callback": "c", "logout": "l", "session_key": "k" * 40}})
cognito.fail = "ResourceNotFoundException"
assert publish_preview(dave, d_slug, APP)[0] == 200 and poll_preview(dave) == "ready"
assert "CLASS_AUTH_REDIRECT" not in env(f"sd-{d_slug}_preview"), "no half-made sign-in on the preview side"
cognito.fail = None
print("  ok  a sign-in problem never blocks a preview publish")

# ===================== removal =====================
status, body = call("DELETE", "/api/student/backend/preview", session=dave)
assert status == 200 and body["token"]["backend"]["preview"]["state"] == "none"
assert f"sd-{d_slug}_preview" not in lam.functions and f"sd-{d_slug}" not in lam.functions, "dave never had a live function"
assert call("DELETE", "/api/student/backend", session=alice)[0] == 403, "with preview sites on, the token can't remove the live backend"
os.environ.pop("PREVIEW_ENABLED")
assert call("DELETE", "/api/student/backend", session=alice)[0] == 200
os.environ["PREVIEW_ENABLED"] = "true"
assert name not in lam.functions and f"sd-{a_slug}" not in lam.functions, "removing the live backend removes the preview too"
assert "preview" not in backends.settings(item_of(alice_id))
assert gw(f"/b/{a_slug}/x", side="preview")[1]["error"] == "no_backend"
print("  ok  the preview goes with the live backend, or on its own")

print("preview backend: all checks passed")
