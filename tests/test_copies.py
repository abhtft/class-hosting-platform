"""Copy to dev (docs/COPY_TO_DEV.md): two platforms in one process, each with its own table, sharing one fake AWS account (S3, Lambda) like the real
setup. The live side packs a project and makes a one-time code; the dev side brings it in as a zz- copy. Checked: what goes and what never goes, key
values only when ticked and never in a log, a table or an answer to the browser, the code's life and single use, only listed addresses are called, a
project or backend that is not this copy is never touched, copying again replaces the copy only, and the live project is only read."""
import contextlib
import io
import json
import os
import sys
import time
import urllib.error
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", BACKEND_ENABLED="true",
                  SANDBOX_ROLE_ARN="arn:aws:iam::1:role/sandbox", PORTAL_TABLE="test", STORAGE_ENABLED="true", STORAGE_URL="https://storage.example")
for name in ("PREVIEW_ENABLED", "COPY_TO_PORTAL", "COPY_FROM_PORTALS", "LEADS_TABLE", "KNOWLEDGE_ENABLED", "AI_ENABLED"):
    os.environ.pop(name, None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import auth  # noqa: E402
import backends  # noqa: E402
import copies  # noqa: E402
import portal  # noqa: E402
import releases  # noqa: E402
import storage  # noqa: E402
from fakes import FakeCloudFront, FakeLambda, FakeLogs, FakeS3, FakeSSM, store  # noqa: E402

LIVE, DEV = "https://deploy.live.example", "https://deploy.dev.example"
SECRET = "sk-very-secret-value-123"


class S3(FakeS3):
    def generate_presigned_url(self, op, Params, ExpiresIn):
        return f"https://b.s3.amazonaws.com/{Params['Key']}?op={op}"


app.s3, app.ssm, app.cloudfront = S3(), FakeSSM(), FakeCloudFront()
app._keys.update(loaded_at=10**12, value={})
lam = FakeLambda(FakeLogs())
backends._clients.update({"lambda": lam, "logs": FakeLogs(), "s3": S3()})
storage._data[:] = [storage.MemoryData()]
salt = b"saltsaltsaltsalt"
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"2" * 32)})
tables = {LIVE: portal.MemoryStore(), DEV: portal.MemoryStore()}
settings = {LIVE: {"COPY_TO_PORTAL": DEV}, DEV: {"COPY_FROM_PORTALS": f"{LIVE},{DEV}"}}
ips = [0]
logs = io.StringIO()
asked = []


@contextlib.contextmanager
def on(platform):
    """Be that platform: its table and its two settings."""
    was = portal._store, {k: os.environ.get(k) for k in ("COPY_TO_PORTAL", "COPY_FROM_PORTALS", "PREVIEW_ENABLED")}
    portal._store = tables[platform]
    for k in was[1]:
        os.environ.pop(k, None)
    os.environ.update(settings[platform])
    try:
        yield
    finally:
        portal._store = was[0]
        for k, v in was[1].items():
            os.environ.pop(k, None) if v is None else os.environ.update({k: v})


def call(platform, method, path, body=None, session=None):
    ips[0] += 1
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": f"10.5.{ips[0] // 250}.{ips[0] % 250}"}}, "routeKey": "ANY /api/{proxy+}",
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    with on(platform), contextlib.redirect_stdout(logs):
        result = app.handler(event, None)
    return result["statusCode"], json.loads(result["body"])


def fake_open(what, timeout):
    if isinstance(what, str):  # a packed file
        assert what.startswith("https://b.s3.amazonaws.com/uploads/copy/"), what
        return io.BytesIO(store[what.split(".com/", 1)[1].split("?")[0]]["Body"])
    platform, path = what.full_url[:what.full_url.index("/api/")], what.full_url[what.full_url.index("/api/"):]
    asked.append(path.rsplit("/", 1)[1])
    assert what.get_method() == "POST" and "code" not in what.full_url, "the code goes in the body, never in an address"
    status, data = call(platform, "POST", path, json.loads(what.data))
    if status != 200:
        raise urllib.error.HTTPError(what.full_url, status, "no", {}, io.BytesIO(json.dumps(data).encode()))
    return io.BytesIO(json.dumps(data).encode())


copies._open = fake_open


def make_zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


admin = call(LIVE, "POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]


def project(platform, name, html, app_py=None, env=None):
    _, made = call(platform, "POST", "/api/admin/tokens", {"days": 30, "student_name": name}, admin)
    pid, slug = made["item"]["id"], made["item"]["slug"]
    session = call(platform, "POST", "/api/student/login", {"token": made["token"]})[1]["session"]
    if html:
        store[f"uploads/{slug}.zip"] = {"Body": make_zip({"index.html": f"<html><head></head><body>{html}</body></html>", "logo.png": b"png"})}
        assert call(platform, "POST", "/api/student/publish", session=session)[0] == 200
    if app_py:
        assert call(platform, "POST", f"/api/admin/tokens/{pid}/backend", {"enabled": True, "runs_limit": 321, "runs_period": "day"}, admin)[0] == 200
        store[f"uploads/{slug}-backend.zip"] = {"Body": make_zip({"app.py": app_py})}
        status, body = call(platform, "POST", "/api/student/backend/publish", session=session)
        assert status == 200, body
        assert call(platform, "GET", "/api/student/backend", session=session)[0] == 200
        lam.functions[f"sd-{slug}"]["updating"] = False
        lam.functions[f"sd-{slug}"]["config"].setdefault("Environment", {"Variables": {}})["Variables"].update(env or {})
    return pid, slug


releases._live_backend_zip = lambda name: lam.functions[name]["zip"]
APP = 'def handler(event, context):\n    return {"statusCode": 200, "body": "%s"}\n'
pid, slug = project(LIVE, "Asha Shop", "asha live", APP % "asha", {"SUPABASE_URL": "https://real.supabase.example", "MAIL_KEY": SECRET, "THEME": "dark"})
assert slug == "asha-shop"
assert call(LIVE, "POST", f"/api/admin/tokens/{pid}/storage", {"enabled": True, "data_mb": 7}, admin)[0] == 200
lam.functions[f"sd-{slug}"]["updating"] = False
tables[LIVE].update(f"tok#{pid}", {"store": {"tag": "client", "show": True, "agreed": True, "card": {"name": "Asha Shop", "category": "Shop", "line": "A shop"}}})
live_row = json.loads(json.dumps(tables[LIVE].get(f"tok#{pid}")))
live_files = {k: v["Body"] for k, v in store.items() if k.startswith(f"sites/{slug}/")}
live_function = json.dumps({k: str(v) for k, v in lam.functions[f"sd-{slug}"].items() if k != "polls"})
BASE = f"/api/admin/tokens/{pid}/copy"


def unchanged():
    now_function = json.dumps({k: str(v) for k, v in lam.functions[f"sd-{slug}"].items() if k != "polls"})
    return tables[LIVE].get(f"tok#{pid}") == live_row and {k: v["Body"] for k, v in store.items() if k.startswith(f"sites/{slug}/")} == live_files and now_function == live_function


# ---- names ----
assert copies.copy_name("asha-shop") == "zz-asha-shop"
long_a, long_b = "a" * 29 + "1", "a" * 29 + "2"
assert copies.copy_name(long_a) != copies.copy_name(long_b) and all(len(copies.copy_name(s)) <= 30 and portal.SLUG_RE.match(copies.copy_name(s)) for s in (long_a, long_b, "b" * 27, "b" * 28))
print("  ok  a copy's name always starts with zz- and fits, also for long names")

# ---- off by default, on either side ----
settings[LIVE], settings[DEV], kept = {}, {}, (settings[LIVE], settings[DEV])
assert call(LIVE, "GET", BASE, session=admin)[0] == 404 and call(LIVE, "POST", BASE, {}, admin)[0] == 404
assert call(DEV, "POST", "/api/admin/copies/look", {"from": LIVE, "code": "x" * 43}, admin)[0] == 404
assert call(LIVE, "POST", "/api/copy/look", {"code": "x" * 43})[0] == 404
settings[LIVE], settings[DEV] = kept
print("  ok  off until the owner names the other platform's address")

# ---- the live side: names only, a code, and nobody without a session ----
assert call(LIVE, "GET", BASE)[0] == 401 and call(LIVE, "POST", BASE)[0] == 401 and call(DEV, "POST", "/api/admin/copies/look", {})[0] == 401
status, body = call(LIVE, "GET", BASE, session=admin)
assert status == 200 and body["to"] == DEV and [k["name"] for k in body["keys"]] == ["MAIL_KEY", "SUPABASE_URL", "THEME"], body
assert [k["outside"] for k in body["keys"]] == [False, True, False] and SECRET not in json.dumps(body), "names only, the outside database is marked, the platform's own names are left out"
assert call(LIVE, "POST", BASE, {"keys": ["CLASS_STORAGE_KEY"]}, admin)[0] == 400, "a platform key can't be ticked"
status, body = call(LIVE, "POST", BASE, {"keys": ["MAIL_KEY"]}, admin)
assert status == 200 and body["to"] == DEV, body
code = body["code"]
assert not any(code in json.dumps(r) for r in tables[LIVE].items.values()) and SECRET not in json.dumps(list(tables[LIVE].items.values())), "the table holds neither the code nor a value"
assert unchanged()
print("  ok  the live side shows names only, keeps no value, and the project is only read")

# ---- the dev side looks, brings in and publishes ----
for wrong in ({"from": "https://evil.example", "code": code}, {"from": LIVE + ".evil.example", "code": code}):
    before = len(asked)
    assert call(DEV, "POST", "/api/admin/copies/look", wrong, admin)[0] == 403 and len(asked) == before, "an address that is not listed is never called"
ask = {"from": LIVE, "code": code}
status, seen = call(DEV, "POST", "/api/admin/copies/look", ask, admin)
assert status == 200 and seen["slug"] == slug and seen["name"] == "zz-asha-shop" and seen["replaces"] is None and seen["days"] == 7, seen
assert seen["keys"] == [{"name": "MAIL_KEY", "value": True, "outside": False}, {"name": "SUPABASE_URL", "value": False, "outside": True}, {"name": "THEME", "value": False, "outside": False}]
assert seen["features"] == ["backend", "site_feedback", "storage"] and SECRET not in json.dumps(seen), seen
assert call(LIVE, "POST", "/api/copy/keys", {"code": code})[0] == 404, "no values before the files"
status, brought = call(DEV, "POST", "/api/admin/copies/bring", ask, admin)
assert status == 200 and brought["parts"] == ["backend", "site"] and brought["notes"] == [] and not brought["replaced"], brought
copy = brought["token"]
assert copy["slug"] == "zz-asha-shop" and copy["copy"]["of"]["slug"] == slug and "Asha" not in json.dumps(copy), "no person's name comes along"
assert 6.9 * 86400 < copy["expires_at"] - time.time() <= 7 * 86400
assert "sites/zz-asha-shop/index.html" not in store, "nothing is published in the first step"
status, body = call(DEV, "POST", f"/api/admin/copies/{copy['id']}/publish", ask, admin)
assert status == 200 and body["missing"] == ["SUPABASE_URL", "THEME"], body
assert SECRET not in json.dumps(body) and SECRET not in json.dumps(list(tables[DEV].items.values()))
assert b"asha live" in store["sites/zz-asha-shop/index.html"]["Body"] and store["sites/zz-asha-shop/logo.png"]["Body"] == b"png"
made = lam.functions["sd-zz-asha-shop"]
variables = made["config"]["Environment"]["Variables"]
assert variables["MAIL_KEY"] == SECRET and "SUPABASE_URL" not in variables and "THEME" not in variables, "only the ticked value"
assert variables["CLASS_STORAGE_KEY"].startswith("cs_zz-asha-shop.") and variables["CLASS_STORAGE_KEY"] != lam.functions[f"sd-{slug}"]["config"]["Environment"]["Variables"]["CLASS_STORAGE_KEY"]
row = tables[DEV].get(f"tok#{copy['id']}")
assert row["backend"]["runs_limit"] == 321 and row["backend"]["runs_period"] == "day" and row["storage"]["data_mb"] == 7
assert not any(k.startswith("uploads/copy/") or "/incoming/" in k for k in store), "the packed files are gone"
assert "store" not in row, "the project tag and its place on the store do not come along (store_list.py)"
listed = next(t for t in call(DEV, "GET", "/api/admin/tokens", session=admin)[1]["tokens"] if t["id"] == copy["id"])["store"]
assert listed["tag"] == "test" and not listed["show"], listed
assert unchanged()
print("  ok  the dev side makes the zz- copy with the code, the switches and limits, and only the ticked key's value")

# ---- one time only, and not for long ----
for step in ("look", "files", "keys"):
    assert call(LIVE, "POST", f"/api/copy/{step}", {"code": code})[0] == 404, step
assert call(DEV, "POST", "/api/admin/copies/look", ask, admin)[0] == 409
assert call(DEV, "POST", f"/api/admin/copies/{copy['id']}/publish", ask, admin)[0] == 409, "nothing waits any more"
assert call(LIVE, "POST", "/api/copy/look", {"code": "nope"})[0] == 404 and call(LIVE, "GET", "/api/copy/look")[0] == 404 and call(LIVE, "POST", "/api/copy/list", {"code": code})[0] == 404
late = call(LIVE, "POST", BASE, {}, admin)[1]["code"]
key = copies._record_key(late)
tables[LIVE].update(key, {"expires_at": int(time.time()) - 1})
assert call(LIVE, "POST", "/api/copy/look", {"code": late})[0] == 404 and call(LIVE, "POST", "/api/copy/files", {"code": late})[0] == 404
print("  ok  a code works once and stops after its minutes")

# ---- copying again replaces the earlier copy: new code, new keys, no old test data ----
dev_session = call(DEV, "POST", f"/api/admin/tokens/{copy['id']}/student-session", {}, admin)
item = tables[DEV].get(f"tok#{copy['id']}")
with on(DEV):
    storage.put_value(item, "notes", "one", {"a": 1}, int(time.time()))
    assert storage.get_value(item, "notes", "one")
store[f"sites/{slug}/index.html"]["Body"] = b"<html><head></head><body>asha newer</body></html>"
lam.functions[f"sd-{slug}"]["zip"] = make_zip({"app.py": APP % "newer"})


def copy_again(keys=(), target=DEV):
    made = call(LIVE, "POST", BASE, {"keys": list(keys)}, admin)[1]
    ask = {"from": LIVE, "code": made["code"]}
    status, seen = call(target, "POST", "/api/admin/copies/look", ask, admin)
    if status != 200:
        return status, seen, None
    status, body = call(target, "POST", "/api/admin/copies/bring", ask, admin)
    if status != 200:
        return status, body, seen
    return (*call(target, "POST", f"/api/admin/copies/{body['token']['id']}/publish", ask, admin), seen)


status, body, seen = copy_again(["THEME"])
assert status == 200 and seen["replaces"]["id"] == copy["id"] == body["token"]["id"], body
assert b"asha newer" in store["sites/zz-asha-shop/index.html"]["Body"]
variables = lam.functions["sd-zz-asha-shop"]["config"]["Environment"]["Variables"]
assert variables["THEME"] == "dark" and "MAIL_KEY" not in variables, "last time's value is gone"
with on(DEV):
    try:
        found = storage.get_value(tables[DEV].get(f"tok#{copy['id']}"), "notes", "one")
    except storage.ApiError:
        found = None
    assert not found, "the copy starts empty again"
assert len([k for k in tables[DEV].items if k.startswith("tok#")]) == 1
print("  ok  copying again replaces the earlier copy of the same project")

# ---- with preview sites on, the copy is a version of its own, and live's current version is what is packed ----
settings[DEV]["PREVIEW_ENABLED"] = settings[LIVE]["PREVIEW_ENABLED"] = "true"
assert call(LIVE, "POST", f"/api/admin/tokens/{pid}/live/save", {}, admin)[0] == 200
status, body, _ = copy_again()
assert status == 200, body
history = body["token"]["release"]["history"]
assert history[0]["live"] and history[0]["copied"] and history[0]["who"] == "teacher" and history[0]["parts"] == ["site", "backend"], history
status, body, _ = copy_again()
assert status == 200 and [h["version"] for h in body["token"]["release"]["history"]] == [2, 1], body
del settings[DEV]["PREVIEW_ENABLED"], settings[LIVE]["PREVIEW_ENABLED"]
print("  ok  works with preview sites on: the copy goes live as a version, by a person's press")

# ---- a project, or a backend, that is not this copy is never touched ----
other, other_slug = project(LIVE, "Bob", "bob live", APP % "bob")
taken, taken_slug = project(DEV, "zz bob", "someone's test")
assert taken_slug == "zz-bob"
BASE = f"/api/admin/tokens/{other}/copy"
status, body, _ = copy_again()
assert status == 409 and "not a copy" in body["error"] and b"someone's test" in store["sites/zz-bob/index.html"]["Body"], body
chitra, _ = project(LIVE, "Chitra", "chitra live", APP % "chitra")
project(LIVE, "zz chitra", "live's own zz project", APP % "keep me")
BASE = f"/api/admin/tokens/{chitra}/copy"
kept_zip = lam.functions["sd-zz-chitra"]["zip"]
status, body, _ = copy_again()
assert status == 409 and "Another platform in this AWS account" in body["error"], body
assert lam.functions["sd-zz-chitra"]["zip"] == kept_zip and "slug#zz-chitra" not in tables[DEV].items, "refused before anything is made"
print("  ok  a project or backend that is not this copy is never touched")

# ---- what dev does not have is named, not hidden; an unpublished project has nothing to copy ----
deepa, _ = project(LIVE, "Deepa", "deepa live")
tables[LIVE].update(f"tok#{deepa}", {"auth": {"enabled": True, "client_id": "c", "pool_id": "p", "domain": "d", "session_key": "s", "callback": "x", "logout": "y"}, "ai": {"enabled": True, "provider": "openrouter", "hash": "h", "key": "ai-secret"}})
auth.enable_app = lambda item: (_ for _ in ()).throw(portal.PortalError(503, "Google sign-in is not set up yet."))
BASE = f"/api/admin/tokens/{deepa}/copy"
made = call(LIVE, "POST", BASE, {}, admin)[1]
ask = {"from": LIVE, "code": made["code"]}
status, body = call(DEV, "POST", "/api/admin/copies/bring", ask, admin)
assert status == 200 and len(body["notes"]) == 2 and body["notes"][0].startswith("AI:") and body["notes"][1].startswith("Google sign-in:"), body
assert body["parts"] == ["site"] and "ai-secret" not in json.dumps(list(tables[DEV].items.values()))
status, body = call(DEV, "POST", f"/api/admin/copies/{body['token']['id']}/publish", ask, admin)
assert status == 200 and body["missing"] == [], body
esha, _ = project(LIVE, "Esha", "")
status, body = call(LIVE, "POST", f"/api/admin/tokens/{esha}/copy", {}, admin)
assert status == 409 and "nothing published" in body["error"], body
print("  ok  a feature dev lacks is named in the notes, and the copy is made all the same")

# ---- an answer that is not what it should be is refused ----
for bad in ({}, {"manifest": {"format": 2}}, {"manifest": {"format": 1, "slug": "../x", "parts": ["site"], "keys": [], "settings": {}}},
            {"manifest": {"format": 1, "slug": "a", "parts": ["site", "x"], "keys": [], "settings": {}}}):
    copies._open = lambda what, timeout, bad=bad: io.BytesIO(json.dumps(bad).encode())
    assert call(DEV, "POST", "/api/admin/copies/look", ask, admin)[0] == 409, bad
copies._open = lambda what, timeout: (_ for _ in ()).throw(OSError("no route"))
assert call(DEV, "POST", "/api/admin/copies/look", ask, admin)[0] == 502
for address in ("http://b.s3.amazonaws.com/x", "https://169.254.169.254/latest", "https://b.s3.amazonaws.com.evil.example/x", None):
    try:
        copies._download(address, 10)
        raise SystemExit(f"opened {address}")
    except portal.PortalError as e:
        assert e.status == 502 and "does not open" in str(e)
print("  ok  a strange answer or address from the other side is refused")

text = logs.getvalue()
assert SECRET not in text and "ai-secret" not in text and code not in text and "copy_keys_given" in text
print("  ok  no key value and no code in any log")
print("All copy checks passed.")
