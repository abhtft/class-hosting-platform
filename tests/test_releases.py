"""Make live and Bring back (docs/PREVIEW.md): a preview publish keeps a private candidate; with preview sites on, the token's live publishes (website and
backend) are refused for every project, old deploy keys are refused, and nobody can turn that off; Make live and Bring back work for a project member signed in with Google and
for the teacher, never with the token; Make live publishes exactly the previewed files through the live path (lead card and public name, no
preview markers) and the previewed backend to the live function; the live site from before previews is saved as version 1 first; Bring back
publishes an older version again as a new one and keeps the rest; only the last KEEP versions are kept; a click never shows an account id.
S3, Lambda and CloudFront are in-memory fakes."""
import io
import json
import os
import sys
import time
import urllib.request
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
import leads  # noqa: E402
import portal  # noqa: E402
import preview  # noqa: E402
import releases  # noqa: E402
import site_chat_switch  # noqa: E402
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


def with_key(route, key="oldkey.s3cretpart"):  # gitleaks:allow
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
assert view["available"] and view["preview_is_newer"] and view["can_make_live"] and view["save_first"] and view["history"] == [] and view["keeps"] == 10 and view["preview_first"], view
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

# ---- the token can't make live or bring back, by any route ----
for path in ("/api/student/live", f"/api/student/google/sites/{pid}/live", f"/api/admin/tokens/{pid}/live", f"/api/student/google/sites/{pid}/live/bring-back",
             f"/api/admin/tokens/{pid}/live/bring-back", f"/api/student/google/sites/{pid}/live/save", f"/api/admin/tokens/{pid}/live/save"):
    assert call("POST", path, {"confirm": True}, student)[0] in (401, 404), path
print("  ok  the portal token reaches no Make live, save or Bring back route")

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

# ---- the site that is live today is saved as version 1 before the first Make live ----
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 409 and "not saved as a version yet" in body["error"] and b"first live" in live_page(slug), body
pages = {"index.html": b'<html><head><meta property="og:title" content="x"></head><body>first live</body></html>', "about/index.html": b"<body>about</body>",
         "_routes.json": b'{"routes": ["/", "/about"]}', "logo.png": bytes(range(256))}
store[f"uploads/{slug}.zip"] = {"Body": make_zip(pages)}
os.environ["LEADS_TABLE"], os.environ["LEADS_URL"] = "leads", "https://leads.example"
app.publish(slug, leads_tag=leads.script_tag(slug), chat_tag=b"<script>chat</script>")
assert leads.MARK_START in live_page(slug) and site_chat_switch.MARK_START in live_page(slug) and f"sites/{slug}/sitemap.xml" in store
assert call("POST", route("live/save"), {}, other)[0] == 404, "only people on the project"
before = {k: v["Body"] for k, v in store.items() if k.startswith("sites/")}
status, body = call("POST", route("live/save"), {}, dana)
assert status == 200 and body["saved"] == 1, body
assert {k: v["Body"] for k, v in store.items() if k.startswith("sites/")} == before, "saving publishes nothing"
first = body["token"]["release"]["history"][0]
assert first["version"] == 1 and first["live"] and first["saved"] and first["who"] == "Dana" and first["parts"] == ["site"], first
assert not body["token"]["release"]["save_first"] and body["token"]["release"]["can_make_live"]
kept = zipfile.ZipFile(io.BytesIO(store[releases.release_key(slug, first["id"], "site")]["Body"]))
assert sorted(kept.namelist()) == sorted(pages), "the robots.txt and sitemap.xml the platform made are left out"
assert leads.MARK_START not in kept.read("index.html") and site_chat_switch.MARK_START not in kept.read("index.html") and b"first live" in kept.read("index.html")
assert all(kept.read(k) == v for k, v in pages.items() if k != "index.html")
status, body = call("POST", route("live/save"), {}, dana)
assert status == 200 and body["saved"] is None and len(body["token"]["release"]["history"]) == 1, "saving twice keeps one version"
del os.environ["LEADS_TABLE"], os.environ["LEADS_URL"]
print("  ok  Make live waits until the site that is live today is saved as version 1, without the lines the platform added")

status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200, body
page = live_page(slug)
assert b"preview two" in page and preview.MARK_START not in page and preview.NOINDEX not in page, "the previewed files, without the preview markers"
release = body["token"]["release"]
assert [(h["version"], h["live"]) for h in release["history"]] == [(2, True), (1, False)] and not release["can_make_live"], release
assert release["history"][0]["who"] == "Dana" and "sub-dana" not in json.dumps(release["history"]), "the name, never the account id"
assert body["published"]["site"]["url"].startswith("https://"), body
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 409 and "Nothing new" in body["error"], "nothing new to make live"
print("  ok  a member signed in with Google makes the exact preview live, through the live path")

# ---- Bring back publishes an older version as a new one; the versions in between stay ----
assert upload(student, "preview three", side="/preview")[0] == 200
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and b"preview three" in live_page(slug)
ids = {h["version"]: h["id"] for h in body["token"]["release"]["history"]}
assert call("POST", route("live/bring-back"), {"version": ids[1]}, dana)[0] == 400, "Bring back needs confirm"
assert call("POST", route("live/bring-back"), {"version": ids[1], "confirm": True}, other)[0] == 404
for wrong in (None, "", "../candidate", "nope", 1):
    assert call("POST", route("live/bring-back"), {"version": wrong, "confirm": True}, dana)[0] == 404, wrong
status, body = call("POST", route("live/bring-back"), {"version": ids[3], "confirm": True}, dana)
assert status == 409 and "live already" in body["error"], body
status, body = call("POST", route("live/bring-back"), {"version": ids[1], "confirm": True}, dana)
assert status == 200 and b"first live" in live_page(slug), body
history = body["token"]["release"]["history"]
assert [(h["version"], h.get("from"), h["live"]) for h in history] == [(4, 1, True), (3, None, False), (2, None, False), (1, None, False)], history
assert body["token"]["release"]["can_make_live"], "the preview can go live again"
status, body = call("POST", route("live/bring-back"), {"version": ids[3], "confirm": True}, dana)
assert status == 200 and b"preview three" in live_page(slug) and body["token"]["release"]["history"][0]["version"] == 5
assert f"sites/{slug}/about/index.html" not in store, "files the version does not have are gone from the live site"
print("  ok  Bring back makes any kept version live again as a new version, and keeps the ones in between")

# ---- the teacher can do the same, and only the last KEEP versions are kept ----
for n in range(releases.KEEP + 2):
    assert upload(student, f"version {n}", side="/preview")[0] == 200
    status, body = call("POST", f"/api/admin/tokens/{pid}/live", {"confirm": True}, admin)
    assert status == 200, body
history = body["token"]["release"]["history"]
assert len(history) == releases.KEEP and f"version {releases.KEEP + 1}".encode() in live_page(slug)
kept = {k.split("/")[2] for k in store if k.startswith(f"{releases.PREFIX}{slug}/") and "/candidate/" not in k}
assert kept == {h["id"] for h in history}, (kept, history)
assert history[0]["who"] == "teacher" and history[0]["version"] == 5 + releases.KEEP + 2
status, body = call("POST", f"/api/admin/tokens/{pid}/live/bring-back", {"version": history[-1]["id"], "confirm": True}, admin)
assert status == 200 and len(body["token"]["release"]["history"]) == releases.KEEP and b"version 2" in live_page(slug), "the oldest kept one can come back although it leaves the list"
assert call("POST", f"/api/admin/tokens/{pid}/live/bring-back", {"version": history[0]["id"], "confirm": True}, admin)[0] == 200
LAST = f"version {releases.KEEP + 1}".encode()
assert LAST in live_page(slug)
print("  ok  the teacher can do it too, and only the last ten versions are kept")

# ---- a member and the teacher can't switch preview first off either, also when an older portal left it off ----
for path, who in ((route("release-mode"), dana), (f"/api/admin/tokens/{pid}/release-mode", admin)):
    status, body = call("POST", path, {"preview_first": False}, who)
    assert status == 403 and "Make live" in body["error"], body
db().update(f"tok#{pid}", {"release": {**db().get(f"tok#{pid}")["release"], "preview_first": False}})
assert call("GET", "/api/student/me", session=student)[1]["token"]["release"]["preview_first"], "a saved 'off' from before counts for nothing"
assert upload(student, "token live again")[0] == 403 and LAST in live_page(slug)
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
assert status == 200 and body["token"]["release"]["history"][0]["parts"] == ["site", "backend"], body
live_zip = zipfile.ZipFile(io.BytesIO(lam.functions[f"sd-{slug}"]["zip"])).read("app.py")
assert b"previewed backend" in live_zip
assert lam.functions[f"sd-{slug}"]["config"]["Role"], "published with the live backend's own role"
print("  ok  Make live publishes the previewed backend to the live function")

# ---- a version brings its backend back too; keys stay, and a project with Backend off gets the site only ----
with_backend = body["token"]["release"]["history"][0]["id"]
store[f"uploads/{slug}-backend-preview.zip"] = {"Body": make_zip({"app.py": APP % "newer backend"})}
assert call("POST", "/api/student/backend/preview/publish", session=student)[0] == 200
lam.functions[f"sd-{slug}"]["updating"] = False
assert call("POST", route("live"), {"confirm": True}, dana)[0] == 200
live_code = lambda: zipfile.ZipFile(io.BytesIO(lam.functions[f"sd-{slug}"]["zip"])).read("app.py")  # noqa: E731
assert b"newer backend" in live_code()
lam.functions[f"sd-{slug}"]["updating"] = False
lam.functions[f"sd-{slug}"]["config"]["Environment"] = {"Variables": {"MY_KEY": "stays"}}
status, body = call("POST", route("live/bring-back"), {"version": with_backend, "confirm": True}, dana)
assert status == 200 and b"previewed backend" in live_code() and body["token"]["release"]["history"][0]["parts"] == ["site", "backend"], body
assert lam.functions[f"sd-{slug}"]["config"]["Environment"]["Variables"] == {"MY_KEY": "stays"}, "code only: the keys stay"
newer = body["token"]["release"]["history"][1]["id"]
db().update(f"tok#{pid}", {"backend": {**db().get(f"tok#{pid}")["backend"], "enabled": False}})
status, body = call("POST", route("live/bring-back"), {"version": newer, "confirm": True}, dana)
assert status == 200 and b"previewed backend" in live_code(), "Backend is off: the site only"
assert body["token"]["release"]["history"][0]["parts"] == ["site", "backend"], "and the version still names what runs live"
db().update(f"tok#{pid}", {"backend": {**db().get(f"tok#{pid}")["backend"], "enabled": True}})
print("  ok  Bring back returns the version's backend code, never its keys")

# ---- the backend went live and the website did not: the newest version is not shown as live, and can be brought back ----
store[f"uploads/{slug}-backend-preview.zip"] = {"Body": make_zip({"app.py": APP % "half way"})}
assert call("POST", "/api/student/backend/preview/publish", session=student)[0] == 200
assert upload(student, "half way", side="/preview")[0] == 200
lam.functions[f"sd-{slug}"]["updating"] = False
good = app.live_publish
app.live_publish = lambda item: (_ for _ in ()).throw(portal.PortalError(502, "S3 is away"))
count = len(db().get(f"tok#{pid}")["release"]["history"])
assert call("POST", route("live"), {"confirm": True}, dana)[0] == 502
app.live_publish = good
release = call("GET", "/api/student/me", session=student)[1]["token"]["release"]
assert len(release["history"]) == count and not release["history"][0]["live"] and release["can_make_live"] and not release["save_first"], release
lam.functions[f"sd-{slug}"]["updating"] = False
status, body = call("POST", route("live/bring-back"), {"version": release["history"][0]["id"], "confirm": True}, dana)
assert status == 200 and body["token"]["release"]["history"][0]["live"] and b"half way" not in live_code(), body
lam.functions[f"sd-{slug}"]["updating"] = False
print("  ok  after a Make live that stopped half way, the last good version can be brought back")

# ---- a version whose backend changed language stops before anything live changes ----
assert upload(student, "with a node backend", side="/preview")[0] == 200
store[releases.candidate_key(slug, "backend")] = {"Body": make_zip({"index.mjs": "export const handler = async () => ({ statusCode: 200 });"})}
releases.note_candidate(db().get(f"tok#{pid}"), "backend", T0)
page = live_page(slug)
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 400 and "another language" in body["error"] and "Remove the backend" not in body["error"], body
assert live_page(slug) == page and b"previewed backend" in zipfile.ZipFile(io.BytesIO(lam.functions[f"sd-{slug}"]["zip"])).read("app.py")
db().update(f"tok#{pid}", {"release": {**db().get(f"tok#{pid}")["release"], "fresh": []}})
store[releases.candidate_key(slug, "backend")] = {"Body": make_zip({"app.py": APP % "python again"})}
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
assert len(release["history"]) == history_before and [h["id"] for h in release["history"]][0] and b"asked for" not in live_page(slug), "a request changes nothing live"
assert store.get(releases.request_key(slug, "site")), "the request keeps its own copy"
assert upload(student, "published after asking", side="/preview")[0] == 200
status, body = call("POST", f"/api/admin/tokens/{pid}/live/approve", {}, admin)
assert status == 400, "Approve needs confirm"
status, body = call("POST", f"/api/admin/tokens/{pid}/live/approve", {"confirm": True}, admin)
assert status == 200, body
page = live_page(slug)
assert b"asked for" in page and b"published after asking" not in page, "Approve publishes what the student asked for, not a later preview"
release = body["token"]["release"]
assert release["request"] is None and release["history"][0]["who"] == "Dana" and release["history"][0]["approved_by"] == "teacher"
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
status, body = call("POST", route("live/bring-back"), {"version": body["token"]["release"]["history"][1]["id"], "confirm": True}, dana)
assert status == 200 and b"asked for" in live_page(slug), "a member's Bring back does not wait (it puts back a version that was live)"
assert upload(student, "one more", side="/preview")[0] == 200
lam.functions[f"sd-{slug}"]["updating"] = False
status, body = call("POST", f"/api/admin/tokens/{pid}/release-approval", {"required": False}, admin)
assert status == 200 and not body["token"]["release"]["approval_required"] and body["token"]["release"]["preview_first"]
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and "site" in body["published"], body
print("  ok  Decline keeps the live site with a note; the teacher's own Make live and a member's Bring back don't wait; approval switches off")

# ---- previews off for a while: what the token published live then is saved before the next Make live ----
os.environ.pop("PREVIEW_ENABLED")
db().update(f"tok#{pid}", {"release": {**db().get(f"tok#{pid}")["release"], "last_live_at": T0 - 60}})  # this whole test runs within seconds
assert upload(student, "published while previews were off")[0] == 200
os.environ["PREVIEW_ENABLED"] = "true"
release = call("GET", "/api/student/me", session=student)[1]["token"]["release"]
assert release["save_first"] and not any(h["live"] for h in release["history"]), release
assert upload(student, "after the gap", side="/preview")[0] == 200
assert call("POST", route("live"), {"confirm": True}, dana)[0] == 409 and b"while previews were off" in live_page(slug)

# ---- the owner's command: every project at once, by a direct call only ----
direct = lambda ask: app.handler({"releases": ask}, None)  # noqa: E731
_, made2 = call("POST", "/api/admin/tokens", {"days": 7, "student_name": "Eli"}, admin)
_, made3 = call("POST", "/api/admin/tokens", {"days": 7, "student_name": "Finn"}, admin)
slug2, slug3 = made2["item"]["slug"], made3["item"]["slug"]
store[f"archive/{slug2}/index.html"] = {"Body": b"<body>offline since it expired</body>"}  # taken offline: its files wait in archive/
lam.create_function(FunctionName=f"sd-{slug2}", Runtime="python3.12", Role="r", Handler="app.handler", MemorySize=128, Timeout=5,
                    Code={"S3Bucket": "b", "S3Key": releases.candidate_key(slug, "backend")})
db().update(f"tok#{made2['item']['id']}", {"last_deploy_at": T0, "expires_at": T0 - 5, "backend": {"enabled": True, "function_name": f"sd-{slug2}", "state": "ready"}})
fetched = []


def fake_open(address, timeout):
    fetched.append(address)
    return io.BytesIO(lam.functions[address.rsplit("/", 1)[1]]["zip"])


urllib.request.urlopen = fake_open
os.environ.pop("PREVIEW_ENABLED")
assert direct({"action": "list"})["ok"] is False, "previews off: a site could still change after it was saved"
os.environ["PREVIEW_ENABLED"] = "true"
answer = direct({"action": "list"})
assert answer == {"ok": True, "projects": 3, "waiting": sorted([slug, slug2])}, answer
assert direct({"action": "save", "slug": "nobody"})["ok"] is False and direct({"action": "drop", "slug": slug})["ok"] is False
answer = direct({"action": "save", "slug": slug2})
assert answer == {"ok": True, "slug": slug2, "version": 1}, answer
entry = db().get(f"tok#{made2['item']['id']}")["release"]["history"][0]
assert entry["stored"] == ["site", "backend"] and store[releases.release_key(slug2, entry["id"], "backend")]["Body"] == lam.functions[f"sd-{slug2}"]["zip"]
assert fetched == [f"https://packages.example/sd-{slug2}"]
assert store.get(f"previews/{slug2}/index.html"), "save-live also seeds the empty preview website from the saved live site"
assert not db().get(f"tok#{made2['item']['id']}")["release"].get("fresh"), "seeding preview from live does not mark Make live as newer"
assert f"sd-{slug2}_preview" not in lam.functions, "expired project does not spin up a preview backend"

# active project with a live site + live backend: save-live seeds both previews/<slug>/ and sd-<slug>_preview without marking Make live as newer
_, made4 = call("POST", "/api/admin/tokens", {"days": 7, "student_name": "Gina"}, admin)
slug4 = made4["item"]["slug"]
store[f"sites/{slug4}/index.html"] = {"Body": b"<body>gina live</body>"}
b_zip = make_zip({"app.py": b"def handler(e, c):\n    return {'statusCode': 200, 'body': 'ok'}\n"})
lam.create_function(FunctionName=f"sd-{slug4}", Runtime="python3.12", Role="r", Handler="app.handler", MemorySize=128, Timeout=5,
                    Code={"S3Bucket": "b", "S3Key": releases.candidate_key(slug, "backend")})
lam.functions[f"sd-{slug4}"]["zip"] = b_zip
db().update(f"tok#{made4['item']['id']}", {"last_deploy_at": T0, "backend": {"enabled": True, "function_name": f"sd-{slug4}", "state": "ready"}})
assert slug4 in direct({"action": "list"})["waiting"]
student4 = call("POST", "/api/student/login", {"token": made4["token"]})[1]["session"]
rel4 = call("GET", "/api/student/me", session=student4)[1]["token"]["release"]
assert rel4["has_live"] and not rel4["has_preview"] and not rel4["can_make_live"]
answer4 = direct({"action": "save", "slug": slug4})
assert answer4 == {"ok": True, "slug": slug4, "version": 1}, answer4
assert b"gina live" in store[f"previews/{slug4}/index.html"]["Body"]
assert f"sd-{slug4}_preview" in lam.functions
rel4_after = call("GET", "/api/student/me", session=student4)[1]["token"]["release"]
assert rel4_after["has_live"] and rel4_after["has_preview"] and not rel4_after["preview_is_newer"] and not rel4_after["can_make_live"]
answer = direct({"action": "save", "slug": slug})
assert answer["ok"] and answer["version"] > 1, answer
assert direct({"action": "list"})["waiting"] == [] and direct({"action": "save", "slug": slug3})["version"] is None, "a project that never published has nothing to save"
assert app.handler({"releases": {"action": "list"}, "rawPath": "/publish", "headers": {}, "requestContext": {"http": {"method": "POST"}}}, None)["statusCode"] == 401, "never over the web"
status, body = call("POST", route("live"), {"confirm": True}, dana)
assert status == 200 and b"after the gap" in live_page(slug) and body["token"]["release"]["history"][1]["saved"], body
print("  ok  what went live without Make live is saved first, by the portal or for every project by the owner's command")
print("All release checks passed.")
