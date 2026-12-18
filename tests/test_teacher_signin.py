"""The teacher sign-in fix (F-teacher-signin): the shared trusted address helper, the teacher routes that answer only through CloudFront,
the per-account slowdown with its alert e-mail, and the encrypted teacher login. In-memory store, fake clock, fake AWS clients."""
import json
import os
import sys
import types

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", TEACHER_PARAM="/student-deploy/teacher")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import portal  # noqa: E402
import trusted_ip  # noqa: E402

T0 = 1_800_000_000
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
LOGIN = {"username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)}


def fresh(**extra):
    portal._store = portal.MemoryStore()
    portal._teacher.update(loaded_at=10**12, value={**LOGIN, **extra})


def call(path, body=None, now=T0, ip="1.1.1.1", headers=None, method="POST"):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}}, "headers": headers or {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


def login(password="correct horse", **kw):
    return call("/api/teacher/login", {"username": "teacher", "password": password}, **kw)


# ---------- one trusted address helper ----------
os.environ.update(ORIGIN_SECRET="new-random-secret", ORIGIN_SECRET_PREVIOUS="old-stack-id")
via = lambda ip, secret: {"headers": {"X-Viewer-IP": ip, "X-Origin-Secret": secret}, "requestContext": {"http": {"sourceIp": "10.0.0.1"}}}  # noqa: E731
assert trusted_ip.client_ip(via("7.7.7.7", "new-random-secret")) == "7.7.7.7", "the current secret: the viewer address is trusted (headers in any case)"
assert trusted_ip.client_ip(via("7.7.7.7", "old-stack-id")) == "7.7.7.7", "the previous secret still works during the switch, so no request is refused"
assert trusted_ip.client_ip(via("7.7.7.7", "guess")) == "10.0.0.1", "a forged x-viewer-ip without the secret is ignored"
assert trusted_ip.client_ip(via("7.7.7.7", "")) == "10.0.0.1"
assert trusted_ip.client_ip({"headers": {}, "requestContext": {"http": {}}}) == "unknown"
os.environ["ORIGIN_SECRET_PREVIOUS"] = ""
assert not trusted_ip.origin_ok({"x-origin-secret": ""}), "an empty secret never matches an empty header"
assert not trusted_ip.origin_ok({"x-origin-secret": "old-stack-id"}), "once the previous one is gone, it is refused"
os.environ["ORIGIN_SECRET"] = ""
assert not trusted_ip.origin_ok({"x-origin-secret": ""}) and not trusted_ip.origin_ok({}), "no secret configured: nothing is trusted"
assert trusted_ip.ip_hash("1.2.3.4") == trusted_ip.ip_hash("1.2.3.4") and len(trusted_ip.ip_hash("1.2.3.4")) == 12 and "1.2.3.4" not in trusted_ip.ip_hash("1.2.3.4")
import gateway  # noqa: E402
import connector  # noqa: E402
assert gateway.trusted_ip is trusted_ip and connector.trusted_ip is trusted_ip and portal.client_ip is not None, "one helper for all three"
print("  ok  one trusted address helper: current and previous secret accepted, forged or empty refused, addresses logged as a short hash")

# ---------- the teacher routes answer only through CloudFront ----------
fresh()
os.environ.update(ORIGIN_SECRET="new-random-secret", ORIGIN_SECRET_PREVIOUS="old-stack-id", TEACHER_NEEDS_ORIGIN="true")
status, body = login()
assert status == 403 and "portal's own address" in body["error"], (status, body)
assert login(headers={"x-origin-secret": "wrong"})[0] == 403
assert login(headers={"x-origin-secret": "new-random-secret"})[0] == 200
assert login(headers={"x-origin-secret": "old-stack-id"})[0] == 200, "the previous secret works while CloudFront switches"
assert call("/api/teacher/tokens", method="GET")[0] == 403, "every teacher route, not only the login"
assert call("/api/student/login", {"token": "nope"})[0] == 401, "student routes are not affected"
os.environ["TEACHER_NEEDS_ORIGIN"] = ""
assert login()[0] == 200, "the switch is a template constant: off only for these unit tests"
os.environ.update(ORIGIN_SECRET="", ORIGIN_SECRET_PREVIOUS="")
print("  ok  teacher routes refuse a call that skips CloudFront (403), accept the current and previous secret; student routes unchanged")

# ---------- the per-account slowdown ----------
fresh()
assert [portal.account_wait(n) for n in (0, 4, 5, 6, 7, 30)] == [0, 0, 60, 120, 240, 15 * 60], "free tries, then doubling, then the cap"
# wrong passwords from many networks: the per-network lock never triggers, the account slows down
for i in range(4):
    assert login("bad", ip=f"2.0.0.{i}")[0] == 401
assert login(ip="3.3.3.3")[0] == 200, "four wrong ones in a row: no wait, and a right password clears the count"
assert portal.db().get(portal.ACCOUNT_FAIL_KEY) is None
for i in range(5):
    assert login("bad", ip=f"2.0.1.{i}")[0] == 401
status, body = login(ip="3.3.3.3")
assert status == 429 and "Too many wrong passwords for this login" in body["error"] and "1 minute" in body["error"], body
assert login(ip="3.3.3.3", now=T0 + 59)[0] == 429, "even the right password waits: otherwise the wait protects nothing"
assert login("bad", ip="2.0.2.1", now=T0 + 61)[0] == 401, "after the wait one more try is allowed"
status, body = login(ip="3.3.3.3", now=T0 + 62)
assert status == 429 and "2 minutes" in body["error"], "the sixth wrong password doubles the wait"
assert login(ip="3.3.3.3", now=T0 + 61 + 121)[0] == 200, "after it, the right password works and clears everything"
assert portal.db().get(portal.ACCOUNT_FAIL_KEY) is None
# the per-network lock is still there, with its own words
fresh()
for _ in range(5):
    login("bad", ip="9.9.9.9", now=T0 + 10_000)
status, body = login(ip="9.9.9.9", now=T0 + 10_000 + 120)  # past the account wait, inside the 15-minute network lock
assert status == 429 and "from this network" in body["error"], body
# teacher-setup writes reset_at: every earlier count is ignored, the per-network one too
fresh()
for i in range(8):
    login("bad", ip="4.4.4.4" if i < 5 else f"5.5.5.{i}")
assert login(ip="4.4.4.4", now=T0 + 5)[0] == 429
portal._teacher["value"] = {**LOGIN, "reset_at": T0 + 10}
assert login(ip="4.4.4.4", now=T0 + 11)[0] == 200, "a new teacher-setup clears both waits"
print("  ok  per-account slowdown: 4 free, then 1, 2, 4 ... up to 15 minutes, across networks; right password clears it; teacher-setup clears all")

# ---------- one alert e-mail per hour ----------
published = []


class FakeSns:
    fail = False

    def publish(self, **kw):
        if FakeSns.fail:
            raise RuntimeError("SNS is down")
        published.append(kw)


real_boto3 = sys.modules.get("boto3")
sys.modules["boto3"] = types.SimpleNamespace(client=lambda name, **_: FakeSns())
os.environ["ALERTS_TOPIC_ARN"] = "arn:aws:sns:us-east-1:1:alerts"
try:
    fresh()
    now = T0 - T0 % 3600 + 60  # early in an hour, so the whole test stays in it
    for i in range(4):
        login("bad", ip=f"6.0.0.{i}", now=now + i)
    assert published == [], "no e-mail before the wait starts"
    login("bad", ip="6.0.0.9", now=now + 10)
    assert len(published) == 1 and "5 wrong passwords" in published[0]["Message"] and published[0]["TopicArn"].endswith(":alerts")
    assert "6.0.0" not in published[0]["Message"], "no address in the e-mail"
    login("bad", ip="6.0.0.10", now=now + 100)
    assert len(published) == 1, "one e-mail per hour, however many more wrong passwords"
    login("bad", ip="6.0.0.11", now=now + 3600 + 300)
    assert len(published) == 2, "the next hour may send one more"
    FakeSns.fail = True
    assert login("bad", ip="6.0.0.12", now=now + 7200 + 1000)[0] == 401, "a failing e-mail never changes the answer"
finally:
    FakeSns.fail = False
    os.environ.pop("ALERTS_TOPIC_ARN", None)
    if real_boto3 is not None:
        sys.modules["boto3"] = real_boto3
    else:
        sys.modules.pop("boto3", None)
print("  ok  alert e-mail: once when the wait starts, at most one an hour, no address in it, never fails the login")

# ---------- the encrypted teacher login ----------


class NotFound(Exception):
    pass


NotFound.__name__ = "ParameterNotFound"


class FakeSsm:
    def __init__(self, values, broken=None):
        self.values, self.broken, self.asked = values, broken, []

    def get_parameter(self, Name, WithDecryption=False):
        self.asked.append((Name, WithDecryption))
        if Name == self.broken:
            raise PermissionError("AccessDenied")
        if Name not in self.values:
            raise NotFound(Name)
        return {"Parameter": {"Value": self.values[Name]}}


os.environ["TEACHER_SECURE_PARAM"] = "/student-deploy/teacher-secure"
encrypted, plain = json.dumps({**LOGIN, "username": "enc"}), json.dumps({**LOGIN, "username": "plain"})
ssm = FakeSsm({"/student-deploy/teacher-secure": encrypted, "/student-deploy/teacher": plain})
assert portal._read_teacher_record(ssm) == encrypted and ssm.asked == [("/student-deploy/teacher-secure", True)], "the encrypted one first, decrypted"
ssm = FakeSsm({"/student-deploy/teacher": plain})
assert portal._read_teacher_record(ssm) == plain, "not migrated yet: the plain one still works (in-place upgrade)"
try:
    portal._read_teacher_record(FakeSsm({"/student-deploy/teacher": plain}, broken="/student-deploy/teacher-secure"))
    raise AssertionError("an unreadable encrypted login must not fall back to the plain one")
except portal.PortalError as error:
    assert error.status == 503 and "teacher-migrate" in str(error)
os.environ["TEACHER_SECURE_PARAM"] = ""
assert portal._read_teacher_record(FakeSsm({"/student-deploy/teacher": plain})) == plain, "a stack from before this version"
print("  ok  encrypted teacher login: read decrypted first, plain only while not migrated, an unreadable one is a clear 503")

print("test_teacher_signin.py: all passed")
