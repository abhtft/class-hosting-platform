"""Claude connector phase P2 (lambda/connector_site.py), through app.handler as CloudFront sends it: list, read and save a plain-pages site in the
personal project, publish to the preview only (never the live site), undo one step, the preview from somewhere else, every limit, a kit project
left alone, compact keeping what undo needs, previews switched off, and no file text in the logs. S3 and the table are in-memory fakes."""
import contextlib
import io
import json
import os
import sys
import time

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", ORIGIN_SECRET="origin-s3cr3t",
                  CONNECTOR_ENABLED="true")
os.environ.pop("PREVIEW_ENABLED", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import backends  # noqa: E402
import connector_site  # noqa: E402
import portal  # noqa: E402
import projects  # noqa: E402
import releases  # noqa: E402
from fakes import FakeCloudFront, FakeS3, FakeSSM, store  # noqa: E402

s3 = FakeS3()
app.s3, app.ssm, app.cloudfront = s3, FakeSSM(), FakeCloudFront()
backends._clients.update({"s3": s3})
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": "c2FsdA", "hash": "aGFzaA", "secret": portal.b64(b"0" * 32)})
NOW = int(time.time())
HOST = "deploy.example.com"
logs = io.StringIO()


def make_site(token, slug):
    tid = portal.token_hash(token)
    portal.db().put({"pk": f"tok#{tid}", "id": tid, "slug": slug, "student_name": slug.title(), "hint": token[-4:],
                     "created_at": NOW, "expires_at": NOW + 90 * portal.DAY, "revoked": False})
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
assert names == ["site_status", "list_files", "read_file", "save_files", "publish", "undo"], names
for t in tools:
    assert "site" not in t["inputSchema"]["properties"] and "slug" not in t["inputSchema"]["properties"], t["name"]
    assert t["inputSchema"]["additionalProperties"] is False
by_name = {t["name"]: t for t in tools}
assert by_name["publish"]["inputSchema"]["required"] == ["student_said_yes"] and by_name["undo"]["inputSchema"]["required"] == ["student_said_yes"]
assert by_name["publish"]["annotations"]["destructiveHint"] is True and by_name["read_file"]["annotations"]["readOnlyHint"] is True
hello = mcp(ALICE, {"method": "initialize", "params": {"protocolVersion": "2025-06-18"}})["result"]
assert "Make live" in hello["instructions"] and "student says yes" in hello["instructions"] and "token" in hello["instructions"]
print("  ok  six tools, none takes a site name, publish and undo need the student's yes, nothing makes a site live")

# ---- previews off: reading and saving work, publishing is refused and status says why ----
assert "no saved files" in ok("list_files")
assert "not available, because preview sites are switched off" in ok("site_status")
page1 = "<!doctype html><html><head><title>Alice</title></head><body><h1>Hello one</h1></body></html>"
ok("save_files", {"files": [{"path": "css/style.css", "content": "h1{color:#222}"}]})
refused("publish", YES, "not switched on")
os.environ["PREVIEW_ENABLED"] = "true"
print("  ok  previews off: save works, publish is refused, status says why")

# ---- saving and reading ----
refused("publish", {}, "Ask the student first")
refused("publish", YES, "Save an index.html first")
text = ok("save_files", {"files": [{"path": "index.html", "content": page1}]})
assert "Saved index.html" in text and "Nothing is published" in text
project = projects.load("p", "alice")
assert project["files"]["index.html"]["by"] == "connector" and project["rev"] == 2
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
assert projects.load("p", "alice")["rev"] == 2, "a refused save changes nothing"
print("  ok  text files only, no secrets, no odd paths, one file per path, size and count limits; a refusal changes nothing")

# ---- publish: the preview only, never the live site ----
first = ok("publish", YES)
assert "https://alice.preview.example.com/" in first and "Make live" in first
assert "Hello one" in preview_page() and "class-platform-preview" in preview_page(), "the preview gets the Preview label"
assert not keys("sites/alice/"), "the live site is never touched"
assert not keys("uploads/preview/"), "the upload is removed after publishing"
item = site()
assert item["last_preview_at"] and "site" in releases.state(item).get("fresh", []), "Make live in the portal now has a candidate"
snap = portal.db().get("conn#alice")
assert set(snap["current"]) == {"index.html", "css/style.css"} and snap["previous"] is None and snap["at"] == item["last_preview_at"]
assert "Last chat publish:" in ok("site_status") and "Preview address: https://alice.preview.example.com/" in ok("site_status")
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
import zipfile  # noqa: E402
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

# ---- nothing of the files or tokens in the logs ----
text = logs.getvalue()
assert '"connector_saved"' in text and '"connector_published"' in text and '"connector_undone"' in text and '"connector_tool"' in text
for secret in ("Hello one", "Hello two", "mds_alice_secret_token", "SECRET=1"):
    assert secret not in text, f"{secret!r} reached the logs"
print("connector site: ok")
