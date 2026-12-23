"""Make live and Undo (docs/PREVIEW.md): a preview publish keeps a private candidate; with preview sites on, the token's live publishes (website and
backend) are refused for every project, old deploy keys are refused, and nobody can turn that off; Make live and Undo work for a project member signed in with Google and
for the teacher, never with the token; Make live publishes exactly the previewed files through the live path (lead card and public name, no
preview markers) and the previewed backend to the live function; Undo goes back one version; only the last KEEP versions are kept.
S3, Lambda and CloudFront are in-memory fakes."""
import io
import json
import os
import sys
import time
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", BACKEND_ENABLED="true",
                  SANDBOX_ROLE_ARN="arn:aws:iam::1:role/sandbox", PORTAL_TABLE="test")
os.environ.pop("PREVIEW_ENABLED", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import backends  # noqa: E402
import identity  # noqa: E402
import portal  # noqa: E402
import preview  # noqa: E402
import releases  # noqa: E402
from fakes import FakeCloudFront, FakeLambda, FakeLogs, FakeS3, FakeSSM, store  # noqa: E402

app.s3, app.ssm, app.cloudfront = FakeS3(), FakeSSM(), FakeCloudFront()
app._keys.update(loaded_at=10**12, value={"oldkey": "s3cretpart"})  # a deploy key from before tokens
lam = FakeLambda(FakeLogs())
backends._clients.update({"lambda": lam, "logs": FakeLogs(), "s3": FakeS3()})
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"2" * 32)})
db = portal.db
T0 = int(time.time())
AT = chr(64)
ips = [0]


def call(method, path, body=None, session=None):
    ips[0] += 1
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": f"10.4.{ips[0] // 250}.{ips[0] % 250}"}}, "routeKey": "ANY /api/{proxy+}",
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = app.handler(event, None)
    return result["statusCode"], json.loads(result["body"])


def make_zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


def upload(session, html, side=""):
    status, body = call("POST", f"/api/student{side}/upload-url", session=session)
    if status != 200:
        return status, body
    store[body["uploadUrl"].split("/s3/", 1)[1]] = {"Body": make_zip({"index.html": f"<html><head></head><body>{html}</body></html>"})}
    return call("POST", f"/api/student{side}/publish", session=session)


def live_page(slug):
    return store[f"sites/{slug}/index.html"]["Body"]


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]
_, made = call("POST", "/api/admin/tokens", {"days": 7, "student_name": "Dana"}, admin)
pid, slug = made["item"]["id"], made["item"]["slug"]
student = call("POST", "/api/student/login", {"token": made["token"]})[1]["session"]
assert upload(student, "first live")[0] == 200 and b"first live" in live_page(slug)

# ---- off by default: no release block in the view, and the routes answer 404 ----
assert call("GET", "/api/student/me", session=student)[1]["token"]["release"] == {"available": False}
assert call("POST", "/api/student/release-mode", {"preview_first": True}, student)[0] == 404
assert call("POST", f"/api/admin/tokens/{pid}/live", {"confirm": True}, admin)[0] == 404


def with_key(route, key="oldkey.s3cretpart"):
    result = app.handler({"rawPath": route.split(" ")[1], "routeKey": route, "headers": {"x-deploy-key": key}, "requestContext": {"http": {"method": "POST"}}}, None)
    return result["statusCode"], json.loads(result["body"])


def key_publish(html):
    status, body = with_key("POST /upload-url")
    if status != 200:
        return status, body
    store["uploads/oldkey.zip"] = {"Body": make_zip({"index.html": f"<body>{html}</body>"})}
    return with_key("POST /publish")


assert key_publish("by key")[0] == 200 and b"by key" in live_page("oldkey"), "off: an old deploy key publishes as before"
assert upload(student, "second live")[0] == 200 and b"second live" in live_page(slug), "off: the token publishes live as before"
assert upload(student, "first live")[0] == 200
os.environ["PREVIEW_ENABLED"] = "true"
print("  ok  off unless the platform has preview sites on: the token and old deploy keys publish live exactly as before")

# ---- the platform rule: with preview sites on, no project's code reaches live with a token or a key, also one that never used a preview ----
before = {k: store[k]["Body"] for k in store if k.startswith("sites/")}
assert "release" not in db().get(f"tok#{pid}"), "a project from before, with nothing switched on"
for path in ("upload-url", "publish", "backend/upload-url", "backend/publish"):
    status, body = call("POST", f"/api/student/{path}", session=student)
    assert status == 403 and "Make live" in body["error"] and "npm run kit update" in body["error"] and "did not change" in body["error"], (path, body)
status, body = call("DELETE", "/api/student/backend", session=student)
assert status == 403 and "admin" in body["error"] and "kit" not in body["error"], body
for route in ("POST /upload-url", "POST /publish"):
    status, body = with_key(route)
    assert status == 403 and "Deploy keys no longer work" in body["error"], (route, body)
assert with_key("POST /publish", "oldkey.wrong")[0] == 401, "a wrong key still learns nothing"
assert {k: store[k]["Body"] for k in store if k.startswith("sites/")} == before, "every live site is as it was"
print("  ok  with preview sites on, every live publish by token or old deploy key is refused, with what to do next")

# ---- a preview publish keeps a private candidate; the live site is untouched ----
assert upload(student, "preview one", side="/preview")[0] == 200
assert b"preview one" in zipfile.ZipFile(io.BytesIO(store[releases.candidate_key(slug, "site")]["Body"])).read("index.html")
assert b"first live" in live_page(slug)
view = call("GET", "/api/student/me", session=student)[1]["token"]["release"]
assert view["available"] and view["preview_is_newer"] and view["can_make_live"] and not view["can_undo"] and view["preview_first"], view
assert view["preview_url"] == preview.site_url(slug)
assert not any(k.startswith("previews/") for k in store if k.startswith(releases.PREFIX)), "releases never live under the public previews/ folder"
print("  ok  a preview publish keeps a private candidate and leaves the live site alone")

# ---- "preview first" is always on: a kit from 2.23.0 on may ask for it, and nobody can turn it off ----
status, body = call("POST", "/api/student/release-mode", {"preview_first": True}, student)
assert status == 200 and body["token"]["release"]["preview_first"], body
status, body = call("POST", "/api/student/release-mode", {"preview_first": False}, student)
assert status == 403 and "can't be turned off" in body["error"], body
assert call("POST", "/api/student/release-mode", {"preview_first": "yes"}, student)[0] == 400
status, body = upload(student, "sneaky live")
assert status == 403 and "Make live" in body["error"], body
assert b"first live" in live_page(slug)
assert call("POST", "/api/student/backend/upload-url", session=student)[0] == 403
assert call("POST", "/api/student/backend/publish", session=student)[0] == 403
assert call("DELETE", "/api/student/backend", session=student)[0] == 403
assert upload(student, "preview two", side="/preview")[0] == 200, "previews still publish"
print("  ok  a kit may ask for preview first, nobody can turn it off, and the token can't change the live site")

# ---- the token can't make live or undo, by any route ----
for path in ("/api/student/live", f"/api/student/google/sites/{pid}/live", f"/api/admin/tokens/{pid}/live", f"/api/student/google/sites/{pid}/live/undo"):
    assert call("POST", path, {"confirm": True}, student)[0] in (401, 404), path
print("  ok  the portal token reaches no Make live or Undo route")

# ---- a member signed in with Google makes it live ----
identity.set_rules({"mode": "request", "domains": ["school.edu"], "portal_url": "https://abc.cloudfront.net"}, T0)
identity.upsert_user("sub-dana", "dana" + AT + "school.edu", "Dana", T0)
identity.upsert_user("sub-other", "other" + AT + "school.edu", "Other", T0)
dana = portal.sign_session("user", "sub-dana", 3600, T0)
other = portal.sign_session("user", "sub-other", 3600, T0)
db().update(f"tok#{pid}", {"owner_sub": "sub-dana"})
route = lambda action: f"/api/student/google/sites/{pid}/{action}"  # noqa: E731
assert call("POST", route("live"), {"confirm": True}, other)[0] == 404, "only people on the project"
status, body = call("POST", route("live"), {}, dana)
assert status == 400 and "Confirm" in body["error"], body
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200, body
page = live_page(slug)
assert b"preview two" in page and preview.MARK_START not in page and preview.NOINDEX not in page, "the previewed files, without the preview markers"
release = body["token"]["release"]
assert len(release["history"]) == 1 and release["history"][0]["parts"] == ["site"] and not release["can_make_live"] and not release["can_undo"]
assert body["published"]["site"]["url"].startswith("https://"), body
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 409 and "Nothing new" in body["error"], "nothing new to make live"
print("  ok  a member signed in with Google makes the exact preview live, through the live path")

# ---- Undo goes back one version; the newest is forgotten ----
assert upload(student, "preview three", side="/preview")[0] == 200
assert call("POST", route("live"), {"confirm": True}, dana)[0] == 200 and b"preview three" in live_page(slug)
status, body = call("POST", route("live/undo"), {"confirm": True}, dana)
assert status == 200 and b"preview two" in live_page(slug), body
assert len(body["token"]["release"]["history"]) == 1 and body["token"]["release"]["can_make_live"], "the undone preview can go live again"
assert call("POST", route("live/undo"), {"confirm": True}, dana)[0] == 409, "nothing earlier to go back to"
print("  ok  Undo puts the earlier version back and can't go further than the first")

# ---- the teacher can do the same, and only the last KEEP versions are kept ----
for n in range(releases.KEEP + 2):
    assert upload(student, f"version {n}", side="/preview")[0] == 200
    status, body = call("POST", f"/api/admin/tokens/{pid}/live", {"confirm": True}, admin)
    assert status == 200, body
history = body["token"]["release"]["history"]
assert len(history) == releases.KEEP and b"version 6" in live_page(slug)
kept = {k.split("/")[2] for k in store if k.startswith(f"{releases.PREFIX}{slug}/") and "/candidate/" not in k}
assert kept == {h["id"] for h in history}, (kept, history)
assert history[0]["by"].startswith("teacher:")
print("  ok  the teacher can make live too, and only the last five versions are kept")

# ---- a member and the teacher can't switch preview first off either, also when an older portal left it off ----
for path, who in ((route("release-mode"), dana), (f"/api/admin/tokens/{pid}/release-mode", admin)):
    status, body = call("POST", path, {"preview_first": False}, who)
    assert status == 403 and "Make live" in body["error"], body
db().update(f"tok#{pid}", {"release": {**db().get(f"tok#{pid}")["release"], "preview_first": False}})
assert call("GET", "/api/student/me", session=student)[1]["token"]["release"]["preview_first"], "a saved 'off' from before counts for nothing"
assert upload(student, "token live again")[0] == 403 and b"version 6" in live_page(slug)
print("  ok  nobody switches preview first off, and an older saved 'off' counts for nothing")

# ---- the preview backend goes live too ----
assert call("POST", f"/api/admin/tokens/{pid}/backend", {"enabled": True}, admin)[0] == 200
APP = 'def handler(event, context):\n    return {"statusCode": 200, "body": "%s"}\n'
assert call("POST", "/api/student/backend/preview/upload-url", session=student)[0] == 200
store[f"uploads/{slug}-backend-preview.zip"] = {"Body": make_zip({"app.py": APP % "previewed backend"})}
status, body = call("POST", "/api/student/backend/preview/publish", session=student)
assert status == 200, body
assert body["token"]["release"]["candidate"].get("backend"), body["token"]["release"]
assert f"sd-{slug}" not in lam.functions, "the live backend is untouched by a preview"
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and body["token"]["release"]["history"][0]["parts"] == ["backend"], body
live_zip = zipfile.ZipFile(io.BytesIO(lam.functions[f"sd-{slug}"]["zip"])).read("app.py")
assert b"previewed backend" in live_zip
assert lam.functions[f"sd-{slug}"]["config"]["Role"], "published with the live backend's own role"
print("  ok  Make live publishes the previewed backend to the live function")

# ---- a version whose backend changed language stops before anything live changes ----
assert upload(student, "with a node backend", side="/preview")[0] == 200
store[releases.candidate_key(slug, "backend")] = {"Body": make_zip({"index.mjs": "export const handler = async () => ({ statusCode: 200 });"})}
releases.note_candidate(db().get(f"tok#{pid}"), "backend", T0)
page = live_page(slug)
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 400 and "another language" in body["error"] and "Remove the backend" not in body["error"], body
assert live_page(slug) == page and b"previewed backend" in zipfile.ZipFile(io.BytesIO(lam.functions[f"sd-{slug}"]["zip"])).read("app.py")
db().update(f"tok#{pid}", {"release": {**db().get(f"tok#{pid}")["release"], "fresh": []}})
print("  ok  a backend that changed language is refused in plain words and the live site stays as it was")

# ---- teacher approval (step 4): a member's Make live waits as a request; Approve publishes exactly that copy ----
status, body = call("POST", f"/api/admin/tokens/{pid}/release-approval", {"required": "yes"}, admin)
assert status == 400, body
status, body = call("POST", f"/api/admin/tokens/{pid}/release-approval", {"required": True}, admin)
assert status == 200 and body["token"]["release"]["approval_required"] 
for path in (f"/api/admin/tokens/{pid}/release-approval", f"/api/admin/tokens/{pid}/live/approve", f"/api/admin/tokens/{pid}/live/decline"):
    assert call("POST", path, {"required": False, "confirm": True}, student)[0] in (401, 404), path
    assert call("POST", path, {"required": False, "confirm": True}, dana)[0] in (401, 404), path
assert call("POST", f"/api/admin/tokens/{pid}/live/approve", {"confirm": True}, admin)[0] == 409, "nothing waits yet"
history_before = len(call("GET", "/api/student/me", session=student)[1]["token"]["release"]["history"])
assert upload(student, "asked for", side="/preview")[0] == 200
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and body["published"] == {"requested": True}, body
release = body["token"]["release"]
assert release["request"]["parts"] == ["site"] and release["request"]["by"] == "user:sub-dana"
assert len(release["history"]) == history_before and b"asked for" not in live_page(slug), "a request changes nothing live"
assert store.get(releases.request_key(slug, "site")), "the request keeps its own copy"
assert upload(student, "published after asking", side="/preview")[0] == 200
status, body = call("POST", f"/api/admin/tokens/{pid}/live/approve", {}, admin)
assert status == 400, "Approve needs confirm"
status, body = call("POST", f"/api/admin/tokens/{pid}/live/approve", {"confirm": True}, admin)
assert status == 200, body
page = live_page(slug)
assert b"asked for" in page and b"published after asking" not in page, "Approve publishes what the student asked for, not a later preview"
release = body["token"]["release"]
assert release["request"] is None and release["history"][0]["by"].startswith("teacher:") and "user:sub-dana" in release["history"][0]["by"]
assert release["preview_is_newer"] and release["can_make_live"], "the later preview is still new"
assert not store.get(releases.request_key(slug, "site")), "the request copy is gone"
print("  ok  with approval on, a member's Make live waits; Approve publishes exactly what was asked for")

status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and body["published"] == {"requested": True}
status, body = call("POST", f"/api/admin/tokens/{pid}/live/decline", {"note": 7}, admin)
assert status == 400
status, body = call("POST", f"/api/admin/tokens/{pid}/live/decline", {"note": "  The logo is cut off.  "}, admin)
assert status == 200 and body["token"]["release"]["request"] is None and body["token"]["release"]["declined"]["note"] == "The logo is cut off."
assert b"asked for" in live_page(slug), "Decline changes nothing live"
assert call("POST", f"/api/admin/tokens/{pid}/live/decline", {}, admin)[0] == 409, "nothing waits any more"
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and body["token"]["release"]["declined"] is None, "a new request clears the old decline"
status, body = call("POST", f"/api/admin/tokens/{pid}/live", {"confirm": True}, admin)
assert status == 200 and body["token"]["release"]["request"] is None and b"published after asking" in live_page(slug), "the teacher's own Make live answers a waiting request"
assert upload(student, "undo test", side="/preview")[0] == 200
status, body = call("POST", route("live/undo"), {"confirm": True}, dana)
assert status == 200 and b"asked for" in live_page(slug), "a member's Undo does not wait (it puts back a version that was live)"
status, body = call("POST", f"/api/admin/tokens/{pid}/release-approval", {"required": False}, admin)
assert status == 200 and not body["token"]["release"]["approval_required"] and body["token"]["release"]["preview_first"]
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and "site" in body["published"], "approval off: Make live publishes again"
print("  ok  Decline keeps the live site with a note; the teacher's own Make live and a member's Undo don't wait; approval switches off")
print("All release checks passed.")
