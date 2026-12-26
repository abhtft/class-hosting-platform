"""The preview side of a project (docs/PREVIEW.md): off by default, publishes to previews/<slug>/ only, never touches the live site, marks every page
noindex with a Preview label, adds no lead card or chat bubble, goes offline and comes back with the site; and the template parts that serve it."""
import io
import json
import os
import re
import sys
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E1", DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k")
os.environ.pop("PREVIEW_ENABLED", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import portal  # noqa: E402
import preview  # noqa: E402
from fakes import FakeCloudFront, FakeS3, FakeSSM, invalidations, store  # noqa: E402

app.s3, app.ssm, app.cloudfront = FakeS3(), FakeSSM(), FakeCloudFront()
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"1" * 32),
})


def call(method, path, body=None, session=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}}, "routeKey": "ANY /api/{proxy+}",
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = app.handler(event, None)
    return result["statusCode"], json.loads(result["body"])


def make_zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


def upload(session, files, side=""):
    status, body = call("POST", f"/api/student{side}/upload-url", session=session)
    if status != 200:
        return status, body
    store[body["uploadUrl"].split("/s3/", 1)[1]] = {"Body": make_zip(files)}
    return call("POST", f"/api/student{side}/publish", session=session)


def keys(prefix):
    return sorted(k for k in store if k.startswith(prefix))


# ---- marking a page: noindex in <head>, the label before </body>, the same bytes when repeated ----
page = b'<!doctype html><html><head lang="en"><title>x</title></head><body><h1>hi</h1></body></html>'
marked = preview.mark(page)
assert marked.index(preview.NOINDEX) < marked.index(b"<title>"), "the noindex line is the first thing in <head>"
assert marked.index(preview.RIBBON) < marked.lower().rindex(b"</body>")
assert preview.mark(marked) == marked, "marking twice changes nothing"
assert b"pointer-events:none" in preview.RIBBON, "the label never takes a click"
assert re.search(rb"<script|href=|src=", preview.RIBBON + preview.NOINDEX) is None, "the label loads nothing"
bare = preview.mark(b"<p>no head or body</p>")
assert bare.startswith(preview.MARK_START + preview.NOINDEX) and bare.endswith(preview.RIBBON + preview.MARK_END)

admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]
_, created = call("POST", "/api/admin/tokens", {"days": 7, "student_name": "Carol"}, admin)
student = call("POST", "/api/student/login", {"token": created["token"]})[1]["session"]
assert created["item"]["slug"] == "carol"
assert upload(student, {"index.html": "<html><head></head><body>live</body></html>"})[0] == 200
live = dict(store["sites/carol/index.html"])

# ---- off by default: the preview routes answer 404 and write nothing ----
assert not preview.enabled()
status, body = upload(student, {"index.html": "x"}, side="/preview")
assert status == 404 and "not switched on" in body["error"], body
assert not keys("previews/") and not keys("uploads/preview/")
os.environ["PREVIEW_ENABLED"] = "true"
os.environ["ROOT_DOMAIN"] = ""
assert not preview.enabled(), "no RootDomain, no preview"
os.environ["ROOT_DOMAIN"] = "example.com"
assert preview.enabled()

# ---- the session decides the folder; a preview never needs or touches the live site ----
assert call("POST", "/api/student/preview/upload-url")[0] == 401
assert call("POST", "/api/student/preview/publish", session="junk")[0] == 401
assert call("POST", "/api/student/preview/upload-url", session=admin)[0] == 401
status, body = call("POST", "/api/student/preview/upload-url", session=student)
assert status == 200 and body["uploadUrl"].endswith("/s3/uploads/preview/carol.zip"), body
status, body = call("POST", "/api/student/preview/publish", session=student)
assert status == 400 and "No upload found" in body["error"], "the live upload is never used for a preview"

status, body = upload(student, {"index.html": "<html><head></head><body>new</body></html>", "assets/a.js": "1", "about.htm": "<body>a</body>"}, side="/preview")
assert status == 200 and body == {"url": "https://carol-preview.example.com/", "files": 3, "removed": 0, "side": "preview"}, body
assert keys("previews/") == ["previews/carol/about.htm", "previews/carol/assets/a.js", "previews/carol/index.html"]
assert store["sites/carol/index.html"] == live and keys("sites/carol/") == ["sites/carol/index.html"], "the live site is untouched"
assert invalidations[-1] == ["/previews/carol/*"], invalidations[-1]
assert not keys("uploads/"), "the upload is removed after the publish"
index = store["previews/carol/index.html"]["Body"]
assert preview.NOINDEX in index and preview.RIBBON in index and b"new" in index
assert preview.NOINDEX in store["previews/carol/about.htm"]["Body"]
assert store["previews/carol/assets/a.js"]["Body"] == b"1", "only pages are marked"
assert not keys("previews/carol/robots.txt") and not keys("previews/carol/sitemap.xml"), "no baseline files on a preview"
item = portal.db().get(f"tok#{created['item']['id']}")
assert item.get("last_preview_at") and item.get("last_deploy_at"), item

# a second preview replaces the first; a bad zip leaves the preview as it was
assert upload(student, {"index.html": "<body>v2</body>"}, side="/preview")[0] == 200
assert keys("previews/carol/") == ["previews/carol/index.html"]
assert upload(student, {"readme.txt": "no index"}, side="/preview")[0] == 400
assert b"v2" in store["previews/carol/index.html"]["Body"]
assert store["sites/carol/index.html"] == live

# ---- a preview never carries the lead card, the chat bubble, a custom domain or a public-name copy ----
store["uploads/preview/carol.zip"] = {"Body": make_zip({"index.html": "<html><head></head><body>p</body></html>"})}
before = len(invalidations)
result = app.publish("carol", tenant_id="T1", leads_tag=b'<script src="https://leads.example/x.js"></script>', alias="carol-shop",
                     chat_tag=b'<script src="https://chat.example/x.js"></script>', preview=True)
assert result["statusCode"] == 200
page = store["previews/carol/index.html"]["Body"]
assert b"leads.example" not in page and b"chat.example" not in page
assert not keys("sites/carol-shop/") and invalidations[before:] == [["/previews/carol/*"]], "no alias copy, no tenant cache"

# ---- an expired project cannot publish a preview either ----
portal.db().update(f"tok#{created['item']['id']}", {"expires_at": 1})
assert upload(student, {"index.html": "x"}, side="/preview")[0] == 403
portal.db().update(f"tok#{created['item']['id']}", {"expires_at": 2 * 10**9})

# ---- offline and back: the preview goes with the site, and an empty move changes nothing ----
app.archive_site("carol")
assert not keys("previews/carol/") and keys("archive/_previews/carol/") == ["archive/_previews/carol/index.html"]
assert keys("archive/carol/") == ["archive/carol/index.html"], "the project's own archive is separate"
app.restore_site("carol")
assert keys("previews/carol/") == ["previews/carol/index.html"] and not keys("archive/_previews/")
store["archive/_previews/carol/old.html"] = {"Body": b"old"}
store.pop("previews/carol/index.html")
app.archive_site("carol")  # nothing to move: the older archive stays as it is
assert keys("archive/_previews/carol/") == ["archive/_previews/carol/old.html"]
app.restore_site("carol")

# ---- a preview move that stops halfway and runs again keeps every file in the archive ----
for key in keys("previews/carol/") + keys("archive/_previews/carol/"):
    store.pop(key)
store["previews/carol/index.html"], store["previews/carol/a.js"] = {"Body": b"i"}, {"Body": b"a"}
real_delete_objects, calls = app.s3.delete_objects, []


def flaky(Bucket, Delete):
    if any(o["Key"].startswith("previews/") for o in Delete["Objects"]):
        calls.append(1)
        if len(calls) == 2:  # index.html has gone, the other files have not
            raise RuntimeError("stopped")
    real_delete_objects(Bucket=Bucket, Delete=Delete)


app.s3.delete_objects = flaky
try:
    app.archive_site("carol")
    raise AssertionError("the move should have stopped")
except RuntimeError as error:
    assert str(error) == "stopped"
app.s3.delete_objects = real_delete_objects
app.archive_site("carol")
assert keys("archive/_previews/carol/") == ["archive/_previews/carol/a.js", "archive/_previews/carol/index.html"] and not keys("previews/carol/")
assert keys("archive/carol/") == ["archive/carol/index.html"]
app.restore_site("carol")

# ---- reserved names and -preview suffix ----
for name in ("preview", "previews", "carol-preview"):
    if name != "carol-preview":
        assert name in portal.RESERVED
    assert call("POST", "/api/admin/tokens", {"days": 1, "slug": name}, admin)[0] == 400
assert call("POST", f"/api/admin/tokens/{created['item']['id']}/public-name", {"name": "carol-preview"}, admin)[0] == 400
_, auto = call("POST", "/api/admin/tokens", {"days": 1, "student_name": "Shop Preview"}, admin)
assert not auto["item"]["slug"].endswith("-preview"), auto["item"]["slug"]

# ---- the template ----
template = open(os.path.join(here, "..", "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")
assert re.search(r"\n  PreviewEnabled:\n    Type: String\n    Default: 'true'\n    AllowedValues: \['false', 'true'\]\n", template), "on by default in template"
assert "UsePreview: !And [!Condition UseCustomDomain, !Equals [!Ref PreviewEnabled, 'true']]" in template, "needs a RootDomain"
assert "PREVIEW_ENABLED: !If [UsePreview, 'true', 'false']" in template
assert re.search(r"Aliases: !If\n          - UseCustomDomain\n          - \[!Sub '\*\.\$\{RootDomain\}'\]\n          - !Ref AWS::NoValue", template)
policy = template[template.index("\n  SitesBucketPolicy:"):template.index("\n  StudentKeys:")]
grants = re.findall(r"Resource: !Sub '\$\{SitesBucket\.Arn\}/previews/\*'\n\s+Condition:\n\s+StringEquals:\n\s+AWS:SourceArn: !Sub '([^']+)'", policy)
assert grants == ["arn:${AWS::Partition}:cloudfront::${AWS::AccountId}:distribution/${Distribution}"], "only the main distribution reads previews"
assert policy.count("/previews/*") == 1 and re.search(r"- !If\n            - UsePreview\n            - Sid: CloudFrontReadsPreviews", policy)
assert template.count("- !Sub '${SitesBucket.Arn}/previews/*'") == 2, "the portal and the sweeper may write and move previews"
cognito = re.search(r"Action: \[(cognito-idp:[^\]]+)\]", template).group(1)
assert "cognito-idp:UpdateUserPoolClient" in cognito, "sign-in on the preview adds its address to the app's client (auth.ensure_preview_addresses)"
print("test_preview.py: preview side off by default, private, separate from the live site, marked noindex, offline with the site")
