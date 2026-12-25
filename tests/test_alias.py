"""The public name of a project (lambda/alias.py, the copy and hooks in lambda/app.py, the gateway and leads lines; guide docs/PUBLIC_NAME.md).

The real name never changes; a second, public name serves the same site from a copy of its folder, and every publish, leads change, take-offline
and bring-online keeps the copy in step. Run against the in-memory S3, CloudFront and DynamoDB of the other deploy tests."""
import contextlib
import io
import json
import os
import sys
import time
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", ORIGIN_SECRET="s3cr3t")
os.environ.pop("LEADS_TABLE", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import gateway  # noqa: E402
import leads  # noqa: E402
import portal  # noqa: E402
from fakes import FakeCloudFront, FakeS3, FakeSSM, invalidations, store  # noqa: E402

app.s3, app.ssm, app.cloudfront = FakeS3(), FakeSSM(), FakeCloudFront()  # FakeSSM knows the legacy student "alice"
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"1" * 32),
})
T0 = 1_800_000_000


def call(method, path, body=None, session=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}}, "routeKey": "ANY /api/{proxy+}",
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = app.handler(event, None)
    return result["statusCode"], json.loads(result["body"])


def make_zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


def upload(session, files):
    status, body = call("POST", "/api/student/upload-url", session=session)
    assert status == 200, body
    store[body["uploadUrl"].split("/s3/", 1)[1]] = {"Body": make_zip(files)}
    return call("POST", "/api/student/publish", session=session)


def folder(name):
    return sorted(k[len(f"sites/{name}/"):] for k in store if k.startswith(f"sites/{name}/"))


def set_name(pid, name):
    return call("POST", f"/api/admin/tokens/{pid}/public-name", {"name": name}, admin)


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]
_, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Claude One", "slug": "claude1"}, admin)
pid, token = made["item"]["id"], made["token"]
assert made["item"]["slug"] == "claude1" and made["item"]["alias"] == "" and made["item"]["url"] == "https://claude1.example.com/"
student = call("POST", "/api/student/login", {"token": token})[1]["session"]
status, body = upload(student, {"index.html": "<h1>v1</h1>", "assets/a.js": "1"})
assert status == 200 and body["url"] == "https://claude1.example.com/"
assert folder("claude1") == ["assets/a.js", "index.html"] and folder("basera") == []
print("  ok  before a public name nothing is different")

# ---- refusals: nothing is claimed, nothing is copied ----
_, other = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Other", "slug": "taken"}, admin)
for bad, why in (("Basera Home", 400), ("sites", 400), ("api", 400), ("-x", 400), ("a" * 31, 400), ("claude1", 400), ("taken", 409), ("alice", 409)):
    status, body = set_name(pid, bad)
    assert status == why, (bad, status, body)
assert call("POST", f"/api/admin/tokens/{pid}/public-name", {}, admin)[0] == 400
assert call("POST", f"/api/admin/tokens/{pid}/public-name", {"name": 5}, admin)[0] == 400
assert call("POST", f"/api/admin/tokens/{pid}/public-name", {"name": "basera"}, student)[0] == 401, "only the teacher"
assert portal.db().get("slug#basera") is None and folder("basera") == []
print("  ok  bad, reserved, own, taken and legacy names are refused and change nothing")

# a folder that already has files under that name is never overwritten
store["sites/basera/index.html"] = {"Body": b"someone else"}
status, body = set_name(pid, "basera")
assert status == 502 and "already exists" in body["error"] and portal.db().get("slug#basera") is None
assert store["sites/basera/index.html"]["Body"] == b"someone else"
del store["sites/basera/index.html"]
print("  ok  an unrelated folder with that name is left alone and the name is given back")

# ---- set: the same site at the second address ----
status, body = set_name(pid, " Basera ")
t = body["token"]
assert status == 200 and t["alias"] == "basera" and t["url"] == "https://basera.example.com/" and t["original_url"] == "https://claude1.example.com/"
assert t["slug"] == "claude1", "the real name never changes"
assert folder("basera") == folder("claude1") == ["assets/a.js", "index.html"]
assert store["sites/basera/index.html"]["Body"] == b"<h1>v1</h1>"
assert invalidations[-1] == ["/sites/basera/*", "/basera/*"]
lock = portal.db().get("slug#basera")
assert lock == {"pk": "slug#basera", "token": pid, "alias_of": "claude1"}
status, body = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Late", "slug": "basera"}, admin)
assert status == 409, "nobody else can take the public name"
assert call("GET", "/api/student/me", session=student)[1]["token"]["url"] == "https://basera.example.com/", "the student sees the public address"
assert set_name(pid, "basera")[0] == 200 and portal.db().get("slug#claude1")["token"] == pid
print("  ok  the public name is locked, the site is copied, the student sees the new address")

# ---- publish keeps both in step and answers with the public address ----
status, body = upload(student, {"index.html": "<h1>v2</h1>", "about.html": "x"})
assert status == 200 and body["url"] == "https://basera.example.com/" and "warning" not in body, body
assert folder("claude1") == folder("basera") == ["about.html", "index.html"], "a file removed from the site is removed from the copy too"
assert store["sites/basera/index.html"]["Body"] == b"<h1>v2</h1>"
print("  ok  publish updates both folders (and removes stale files from both)")

# a failed copy never fails the publish: the real address is live and the student is told
real_mirror = app.mirror_site
app.mirror_site = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom"))
status, body = upload(student, {"index.html": "<h1>v3</h1>"})
app.mirror_site = real_mirror
assert status == 200 and "could not be refreshed" in body["warning"] and store["sites/claude1/index.html"]["Body"] == b"<h1>v3</h1>", body
assert store["sites/basera/index.html"]["Body"] == b"<h1>v2</h1>"
status, body = upload(student, {"index.html": "<h1>v4</h1>"})
assert status == 200 and store["sites/basera/index.html"]["Body"] == b"<h1>v4</h1>", "the next publish repairs the copy"
print("  ok  a failed copy is a warning, and the next publish repairs it")

# ---- the lead card switch rewrites live pages: the copy follows ----
tag = "<script src=\"https://leads.example.com/lead.js\" data-x></script>"
real_inject, real_tag = leads.inject, leads.script_tag
leads.inject = lambda data, t: data.replace(b"v4", b"v4" + (b" LEADS" if t else b""))
leads.script_tag = lambda name: tag
changed = app.apply_leads("claude1", None, True)
leads.inject, leads.script_tag = real_inject, real_tag
assert changed == 1 and store["sites/claude1/index.html"]["Body"] == b"<h1>v4 LEADS</h1>" and store["sites/basera/index.html"]["Body"] == b"<h1>v4 LEADS</h1>"
print("  ok  switching the lead card on or off changes both folders")

# ---- offline and back: the copy goes with the site and returns with it ----
status, body = call("POST", f"/api/admin/tokens/{pid}/offline", {}, admin)
assert status == 200 and body["token"]["archived"] is True
assert folder("claude1") == [] and folder("basera") == [] and "index.html" in [k[len("archive/claude1/"):] for k in store if k.startswith("archive/claude1/")]
status, body = call("POST", f"/api/admin/tokens/{pid}/online", {}, admin)
assert status == 200 and folder("claude1") == folder("basera") == ["index.html"]
assert portal.db().get("slug#basera")["token"] == pid
print("  ok  taking the site offline removes the copy; bringing it back makes it again")

# ---- /api on the public name reaches the same backend, and its allowance is counted once ----
item = portal.db().get("tok#" + pid)
portal.db().update(item["pk"], {"backend": {"enabled": True, "state": "ready", "function_name": "sd-claude1", "runs_limit": 100, "runs_period": "month"}})
seen = []
gateway.invoke = lambda function, payload: seen.append(function) or {"statusCode": 200, "headers": {}, "body": "{}"}
gateway._cache.clear()
for name in ("claude1", "basera"):
    event = {"rawPath": f"/b/{name}/hello", "rawQueryString": "", "headers": {"x-origin-secret": "s3cr3t", "x-viewer-ip": "9.9.9.9"}, "body": None,
             "requestContext": {"http": {"method": "GET", "sourceIp": "10.0.0.1"}}}
    with contextlib.redirect_stdout(io.StringIO()):
        out = gateway.handler(event, None, now=int(time.time()))
    assert out["statusCode"] == 200, (name, out)
assert seen == ["sd-claude1", "sd-claude1"], "both names run the same function"
runs = [pk for pk in portal.db().items if pk.startswith("runs#")]
assert len(runs) == 1 and runs[0].startswith("runs#claude1#") and portal.db().get(runs[0])["count"] == 2, "one allowance, counted under the real name"
print("  ok  the backend answers on both names and counts one allowance")

# ---- leads accept the public address ----
origins = leads.allowed_origins(portal.db().get("tok#" + pid))
assert {"https://claude1.example.com", "https://basera.example.com"} <= origins, origins
assert leads.business_name(portal.db().get("tok#" + pid)) == "basera.example.com"
print("  ok  the lead form is accepted from both addresses")

# ---- a team project given the public name means the real name (membership is by the real name) ----
import projects  # noqa: E402
assert projects._members(["basera", "claude1", "taken"]) == ["claude1", "taken"]
print("  ok  a team member entered by public name is stored by real name")

# ---- change: the old public name is released and its folder deleted ----
status, body = set_name(pid, "newname")
assert status == 200 and body["token"]["alias"] == "newname"
assert portal.db().get("slug#basera") is None and folder("basera") == [] and folder("newname") == ["index.html"]
assert app.alias_of("claude1") == "newname" and app.alias_of("newname") is None
# a lock that is not this project's public name is never deleted by a change or removal
portal.db().put({"pk": "slug#basera", "token": other["item"]["id"], "alias_of": "taken"})
portal.db().update("tok#" + pid, {"alias": "basera"})
status, body = set_name(pid, "")
assert status == 200 and "basera" == portal.db().get("slug#basera")["pk"][5:] and portal.db().get("slug#basera")["token"] == other["item"]["id"]
portal.db().delete("slug#basera")
print("  ok  changing releases the old name; a lock that is not ours is never touched")

# ---- remove: back to one address; the real name keeps working ----
set_name(pid, "basera")
status, body = set_name(pid, "")
assert status == 200 and body["token"]["alias"] == "" and body["token"]["url"] == "https://claude1.example.com/"
assert portal.db().get("slug#basera") is None and folder("basera") == [] and folder("claude1") == ["index.html"]
status, body = upload(student, {"index.html": "<h1>v5</h1>"})
assert status == 200 and body["url"] == "https://claude1.example.com/" and folder("basera") == []
print("  ok  removing the public name leaves the site as it was")

# ---- Google sign-in follows the public name (docs/plans/F-alias-signin.md) ----
import auth  # noqa: E402
import backends  # noqa: E402
from botocore.exceptions import ClientError  # noqa: E402


class FakeCognito:
    def __init__(self, fail=False):
        self.clients, self.calls, self.fail = {}, [], fail

    def describe_user_pool_client(self, UserPoolId, ClientId):
        self.calls.append(("describe", ClientId))
        return {"UserPoolClient": {"ClientName": "app-signin1", "AllowedOAuthFlows": ["code"], "CallbackURLs": ["https://signin1.example.com/api/auth/callback"],
                                   "LogoutURLs": ["https://signin1.example.com/"], **self.clients.get(ClientId, {})}}

    def update_user_pool_client(self, UserPoolId, ClientId, **kw):
        if self.fail:
            raise ClientError({"Error": {"Code": "AccessDeniedException", "Message": "x"}}, "UpdateUserPoolClient")
        self.calls.append(("update", ClientId))
        self.clients[ClientId] = kw


REAL_CB, PUB_CB = "https://signin1.example.com/api/auth/callback", "https://pubsign.example.com/api/auth/callback"
cog = FakeCognito()
backends._clients["cognito-idp"] = cog
_, made2 = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Sign In", "slug": "signin1"}, admin)
sid, stok = made2["item"]["id"], made2["token"]
signin_student = call("POST", "/api/student/login", {"token": stok})[1]["session"]
assert upload(signin_student, {"index.html": "<h1>s1</h1>"})[0] == 200
auth_on = {"enabled": True, "client_id": "c1", "pool_id": "p1", "domain": "d", "session_key": "k" * 43, "callback": REAL_CB, "logout": "https://signin1.example.com/"}
portal.db().update("tok#" + sid, {"auth": auth_on})
assert set_name(sid, "pubsign")[0] == 200
a = portal.db().get("tok#" + sid)["auth"]
assert a["callback"] == PUB_CB and a["logout"] == "https://pubsign.example.com/" and a["client_id"] == "c1" and a["session_key"] == "k" * 43, a
assert cog.clients["c1"]["CallbackURLs"] == [PUB_CB, REAL_CB], "the client keeps the real name's address, so a login under way still finishes"
assert cog.clients["c1"]["LogoutURLs"] == ["https://pubsign.example.com/", "https://signin1.example.com/"]
assert cog.clients["c1"]["ClientName"] == "app-signin1" and cog.clients["c1"]["AllowedOAuthFlows"] == ["code"], "the client's own settings go back with the addresses"
calls = len(cog.calls)
assert auth.sync_signin_address(portal.db().get("tok#" + sid))["auth"]["callback"] == PUB_CB and len(cog.calls) == calls, "nothing to move: no Cognito call"
print("  ok  setting a public name moves Google sign-in there; the client id, the session key and the real name's address stay")

# the gateway sends a login on the other address to the sign-in address, and nothing else
class FakeFunctions:
    def __init__(self):
        self.env, self.busy = {"sd-signin1": {"MY_OWN": "1"}}, False

    def get_function_configuration(self, FunctionName):
        return {"Environment": {"Variables": dict(self.env[FunctionName])}}

    def update_function_configuration(self, FunctionName, Environment, **kw):
        if self.busy:
            raise ClientError({"Error": {"Code": "ResourceConflictException", "Message": "x"}}, "UpdateFunctionConfiguration")
        self.env[FunctionName] = dict(Environment["Variables"])


functions = FakeFunctions()
backends._clients["lambda"] = functions
portal.db().update("tok#" + sid, {"backend": {"enabled": True, "state": "ready", "function_name": "sd-signin1", "runs_limit": 100, "runs_period": "month"}})
gateway._cache.clear()
seen.clear()


def gw(label, path, method="GET", query="next=%2Fjoin", side=None):
    headers = {"x-origin-secret": "s3cr3t", "x-viewer-ip": "9.9.9.9", **({"x-class-side": side} if side else {})}
    event = {"rawPath": f"/b/{label}{path}", "rawQueryString": query, "headers": headers, "body": None,
             "requestContext": {"http": {"method": method, "sourceIp": "10.0.0.1"}}}
    gateway._cache.clear()
    with contextlib.redirect_stdout(io.StringIO()):
        return gateway.handler(event, None, now=int(time.time()))


out = gw("signin1", "/auth/login")
assert out["statusCode"] == 302 and out["headers"]["location"] == "https://pubsign.example.com/api/auth/login?next=%2Fjoin", out
assert out["headers"]["cache-control"] == "no-store" and seen == [], "the function is not called for a bounce"
assert gw("signin1", "/auth/login", query="")["headers"]["location"] == "https://pubsign.example.com/api/auth/login"
assert gw("pubsign", "/auth/login")["statusCode"] == 200 and seen == ["sd-signin1"], "on the sign-in address the app's own login runs"
for label, path, method in (("signin1", "/auth/callback", "GET"), ("signin1", "/auth/me", "GET"), ("signin1", "/auth/login", "POST"), ("signin1", "/hello", "GET")):
    assert gw(label, path, method)["statusCode"] == 200, (label, path, method)
assert seen == ["sd-signin1"] * 5, seen
print("  ok  the gateway sends a login on the real name to the public name; the callback, other routes and other methods go to the app as before")

# a failure never undoes the name change; the next live publish moves sign-in
cog.fail = True
logged, real_log = [], portal.log
portal.log = lambda what, **kw: logged.append(what) or real_log(what, **kw)
status, body = set_name(sid, "pubsign2")
portal.log = real_log
assert status == 200 and body["token"]["alias"] == "pubsign2", body
assert "public_name_signin_failed" in logged, logged
assert portal.db().get("tok#" + sid)["auth"]["callback"] == PUB_CB, "the record still names the address the function signs in on"
out = gw("pubsign2", "/auth/login")
assert out["statusCode"] == 302 and out["headers"]["location"].startswith("https://pubsign.example.com/"), "until it moves, logins go where sign-in works"
status, body = upload(signin_student, {"index.html": "<h1>s2</h1>"})
assert status == 200 and "Google sign-in could not move" in body["warning"], body
cog.fail = False
status, body = upload(signin_student, {"index.html": "<h1>s3</h1>"})
assert status == 200 and "warning" not in body, body
assert portal.db().get("tok#" + sid)["auth"]["callback"] == "https://pubsign2.example.com/api/auth/callback"
assert "https://pubsign.example.com/api/auth/callback" not in cog.clients["c1"]["CallbackURLs"], "an old public name's address is dropped"
env = functions.env["sd-signin1"]
assert env["CLASS_AUTH_REDIRECT"] == "https://pubsign2.example.com/api/auth/callback" and env["CLASS_AUTH_HOME"] == "https://pubsign2.example.com/" and env["MY_OWN"] == "1"
assert env["CLASS_AUTH_CLIENT_ID"] == "c1" and env["CLASS_AUTH_KEY"] == "k" * 43, "same client and session key: nobody is signed out"
# the function is busy: the record is put back, so it keeps naming what the function signs in on
functions.busy = True
before = dict(portal.db().get("tok#" + sid)["auth"])
assert set_name(sid, "pubsign9")[0] == 200
assert portal.db().get("tok#" + sid)["auth"] == before and functions.env["sd-signin1"]["CLASS_AUTH_REDIRECT"] == before["callback"]
assert before["callback"] in cog.clients["c1"]["CallbackURLs"], "the client still accepts the address the function signs in on"
out = gw("pubsign9", "/auth/login")
assert out["headers"]["location"].startswith("https://pubsign2.example.com/"), "logins still go where sign-in works"
functions.busy = False
assert set_name(sid, "pubsign2")[0] == 200 and portal.db().get("tok#" + sid)["auth"]["callback"] == "https://pubsign2.example.com/api/auth/callback"
print("  ok  a failed move keeps the name and warns on publish; the next live publish moves sign-in")

# a site whose public name was set before this change heals on its next live publish; removing the name moves sign-in back
portal.db().update("tok#" + sid, {"auth": {**portal.db().get("tok#" + sid)["auth"], "callback": REAL_CB, "logout": "https://signin1.example.com/"}})
assert upload(signin_student, {"index.html": "<h1>s4</h1>"})[0] == 200
assert portal.db().get("tok#" + sid)["auth"]["callback"] == "https://pubsign2.example.com/api/auth/callback"
assert set_name(sid, "")[0] == 200
a = portal.db().get("tok#" + sid)["auth"]
assert a["callback"] == REAL_CB and cog.clients["c1"]["CallbackURLs"] == [REAL_CB], a
assert gw("signin1", "/auth/login")["statusCode"] == 200, "one address again: no bounce"
print("  ok  an older public name heals on the next live publish; removing the name moves sign-in back to the real name")

# a site with sign-in off makes no Cognito call
portal.db().update("tok#" + sid, {"auth": {"enabled": False}})
calls = len(cog.calls)
assert set_name(sid, "pubsign3")[0] == 200 and upload(signin_student, {"index.html": "<h1>s5</h1>"})[0] == 200 and len(cog.calls) == calls
assert gw("signin1", "/auth/login")["statusCode"] == 200
set_name(sid, "")
print("  ok  with sign-in off nothing about sign-in changes")

# ---- a revoked project cannot be given a name, but its name can still be removed ----
call("POST", f"/api/admin/tokens/{pid}/revoke", {}, admin)
status, body = set_name(pid, "basera")
assert status == 409 and portal.db().get("slug#basera") is None
print("  ok  a revoked project gets no public name")
print("public name tests passed")
