"""Unit tests for lambda/feedback.py and portal feedback routes."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k",
                  BACKEND_ENABLED="true", STORAGE_ENABLED="true")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))

import portal  # noqa: E402
import storage  # noqa: E402
import feedback  # noqa: E402

T0 = 1_800_000_000
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731

salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
storage._data[:] = [storage.MemoryData()]
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)),
    "secret": portal.b64(b"0" * 32),
})


def call(method, path, body=None, session=None, now=T0, ip="1.1.1.1"):
    event = {
        "rawPath": path,
        "requestContext": {"http": {"method": method, "sourceIp": ip}},
        "headers": {"authorization": f"Bearer {session}"} if session else {},
        "body": json.dumps(body) if body is not None else "{}",
    }
    res = portal.handle(event, site_url, now=now)
    return res["statusCode"], json.loads(res["body"])


def login_teacher():
    s, b = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})
    assert s == 200, b
    return b["session"]


def make_student(admin, slug="alice"):
    s, b = call("POST", "/api/admin/tokens", {"days": 30, "student_name": slug.title(), "slug": slug}, session=admin)
    assert s == 201, b
    tok = b["token"]
    s, lb = call("POST", "/api/student/login", {"token": tok})
    assert s == 200, lb
    return b["item"]["id"], lb["session"]


admin = login_teacher()
alice_id, alice_sess = make_student(admin, "alice")
bob_id, bob_sess = make_student(admin, "bob")

# ---- 1. Validation ----
for bad_body in [
    {},
    {"page": "student", "message": ""},
    {"page": "student", "message": "   \n  "},
    {"page": "student", "message": 123},
    {"page": "student", "message": "x" * 1001},
    {"page": "unknown", "message": "hello"},
]:
    st, data = call("POST", "/api/student/feedback", bad_body, session=alice_sess)
    assert st == 400 and "error" in data and "message" in data, (bad_body, st, data)
    st2, data2 = call("POST", "/api/feedback", bad_body)
    assert st2 == 400 and "error" in data2 and "message" in data2, (bad_body, st2, data2)

# Unauthenticated student route rejected
assert call("POST", "/api/student/feedback", {"page": "student", "message": "hi"})[0] == 401
# Unauthenticated teacher admin routes rejected
assert call("GET", "/api/admin/feedback")[0] == 401
assert call("GET", "/api/admin/feedback", session=alice_sess)[0] == 401
assert call("POST", f"/api/admin/feedback/{'a'*16}/done", {}, session=alice_sess)[0] == 401

# ---- 2. Logging must never contain message text ----
canary = "SUPER_SECRET_CANARY_FEEDBACK_TEXT"
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    st, res = call("POST", "/api/student/feedback", {"page": "student", "message": canary}, session=alice_sess, now=T0 + 10)
assert st == 200 and res["ok"] is True
logs = buf.getvalue()
assert canary not in logs, "message text must never appear in logs"
assert res["id"] in logs and str(len(canary)) in logs and "student" in logs

# Student cannot read any feedback back via student endpoints
st, me = call("GET", "/api/student/me", session=alice_sess)
assert st == 200 and "feedback" not in me["token"]

# ---- 3. Cap of 50 items per token item ----
for i in range(55):
    st, _ = call("POST", "/api/student/feedback", {"page": "student", "message": f"msg-{i}"}, session=bob_sess, now=T0 + 100 + i)
    assert st == 200
bob_item = portal.db().get(f"tok#{bob_id}")
assert len(bob_item["feedback"]) == 50
assert bob_item["feedback"][0]["message"] == "msg-5"
assert bob_item["feedback"][-1]["message"] == "msg-54"

# ---- 4. Portal feedback (/api/feedback) & rate limit ----
buf2 = io.StringIO()
with contextlib.redirect_stdout(buf2):
    st, help_fb = call("POST", "/api/feedback", {"page": "help", "message": "Help page feedback canary2"}, now=T0 + 200, ip="2.2.2.2")
assert st == 200
assert "canary2" not in buf2.getvalue()

st, teacher_fb = call("POST", "/api/feedback", {"page": "teacher", "message": "Teacher note"}, session=admin, now=T0 + 201, ip="2.2.2.2")
assert st == 200

for i in range(19):  # 1 already sent from 2.2.2.2 as visitor
    assert call("POST", "/api/feedback", {"page": "help", "message": f"v{i}"}, now=T0 + 210 + i, ip="2.2.2.2")[0] == 200
assert call("POST", "/api/feedback", {"page": "help", "message": "too many"}, now=T0 + 250, ip="2.2.2.2")[0] == 429

# ---- 5. Teacher list + mark done ----
st, inbox = call("GET", "/api/admin/feedback", session=admin, now=T0 + 300)
assert st == 200
assert inbox["open"] == len(inbox["portal"])
assert any(x["kind"] == "student" and x["slug"] == "alice" and x["message"] == canary for x in inbox["portal"])
assert any(x["kind"] == "portal" and x["sender"] == "teacher" and x["message"] == "Teacher note" for x in inbox["portal"])

st, done_res = call("POST", f"/api/admin/feedback/{res['id']}/done", {}, session=admin, now=T0 + 305)
assert st == 200 and done_res["ok"] is True
st, done_portal = call("POST", f"/api/admin/feedback/{teacher_fb['id']}/done", {}, session=admin, now=T0 + 306)
assert st == 200 and done_portal["ok"] is True

assert call("POST", f"/api/admin/feedback/{'0'*16}/done", {}, session=admin)[0] == 404
assert call("POST", "/api/admin/feedback/bad-id/done", {}, session=admin)[0] == 400

st, inbox2 = call("GET", "/api/admin/feedback", session=admin, now=T0 + 310)
assert inbox2["open"] == inbox["open"] - 2
alice_entry = next(x for x in inbox2["portal"] if x["id"] == res["id"])
assert alice_entry["done"] is True and alice_entry["done_at"] == T0 + 305

# ---- 5b. Teacher reply on a student's feedback (Inbox spec S3 B) ----
assert call("POST", f"/api/admin/feedback/{res['id']}/reply", {"text": "hi"}, session=alice_sess)[0] == 401
reply_canary = "REPLY_CANARY_TEXT Fixed in the next update"
buf3 = io.StringIO()
with contextlib.redirect_stdout(buf3):
    st, rep = call("POST", f"/api/admin/feedback/{res['id']}/reply", {"text": f"  {reply_canary}\x07 "}, session=admin, now=T0 + 320)
assert st == 200 and rep["ok"] is True, rep
assert "REPLY_CANARY" not in buf3.getvalue(), "reply text must never appear in logs"
st, mine = call("GET", "/api/student/feedback", session=alice_sess, now=T0 + 321)
item = next(x for x in mine["items"] if x["id"] == res["id"])
assert item["reply"]["text"] == reply_canary and item["reply"]["at"] == T0 + 320, item
assert item["done"] is True
st, bobs = call("GET", "/api/student/feedback", session=bob_sess, now=T0 + 321)
assert all("reply" not in x for x in bobs["items"]), "a reply shows only to the student it answers"
st, inbox3 = call("GET", "/api/admin/feedback", session=admin, now=T0 + 322)
assert next(x for x in inbox3["portal"] if x["id"] == res["id"])["reply"]["text"] == reply_canary
# replying to an open item marks it done (answered items leave the Inbox, S7 A); a second reply replaces the first
bob_open = next(x for x in bobs["items"] if not x["done"])
st, _ = call("POST", f"/api/admin/feedback/{bob_open['id']}/reply", {"text": "Thanks!"}, session=admin, now=T0 + 323)
assert st == 200
st, _ = call("POST", f"/api/admin/feedback/{bob_open['id']}/reply", {"text": "Thanks, fixed now."}, session=admin, now=T0 + 324)
st, bobs2 = call("GET", "/api/student/feedback", session=bob_sess, now=T0 + 325)
answered = next(x for x in bobs2["items"] if x["id"] == bob_open["id"])
assert answered["done"] is True and answered["reply"] == {"text": "Thanks, fixed now.", "at": T0 + 324}
assert bobs2["open"] == bobs["open"] - 1
# portal or visitor feedback has no student to read a reply: 400, and nothing is stored
st, err = call("POST", f"/api/admin/feedback/{help_fb['id']}/reply", {"text": "hello"}, session=admin)
assert st == 400 and "Mark it done" in err["message"], err
for bad in [{}, {"text": ""}, {"text": "   "}, {"text": 5}, {"text": "x" * 501}]:
    assert call("POST", f"/api/admin/feedback/{res['id']}/reply", bad, session=admin)[0] == 400, bad
assert call("POST", f"/api/admin/feedback/{'0'*16}/reply", {"text": "hi"}, session=admin)[0] == 404
assert call("POST", "/api/admin/feedback/bad-id/reply", {"text": "hi"}, session=admin)[0] == 400

# ---- 6. App feedback from class_storage (D5) ----
alice_tok = portal.db().get(f"tok#{alice_id}")
storage.set_storage(alice_tok, {"enabled": True}, T0)
alice_tok = portal.db().get(f"tok#{alice_id}")
# Write an app feedback item, a class_quality thumbs record, and a private note in another collection
storage.put_value(alice_tok, "feedback", "0001", {"message": "Love the dark mode!", "created_at": T0 + 400, "visitor": "usr_1"}, T0 + 400)
storage.put_value(alice_tok, "feedback", "0002", {"item": "ans-1", "rating": "up", "comment": "nice", "at": T0 + 401}, T0 + 401)
storage.put_value(alice_tok, "notes", "n1", {"text": "PRIVATE STUDENT NOTE"}, T0 + 402)

st, inbox3 = call("GET", "/api/admin/feedback", session=admin, now=T0 + 410)
assert st == 200
assert len(inbox3["apps"]) == 1
app_fb = inbox3["apps"][0]
assert app_fb["slug"] == "alice" and app_fb["count"] == 1
assert len(app_fb["messages"]) == 1 and app_fb["messages"][0]["message"] == "Love the dark mode!"
assert "PRIVATE STUDENT NOTE" not in json.dumps(inbox3), "other student storage collections must never be exposed"

# Revoked student token cannot post feedback
call("POST", f"/api/admin/tokens/{alice_id}/revoke", {}, session=admin)
assert call("POST", "/api/student/feedback", {"page": "student", "message": "after revoke"}, session=alice_sess)[0] == 401

print("test_feedback.py: all passed")
