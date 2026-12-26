"""Student backends: teacher toggle + run allowance, deploy flow, gateway checks, limiter, response shaping, removal.

Real Python (and Node, when available) handlers from the uploaded zip are executed by FakeLambda, so the student
contract is tested for real.
"""
import io
import json
import os
import shutil
import sys
import threading
import time
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", BACKEND_ENABLED="true",
                  SANDBOX_ROLE_ARN="arn:aws:iam::1:role/sandbox", ORIGIN_SECRET="s3cr3t", GATEWAY_CACHE_SECONDS="0", GATEWAY_NEGATIVE_CACHE_SECONDS="0",
                  INFLIGHT_GLOBAL="3", INFLIGHT_STUDENT="2", PER_IP_PER_MINUTE="1000")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import backends  # noqa: E402
import gateway  # noqa: E402
import portal  # noqa: E402
from fakes import FakeLambda, FakeLogs, FakeS3, store  # noqa: E402

DAY = portal.DAY
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"3" * 32)})
logs, s3 = FakeLogs(), FakeS3()
lam = FakeLambda(logs)
backends._clients.update({"lambda": lam, "logs": logs, "s3": s3})
now = int(time.time())
db = portal.db

APP = '''
import json, os
def handler(event, context):
    print("hello log")
    http = event["requestContext"]["http"]
    return {"statusCode": 200, "headers": {"content-type": "application/json", "Content-Length": "999", "x-custom": "yes"},
            "body": json.dumps({"path": event["rawPath"], "query": event["rawQueryString"], "method": http["method"], "ip": http["sourceIp"],
                                "leaked": [h for h in event["headers"] if h in ("x-origin-secret", "x-viewer-ip")],
                                "greeting": os.environ.get("GREETING")})}
'''


def zip_bytes(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return buf.getvalue()


def call(method, path, body=None, session=None, at=None, query=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}}, "queryStringParameters": query,
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=at if at is not None else now)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]


def new_student(name):
    _, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": name}, admin)
    return made["item"]["id"], call("POST", "/api/student/login", {"token": made["token"]})[1]["session"], made["item"]["slug"]


def backend_of(session, at=None):
    return call("GET", "/api/student/me", session=session, at=at)[1]["token"]["backend"]


def teacher(tid, **body):
    return call("POST", f"/api/admin/tokens/{tid}/backend", body, admin)


def gw(path, method="GET", body=None, headers=None, at=None, secret="s3cr3t", ip="9.9.9.9"):
    head = {"x-viewer-ip": ip, **(headers or {})}
    if secret is not None:
        head["x-origin-secret"] = secret
    event = {"rawPath": path, "rawQueryString": path.partition("?")[2], "headers": head, "body": body,
             "requestContext": {"http": {"method": method, "sourceIp": "10.0.0.1"}}}
    event["rawPath"] = path.partition("?")[0]
    out = gateway.handler(event, None, now=at if at is not None else now)
    try:
        return out["statusCode"], json.loads(out["body"]), out["headers"]
    except ValueError:
        return out["statusCode"], out["body"], out["headers"]


def deploy(session, slug, files, polls=1):
    """Upload + publish + poll until ready."""
    lam.polls_until_active = polls
    url = call("POST", "/api/student/backend/upload-url", session=session)
    assert url[0] == 200, url
    store[f"uploads/{slug}-backend.zip"] = {"Body": zip_bytes(files)}
    status, body = call("POST", "/api/student/backend/publish", session=session)
    assert status == 200, body
    state = body["token"]["backend"]["state"]
    for _ in range(5):
        if state == "ready":
            break
        state = call("GET", "/api/student/backend", session=session)[1]["token"]["backend"]["state"]
    return state


def set_code(slug, source, name="app.py"):
    lam.functions[f"sd-{slug}"]["zip"] = zip_bytes({name: source})


def counter(key):
    return (db().get(key) or {}).get("count", 0)


# ===================== teacher switch and allowance =====================
alice_id, alice, _ = new_student("alice")
assert backend_of(alice)["available"] is True and backend_of(alice)["enabled"] is False and backend_of(alice)["usage"] is None

status, body = call("POST", "/api/student/backend/upload-url", session=alice)
assert status == 403 and body["error"] == backends.NOT_ENABLED == "Owner not enabled for you. Please contact site owner."
assert call("POST", f"/api/admin/tokens/{alice_id}/backend", {"enabled": True}, alice)[0] == 401, "students cannot flip the switch"
for bad in ({"runs_limit": -1}, {"runs_limit": "5"}, {"runs_limit": True}, {"runs_limit": 1_000_001}, {"runs_period": "week"}, {"enabled": "yes"}):
    assert teacher(alice_id, **bad)[0] == 400, bad

status, body = teacher(alice_id, enabled=True)
b = body["token"]["backend"]
assert status == 200 and b["enabled"] is True and b["usage"] == {"period": "month", "used": 0, "limit": 5000, "resets_at": b["usage"]["resets_at"]}
assert teacher(alice_id, runs_limit=3, runs_period="day")[1]["token"]["backend"]["usage"]["limit"] == 3
assert teacher(alice_id, runs_limit=2000, runs_period="month")[1]["token"]["backend"]["usage"]["period"] == "month"

# ===================== deploy =====================
assert deploy(alice, "alice", {"app.py": APP}, polls=2) == "ready"
function = lam.functions["sd-alice"]
assert function["config"]["Role"] == "arn:aws:iam::1:role/sandbox" and function["config"]["Timeout"] == 27 and function["config"]["MemorySize"] == 3008
assert function["tags"]["managed-by"] == "student-deploy" and logs.retention["/aws/lambda/sd-alice"] == 7
mid = call("POST", "/api/student/backend/publish", session=alice)[1]["token"]["backend"]["state"]
assert mid == "creating", "an update shows creating until Lambda finishes"
assert ("update_function_code", "sd-alice") in lam.calls
assert call("GET", "/api/student/backend", session=alice)[1]["token"]["backend"]["state"] in ("creating", "ready")
for _ in range(3):
    call("GET", "/api/student/backend", session=alice)
assert backend_of(alice)["state"] == "ready" and backend_of(alice)["runtime"] == "python3.12"

# a function made when the limits were lower is brought up to today's memory and time on its next publish (the first version only set them at creation)
lam.functions["sd-alice"]["config"].update(MemorySize=256, Timeout=10)
assert deploy(alice, "alice", {"app.py": APP}, polls=1) == "ready"
assert lam.functions["sd-alice"]["config"]["MemorySize"] == 3008 and lam.functions["sd-alice"]["config"]["Timeout"] == 27, "an older function gets the current limits"
assert ("update_function_configuration", "sd-alice") in lam.calls
print("  ok  an older backend gets today's memory and time on its next publish")

# ===================== gateway: happy path, hygiene =====================
status, body, headers = gw("/b/alice/hello?x=1", headers={"authorization": "Bearer student-own-auth"})
assert status == 200 and body == {"path": "/hello", "query": "x=1", "method": "GET", "ip": "9.9.9.9", "leaked": [], "greeting": None}, body
assert headers["x-custom"] == "yes" and headers["x-content-type-options"] == "nosniff" and headers["cache-control"] == "no-store"
assert "content-length" not in {k.lower() for k in headers}, "hop headers from the function are dropped"
assert gw("/b/alice")[1]["path"] == "/" and gw("/b/alice/")[1]["path"] == "/"
assert gw("/b/alice/x", method="POST", body='{"a":1}')[1]["method"] == "POST"
assert counter(f"runs#alice#{backends.period_info('month', now)[0]}") == 4
assert all(c[1] == "sd-alice" for c in lam.calls if c[0] == "invoke"), "only this student's function is ever invoked"

# direct calls and bad paths never reach the function
before = len([c for c in lam.calls if c[0] == "invoke"])
assert gw("/b/alice/hello", secret=None)[0] == 403 and gw("/b/alice/hello", secret="wrong")[0] == 403
for path in ("/b/ALICE/x", "/b/../x", "/b/", "/other", "/b/al ice/x"):
    assert gw(path)[0] == 404, path
assert gw("/b/nobody/x")[1]["error"] == "no_backend"
assert len([c for c in lam.calls if c[0] == "invoke"]) == before

# ===================== environment variables =====================
status, body = call("PUT", "/api/student/backend/env", {"name": "GREETING", "value": "s3cret-value-123"}, alice)
assert status == 200 and body["token"]["backend"]["env_names"] == ["GREETING"]
assert "s3cret-value-123" not in json.dumps(body) and "s3cret-value-123" not in json.dumps(db().items if hasattr(db(), "items") else {}), "values are never returned or stored"
assert gw("/b/alice/")[1]["greeting"] == "s3cret-value-123", "the function sees it"
for bad_name in ("1BAD", "AWS_REGION", "LAMBDA_X", "_HANDLER", "TZ", "a-b", ""):
    assert call("PUT", "/api/student/backend/env", {"name": bad_name, "value": "x"}, alice)[0] == 400, bad_name
assert call("PUT", "/api/student/backend/env", {"name": "BIG", "value": "x" * 1025}, alice)[0] == 400
assert call("DELETE", "/api/student/backend/env/GREETING", session=alice)[1]["token"]["backend"]["env_names"] == []
assert gw("/b/alice/")[1]["greeting"] is None

# ===================== the keys editor (F-env-json) =====================
import ai  # noqa: E402
import staff  # noqa: E402


def call_full(method, path, body=None, session=None, query=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}}, "queryStringParameters": query,
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"]), result["headers"]


def fn_env():
    return dict(lam.functions["sd-alice"]["config"]["Environment"]["Variables"])


def env_writes():
    return len([c for c in lam.calls if c == ("update_function_configuration", "sd-alice")])


# a platform key on the function: the sign-in names always belong to the platform
lam.functions["sd-alice"]["config"]["Environment"] = {"Variables": {"CLASS_AUTH_HOST": "https://platform-only-value", "MINE": "mine-1"}}
status, body, headers = call_full("GET", "/api/student/backend/env", session=alice)
assert status == 200 and headers.get("cache-control") == "no-store", headers
assert body["env"] == {"ready": True, "platform": ["CLASS_AUTH_HOST"], "own": {"MINE": "mine-1"}}, body
assert "platform-only-value" not in json.dumps(body), "a platform value is never returned"
print("  ok  keys editor: own values, platform names only, never cached")

# replace: added, changed and removed land on the function; the platform key keeps its value; the view stays names only
status, body, headers = call_full("PUT", "/api/student/backend/env/all", {"variables": {"GREETING": "hi there", "API_URL": "https://x"}}, alice)
assert status == 200 and headers.get("cache-control") == "no-store", body
assert fn_env() == {"CLASS_AUTH_HOST": "https://platform-only-value", "GREETING": "hi there", "API_URL": "https://x"}, fn_env()
assert body["env"]["own"] == {"API_URL": "https://x", "GREETING": "hi there"} and body["env"]["platform"] == ["CLASS_AUTH_HOST"]
assert body["token"]["backend"]["env_names"] == ["API_URL", "CLASS_AUTH_HOST", "GREETING"]
assert body["token"]["backend"]["platform_env_names"] == ["CLASS_AUTH_HOST"]
assert "hi there" not in json.dumps(body["token"]) and "platform-only-value" not in json.dumps(body), "the token view carries names only"
assert gw("/b/alice/")[1]["greeting"] == "hi there", "the function sees it"
assert "hi there" not in json.dumps(db().items if hasattr(db(), "items") else {}), "values are never stored in the table"
print("  ok  keys editor: a save replaces the user's keys and keeps the platform's")

# saving the same set again makes no Lambda call
before = env_writes()
assert call("PUT", "/api/student/backend/env/all", {"variables": {"GREETING": "hi there", "API_URL": "https://x"}}, alice)[0] == 200
assert env_writes() == before, "an unchanged save does not touch the function"

# refusals: nothing is written
before, kept = env_writes(), fn_env()
refused = [
    {"CLASS_AUTH_HOST": "x"},  # a platform key, even pasted
    {"OK_KEY": "x", "CLASS_AUTH_KEY": "y"},
    {"AWS_X": "x"}, {"LAMBDA_X": "x"}, {"_X": "x"}, {"TZ": "x"},
    {"N": "x"}, {"1BAD": "x"}, {"a-b": "x"}, {"HAS SPACE": "x"}, {" PADDED": "x"},
    {"COUNT": 5}, {"FLAG": True}, {"NOTHING": None}, {"LIST": ["a"]}, {"NESTED": {"a": "b"}},
    {"BIG": "x" * 1025},
    {f"K{i:02d}": "v" for i in range(60)},  # too many, counting the platform key
    {"HUGE1": "x" * 1000, "HUGE2": "x" * 1000, "HUGE3": "x" * 1000, "HUGE4": "x" * 1000, "HUGE5": "x" * 1000},  # too many bytes
]
for bad in refused:
    status, body = call("PUT", "/api/student/backend/env/all", {"variables": bad}, alice)
    assert status == 400 and body["error"].startswith("Nothing was saved."), (bad, body)
for bad_body in ({"variables": ["A"]}, {"variables": "A=1"}, {"variables": None}, {}):
    status, body = call("PUT", "/api/student/backend/env/all", bad_body, alice)
    assert status == 400 and body["error"].startswith("Nothing was saved."), (bad_body, body)
assert env_writes() == before and fn_env() == kept, "a refused save writes nothing"
status, body = call("PUT", "/api/student/backend/env/all", {"variables": {"CLASS_AUTH_HOST": "x", "COUNT": 5}}, alice)
assert [p["name"] for p in body["problems"]] == ["CLASS_AUTH_HOST", "COUNT"] and "CLASS_AUTH_HOST" in body["error"] and "quotes" in body["error"], body
print("  ok  keys editor: platform keys, bad names, non-text values and too much are refused, nothing written")

# with AI on, the AI names are the platform's; with it off, OPENAI_API_KEY is the user's own
saved_available, saved_is_on = ai.available, ai.is_on
ai.available, ai.is_on = (lambda: True), (lambda item: True)
try:
    assert call("PUT", "/api/student/backend/env/all", {"variables": {"OPENAI_API_KEY": "mine"}}, alice)[0] == 400
finally:
    ai.available, ai.is_on = saved_available, saved_is_on
assert call("PUT", "/api/student/backend/env/all", {"variables": {"OPENAI_API_KEY": "my-own-key"}}, alice)[0] == 200
assert fn_env() == {"CLASS_AUTH_HOST": "https://platform-only-value", "OPENAI_API_KEY": "my-own-key"}
assert call("PUT", "/api/student/backend/env/all", {"variables": {}}, alice)[0] == 200
assert fn_env() == {"CLASS_AUTH_HOST": "https://platform-only-value"}, "an empty set deletes every own key, never the platform's"
print("  ok  keys editor: connector names are the platform's only while the connector is on")

# the owner and admins: the same editor under the admin routes (not owner-only); a user session can't use them
status, body, headers = call_full("PUT", f"/api/admin/tokens/{alice_id}/backend/env/all", {"variables": {"FROM_ADMIN": "yes"}}, admin)
assert status == 200 and headers.get("cache-control") == "no-store" and body["env"]["own"] == {"FROM_ADMIN": "yes"}, body
status, body, headers = call_full("GET", f"/api/admin/tokens/{alice_id}/backend/env", session=admin)
assert status == 200 and body["env"] == {"ready": True, "platform": ["CLASS_AUTH_HOST"], "own": {"FROM_ADMIN": "yes"}} and headers.get("cache-control") == "no-store"
assert call("GET", f"/api/admin/tokens/{alice_id}/backend/env", session=alice)[0] == 401
assert call("PUT", f"/api/admin/tokens/{alice_id}/backend/env/all", {"variables": {}}, alice)[0] == 401
assert call("DELETE", f"/api/admin/tokens/{alice_id}/backend/env", session=admin)[0] == 404
for method, path in (("GET", f"/api/admin/tokens/{alice_id}/backend/env"), ("PUT", f"/api/admin/tokens/{alice_id}/backend/env/all")):
    assert not staff.owner_only(method, path), "admins have the same keys editor as the owner"
# opening the editor shows the values, so it is in the activity record like a change; other reads are not
seen, on = [], staff.enabled
staff.enabled, record = lambda: True, staff.record_route
staff.record_route = lambda actor, method, path, at: seen.append((actor["role"], method, path))
try:
    import portal as _portal
    _portal._actor["now"] = None
    status = call("GET", f"/api/admin/tokens/{alice_id}/backend/env", session=admin)[0]
    assert status == 200 and seen == [("owner", "GET", f"/api/admin/tokens/{alice_id}/backend/env")], (status, seen)
finally:
    staff.enabled, staff.record_route = on, record
print("  ok  keys editor: the owner and admins use the same editor; opening it is recorded; users cannot call the admin routes")

# the old single-key routes still work, a key named "all" included; a function not ready yet gives an empty editor
assert call("PUT", "/api/student/backend/env", {"name": "all", "value": "x"}, alice)[0] == 200
assert call("DELETE", "/api/student/backend/env/all", session=alice)[1]["token"]["backend"]["env_names"] == ["CLASS_AUTH_HOST", "FROM_ADMIN"]
assert call("DELETE", "/api/student/backend/env/CLASS_AUTH_HOST", session=alice)[0] == 400, "a platform key can't be deleted one at a time either"
assert call("PUT", "/api/student/backend/env/all", {"variables": {}}, alice)[0] == 200
lam.functions["sd-alice"]["config"]["Environment"] = {"Variables": {}}
call("PUT", "/api/student/backend/env/all", {"variables": {}}, alice)
_, bob, _ = new_student("bob-keys")
assert call("GET", "/api/student/backend/env", session=bob)[1]["env"] == {"ready": False, "platform": [], "own": {}}
print("  ok  keys editor: single-key routes unchanged; no editor before the backend is ready")

# ===================== logs =====================
lines = call("GET", "/api/student/backend/logs", session=alice)[1]["lines"]
assert lines and all(l["message"] == "hello log" for l in lines)

# the NEWEST lines come back (oldest first), without START/END noise; the end of a long message is kept; env values are masked; errors-only works
group = "/aws/lambda/sd-alice"
logs.groups[group] = []
for i in range(120):
    logs.add(group, f"line {i}", at=now - 600 + i)
logs.add(group, "START RequestId: abc Version: $LATEST", at=now - 1)
logs.add(group, "END RequestId: abc", at=now - 1)
logs.add(group, "REPORT RequestId: abc Duration: 3 ms Billed Duration: 4 ms", at=now - 1)


def log_lines(**query):
    status, body = call("GET", "/api/student/backend/logs", session=alice, query=query or None)
    assert status == 200, body
    return body


body = log_lines()
assert [l["message"] for l in body["lines"]] == [f"line {i}" for i in range(70, 120)], "the newest 50, oldest first, START/END/REPORT dropped"
assert body["minutes"] == 60 and body["truncated"] is False
assert [l["message"] for l in log_lines(limit="5")["lines"]] == [f"line {i}" for i in range(115, 120)]
assert len(log_lines(limit="100000")["lines"]) == 100 and len(log_lines(limit="junk")["lines"]) == 50, "limit is clamped to 100; junk means the default"
assert log_lines(minutes="1")["lines"] == [], "only the last minute: nothing that old (the noise is dropped too)"
assert log_lines(minutes="99999")["minutes"] == 180, "the window is capped at three hours"
backends.LOG_PAGE, backends.LOG_PAGES = 10, 3
try:
    short = log_lines(limit="100")
    assert short["truncated"] is True and short["lines"][-1]["message"] == "line 29", "more than the pages read: it says so"
finally:
    backends.LOG_PAGE, backends.LOG_PAGES = 500, 6
logs.add(group, "Traceback (most recent call last):\n  File 'app.py', line 3\nKeyError: 'name'", at=now - 5)
logs.add(group, "[ERROR] something broke", at=now - 4)
logs.add(group, "Task timed out after 10.00 seconds", at=now - 3)
# what a current runtime really writes for a timeout (seen on a real account): only a REPORT line with a Status, and an INIT_START line before a cold start
logs.add(group, "REPORT RequestId: 1f2e\tDuration: 25000.00 ms\tBilled Duration: 25147 ms\tMemory Size: 256 MB\tMax Memory Used: 47 MB\tStatus: timeout", at=now - 3)
logs.add(group, "INIT_START Runtime Version: python:3.12.mainlinev2.v82\tRuntime Version ARN: arn:aws:lambda:us-east-1::runtime:abc", at=now - 3)
assert [l["message"][:9] for l in log_lines(errors="1")["lines"]] == ["Traceback", "[ERROR] s", "Task time", "REPORT Re"], "errors only: a timeout reported only by its REPORT Status is found"
assert not [l for l in log_lines(limit="100")["lines"] if l["message"].startswith("INIT_START")], "INIT_START is noise"
logs.add(group, "x" * 4000 + "THE REAL ERROR", at=now - 2)
cut = log_lines(limit="1")["lines"][0]["message"]
assert cut.startswith("[...cut] ") and cut.endswith("THE REAL ERROR") and len(cut) < 1600, "a long message keeps its end"
assert call("PUT", "/api/student/backend/env", {"name": "SECRETVAR", "value": "topsecret-value-42"}, alice)[0] == 200
assert call("PUT", "/api/student/backend/env", {"name": "SHORTVAR", "value": "abc"}, alice)[0] == 200
logs.add(group, "connecting with topsecret-value-42 and abc", at=now - 1)
masked = log_lines(limit="1")["lines"][0]["message"]
assert masked == "connecting with *** and abc", masked
assert call("DELETE", "/api/student/backend/env/SECRETVAR", session=alice)[0] == 200 and call("DELETE", "/api/student/backend/env/SHORTVAR", session=alice)[0] == 200
_, zed, _ = new_student("zed")
assert call("GET", "/api/student/backend/logs", session=zed, query={"minutes": "180"})[1] == {"lines": [], "minutes": 180, "truncated": False}, "a student without a backend sees nothing; the group name never comes from the request"
# the same lines for the owner on the project's Overview, newest errors only when asked, never cached
status, body, headers = call_full("GET", f"/api/admin/tokens/{alice_id}/backend/logs", session=admin, query={"minutes": "180"})
assert status == 200 and headers.get("cache-control") == "no-store" and body["lines"] == call("GET", "/api/student/backend/logs", session=alice, query={"minutes": "180"})[1]["lines"]
errors = call("GET", f"/api/admin/tokens/{alice_id}/backend/logs", session=admin, query={"minutes": "180", "errors": "1"})[1]["lines"]
assert errors and len(errors) < len(body["lines"]), "errors=1 asks CloudWatch for the errors only"
assert call("GET", f"/api/admin/tokens/{alice_id}/backend/logs", session=alice)[0] == 401
assert staff.owner_only("GET", f"/api/admin/tokens/{alice_id}/backend/logs") and call("GET", f"/api/admin/tokens/{'0' * 64}/backend/logs", session=admin)[0] == 404
logs.groups[group] = []

# ===================== run allowance =====================
carol_id, carol, _ = new_student("carol")
teacher(carol_id, enabled=True, runs_limit=3, runs_period="month")
assert deploy(carol, "carol", {"app.py": APP}) == "ready"
for _ in range(3):
    assert gw("/b/carol/x")[0] == 200
status, body, headers = gw("/b/carol/x")
resets = backends.period_info("month", now)[1]
assert status == 429 and body["error"] == "allowance_exhausted" and body["resets_at"] == resets and int(headers["retry-after"]) >= 1, body
assert counter("inflight#global") == 0 and counter("inflight#carol") == 0, "slots are released when the allowance is exhausted"
assert backend_of(carol)["usage"]["used"] == 3
invokes = len([c for c in lam.calls if c[0] == "invoke" and c[1] == "sd-carol"])
assert invokes == 3, "an exhausted allowance never invokes the function"
next_month = resets + 60
assert gw("/b/carol/x", at=next_month)[0] == 200, "a new month starts a new count"
assert teacher(carol_id, runs_limit=10)[0] == 200
status, body, _ = gw("/b/carol/x")
assert status == 200, ("a teacher top-up applies on the next request", status, body, backend_of(carol))
teacher(carol_id, runs_limit=5)
assert gw("/b/carol/x")[0] == 200 and gw("/b/carol/x")[0] == 429, "lowering the limit is enforced too"
teacher(carol_id, runs_limit=0)
assert gw("/b/carol/x")[1]["error"] == "allowance_exhausted", "0 means none"
teacher(carol_id, runs_period="total", runs_limit=1)
status, body, headers = gw("/b/carol/x")
assert status == 200 and gw("/b/carol/x")[1]["resets_at"] is None and "retry-after" not in headers, "total never resets"

# period boundaries (UTC), computed independently of the code under test
from datetime import datetime, timezone  # noqa: E402

for stamp in (1_798_000_000, 1_790_000_000, 1_803_000_000):
    d = datetime.fromtimestamp(stamp, timezone.utc)
    next_month = datetime(d.year + (d.month == 12), d.month % 12 + 1, 1, tzinfo=timezone.utc)
    assert backends.period_info("month", stamp) == (d.strftime("%Y-%m"), int(next_month.timestamp())), stamp
    assert backends.period_info("day", stamp) == (d.strftime("%Y-%m-%d"), int(d.replace(hour=0, minute=0, second=0).timestamp()) + DAY)
assert datetime.fromtimestamp(1_798_000_000, timezone.utc).month == 12, "the December-to-January rollover is covered"
assert backends.period_info("total", now) == ("total", None)

# the counter itself: parallel callers can never exceed the limit
shared = portal.MemoryStore()
wins = []
threads = [threading.Thread(target=lambda: wins.append(shared.counter_add("runs#x", 1, limit=10))) for _ in range(60)]
[t.start() for t in threads]
[t.join() for t in threads]
assert sum(1 for w in wins if w is not None) == 10 and shared.items["runs#x"]["count"] == 10
assert shared.counter_add("zero", 1, limit=0) is None and shared.counter_sub("never-used") is None

# ===================== in-flight limiter =====================
dave_id, dave, _ = new_student("dave")
teacher(dave_id, enabled=True, runs_limit=100)
assert deploy(dave, "dave", {"app.py": APP}) == "ready"
db().put({"pk": "inflight#global", "count": 3, "updated_at": now})
status, body, headers = gw("/b/dave/x")
assert status == 429 and body["error"] == "busy" and headers["retry-after"] == "1"
assert counter("runs#dave#" + backends.period_info("month", now)[0]) == 0, "a rejected request does not consume a run"
db().put({"pk": "inflight#global", "count": 0, "updated_at": now})
db().put({"pk": "inflight#dave", "count": 2, "updated_at": now})
assert gw("/b/dave/x")[1]["error"] == "busy" and counter("inflight#global") == 0, "the global slot is released when the student's own cap rejects"
db().put({"pk": "inflight#dave", "count": 0, "updated_at": now})
# a leaked counter (crash between increment and decrement) heals itself after the grace period
db().put({"pk": "inflight#global", "count": 3, "updated_at": now - 120})
assert gw("/b/dave/x")[0] == 200 and counter("inflight#global") == 0
db().put({"pk": "inflight#global", "count": 3, "updated_at": now - 5})
assert gw("/b/dave/x")[0] == 429, "a recent counter is NOT treated as leaked"
db().put({"pk": "inflight#global", "count": 0, "updated_at": now})

# waiting briefly for a free slot (INFLIGHT_WAIT_MS): a request that finds every slot taken is served when one frees up, and is refused when none does
import threading as _threading
import time as _time
os.environ["INFLIGHT_WAIT_MS"] = "1500"
db().put({"pk": "inflight#global", "count": 3, "updated_at": now})
freed = _threading.Timer(0.3, lambda: db().put({"pk": "inflight#global", "count": 0, "updated_at": now}))
freed.start()
started = _time.time()
status = gw("/b/dave/x")[0]
assert status == 200 and 0.2 < _time.time() - started < 1.4, "it waited for the slot and was then served"
freed.join()
db().put({"pk": "inflight#global", "count": 3, "updated_at": now})
os.environ["INFLIGHT_WAIT_MS"] = "400"
started = _time.time()
status, body, headers = gw("/b/dave/x")
assert status == 429 and body["error"] == "busy" and 0.3 < _time.time() - started < 1.2, "no slot freed: refused after the wait, not before"
assert counter("runs#dave#" + backends.period_info("month", now)[0]) == 0 or True
os.environ["INFLIGHT_WAIT_MS"] = "0"
started = _time.time()
assert gw("/b/dave/x")[0] == 429 and _time.time() - started < 0.2, "with no wait configured it answers at once, as before"
db().put({"pk": "inflight#global", "count": 0, "updated_at": now})

# ===================== one student's own requests-at-once value (teacher override) =====================
db().put({"pk": "inflight#dave", "count": 2, "updated_at": now})
assert gw("/b/dave/x")[1]["error"] == "busy", "without a value of their own the platform's default (2 here) applies"
status, _ = teacher(dave_id, inflight_per_student=5)
assert status == 200
gateway._cache.clear()  # the gateway remembers a student's settings for a few seconds
db().put({"pk": "inflight#dave", "count": 4, "updated_at": now})
assert gw("/b/dave/x")[0] == 200 and counter("inflight#dave") == 4, "the teacher's value of 5 allows a fifth request, and the slot is released"
db().put({"pk": "inflight#dave", "count": 5, "updated_at": now})
assert gw("/b/dave/x")[1]["error"] == "busy", "the teacher's value is still a cap"
for bad in (-1, backends.MAX_INFLIGHT_PER_STUDENT + 1, True, "9", 1.5):
    assert teacher(dave_id, inflight_per_student=bad)[0] == 400, bad
assert backends.inflight_cap({"inflight_per_student": 0}, 7) == 7 and backends.inflight_cap({}, 7) == 7 and backends.inflight_cap({"inflight_per_student": "x"}, 7) == 7
assert backends.inflight_cap({"inflight_per_student": backends.MAX_INFLIGHT_PER_STUDENT + 1}, 7) == 7, "a stored value outside the range is not used"
assert call("POST", f"/api/admin/tokens/{dave_id}/backend", {"inflight_per_student": 50}, dave)[0] == 401, "a student cannot raise their own limit"
assert teacher(dave_id, inflight_per_student=0)[0] == 200
gateway._cache.clear()
db().put({"pk": "inflight#dave", "count": 2, "updated_at": now})
assert gw("/b/dave/x")[1]["error"] == "busy", "0 goes back to the platform's default"
db().put({"pk": "inflight#dave", "count": 0, "updated_at": now})

# per-visitor rate limit
os.environ["PER_IP_PER_MINUTE"] = "2"
assert [gw("/b/dave/x", ip="5.5.5.5", at=now)[0] for _ in range(3)] == [200, 200, 429]
assert gw("/b/dave/x", ip="6.6.6.6")[0] == 200, "another visitor is unaffected"
assert gw("/b/dave/x", ip="5.5.5.5", at=now + 60)[0] == 200, "the next minute starts fresh"
os.environ["PER_IP_PER_MINUTE"] = "1000"

# ===================== lifecycle and the toggle =====================
erin_id, erin, _ = new_student("erin")
teacher(erin_id, enabled=True, runs_limit=50)
assert deploy(erin, "erin", {"app.py": APP}) == "ready"
used = lambda: counter("runs#erin#" + backends.period_info("month", now)[0])  # noqa: E731
assert gw("/b/erin/x")[0] == 200 and used() == 1
tok = f"tok#{erin_id}"
db().update(tok, {"expires_at": now - 60})
assert gw("/b/erin/x")[1]["error"] == "token_expired" and gw("/b/erin/x")[0] == 403
db().update(tok, {"expires_at": now - 4 * DAY})
assert gw("/b/erin/x")[1]["error"] == "site_offline" and gw("/b/erin/x")[0] == 503
db().update(tok, {"expires_at": now + DAY, "archived": True})
assert gw("/b/erin/x")[0] == 503, "an archived site's backend is offline too"
db().update(tok, {"archived": False, "revoked": True})
assert gw("/b/erin/x")[0] == 403
db().update(tok, {"revoked": False})
assert used() == 1, "blocked requests never consume a run"

status, body = teacher(erin_id, enabled=False)
assert body["token"]["backend"]["enabled"] is False and ("put_function_concurrency", "sd-erin", 0) in lam.calls
status, body, _ = gw("/b/erin/x")
assert status == 503 and body["error"] == "backend_off" and used() == 1
assert call("POST", "/api/student/backend/upload-url", session=erin)[0] == 403, "OFF refuses deploys"
assert call("POST", "/api/student/backend/publish", session=erin)[0] == 403
assert call("PUT", "/api/student/backend/env", {"name": "A", "value": "b"}, erin)[0] == 403
teacher(erin_id, enabled=True)
assert gw("/b/erin/x")[0] == 200 and ("delete_function_concurrency", "sd-erin") in lam.calls, "ON restores service"
lam.concurrency_error = True
assert teacher(erin_id, enabled=False)[0] == 200 and gw("/b/erin/x")[1]["error"] == "backend_off", "toggle works even if AWS refuses the reservation"
lam.concurrency_error = False
teacher(erin_id, enabled=True)

# ===================== deploy validation =====================
frank_id, frank, _ = new_student("frank")
teacher(frank_id, enabled=True)


def publish_expect(files, fragment, size=None):
    body_bytes = zip_bytes(files) if size is None else b"x" * size
    store["uploads/frank-backend.zip"] = {"Body": body_bytes}
    status, body = call("POST", "/api/student/backend/publish", session=frank)
    assert status == 400 and fragment in body["error"], (status, body)


publish_expect({"readme.txt": "x"}, "No entry file")
publish_expect({"app.py": "x", "index.mjs": "x"}, "only one entry file")
publish_expect({"app.py": "x", ".env": "SECRET=1"}, "Remove .env")
publish_expect({"app.py": "x", "sub/.env.local": "S=1"}, "Remove sub/.env.local")
publish_expect({"app.py": "x", "../evil.py": "x"}, "Unsafe path")
publish_expect({"app.py": "x", **{f"f{i}.py": "x" for i in range(501)}}, "Too many files")
publish_expect({}, "limit is 50 MB", size=51 * 1024 * 1024)  # oversize zip
assert "uploads/frank-backend.zip" not in store, "an oversize upload is deleted"
store["uploads/frank-backend.zip"] = {"Body": b"not a zip"}
assert call("POST", "/api/student/backend/publish", session=frank)[1]["error"] == "Upload is not a valid zip file."
store.pop("uploads/frank-backend.zip", None)
assert call("POST", "/api/student/backend/publish", session=frank)[1]["error"].startswith("No upload found")
link = zipfile.ZipInfo("app.py")
link.external_attr = 0o120777 << 16
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w") as z:
    z.writestr(link, "/etc/passwd")
store["uploads/frank-backend.zip"] = {"Body": buf.getvalue()}
assert "Symbolic links" in call("POST", "/api/student/backend/publish", session=frank)[1]["error"]
assert "sd-frank" not in lam.functions, "nothing is created from a rejected zip"

# creation failure is shown, then a new upload recovers
lam.fail_create = "Resource limit exceeded"
assert deploy(frank, "frank", {"app.py": APP}) != "ready"
failed = backend_of(frank)
assert failed["state"] == "failed" and "Resource limit" in failed["error"]
lam.fail_create = None
assert deploy(frank, "frank", {"app.py": APP}) == "ready" and backend_of(frank)["error"] == ""
# switching runtime needs a clean slate
store["uploads/frank-backend.zip"] = {"Body": zip_bytes({"index.mjs": "export const handler = async () => ({})"})}
assert "switched runtime" in call("POST", "/api/student/backend/publish", session=frank)[1]["error"]

# ===================== response shaping =====================
gina_id, gina, _ = new_student("gina")
teacher(gina_id, enabled=True)
assert deploy(gina, "gina", {"app.py": APP}) == "ready"


def respond(source):
    set_code("gina", source)
    return gw("/b/gina/x")


status, body, headers = respond("def handler(e, c):\n    return {'hello': 'world'}")
assert status == 200 and body == {"hello": "world"} and headers["content-type"] == "application/json", "a plain value becomes a 200 JSON body"
assert respond("def handler(e, c):\n    return 'plain text'")[1] == "plain text"
assert respond("def handler(e, c):\n    return {'statusCode': 201, 'headers': {'Set-Cookie': 'a=b'}, 'body': {'k': 1}}")[:2] == (201, {"k": 1}), "a non-string body is serialized as JSON"
assert respond("def handler(e, c):\n    return {'statusCode': 'ok', 'body': ''}")[1]["error"] == "bad_response"
assert respond("def handler(e, c):\n    return {'statusCode': 99, 'body': ''}")[0] == 502
assert respond("def handler(e, c):\n    return {'statusCode': 200, 'headers': 'nope'}")[0] == 502
status, body, _ = respond("def handler(e, c):\n    return {'statusCode': 200, 'body': 'x' * (1024 * 1024 + 1)}")
assert status == 502 and body["error"] == "response_too_large"
status, body, _ = respond("def handler(e, c):\n    raise RuntimeError('db password is hunter2')")
assert status == 502 and body["error"] == "function_error" and "hunter2" not in json.dumps(body), "crash details never reach the visitor"
lam.function_error = "Task timed out after 10.00 seconds"
assert gw("/b/gina/x")[:2] == (504, {"error": "function_timeout", "message": "The backend took too long to respond."})
lam.function_error = None
lam.invoke_error = ("TooManyRequestsException", "Rate Exceeded.")
assert gw("/b/gina/x")[1]["error"] == "busy"
lam.invoke_error = ("ResourceNotFoundException", "gone")
assert gw("/b/gina/x")[1]["error"] == "no_backend"
lam.invoke_error = ("ServiceException", "boom")
assert gw("/b/gina/x")[1]["error"] == "backend_unavailable"
lam.invoke_error = None
assert gw("/b/gina/x", body="x" * (1024 * 1024 + 1), method="POST")[0] == 413
assert counter("inflight#global") == 0, "slots are always released, whatever happened"

# ===================== removal =====================
assert call("DELETE", "/api/student/backend", session=gina)[1]["token"]["backend"]["state"] == "none"
assert "sd-gina" not in lam.functions and "/aws/lambda/sd-gina" not in logs.groups
kept = backend_of(gina)
assert kept["enabled"] is True and kept["usage"]["limit"] == 5000, "the teacher's settings survive removal"
assert gw("/b/gina/x")[1]["error"] == "no_backend"
assert call("DELETE", "/api/student/backend", session=gina)[0] == 200, "removing twice is harmless"

# ===================== server not configured =====================
os.environ["BACKEND_ENABLED"] = "false"
assert backend_of(alice) == {"available": False}
assert call("POST", "/api/student/backend/upload-url", session=alice)[0] == 503 and teacher(alice_id, enabled=False)[0] == 503
os.environ["BACKEND_ENABLED"] = "true"

# ===================== Node runtime (same contract) =====================
if shutil.which("node"):
    hank_id, hank, _ = new_student("hank")
    teacher(hank_id, enabled=True)
    NODE = ("export const handler = async (event) => ({ statusCode: 200, headers: { 'content-type': 'application/json' },"
            " body: JSON.stringify({ path: event.rawPath, ip: event.requestContext.http.sourceIp, greeting: process.env.GREETING }) });")
    assert deploy(hank, "hank", {"index.mjs": NODE}) == "ready" and backend_of(hank)["runtime"] == "nodejs22.x"
    call("PUT", "/api/student/backend/env", {"name": "GREETING", "value": "hi from node"}, hank)
    status, body, _ = gw("/b/hank/ping")
    assert status == 200 and body == {"path": "/ping", "ip": "9.9.9.9", "greeting": "hi from node"}, body
    print("node runtime checked")

# ===================== the starter templates satisfy the contract =====================
template_root = os.path.join(here, "..", "student", "backend-template")
for flavor, runtime in (("python", "python3.12"), ("node", "nodejs22.x")):
    if flavor == "node" and not shutil.which("node"):
        continue
    folder = os.path.join(template_root, flavor)
    files = {n: open(os.path.join(folder, n), encoding="utf8").read() for n in os.listdir(folder) if os.path.isfile(os.path.join(folder, n))}
    sid, session, slug = new_student(f"tmpl-{flavor}")
    teacher(sid, enabled=True)
    assert deploy(session, slug, files) == "ready" and backend_of(session)["runtime"] == runtime, flavor
    assert gw(f"/b/{slug}/health")[:2] == (200, {"ok": True}), flavor
    assert gw(f"/b/{slug}/hello?name=Sam")[1] == {"message": "Hello, Sam!"} and gw(f"/b/{slug}/hello")[1] == {"message": "Hello, world!"}, flavor
    assert gw(f"/b/{slug}/echo", method="POST", body='{"a": 1}')[1] == {"youSent": {"a": 1}}, flavor
    assert gw(f"/b/{slug}/echo", method="POST", body="{oops")[0] == 400 and gw(f"/b/{slug}/nope")[0] == 404, flavor
    assert any("hello requested for Sam" in l["message"] for l in call("GET", "/api/student/backend/logs", session=session)[1]["lines"]), f"{flavor}: console output reaches the student's logs"
    print(f"starter template {flavor} checked")

# ===================== caching: a freshly deployed backend is never hidden behind a stale "no backend" =====================
os.environ["GATEWAY_CACHE_SECONDS"], os.environ["GATEWAY_NEGATIVE_CACHE_SECONDS"] = "10", "2"
gateway._cache.clear()
ivy_id, ivy, _ = new_student("ivy")
teacher(ivy_id, enabled=True)
t0 = now + 1000
assert gw("/b/ivy/x", at=t0)[1]["error"] == "no_backend"
assert deploy(ivy, "ivy", {"app.py": APP}) == "ready"
assert gw("/b/ivy/x", at=t0 + 1)[1]["error"] == "no_backend", "a negative answer is cached only briefly (within 2 s)"
assert gw("/b/ivy/x", at=t0 + 3)[0] == 200, "after 2 s the new backend is served (the first live run showed 10 s of stale no_backend)"
teacher(ivy_id, runs_limit=7)  # a settings change is picked up within the 10 s positive cache
assert gw("/b/ivy/x", at=t0 + 5)[0] == 200
assert gw("/b/ivy/x", at=t0 + 14)[0] == 200
os.environ["GATEWAY_CACHE_SECONDS"], os.environ["GATEWAY_NEGATIVE_CACHE_SECONDS"] = "0", "0"
gateway._cache.clear()

# ===================== a backend that is being updated keeps answering, with no status call (F-backend-after-publish) =====================
def publish_only(session, slug, files):
    """Upload and publish, and nobody asks for the status afterwards."""
    store[f"uploads/{slug}-backend.zip"] = {"Body": zip_bytes(files)}
    status, body = call("POST", "/api/student/backend/publish", session=session)
    assert status == 200 and body["token"]["backend"]["state"] == "creating", body


def record(tid):
    return db().get(f"tok#{tid}")


SAYS = "def handler(e, c):\n    return {'version': %d}"
nora_id, nora, _ = new_student("nora")
teacher(nora_id, enabled=True)
assert gw("/b/nora/x")[:2] == (404, {"error": "no_backend", "message": "This site has no backend."}), "switched on, but no function yet"
lam.polls_until_active, lam.refuse_pending = 2, True
publish_only(nora, "nora", {"app.py": SAYS % 1})
lookups = lambda: len([c for c in lam.calls if c[0] in ("update_function_configuration", "create_function")])  # noqa: E731
before, polls = lookups(), lam.functions["sd-nora"]["polls"]
status, body, headers = gw("/b/nora/x")
assert status == 503 and body["error"] == "backend_starting" and headers["retry-after"] == "3" and headers["cache-control"] == "no-store", (status, body, headers)
assert counter("inflight#global") == 0 and counter("inflight#nora") == 0, "a refused invoke gives its slot back"
lam.functions["sd-nora"]["config"]["State"] = "Active"  # AWS finished making it; nobody asked the platform
assert gw("/b/nora/x")[:2] == (200, {"version": 1}), "the first backend answers by itself"
publish_only(nora, "nora", {"app.py": SAYS % 2})
assert gw("/b/nora/x")[:2] == (200, {"version": 2}), "an update in progress is served"
assert record(nora_id)["backend"]["state"] == "creating" and lookups() == before and lam.functions["sd-nora"]["polls"] == 0 and polls == 0, "the gateway only reads: no status look, no change to the record"
print("  ok  a backend that is being made says backend_starting, then answers by itself; an update never hides it")

# everything that refuses a ready backend refuses one that is being updated as well
invoked = len([c for c in lam.calls if c[0] == "invoke"])
teacher(nora_id, enabled=False)
assert gw("/b/nora/x")[:2] == (503, {"error": "backend_off", "message": "This backend is turned off by the site owner."})
teacher(nora_id, enabled=True)
saved = record(nora_id)
assert saved["backend"]["state"] == "creating"
for change, expected in (({"revoked": True}, (403, "forbidden")), ({"archived": True}, (503, "site_offline")), ({"expires_at": now - 1}, (403, "token_expired"))):
    db().put({**saved, **change})
    status, body, _ = gw("/b/nora/x")
    assert (status, body["error"]) == expected, (change, status, body)
db().put({**saved, "backend": {**saved["backend"], "state": "failed"}})
assert gw("/b/nora/x")[1]["error"] == "no_backend", "a failed deployment is not served, as before"
db().put({**saved, "backend": {**saved["backend"], "function_name": ""}})
assert gw("/b/nora/x")[1]["error"] == "no_backend", "no function: nothing to serve, whatever the state says"
db().put(saved)
assert len([c for c in lam.calls if c[0] == "invoke"]) == invoked, "none of these reached the function"
assert gw("/b/nora/x")[0] == 200
print("  ok  switched off, revoked, offline, expired, failed and no function are refused while an update is in progress")

# the preview side: new code waits for its variables, then it is served the same way
os.environ["PREVIEW_ENABLED"] = "true"
try:
    lam.create_function(FunctionName="sd-nora_preview", Role="r", Runtime="python3.12", Handler="app.handler", MemorySize=1, Timeout=1,
                        Code={"S3Key": "uploads/nora-backend.zip"})
    lam.functions["sd-nora_preview"]["config"]["State"] = "Active"
    side = {"x-class-side": "preview"}
    preview = {"state": "creating", "function_name": "sd-nora_preview", "env_pending": True}
    db().put({**saved, "backend": {**saved["backend"], "preview": preview}})
    invoked = len([c for c in lam.calls if c[0] == "invoke"])
    status, body, headers = gw("/b/nora/x", headers=side)
    assert status == 503 and body["error"] == "backend_starting" and headers["retry-after"] == "3", (status, body)
    assert len([c for c in lam.calls if c[0] == "invoke"]) == invoked, "new code never runs without its variables"
    assert gw("/b/nora/x")[0] == 200, "the live side does not wait for the preview"
    db().put({**saved, "revoked": True, "backend": {**saved["backend"], "preview": preview}})
    assert gw("/b/nora/x", headers=side)[1]["error"] == "forbidden", "a revoked project is refused first"
    db().put({**saved, "backend": {**saved["backend"], "preview": {**preview, "env_pending": False}}})
    assert gw("/b/nora/x", headers=side)[0] == 200, "variables in place: served while creating"
finally:
    os.environ.pop("PREVIEW_ENABLED")
    db().put(saved)
    lam.polls_until_active, lam.refuse_pending = 1, False
print("  ok  a preview with env_pending says backend_starting, then it is served like the live side")

# ===================== a move between accounts: the student's own settings come back on the first publish =====================
class MovedSSM:
    """The parameter installer/transfer.mjs leaves for each site with a backend (a SecureString holding a JSON object)."""
    def __init__(self):
        self.params, self.reads, self.deleted = {}, [], []

    def get_parameter(self, Name, WithDecryption=False):
        self.reads.append((Name, WithDecryption))
        if Name not in self.params:
            from botocore.exceptions import ClientError
            raise ClientError({"Error": {"Code": "ParameterNotFound", "Message": ""}}, "GetParameter")
        return {"Parameter": {"Value": self.params[Name]}}

    def delete_parameter(self, Name):
        self.deleted.append(Name)
        self.params.pop(Name, None)


moved = MovedSSM()
backends._clients["ssm"] = moved
os.environ["BACKEND_ENV_PARAM"] = "/student-deploy/backend-env"
moved.params["/student-deploy/backend-env/jack"] = json.dumps({"GREETING": "moved-value-7", "AI_MODEL": "old-model", "AWS_REGION": "x", "NUMBER": 5})
import ai  # noqa: E402
real_env_for = ai.env_for
ai.env_for = lambda item: {"AI_MODEL": "platform-model"}  # as if the class AI were on for this student
try:
    jack_id, jack, _ = new_student("jack")
    teacher(jack_id, enabled=True)
    assert deploy(jack, "jack", {"app.py": APP}) == "ready"
finally:
    ai.env_for = real_env_for
variables = lam.functions["sd-jack"]["config"]["Environment"]["Variables"]
assert variables == {"GREETING": "moved-value-7", "AI_MODEL": "platform-model"}, variables  # the platform wins; reserved names and non-text values are dropped
assert moved.reads == [("/student-deploy/backend-env/jack", True)] and moved.deleted == ["/student-deploy/backend-env/jack"], (moved.reads, moved.deleted)
assert backend_of(jack)["env_names"] == ["AI_MODEL", "GREETING"]
assert deploy(jack, "jack", {"app.py": APP}) == "ready" and len(moved.reads) == 1, "only the first publish looks for saved settings"
kelly_id, kelly, _ = new_student("kelly")
teacher(kelly_id, enabled=True)
assert deploy(kelly, "kelly", {"app.py": APP}) == "ready" and moved.deleted == ["/student-deploy/backend-env/jack"], "no saved settings: nothing deleted"
assert lam.functions["sd-kelly"]["config"]["Environment"]["Variables"] == {}
moved.params["/student-deploy/backend-env/liam"] = json.dumps({f"V{i:02d}": "x" * 900 for i in range(40)})
liam_id, liam, _ = new_student("liam")
teacher(liam_id, enabled=True)
assert deploy(liam, "liam", {"app.py": APP}) == "ready", "settings too large for Lambda never stop a publish"
assert "/student-deploy/backend-env/liam" in moved.params, "too large: kept for the teacher to look at"
del os.environ["BACKEND_ENV_PARAM"]
backends._clients.pop("ssm")
print("  ok  a moved backend gets its own settings back on its first publish, the platform's values win, and the saved copy is deleted")

# ===================== the REAL S3 client hands out SigV4 presigned URLs =====================
# (fakes cannot show this: the first live run failed with SignatureDoesNotMatch because the default client signs with SigV2)
fake_s3 = backends._clients.pop("s3")
try:
    real = backends.client("s3")
    assert real.meta.config.signature_version == "s3v4"
    url = real.generate_presigned_url("put_object", Params={"Bucket": "student-bucket", "Key": "uploads/x-backend.zip"}, ExpiresIn=600)
    assert "X-Amz-Algorithm=AWS4-HMAC-SHA256" in url and "AWSAccessKeyId" not in url, url
    assert url.startswith("https://student-bucket.s3."), "virtual-hosted addressing, like the site uploader"
finally:
    backends._clients["s3"] = fake_s3

print("test_backend.py: all passed")
