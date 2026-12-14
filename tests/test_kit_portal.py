"""Kit versioning V3, the teacher's side (lambda/portal.py): the kit reports which kit version a deploy was made with, and the teacher's list shows it."""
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
_, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Kit One", "slug": "kitone"}, admin)
pid, token = made["item"]["id"], made["token"]
student = call("POST", "/api/student/login", {"token": token})[1]["session"]


def listed():
    status, listing = call("GET", "/api/admin/tokens", session=admin)
    assert status == 200, listing
    return [t for t in listing["tokens"] if t["id"] == pid][0]


assert listed()["kit"] is None, "a project whose kit never reported shows no kit"
print("  ok  no report yet: the teacher's list shows no kit")

status, body = call("POST", "/api/student/kit", {"version": "2.21.0", "released": True}, student)
assert status == 200 and body["recorded"] is True, body
kit = listed()["kit"]
assert kit["version"] == "2.21.0" and kit["released"] is True and isinstance(kit["at"], int)
assert call("POST", "/api/student/kit", {"version": "2.22.0-dev", "released": True}, student)[1]["recorded"] is True
assert listed()["kit"]["released"] is False, "the portal decides from the version itself: a -dev version is never a release, whatever the kit says"
print("  ok  the last deploy's kit version is kept; released is worked out from the version")

for bad in [{"version": "<script>"}, {"version": "2.21"}, {"version": 2}, {"version": "1.2.3-" + "x" * 80}, {}]:
    assert call("POST", "/api/student/kit", bad, student)[1] == {"recorded": False}, bad
assert listed()["kit"]["version"] == "2.22.0-dev", "a bad report changes nothing"
assert call("POST", "/api/student/kit", {"version": "2.21.0"})[0] == 401, "only a signed-in student can report"
print("  ok  a bad report is ignored, never an error; without a session it is refused")
print("kit portal (teacher side): all passed")
