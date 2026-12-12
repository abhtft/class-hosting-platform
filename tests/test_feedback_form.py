"""Structured feedback (the "Send feedback" form): type, area, summary, details, screen details and a screenshot.

Also proves the old one-box shape still works and that old stored items still read. DynamoDB and S3 are in-memory fakes.
"""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k")
here = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(here, "..", "lambda"))
sys.path.insert(0, here)

import backends  # noqa: E402
import portal  # noqa: E402
import feedback  # noqa: E402
from fakes import FakeS3, store  # noqa: E402

T0 = 1_800_000_000
s3 = FakeS3()
backends._clients.update({"s3": s3})
portal._store = portal.MemoryStore()
salt = b"saltsaltsaltsalt"
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"0" * 32),
})


def call(method, path, body=None, session=None, now=T0, ip="1.1.1.1"):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body) if body is not None else "{}"}
    res = portal.handle(event, lambda slug: f"https://{slug}.example.com/", now=now)
    return res["statusCode"], json.loads(res["body"])


def ok(text):
    print(f"  ok  {text}")


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]
st, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Mia", "slug": "mia"}, session=admin)
assert st == 201, made
mia_id = made["item"]["id"]
mia = call("POST", "/api/student/login", {"token": made["token"]})[1]["session"]

FORM = {"page": "student", "type": "bug", "area": "Publish", "summary": "Publish button wraps on narrow screens",
        "details": "1. Open on a phone\n2. Look at the header", "context": {"project": "mia", "screen": "student#deploy", "viewport": "390x844"}}

# ---- 1. validation of the new fields ----
for bad, why in (({**FORM, "type": "rant"}, "type"), ({**FORM, "summary": ""}, "summary"), ({**FORM, "summary": "   "}, "summary"),
                 ({**FORM, "summary": "x" * 141}, "too long"), ({**FORM, "details": "x" * 2001}, "too long"), ({**FORM, "area": "x" * 41}, "too long"),
                 ({**FORM, "context": "everything"}, "context"), ({**FORM, "context": {"viewport": "big"}}, "viewport"),
                 ({**FORM, "image": "sites/mia/index.html"}, "image"), ({**FORM, "image": "feedback/202701/../../x.png"}, "image"),
                 ({**FORM, "summary": 5}, "summary")):
    st, data = call("POST", "/api/student/feedback", bad, session=mia)
    assert st == 400 and why in (data.get("message") or data.get("error")).lower(), (bad, st, data)
ok("type must be bug, idea, ux or other; summary required and short; details, area, screen details and image key are all checked")

# ---- 2. a structured message is stored with every field, and `message` holds the summary for older readers ----
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    st, sent = call("POST", "/api/student/feedback", {**FORM, "context": {**FORM["context"], "extra": "dropped"}}, session=mia, now=T0 + 1)
assert st == 200, sent
assert "Publish button wraps" not in buf.getvalue() and "Open on a phone" not in buf.getvalue(), "no feedback text in logs"
assert '"type": "bug"' in buf.getvalue()
entry = portal.db().get(f"tok#{mia_id}")["feedback"][-1]
assert entry["type"] == "bug" and entry["area"] == "Publish" and entry["summary"] == entry["message"] == FORM["summary"]
assert entry["details"] == FORM["details"], "newlines in details are kept"
assert entry["context"] == FORM["context"], "only project, screen and viewport are kept"
assert "image" not in entry
ok("a structured message keeps type, area, summary, details (with line breaks) and screen details; logs carry no text")

# without screen details (the checkbox off): nothing about the screen is stored
st, _ = call("POST", "/api/student/feedback", {"page": "student", "type": "idea", "summary": "Dark mode", "context": None}, session=mia, now=T0 + 2)
assert st == 200
entry = portal.db().get(f"tok#{mia_id}")["feedback"][-1]
assert "context" not in entry and "area" not in entry and "details" not in entry
ok("with 'Include current screen details' off, no project, screen or window size is stored")

# ---- 3. the old one-box shape still works (a page cached before the change) ----
st, _ = call("POST", "/api/student/feedback", {"page": "student", "message": "old style"}, session=mia, now=T0 + 3)
assert st == 200 and portal.db().get(f"tok#{mia_id}")["feedback"][-1] == {"id": _["id"], "page": "student", "message": "old style", "created_at": T0 + 3, "done": False}
ok("the old {page, message} request is still accepted and stored exactly as before")

# ---- 4. screenshot upload forms ----
st, form = call("POST", "/api/student/feedback/upload", {"content_type": "image/png", "size": 200_000}, session=mia, now=T0 + 4)
assert st == 200, form
assert feedback.IMAGE_KEY_RE.match(form["key"]) and form["key"].startswith("feedback/202701/") and form["key"].endswith(".png")
post = s3.posts[-1]
assert post["Key"] == form["key"] and post["Fields"] == {"Content-Type": "image/png"} and post["ExpiresIn"] == 300
assert {"Content-Type": "image/png"} in post["Conditions"] and ["content-length-range", 1, 5 * 1024 * 1024] in post["Conditions"]
for bad, why in (({"content_type": "image/gif", "size": 10}, "png"), ({"content_type": "image/png", "size": 5 * 1024 * 1024 + 1}, "5 mb"),
                 ({"content_type": "image/png", "size": 0}, "size"), ({"content_type": "image/png", "size": True}, "size"), ({"content_type": "image/webp"}, "size")):
    st, data = call("POST", "/api/student/feedback/upload", bad, session=mia)
    assert st == 400 and why in (data.get("message") or data.get("error")).lower(), (bad, data)
assert call("POST", "/api/student/feedback/upload", {"content_type": "image/png", "size": 10})[0] == 401
assert call("POST", "/api/feedback/upload", {"content_type": "image/png", "size": 10})[0] == 401, "a visitor cannot upload"
st, tform = call("POST", "/api/feedback/upload", {"content_type": "image/webp", "size": 10}, session=admin)
assert st == 200 and tform["key"].endswith(".webp")
ok("upload forms: PNG, JPEG or WebP only, up to 5 MB, S3 checks type and size; students and the teacher yes, visitors no")

# the form is refused until the file is really in S3
st, data = call("POST", "/api/student/feedback", {**FORM, "image": form["key"]}, session=mia, now=T0 + 5)
assert st == 400 and "did not upload" in (data.get("message") or data.get("error")), data
store[form["key"]] = {"Body": b"\x89PNG" + b"0" * 100}
st, with_image = call("POST", "/api/student/feedback", {**FORM, "image": form["key"]}, session=mia, now=T0 + 6)
assert st == 200 and portal.db().get(f"tok#{mia_id}")["feedback"][-1]["image"] == form["key"]
assert call("POST", "/api/feedback", {"page": "help", "summary": "x", "image": form["key"]}, ip="9.9.9.9")[0] == 401, "visitors send text only"
ok("a screenshot is attached only after it reached S3, and only by a signed-in sender")

# upload rate limit
for i in range(20 - 1):
    assert call("POST", "/api/student/feedback/upload", {"content_type": "image/jpeg", "size": 10}, session=mia, now=T0 + 10 + i)[0] == 200
assert call("POST", "/api/student/feedback/upload", {"content_type": "image/jpeg", "size": 10}, session=mia, now=T0 + 40)[0] == 429
ok("at most 20 screenshot uploads an hour per sender")

# ---- 5. portal feedback (teacher) with the new fields ----
store[tform["key"]] = {"Body": b"RIFF" + b"0" * 10}
st, tsent = call("POST", "/api/feedback", {"page": "teacher", "type": "ux", "area": "Students", "summary": "Drawer too narrow", "image": tform["key"],
                                           "context": {"project": "default", "screen": "teacher#students", "viewport": "1920x945"}}, session=admin, now=T0 + 50)
assert st == 200, tsent

# ---- 6. the teacher's inbox: structured fields, old items still read, image links ----
st, inbox = call("GET", "/api/admin/feedback", session=admin, now=T0 + 60)
assert st == 200
by_id = {x["id"]: x for x in inbox["portal"]}
mine = by_id[with_image["id"]]
assert mine["type"] == "bug" and mine["area"] == "Publish" and mine["summary"] == FORM["summary"] and mine["message"] == FORM["summary"]
assert mine["details"] == FORM["details"] and mine["context"]["viewport"] == "390x844"
assert mine["has_image"] and mine["image_url"].endswith(form["key"])
old = by_id[_["id"]]
assert old["type"] == "other" and old["summary"] == "old style" and old["area"] == "" and old["context"] is None and not old["has_image"] and "image_url" not in old
assert by_id[sent["id"]]["has_image"] is False
assert by_id[tsent["id"]]["kind"] == "portal" and by_id[tsent["id"]]["type"] == "ux" and by_id[tsent["id"]]["image_url"].endswith(tform["key"])
assert inbox["open"] == 5
ok("teacher inbox shows type, area, summary, details, screen details and an image link; old message-only items read as 'other'")

# ---- 7. the student's own inbox ----
st, own = call("GET", "/api/student/feedback", session=mia, now=T0 + 70)
assert st == 200 and own["open"] == 4 and [x["id"] for x in own["items"]][0] == with_image["id"], own
assert all("image_url" not in x for x in own["items"]) and own["items"][0]["has_image"]
assert call("GET", "/api/student/feedback")[0] == 401
st, made2 = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Noor", "slug": "noor"}, session=admin)
noor = call("POST", "/api/student/login", {"token": made2["token"]})[1]["session"]
assert call("GET", "/api/student/feedback", session=noor)[1] == {"items": [], "open": 0}, "a student sees only their own"
call("POST", f"/api/admin/feedback/{with_image['id']}/done", {}, session=admin, now=T0 + 80)
assert call("GET", "/api/student/feedback", session=mia, now=T0 + 81)[1]["open"] == 3
ok("a student's Inbox lists only their own feedback, newest first, with done ones counted out")

# ---- 8. trimming old feedback deletes its screenshot ----
for i in range(feedback.MAX_TOKEN_ITEMS):
    call("POST", "/api/student/feedback", {"page": "student", "summary": f"n{i}"}, session=mia, now=T0 + 100 + i)
assert form["key"] not in store, "the trimmed item's screenshot is deleted"
ok("when old feedback is trimmed (newest 50 per project), its screenshot is deleted too")

print("test_feedback_form.py: all passed")
