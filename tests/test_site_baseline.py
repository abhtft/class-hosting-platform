"""Phase C of the app baseline (docs/future/APP_BASELINE_PLAN.md): publish-time touches (lambda/site_baseline.py, the hook in app.publish) and the public
site-report route (lambda/site_reports.py). A site without the kit's share tags is published byte for byte as uploaded."""
import io
import json
import os
import sys
import zipfile

os.environ.update(AWS_DEFAULT_REGION="us-east-1", AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="apps.example.edu")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))

import app  # noqa: E402
import feedback  # noqa: E402
import portal  # noqa: E402
import site_baseline as sb  # noqa: E402

URL = "https://alice.apps.example.edu/"
KIT_INDEX = b'<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <title>Robots</title>\n    <meta property="og:type" content="website" />\n    <meta property="og:image" content="/og-image.png" />\n  </head>\n  <body><div id="root"></div></body>\n</html>\n'
PLAIN_INDEX = b"<html><head><title>Hand made</title></head><body>hi</body></html>"

# ---- routes file ----
assert sb.parse_routes(None) == [] and sb.parse_routes(b"not json") == [] and sb.parse_routes(b'{"routes": 5}') == []
assert sb.parse_routes(json.dumps({"routes": ["/", "/help", "/help", "/post/*", "nope", "/a b", 7, "/ok-1"]}).encode()) == ["/", "/help", "/ok-1"]
assert len(sb.parse_routes(json.dumps({"routes": [f"/p{i}" for i in range(900)]}).encode())) == sb.MAX_ROUTES
assert sb.parse_routes(b"x" * (sb.MAX_ROUTES_BYTES + 1)) == []

# ---- index.html ----
assert sb.is_baseline_page(KIT_INDEX.decode()) and not sb.is_baseline_page(PLAIN_INDEX.decode())
patched = sb.patch_index(KIT_INDEX, URL).decode()
assert 'content="https://alice.apps.example.edu/og-image.png"' in patched, patched
assert '<link rel="canonical" href="https://alice.apps.example.edu/" />' in patched
assert '<meta property="og:url" content="https://alice.apps.example.edu/" />' in patched
assert patched.index("canonical") < patched.index("</head>")
assert sb.patch_index(patched.encode(), URL) == patched.encode(), "publishing again changes nothing more"
assert sb.patch_index(PLAIN_INDEX, URL) == PLAIN_INDEX, "a page without the share tags is untouched"
absolute = KIT_INDEX.replace(b"/og-image.png", b"https://cdn.example.com/x.png")
assert b"https://cdn.example.com/x.png" in sb.patch_index(absolute, URL) and b"alice.apps.example.edu/og-image" not in sb.patch_index(absolute, URL)
assert sb.patch_index(b"\xff\xfe\x00", URL) == b"\xff\xfe\x00", "bytes that are not text are left alone"

# ---- robots.txt, sitemap.xml ----
extra = sb.extra_files(URL, KIT_INDEX, ["/", "/help", "/a&b"], {"index.html"})
assert set(extra) == {"robots.txt", "sitemap.xml"}
assert b"Sitemap: https://alice.apps.example.edu/sitemap.xml" in extra["robots.txt"] and b"Allow: /" in extra["robots.txt"]
assert b"<loc>https://alice.apps.example.edu/</loc>" in extra["sitemap.xml"] and b"<loc>https://alice.apps.example.edu/help</loc>" in extra["sitemap.xml"]
assert b"a&amp;b" in extra["sitemap.xml"], "addresses are escaped"
assert set(sb.extra_files(URL, KIT_INDEX, [], {"index.html"})) == {"robots.txt"}, "no routes file: robots only, no sitemap line"
assert b"Sitemap" not in sb.extra_files(URL, KIT_INDEX, [], set())["robots.txt"]
assert sb.extra_files(URL, KIT_INDEX, ["/"], {"robots.txt", "sitemap.xml"}) == {}, "the student's own files win"
assert sb.extra_files(URL, PLAIN_INDEX, ["/"], set()) == {}, "a hand-made site gets nothing added"

# ---- the publish hook, end to end with a fake S3 ----
class FakeS3:
    def __init__(self, zip_bytes, existing=()):
        self.zip, self.puts, self.deleted, self.existing = zip_bytes, {}, [], list(existing)

    def head_object(self, **kw):
        return {"ContentLength": len(self.zip)}

    def get_object(self, **kw):
        return {"Body": io.BytesIO(self.zip)}

    def put_object(self, Bucket, Key, Body, ContentType, CacheControl):
        self.puts[Key] = Body

    def delete_object(self, **kw):
        pass

    def delete_objects(self, Bucket, Delete):
        self.deleted += [o["Key"] for o in Delete["Objects"]]

    def get_paginator(self, name):
        outer = self
        class P:
            def paginate(self, **kw):
                yield {"Contents": [{"Key": k} for k in outer.existing]}
        return P()


def run_publish(files, existing=()):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    fake = FakeS3(buf.getvalue(), existing)
    app.s3 = fake
    app.invalidate = lambda name, tenant_id=None: ""
    result = app.publish("alice")
    assert result["statusCode"] == 200, result
    return fake, json.loads(result["body"])

fake, body = run_publish({"index.html": KIT_INDEX, "_routes.json": json.dumps({"routes": ["/", "/about"]}), "assets/a.js": "x"}, existing=["sites/alice/old.txt", "sites/alice/robots.txt"])
assert b"https://alice.apps.example.edu/og-image.png" in fake.puts["sites/alice/index.html"]
assert fake.puts["sites/alice/sitemap.xml"].count(b"<loc>") == 2 and "sites/alice/robots.txt" in fake.puts
assert "sites/alice/old.txt" in fake.deleted and "sites/alice/robots.txt" not in fake.deleted and "sites/alice/sitemap.xml" not in fake.deleted
assert fake.puts["sites/alice/assets/a.js"] == b"x"

fake, body = run_publish({"index.html": PLAIN_INDEX, "a.txt": "t"})
assert fake.puts["sites/alice/index.html"] == PLAIN_INDEX and set(fake.puts) == {"sites/alice/index.html", "sites/alice/a.txt"}, "an older site is published exactly as uploaded"

# a failure in the baseline code never fails a publish
sb_patch = sb.patch_index
sb.patch_index = lambda *a, **k: 1 / 0
fake, body = run_publish({"index.html": KIT_INDEX})
assert fake.puts["sites/alice/index.html"] == KIT_INDEX and body["files"] == 1
sb.patch_index = sb_patch

# ---- the public site report ----
portal._store = portal.MemoryStore()
T0 = 1_800_000_000
site_url = lambda slug: f"https://{slug}.apps.example.edu/"  # noqa: E731


def report(body, ip="9.9.9.9", now=T0):
    event = {"rawPath": "/api/site-report", "requestContext": {"http": {"method": "POST", "sourceIp": ip}}, "headers": {}, "body": json.dumps(body)}
    res = portal.handle(event, site_url, now=now)
    return res["statusCode"], json.loads(res["body"])

good = {"site": "https://Alice.apps.example.edu/page?x=1", "reason": "privacy", "details": "It shows a phone number of a classmate.", "contact": "a.reporter"}
code, data = report(good)
assert code == 200 and data["ok"], data
rows = portal.db().list_prefix(feedback.PORTAL_PREFIX)
assert len(rows) == 1 and rows[0]["page"] == "report" and "alice.apps.example.edu (Shows private information)" in rows[0]["message"] and "a.reporter" in rows[0]["message"]
assert "?x=1" not in rows[0]["message"], "only the host is kept"
for bad in [{}, {**good, "site": "not a host"}, {**good, "site": "localhost"}, {**good, "reason": "spam"}, {**good, "details": "no"}, {**good, "details": "x" * 801}, [1]]:
    assert report(bad)[0] == 400, bad
for i in range(5):
    assert report(good, ip="8.8.8.8")[0] == 200, i
assert report(good, ip="8.8.8.8")[0] == 429, "the sixth report in an hour from one address is refused"
assert report(good, ip="7.7.7.7")[0] == 200, "another address is not affected"
inbox = feedback.teacher_list(T0)
assert any(item["page"] == "report" for item in inbox["portal"]), "the teacher sees it in the Feedback tab"

# ---- the takedown queue (EU4): status, the site matched to its project, "take offline" offered ----
assert rows[0]["site"] == "alice.apps.example.edu" and rows[0]["reason"] == "privacy" and rows[0]["status"] == "open"
TID = "a" * 64
portal.db().put({"pk": f"tok#{TID}", "id": TID, "slug": "alice", "alias": "robots", "domain": "alice-robots.example.org", "created_at": T0, "expires_at": T0 + 9 * 86400})
first = [x for x in feedback.teacher_list(T0)["portal"] if x["page"] == "report"]
assert all(x["status"] == "open" and x["site"] == "alice.apps.example.edu" for x in first)
assert first[0]["project"] == {"token_id": TID, "slug": "alice", "archived": False, "revoked": False}, first[0]
for host in ("robots.apps.example.edu", "alice-robots.example.org"):
    assert report({**good, "site": host}, ip="6.6.6.6")[0] == 200
    hit = next(x for x in feedback.teacher_list(T0)["portal"] if x.get("site") == host)
    assert hit["project"]["token_id"] == TID, host
assert report({**good, "site": "bob.apps.example.edu"}, ip="5.5.5.5")[0] == 200
assert next(x for x in feedback.teacher_list(T0)["portal"] if x.get("site") == "bob.apps.example.edu")["project"] is None
old_row = {"pk": f"{feedback.PORTAL_PREFIX}0000000001#{'b' * 16}", "id": "b" * 16, "page": "report", "sender": "visitor", "created_at": 1, "done": True,
           "message": "Report about alice.apps.example.edu (Harmful or unsafe): old one"}
portal.db().put(old_row)
legacy = next(x for x in feedback.teacher_list(T0)["portal"] if x["id"] == "b" * 16)
assert legacy["site"] == "alice.apps.example.edu" and legacy["status"] == "acted" and legacy["project"]["token_id"] == TID
rid = first[0]["id"]
assert feedback.set_report_status(rid, {"status": "nope"}, T0)[0] == 400 and feedback.set_report_status("x", {"status": "open"}, T0)[0] == 400
assert feedback.set_report_status(rid, {"status": "dismissed"}, T0 + 5) == (200, {"ok": True, "id": rid, "status": "dismissed"})
row = next(r for r in portal.db().list_prefix(feedback.PORTAL_PREFIX) if r["id"] == rid)
assert row["done"] is True and row["done_at"] == T0 + 5 and row["status"] == "dismissed"
assert feedback.set_report_status(rid, {"status": "open"}, T0 + 6)[0] == 200
row = next(r for r in portal.db().list_prefix(feedback.PORTAL_PREFIX) if r["id"] == rid)
assert row["done"] is False and "done_at" not in row and row["status"] == "open"
assert feedback.set_report_status(rid, {"status": "acted"}, T0 + 7)[1]["status"] == "acted"
open_before = feedback.teacher_list(T0)["open"]
portal.db().put({"pk": f"{feedback.PORTAL_PREFIX}0000000002#{'c' * 16}", "id": "c" * 16, "page": "help", "sender": "visitor", "message": "hi", "created_at": 2, "done": False})
assert "status" not in next(x for x in feedback.teacher_list(T0)["portal"] if x["id"] == "c" * 16), "other messages have no queue status"
assert feedback.set_report_status("c" * 16, {"status": "acted"}, T0)[0] == 400, "only a report has a status"
try:
    feedback.set_report_status("d" * 16, {"status": "acted"}, T0)
    raise AssertionError("an unknown report is a 404")
except portal.PortalError as error:
    assert error.status == 404
assert feedback.teacher_list(T0)["open"] == open_before + 1
src = open(os.path.join(os.path.dirname(__file__), "..", "lambda", "portal.py")).read()
assert 'r"/api/admin/feedback/([^/]+)/status"' in src and "feedback.set_report_status(" in src, "the teacher route for the status exists"

print("test_site_baseline.py: all passed")
