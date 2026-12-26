"""Claude connector phases P2 & P3 (lambda/connector_site.py), through app.handler as CloudFront sends it: list, read and save a plain-pages
site (plus optional backend/app.py when Backend is switched on), direct live publish/undo when previews are off, preview publish/undo when
previews are on, replace_other guard, every limit, kit project protection, compact keeping undo blobs, backend_logs, and no secrets in logs."""
import contextlib
import io
import json
import os
import sys
import time
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", ORIGIN_SECRET="origin-s3cr3t",
                  CONNECTOR_ENABLED="true", BACKEND_ENABLED="true", SANDBOX_ROLE_ARN="arn:aws:iam::1:role/sandbox", GATEWAY_CACHE_SECONDS="0")
os.environ.pop("PREVIEW_ENABLED", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import backends  # noqa: E402
import connector_site  # noqa: E402
import gateway  # noqa: E402
import portal  # noqa: E402
import preview_backend  # noqa: E402
import projects  # noqa: E402
import releases  # noqa: E402
from fakes import FakeCloudFront, FakeLambda, FakeLogs, FakeS3, FakeSSM, store  # noqa: E402

s3 = FakeS3()
fake_logs = FakeLogs()
lam = FakeLambda(fake_logs)
app.s3, app.ssm, app.cloudfront = s3, FakeSSM(), FakeCloudFront()
backends._clients.update({"s3": s3, "lambda": lam, "logs": fake_logs})
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": "c2FsdA", "hash": "aGFzaA", "secret": portal.b64(b"0" * 32)})
NOW = int(time.time())
HOST = "deploy.example.com"
logs = io.StringIO()


def make_site(token, slug):
    tid = portal.token_hash(token)
    portal.db().put({"pk": f"tok#{tid}", "id": tid, "slug": slug, "student_name": slug.title(), "hint": token[-4:],
                     "created_at": NOW, "expires_at": NOW + 90 * portal.DAY, "revoked": False})
    portal.db().put({"pk": f"slug#{slug}", "token": tid})
    return tid


ALICE, KIT = make_site("mds_alice_secret_token", "alice"), make_site("mds_kit_secret_token", "kitty")


def mcp(tid, message):
    access = portal.sign_session("connector", tid, 3600, NOW)
    event = {"rawPath": "/mcp", "requestContext": {"http": {"method": "POST", "sourceIp": "1.1.1.1"}, "requestId": "r"},
             "headers": {"x-origin-secret": "origin-s3cr3t", "x-viewer-host": HOST, "authorization": f"Bearer {access}"},
             "body": json.dumps({"jsonrpc": "2.0", "id": 1, **message})}
    with contextlib.redirect_stdout(logs):
        reply = app.handler(event, None)
    assert reply["statusCode"] == 200, reply
    return json.loads(reply["body"])


def tool(name, args=None, tid=ALICE):
    result = mcp(tid, {"method": "tools/call", "params": {"name": name, "arguments": args or {}}})["result"]
    return result["content"][0]["text"], result["isError"]


def ok(name, args=None, tid=ALICE):
    text, error = tool(name, args, tid)
    assert not error, f"{name}: {text}"
    return text


def refused(name, args, words, tid=ALICE):
    text, error = tool(name, args, tid)
    assert error and words in text, f"{name} {args}: {text}"
    return text


def keys(prefix):
    return sorted(k for k in store if k.startswith(prefix))


def preview_page():
    return store["previews/alice/index.html"]["Body"].decode()


def site():
    return portal.db().get(f"tok#{ALICE}")


YES = {"student_said_yes": True}

# ---- the tools Claude sees; no tool takes a site name and none makes a site live ----
tools = mcp(ALICE, {"method": "tools/list"})["result"]["tools"]
names = [t["name"] for t in tools]
assert names == ["site_status", "list_files", "read_file", "save_files", "publish", "undo", "backend_logs"], names
for t in tools:
    assert "site" not in t["inputSchema"]["properties"] and "slug" not in t["inputSchema"]["properties"], t["name"]
    assert t["inputSchema"]["additionalProperties"] is False
by_name = {t["name"]: t for t in tools}
assert by_name["publish"]["inputSchema"]["required"] == ["student_said_yes"] and by_name["undo"]["inputSchema"]["required"] == ["student_said_yes"]
assert by_name["publish"]["annotations"]["destructiveHint"] is True and by_name["read_file"]["annotations"]["readOnlyHint"] is True
assert by_name["backend_logs"]["annotations"]["readOnlyHint"] is True
hello = mcp(ALICE, {"method": "initialize", "params": {"protocolVersion": "2025-06-18"}})["result"]
assert "Make live" in hello["instructions"] and "student says yes" in hello["instructions"] and "token" in hello["instructions"]
print("  ok  seven tools, none takes a site name, publish and undo need the student's yes, backend_logs is read-only")

# ---- previews off: save, live publish and undo work directly after student_said_yes ----
assert "no saved files" in ok("list_files")
assert "updates the live site directly" in ok("site_status")
page1 = "<!doctype html><html><head><title>Alice</title></head><body><h1>Hello one</h1></body></html>"
ok("save_files", {"files": [{"path": "css/style.css", "content": "h1{color:#222}"}]})
refused("publish", {}, "Ask the student first")
refused("publish", YES, "Save an index.html first")
assert "Hello one" not in ""
ok("save_files", {"files": [{"path": "index.html", "content": page1}]})
live_one = ok("publish", YES)
assert "https://alice.example.com/" in live_one and "It is live now" in live_one
assert "Hello one" in store["sites/alice/index.html"]["Body"].decode()
assert not keys("previews/alice/")
ok("save_files", {"files": [{"path": "index.html", "content": page1.replace("Hello one", "Live two")}]})
ok("publish", YES)
assert "Live two" in store["sites/alice/index.html"]["Body"].decode()
assert "previous version" in ok("undo", YES)
assert "Hello one" in store["sites/alice/index.html"]["Body"].decode()
refused("undo", YES, "no earlier chat publish")
# reset Alice draft & live state before preview-mode suite
projects.remove_all(projects.load("p", "alice"))
store.pop("sites/alice/index.html", None)
store.pop("sites/alice/css/style.css", None)
portal.db().update(f"tok#{ALICE}", {"last_deploy_at": 0})
os.environ["PREVIEW_ENABLED"] = "true"
print("  ok  previews off: direct live publish and undo work after student_said_yes")

# ---- saving and reading ----
refused("publish", {}, "Ask the student first")
refused("publish", YES, "Save an index.html first")
text = ok("save_files", {"files": [{"path": "index.html", "content": page1}, {"path": "css/style.css", "content": "h1{color:#222}"}]})
assert "Saved index.html" in text and "Nothing is published" in text
project = projects.load("p", "alice")
assert project["files"]["index.html"]["by"] == "connector" and project["rev"] == 1
assert keys("projects/p/alice/blobs/") and projects.history(project)[0]["label"] == "Saved from Claude"
assert ok("read_file", {"path": "index.html"}) == page1
listing = ok("list_files")
assert "index.html" in listing and "css/style.css" in listing and "2 saved files" in listing
refused("read_file", {"path": "nope.html"}, "is not saved")
refused("read_file", {"path": "../etc/passwd"}, "Not a valid project path")
print("  ok  save goes to the personal project as a connector commit with history; list and read give it back")

# ---- every limit ----
refused("save_files", {}, "Send files")
refused("save_files", {"files": [{"path": "logo.png", "content": "x"}]}, "only text files")
refused("save_files", {"files": [{"path": ".env", "content": "SECRET=1"}]}, "never synced")
refused("save_files", {"files": [{"path": "/abs.html", "content": "x"}]}, "Not a valid project path")
refused("save_files", {"files": [{"path": "a.html", "content": "x"}, {"path": "a.html", "content": "y"}]}, "appears twice")
refused("save_files", {"files": [{"path": "big.html", "content": "x" * (connector_site.MAX_FILE_BYTES + 1)}]}, "a file can be up to")
refused("save_files", {"files": [{"path": "a.html", "content": 5}]}, "content as text")
refused("save_files", {"delete": ["ghost.html"]}, "can't be deleted")
limit = connector_site.MAX_FILES
connector_site.MAX_FILES = 3
refused("save_files", {"files": [{"path": f"p{i}.html", "content": "x"} for i in range(2)]}, "can hold 3 files")
connector_site.MAX_FILES = limit
assert projects.load("p", "alice")["rev"] == 1, "a refused save changes nothing"
print("  ok  text files only, no secrets, no odd paths, one file per path, size and count limits; a refusal changes nothing")

# ---- publish: the preview only, never the live site ----
first = ok("publish", YES)
assert "https://alice-preview.example.com/" in first and "Make live" in first
assert "Hello one" in preview_page() and "class-platform-preview" in preview_page(), "the preview gets the Preview label"
assert not keys("sites/alice/"), "the live site is never touched"
assert not keys("uploads/preview/"), "the upload is removed after publishing"
item = site()
assert item["last_preview_at"] and "site" in releases.state(item).get("fresh", []), "Make live in the portal now has a candidate"
snap = portal.db().get("conn#alice")
assert set(snap["current"]) == {"index.html", "css/style.css"} and snap["previous"] is None and snap["at"] == item["last_preview_at"]
assert "Last chat publish:" in ok("site_status") and "Preview address: https://alice-preview.example.com/" in ok("site_status")
refused("undo", YES, "no earlier chat publish")
print("  ok  publish writes the preview with its label, never the live site, leaves a Make live candidate, and records what it showed")

# ---- change in a second chat, publish, then undo ----
page2 = page1.replace("Hello one", "Hello two")
ok("save_files", {"files": [{"path": "index.html", "content": page2}, {"path": "about.html", "content": "<p>About</p>"}]})
ok("publish", YES)
assert "Hello two" in preview_page() and "previews/alice/about.html" in store
assert portal.db().get("conn#alice")["previous"]["index.html"]["sha"] == snap["current"]["index.html"]["sha"]
refused("undo", {}, "Ask the student first")
text = ok("undo", YES)
assert "previous version" in text
assert "Hello one" in preview_page() and "previews/alice/about.html" not in store, "the preview is back to the first version"
assert ok("read_file", {"path": "index.html"}) == page1 and "about.html" not in ok("list_files"), "and so is the draft"
assert projects.history(projects.load("p", "alice"))[0]["label"] == "Undo from Claude"
refused("undo", YES, "no earlier chat publish")
print("  ok  a second publish, then undo brings back the first version on the preview and in the draft, one step only")

# ---- the preview came from somewhere else (a token publish from a computer) ----
time.sleep(1.1)  # the token publish stamps the real clock; make it differ from the chat publish
student = portal.sign_session("student", ALICE, 3600, int(time.time()))
upload = {"rawPath": "/api/student/preview/upload-url", "requestContext": {"http": {"method": "POST", "sourceIp": "1.1.1.1"}},
          "headers": {"authorization": f"Bearer {student}"}, "body": "{}"}
key = json.loads(app.handler(upload, None)["body"])["uploadUrl"].split("/s3/", 1)[1]
buffer = io.BytesIO()
with zipfile.ZipFile(buffer, "w") as z:
    z.writestr("index.html", "<html><head></head><body>From the computer</body></html>")
store[key] = {"Body": buffer.getvalue()}
assert app.handler({**upload, "rawPath": "/api/student/preview/publish"}, None)["statusCode"] == 200
assert "From the computer" in preview_page()
refused("publish", YES, "published from somewhere else")
refused("undo", YES, "published from somewhere else")
ok("publish", {**YES, "replace_other": True})
assert "Hello one" in preview_page() and portal.db().get("conn#alice")["previous"] is None, "undo never brings back someone else's version"
print("  ok  a preview from a computer is replaced only with replace_other, and undo never goes back over it")

# ---- compact keeps what the last two chat publishes showed ----
ok("save_files", {"files": [{"path": "index.html", "content": page2}]})
ok("publish", YES)
ok("save_files", {"files": [{"path": "index.html", "content": page2.replace("two", "three")}]})
projects.compact(projects.load("p", "alice"))
snap = portal.db().get("conn#alice")
for side in ("current", "previous"):
    for entry in snap[side].values():
        assert f"projects/p/alice/blobs/{entry['sha']}" in store, f"compact removed a blob the {side} chat publish needs"
ok("undo", YES)
assert "Hello one" in preview_page()
print("  ok  compacting the project keeps the blobs undo needs")

# ---- a kit project from a computer: readable, never changed or published from a chat ----
kit = projects.for_student(portal.db().get(f"tok#{KIT}"), "personal", NOW, create=True)
files = {"package.json": b'{"name":"kit"}', "src/index.html": b"<html></html>", "public/logo.png": b"\x89PNG"}
changes = []
for path, data in files.items():
    sha = __import__("hashlib").sha256(data).hexdigest()
    store[projects.blob_key("p", "kitty", sha)] = {"Body": data}
    changes.append({"path": path, "op": "put", "base": None, "sha256": sha, "size": len(data)})
assert projects.commit(kit, {"changes": changes}, "kitty", NOW)[0] == 200
assert "can read it but not change it" in ok("site_status", tid=KIT)
assert ok("read_file", {"path": "package.json"}, tid=KIT) == '{"name":"kit"}'
refused("save_files", {"files": [{"path": "index.html", "content": "x"}]}, "built on a computer", tid=KIT)
refused("publish", YES, "Save an index.html first", tid=KIT)
assert not keys("previews/kitty/")
print("  ok  a kit project made on a computer can be read but not changed or published from a chat")

# ---- a frozen project, a cleared project ----
portal.db().update(projects.key_of("p", "alice"), {"frozen": True})
refused("save_files", {"files": [{"path": "index.html", "content": "x"}]}, "frozen")
portal.db().update(projects.key_of("p", "alice"), {"frozen": False})
projects.remove_all(projects.load("p", "alice"))
assert portal.db().get("conn#alice") is None, "clearing the project drops the chat publish record"
assert "no saved files" in ok("list_files")
print("  ok  a frozen project refuses saves; clearing the project drops the publish record")

# ---- P3: Python backend (backend/app.py + class_*.py helpers) & backend_logs ----
refused("save_files", {"files": [{"path": "backend/app.py", "content": "def handler(e, c): pass"}]}, "Backend is not switched on")
refused("backend_logs", {}, "Backend is not switched on")
portal.db().update(f"tok#{ALICE}", {"backend": {"enabled": True, "runs_limit": 100, "runs_period": "month"}})
refused("save_files", {"files": [{"path": "backend/class_app.py", "content": "# hack"}]}, "put Python backend code in backend/app.py")

backend_code = '''import class_app, class_log, os
app = class_app.App()

@app.get("/hi")
def hi(req):
    class_log.info("hi route hit", who="alice", leaked=os.environ.get("MY_SECRET", ""))
    return {"ok": True, "msg": "hello from api"}

@app.get("/boom")
def boom(req):
    class_log.error("ERROR bad input", detail=os.environ.get("MY_SECRET", ""))
    raise class_app.HttpError(500, "broken")

def handler(event, context):
    return app.handle(event) or {"statusCode": 404, "body": "{}"}
'''
schema_note = '{"fields":{"text":{"type":"string","min":1}}}'
os.environ.pop("PREVIEW_ENABLED", None)  # test live backend deployment & logs (dev mode)
ok("save_files", {"files": [
    {"path": "index.html", "content": page1},
    {"path": "backend/app.py", "content": backend_code},
    {"path": "backend/schemas/note.json", "content": schema_note},
]})
pub_backend = ok("publish", YES)
assert "Backend code uploaded. The backend is ready." in pub_backend and "site_status" not in pub_backend, pub_backend
assert "backend/app.py" not in store.get("sites/alice/index.html", {}).get("Body", b"").decode()
assert not keys("sites/alice/backend/")
fn_name = backends.function_name("alice")
assert fn_name in lam.functions, "live Lambda function created"
with zipfile.ZipFile(io.BytesIO(lam.functions[fn_name]["zip"])) as bz:
    bnames = set(bz.namelist())
    assert {"app.py", "schemas/note.json", "class_app.py", "class_log.py"}.issubset(bnames), bnames
assert "Backend status: ready" in ok("site_status")

# call backend via gateway and inspect masked logs via backend_logs
backends.set_env(site(), "MY_SECRET", "MY_SUPER_SECRET_KEY", NOW)
gw_ok = gateway.handler({"rawPath": "/b/alice/hi", "rawQueryString": "", "headers": {"x-origin-secret": "origin-s3cr3t", "x-viewer-ip": "1.1.1.1"},
                         "requestContext": {"http": {"method": "GET", "sourceIp": "1.1.1.1"}}}, None, now=NOW)
assert gw_ok["statusCode"] == 200 and json.loads(gw_ok["body"])["msg"] == "hello from api", gw_ok
gw_err = gateway.handler({"rawPath": "/b/alice/boom", "rawQueryString": "", "headers": {"x-origin-secret": "origin-s3cr3t", "x-viewer-ip": "1.1.1.1"},
                          "requestContext": {"http": {"method": "GET", "sourceIp": "1.1.1.1"}}}, None, now=NOW)
assert gw_err["statusCode"] == 500
all_logs = ok("backend_logs", {"minutes": 15})
assert "hi route hit" in all_logs and "MY_SUPER_SECRET_KEY" not in all_logs and "***" in all_logs
err_logs = ok("backend_logs", {"errors_only": True})
assert "ERROR bad input" in err_logs and "hi route hit" not in err_logs and "MY_SUPER_SECRET_KEY" not in err_logs

# preview mode P3: backend publishes to preview function & logs read preview logs too
os.environ["PREVIEW_ENABLED"] = "true"
ok("save_files", {"files": [{"path": "backend/app.py", "content": backend_code.replace("hello from api", "hello preview")}]})
assert "Backend code uploaded" in ok("publish", YES)
pfn_name = preview_backend.function_name("alice")
assert pfn_name in lam.functions
assert "Backend status: ready" in ok("site_status")
fake_logs.add(f"/aws/lambda/{pfn_name}", "ERROR preview boom", NOW)
assert "preview boom" in ok("backend_logs", {"errors_only": True})

# also verify HTTP starter-kit.zip fallback (as used inside AWS Lambda where ../student does not exist)
connector_site._HELPER_CACHE.clear()
kit_buf = io.BytesIO()
with zipfile.ZipFile(kit_buf, "w") as kz:
    kz.writestr("backend/class_app.py", b"class App:\n    pass\n")
    kz.writestr("backend/class_log.py", b"def info(*a, **k): pass\n")
orig_glob = connector_site.glob.glob
orig_urlopen = connector_site.urllib.request.urlopen
try:
    connector_site.glob.glob = lambda *_: []
    class _Resp:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return kit_buf.getvalue()
    connector_site.urllib.request.urlopen = lambda url, timeout=10: _Resp()
    ok("save_files", {"files": [{"path": "backend/app.py", "content": "def handler(e, c): return {'statusCode': 200, 'body': '{}'}"}]})
    ok("publish", YES)
    with zipfile.ZipFile(io.BytesIO(lam.functions[pfn_name]["zip"])) as bz:
        assert {"app.py", "class_app.py", "class_log.py"}.issubset(set(bz.namelist()))
finally:
    connector_site.glob.glob = orig_glob
    connector_site.urllib.request.urlopen = orig_urlopen
    connector_site._HELPER_CACHE.clear()
print("  ok  P3: Python backend/app.py bundled with class_*.py helpers, deployed on live & preview, backend_logs masks secrets")

# ---- after a publish or an undo the backend comes up by itself (F-backend-after-publish) ----
class Clock:
    """A clock that only moves when somebody sleeps, so nothing here waits."""
    def __init__(self):
        self.t, self.sleeps, self.on_sleep = 0.0, 0, None

    def __call__(self):
        return self.t

    def sleep(self, seconds):
        self.t += seconds
        self.sleeps += 1
        if self.on_sleep:
            self.on_sleep()


def last_wait():
    return [json.loads(line) for line in logs.getvalue().splitlines() if '"connector_backend"' in line][-1]


def looks(name):
    return lam.functions[name]["polls"]


real_wait = connector_site._wait_for_backend
app_code = "def handler(e, c): return {'statusCode': 200, 'body': '%s'}"


def with_clock(clock, tool_name, args):
    connector_site._wait_for_backend = lambda item, side, now, started: real_wait(item, side, now, clock(), clock=clock, sleep=clock.sleep)
    try:
        return ok(tool_name, args)
    finally:
        connector_site._wait_for_backend = real_wait


def side_of(side):
    b = backends.settings(site())
    return b["preview"] if side == "preview" else b


for side in ("live", "preview"):
    if side == "preview":
        os.environ["PREVIEW_ENABLED"] = "true"
    else:
        os.environ.pop("PREVIEW_ENABLED", None)
    name = fn_name if side == "live" else pfn_name
    yes = {**YES, "replace_other": True}
    save = lambda word: ok("save_files", {"files": [{"path": "backend/app.py", "content": app_code % word}]})  # noqa: E731

    # ready at the second look (the preview needs one more: its variables follow the code)
    clock, lam.polls_until_active = Clock(), 2
    save("one")
    text = with_clock(clock, "publish", yes)
    assert "The backend is ready." in text and side_of(side)["state"] == "ready", (side, text)
    assert clock.sleeps == (1 if side == "live" else 2), (side, clock.sleeps)
    seen = last_wait()
    assert (seen["slug"], seen["side"], seen["state"], seen["ms"]) == ("alice", side, "ready", clock.sleeps * 1000) and "error" not in seen, seen

    # never ready: the publish still succeeds, after at most 8 seconds
    clock, lam.polls_until_active = Clock(), 10**6
    save("two")
    text = with_clock(clock, "publish", yes)
    assert "Published" in text and "still starting" in text and side_of(side)["state"] == "creating", (side, text)
    assert clock.t == 8 and looks(name) == 9 and last_wait()["state"] == "creating", (side, clock.t, looks(name))
    assert portal.db().get("conn#alice")["at"] == site()["last_preview_at" if side == "preview" else "last_deploy_at"], "the undo record is saved"
    if side == "live":
        assert "will answer by itself" in text and "site_status" not in text, text
    else:  # its variables are only written by a status check, so the answer does not promise that it comes up by itself
        assert side_of(side)["env_pending"] is True and "site_status" in text and "by itself" not in text, text

    # undo goes the same way
    clock, lam.polls_until_active = Clock(), 2
    text = with_clock(clock, "undo", YES)
    assert "previous version" in text and "The backend is ready." in text and side_of(side)["state"] == "ready", (side, text)

    # an error from AWS: the publish succeeds, and the next look tries again
    clock, lam.polls_until_active = Clock(), 1
    real_get = lam.get_function
    def broken(FunctionName):
        raise lam._error("ThrottlingException", "Rate exceeded", "GetFunction")
    lam.get_function = broken
    try:
        save("three")
        text = with_clock(clock, "publish", yes)
        assert "Published" in text and "still starting" in text and "Rate exceeded" not in text, (side, text)
        assert clock.t == 8 and last_wait()["error"] == "PortalError" and last_wait()["state"] == "creating"
        clock = Clock()
        clock.on_sleep = lambda: setattr(lam, "get_function", real_get)
        save("four")
        assert "The backend is ready." in with_clock(clock, "publish", yes), "one refused look does not end the wait"
    finally:
        lam.get_function = real_get

    # a switch the teacher flips during the wait stays flipped
    clock, lam.polls_until_active = Clock(), 3
    clock.on_sleep = lambda: portal.db().update(f"tok#{ALICE}", {"backend": {**backends.settings(site()), "enabled": False}})
    save("five")
    with_clock(clock, "publish", yes)
    assert backends.settings(site())["enabled"] is False, "the wait never writes back an old record"
    portal.db().update(f"tok#{ALICE}", {"backend": {**backends.settings(site()), "enabled": True}})

    # a deployment that failed is said plainly
    lam.polls_until_active, lam.fail_create = 1, "Bad handler."
    save("six")
    text = with_clock(Clock(), "publish", yes)
    assert "Published" in text and "The backend could not start: Bad handler." in text, text
    lam.fail_create = None
    save("seven")
    assert "The backend is ready." in with_clock(Clock(), "publish", yes)

# DynamoDB's ordinary read may still show the record from before the publish: the wait must not take its "ready" for the new one
class LateReads:
    """The store as connector_site sees it: an ordinary read of the site still answers with `old`."""
    def __getattr__(self, name):
        return getattr(portal.db(), name)

    def get(self, pk, consistent=False):
        return portal.db().get(pk) if consistent or pk != old["pk"] else json.loads(json.dumps(old))


clock, lam.polls_until_active = Clock(), 2
save("eight")
old = site()
assert old["backend"]["preview"]["state"] == "ready"
connector_site.db = LateReads
try:
    assert "The backend is ready." in with_clock(clock, "publish", {**YES, "replace_other": True})
finally:
    connector_site.db = portal.db
assert clock.sleeps == 2 and side_of("preview")["code_sha256"] != old["backend"]["preview"]["code_sha256"], clock.sleeps

# a slow publish leaves less time to wait: this function stops at 29 seconds and still has the undo record to save
clock, lam.polls_until_active = Clock(), 10**6
portal.db().update(f"tok#{ALICE}", {"backend": {**backends.settings(site()), "state": "creating"}})
clock.t = 17.0
with contextlib.redirect_stdout(logs):
    assert real_wait(site(), "live", NOW, 0.0, clock=clock, sleep=clock.sleep)["state"] == "creating" and clock.t == 20
    clock.t = 25.0
    assert real_wait(site(), "live", NOW, 0.0, clock=clock, sleep=clock.sleep)["state"] == "creating" and clock.t == 25, "one look, no waiting"
lam.polls_until_active = 1
print("  ok  a publish and an undo wait briefly for the backend on both sides; not ready, an AWS error or a failure never fails the publish")

# ---- nothing of the files or tokens in the logs ----
text = logs.getvalue()
assert '"connector_saved"' in text and '"connector_published"' in text and '"connector_undone"' in text and '"connector_tool"' in text
for secret in ("Hello one", "Hello two", "mds_alice_secret_token", "SECRET=1", "MY_SUPER_SECRET_KEY"):
    assert secret not in text, f"{secret!r} reached the logs"
print("connector site: ok")
