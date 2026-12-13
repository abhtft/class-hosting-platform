"""Build levels, the teacher's side (lambda/build_levels.py, routes in lambda/portal.py; guide docs/BUILD_LEVELS.md).

The class has a lowest and a highest level, a project may have its own, and the kit's report of the last deploy is kept for the teacher."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E1",
                  DISTRIBUTION_DOMAIN="d.cloudfront.net", ROOT_DOMAIN="example.com", KEYS_PARAM="/k", ORIGIN_SECRET="s3cr3t")
os.environ.pop("LEADS_TABLE", None)
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import portal  # noqa: E402
from fakes import FakeCloudFront, FakeS3, FakeSSM  # noqa: E402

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
    with contextlib.redirect_stdout(io.StringIO()):
        result = app.handler(event, None)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]
_, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Levels One", "slug": "levels1"}, admin)
pid, token = made["item"]["id"], made["token"]
student = call("POST", "/api/student/login", {"token": token})[1]["session"]
me = lambda: call("GET", "/api/student/me", session=student)[1]["token"]["build_levels"]  # noqa: E731
proj = lambda body: call("POST", f"/api/admin/tokens/{pid}/build-levels", body, admin)  # noqa: E731

# ---- nothing set: no limits ----
b = me()
assert (b["floor"], b["ceiling"], b["report"]) == ("low", "critical", None) and b["levels"] == ["low", "medium", "high", "critical"], b
assert call("GET", "/api/admin/build-levels", session=admin)[1]["class"] == {"floor": "low", "ceiling": "critical"}
print("  ok  with nothing set a student may choose any level")

# ---- class limits ----
status, body = call("POST", "/api/admin/build-levels", {"floor": "medium", "ceiling": "high"}, admin)
assert status == 200 and body["class"] == {"floor": "medium", "ceiling": "high"}
b = me()
assert (b["floor"], b["ceiling"]) == ("medium", "high") and b["class"] == {"floor": "medium", "ceiling": "high"}
for bad in ({"floor": "extreme"}, {"floor": "critical", "ceiling": "low"}, {"ceiling": 3}):
    assert call("POST", "/api/admin/build-levels", bad, admin)[0] == 400, bad
assert call("POST", "/api/admin/build-levels", {"floor": "low"}, student)[0] == 401, "only the teacher sets class limits"
assert call("GET", "/api/admin/build-levels")[0] == 401
assert (me()["floor"], me()["ceiling"]) == ("medium", "high"), "a refused change leaves the limits as they were"
print("  ok  the teacher sets the class's lowest and highest level; bad values and students are refused")

# ---- project limits win over the class ----
status, body = proj({"ceiling": "critical"})
b = body["token"]["build_levels"]
assert status == 200 and (b["floor"], b["ceiling"]) == ("medium", "critical") and b["own"] == {"floor": "", "ceiling": "critical"}
assert proj({"floor": "high"})[1]["token"]["build_levels"]["floor"] == "high"
assert proj({"ceiling": "low"})[0] == 400, "own ceiling below own floor"
assert proj({"floor": "bogus"})[0] == 400 and proj({})[0] == 400
assert call("POST", f"/api/admin/tokens/{pid}/build-levels", {"floor": "low"}, student)[0] == 401
b = proj({"floor": "", "ceiling": ""})[1]["token"]["build_levels"]
assert (b["floor"], b["ceiling"]) == ("medium", "high") and b["own"] == {"floor": "", "ceiling": ""}, "empty values inherit the class again"
print("  ok  a project's own limits win, can be cleared, and are checked against each other")

# ---- a project value against the other class value never leaves floor above ceiling ----
assert proj({"floor": "critical"})[0] == 400, "an own floor above the class's ceiling is refused (raise the ceiling too)"
assert proj({"floor": "high"})[0] == 200  # fine against the class's high ceiling
call("POST", "/api/admin/build-levels", {"floor": "low", "ceiling": "medium"}, admin)  # the class later lowers its ceiling below that floor
assert (me()["floor"], me()["ceiling"]) == ("high", "high"), "the project's floor wins and the range stays valid"
proj({"floor": ""})
call("POST", "/api/admin/build-levels", {"floor": "low", "ceiling": "critical"}, admin)
print("  ok  one own value next to a class value stays a valid range")

# ---- the kit's record ----
assert call("POST", "/api/student/build-level", {"level": "high", "editor": "cursor", "minutes": 95, "questions": 12, "verified": True,
                                               "gates": {"errors": 0, "warnings": 2}, "finished": True}, student)[1] == {"recorded": True}
r = me()["report"]
assert r["level"] == "high" and r["editor"] == "cursor" and r["minutes"] == 95 and r["questions"] == 12 and r["verified"] and r["gate_warnings"] == 2 and r["finished"]
assert call("POST", "/api/student/build-level", {"level": "ultra"}, student)[1] == {"recorded": False}
assert call("POST", "/api/student/build-level", {"level": "low", "editor": "<script>", "minutes": -5, "questions": "x", "gates": 3}, student)[1] == {"recorded": True}
r = me()["report"]
assert r["level"] == "low" and r["editor"] == "" and r["minutes"] == 0 and r["questions"] == 0 and r["gate_errors"] == 0
assert call("POST", "/api/student/build-level", {"level": "low"})[0] == 401
status, listing = call("GET", "/api/admin/tokens", session=admin)
mine = [t for t in listing["tokens"] if t["id"] == pid][0]
assert mine["build_levels"]["report"]["level"] == "low", "the teacher's list shows the last report"
print("  ok  the kit's report is kept, cleaned, and shown to the teacher; a bad level is ignored")
print("build levels (teacher side): all passed")
