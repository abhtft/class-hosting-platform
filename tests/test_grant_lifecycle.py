"""Tests for phase R3 of docs/future/ADMIN_APPROVAL_PLAN.md: what happens to an app's AWS extras after approval.

lambda/grant_lifecycle.py against fake CloudWatch, Scheduler, CloudFormation, Lambda and SNS. Nothing reaches AWS.
Run: python tests/test_grant_lifecycle.py
"""
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", SANDBOX_ROLE_ARN="arn:aws:iam::role/sandbox",
                  PROVISION_ROLE_ARN="arn:aws:iam::role/provision", APP_BOUNDARY_ARN="arn:aws:iam::policy/b", APP_STACK_PREFIX="cp-app-",
                  ALERTS_TOPIC_ARN="arn:aws:sns:topic")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import portal  # noqa: E402
import backends  # noqa: E402
import capabilities  # noqa: E402
import grant_lifecycle as gl  # noqa: E402
import provisioner  # noqa: E402
import boto3  # noqa: E402

T0 = 1_800_000_000          # inside one month (2027-01-15)
DAY = portal.DAY
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731


def say(text):
    print(f"  ok  {text}")


class FakeCloudWatch:
    def __init__(self):
        self.requests = {}  # slug -> requests this month

    def get_metric_statistics(self, **kw):
        slug = kw["Dimensions"][0]["Value"][3:-6]
        first = kw["MetricName"] == "NumberOfMessagesSent"
        return {"Datapoints": [{"Sum": self.requests.get(slug, 0) if first else 0}]}


class FakeScheduler:
    def __init__(self):
        self.state, self.calls = {}, []

    def get_schedule(self, Name):
        return {"Name": Name, "ScheduleExpression": "rate(24 hours)", "FlexibleTimeWindow": {"Mode": "OFF"},
                "Target": {"Arn": "arn:fn", "RoleArn": "arn:role"}, "State": self.state.get(Name, "ENABLED"), "Description": "d"}

    def update_schedule(self, **kw):
        assert "State" in kw and "Target" in kw and "ScheduleExpression" in kw, "the whole definition goes back"
        self.state[kw["Name"]] = kw["State"]
        self.calls.append(kw["State"])


class FakeCfn:
    def __init__(self):
        self.deleted = []

    def delete_stack(self, StackName):
        self.deleted.append(StackName)


class FakeLambda:
    def __init__(self):
        self.env, self.roles = {}, {}

    def get_function_configuration(self, FunctionName):
        return {"Environment": {"Variables": dict(self.env.get(FunctionName, {}))}}

    def update_function_configuration(self, FunctionName, **kw):
        if "Environment" in kw:
            self.env[FunctionName] = dict(kw["Environment"]["Variables"])
        if "Role" in kw:
            self.roles[FunctionName] = kw["Role"]


class FakeSns:
    sent = []

    def publish(self, **kw):
        FakeSns.sent.append(kw)


cw, sch, cfn, lam = FakeCloudWatch(), FakeScheduler(), FakeCfn(), FakeLambda()
gl._clients["cloudwatch"] = cw
provisioner._clients.update(scheduler=sch, cloudformation=cfn)
backends._clients["lambda"] = lam
boto3.client = lambda name, **kw: FakeSns() if name == "sns" else None  # noqa: E731

salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                               "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})


def login(now):  # noqa: D401
    event = {"rawPath": "/api/teacher/login", "requestContext": {"http": {"method": "POST", "sourceIp": "1.1.1.1"}}, "headers": {},
             "body": json.dumps({"username": "teacher", "password": "correct horse"})}
    return json.loads(portal.handle(event, site_url, now=now)["body"])["session"]


def call(method, path, body=None, session=None, now=T0):
    if session == admin:  # the teacher's session is short: sign in again at the time of the call
        session = login(now)
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


admin = "teacher-session"


def make_app(slug, grants=("queue", "schedule"), days=60, now=T0):
    """A project with approved extras, as the end of phase R2 leaves it."""
    data = call("POST", "/api/admin/tokens", {"days": days, "student_name": slug, "slug": slug}, admin, now=now)[1]
    item = portal.get_token(data["item"]["id"])
    out = {"AppRoleArn": f"arn:aws:iam::role/sd-{slug}-app"}
    g = {}
    if "queue" in grants:
        out["QueueUrl"] = f"https://sqs/sd-{slug}-queue"
        g["queue"] = {"params": {}, "outputs": {"QueueUrl": out["QueueUrl"]}, "granted_at": now, "request_id": "r"}
    if "schedule" in grants:
        out["ScheduleName"] = f"sd-{slug}-every"
        g["schedule"] = {"params": {"everyHours": 24}, "outputs": {"ScheduleName": out["ScheduleName"]}, "granted_at": now, "request_id": "r"}
    item = portal.db().update(item["pk"], {"grants": g, "category": "admin", "app_stack": {"stack": f"cp-app-{slug}", "outputs": out, "updated_at": now},
                                           "backend": {"function_name": f"sd-{slug}"}})
    lam.env[f"sd-{slug}"] = {"KEEP": "1", **capabilities.env_for(item)}
    lam.roles[f"sd-{slug}"] = out["AppRoleArn"]
    return item


def fresh(item):
    return portal.get_token(item["id"])


# ---------------------------------------------------------------- 1. spend is measured, priced, and compared with the cap
a = make_app("asha")
assert gl.spend_micro(a, T0) == 0 and gl.app_cap_micro(a) == 5_000_000
cw.requests["asha"] = 2_000_000
assert gl.spend_micro(a, T0) == 800_000, "2M requests at 0.40 USD per million"
assert gl.app_cap_micro(portal.db().update(a["pk"], {"app_cap_usd": 7})) == 7_000_000
portal.db().update(a["pk"], {"app_cap_usd": 5})
say("the month's queue requests are priced at the SQS rate (no free tier taken off) against the app's cap")

# ---------------------------------------------------------------- 2. 80 percent: one e-mail a month, nothing paused
cw.requests["asha"] = 10_500_000          # 4.2 USD of 5
r = gl.sweep(T0)
assert not r["failed"] and not r["done"], r
assert len(FakeSns.sent) == 1 and "80 percent" in FakeSns.sent[0]["Subject"] and "asha" in FakeSns.sent[0]["Message"]
gl.sweep(T0 + DAY)
assert len(FakeSns.sent) == 1, "warned once for the month"
assert not fresh(a)["grants"]["queue"].get("paused")
say("at 80 percent the teacher is told once for the month and nothing is paused")

# ---------------------------------------------------------------- 3. 100 percent: metered grants paused, variables withheld
cw.requests["asha"] = 13_000_000          # 5.2 USD
r = gl.sweep(T0 + 2 * DAY)
assert r["done"] == ["asha: queue paused (cap)"], r
a = fresh(a)
assert a["grants"]["queue"]["paused"]["reason"] == "cap" and not a["grants"]["schedule"].get("paused"), "only the metered grant"
assert "CLASS_RES_QUEUE_URL" not in lam.env["sd-asha"] and "CLASS_RES_SCHEDULE" in lam.env["sd-asha"] and lam.env["sd-asha"]["KEEP"] == "1"
assert any("paused" in m["Subject"] for m in FakeSns.sent)
assert gl.sweep(T0 + 3 * DAY)["done"] == [], "repeating the sweep changes nothing"
say("at 100 percent the queue is paused: its variable is withheld, the schedule and the student's other variables stay")

# ---------------------------------------------------------------- 4. next month, under the cap: resumed by itself
NEXT = T0 + 20 * DAY                       # 2027-02
cw.requests["asha"] = 100
r = gl.sweep(NEXT)
assert r["done"] == ["asha: queue resumed (new month)"], r
assert "CLASS_RES_QUEUE_URL" in lam.env["sd-asha"] and not fresh(a)["grants"]["queue"].get("paused")
say("a cap pause lifts itself in a new month when the spend is under the cap")

# ---------------------------------------------------------------- 5. the class cap pauses every app's queue
b = make_app("bela", ("queue",))
os_cap = capabilities.DEFAULT_CLASS_CAP_USD
capabilities.DEFAULT_CLASS_CAP_USD = 1
cw.requests.update(asha=1_500_000, bela=1_500_000)   # 0.6 USD each, 1.2 together
r = gl.sweep(NEXT)
assert sorted(r["done"]) == ["asha: queue paused (cap)", "bela: queue paused (cap)"], r
capabilities.DEFAULT_CLASS_CAP_USD = os_cap
cw.requests.update(asha=100, bela=100)
assert len(gl.sweep(NEXT + 30 * DAY)["done"]) == 2, "both resume in the next month"
say("reaching the class cap pauses every app's metered extras")

# ---------------------------------------------------------------- 6. no figure, no pause
cw.get_metric_statistics_real = cw.get_metric_statistics
cw.get_metric_statistics = lambda **kw: (_ for _ in ()).throw(RuntimeError("no access"))
r = gl.sweep(NEXT + 31 * DAY)
assert r["failed"] and not r["done"], r
cw.get_metric_statistics = cw.get_metric_statistics_real
say("when the spend cannot be measured the app is reported, never paused on a guess")

# ---------------------------------------------------------------- 7. the teacher pauses and resumes by hand; the schedule is disabled
a = fresh(a)
status, data = call("POST", f"/api/admin/tokens/{a['id']}/extras/pause", {"capability": "schedule"}, admin, now=NEXT)
assert status == 200 and sch.state["sd-asha-every"] == "DISABLED" and "CLASS_RES_SCHEDULE" not in lam.env["sd-asha"], (status, data)
assert data["token"]["aws_extras"]["grants"][1]["paused"] == "teacher"
status, data = call("POST", f"/api/admin/tokens/{a['id']}/extras/resume", {"capability": "schedule"}, admin, now=NEXT)
assert status == 200 and sch.state["sd-asha-every"] == "ENABLED" and "CLASS_RES_SCHEDULE" in lam.env["sd-asha"]
assert call("POST", f"/api/admin/tokens/{a['id']}/extras/pause", {"capability": "nope"}, admin, now=NEXT)[0] == 404
assert call("POST", f"/api/admin/tokens/{a['id']}/extras/pause", {"capability": "queue"}, None, now=NEXT)[0] == 401
say("pause and resume by hand: the schedule is disabled and enabled in Scheduler, the variable withheld and given back; no session, no change")

# ---------------------------------------------------------------- 8. limits: the cap and an end date, inside the ranges
for body in ({"monthly_cap_usd": -1}, {"monthly_cap_usd": 99999}, {"monthly_cap_usd": "x"}, {"expires_at": NEXT - 1, "capability": "queue"},
             {"expires_at": NEXT + DAY}, {}):
    assert call("POST", f"/api/admin/tokens/{a['id']}/extras/limits", body, admin, now=NEXT)[0] == 400, body
status, data = call("POST", f"/api/admin/tokens/{a['id']}/extras/limits", {"monthly_cap_usd": 9, "expires_at": NEXT + 10 * DAY, "capability": "queue"}, admin, now=NEXT)
assert status == 200 and data["token"]["aws_extras"]["cap_usd"] == 9.0
assert data["token"]["aws_extras"]["grants"][0]["expires_at"] == NEXT + 10 * DAY
say("a cap and an end date outside the ranges are refused; inside them they are saved")

# ---------------------------------------------------------------- 9. expiry: warning, pause, then clean-up and move back
FakeSns.sent.clear()
a = make_app("chandra", ("queue", "schedule"), days=30, now=NEXT)       # the token (and so the grants) end at NEXT + 30 days
end = NEXT + 30 * DAY
gl.sweep(end - 8 * DAY)
assert not FakeSns.sent, "nothing 8 days ahead"
gl.sweep(end - 6 * DAY)
assert [m for m in FakeSns.sent if "ends soon" in m["Subject"]], "warned inside the warning window"
n = len(FakeSns.sent)
gl.sweep(end - 5 * DAY)
assert len(FakeSns.sent) == n, "warned once"
r = gl.sweep(end + 1)
r["done"] = [x for x in r["done"] if x.startswith("chandra")]
assert sorted(r["done"]) == ["chandra: queue expired", "chandra: schedule expired"], r
a = fresh(a)
assert all(g["paused"]["reason"] == "expired" for g in a["grants"].values()) and a["category"] == "admin" and sch.state["sd-chandra-every"] == "DISABLED"
assert not [e for e in cfn.deleted if "chandra" in e], "not removed yet"
r = gl.sweep(end + 31 * DAY)
r["done"] = [x for x in r["done"] if x.startswith("chandra")]
assert r["done"] == ["chandra: moved back to user (expired)"], r
a = fresh(a)
assert a["category"] == "user" and not a["grants"] and "app_stack" not in a and cfn.deleted[-1] == "cp-app-chandra"
assert lam.roles["sd-chandra"] == os.environ["SANDBOX_ROLE_ARN"] and set(lam.env["sd-chandra"]) == {"KEEP"}, "the shared role again, no CLASS_RES variables"
say("expiry: a warning 7 days ahead (once), paused at the end, removed 30 days later: stack deleted, shared role, variables dropped, back to user")

# ---------------------------------------------------------------- 10. extending the token extends a grant that has no date of its own
d = make_app("dev", ("queue",), days=10, now=NEXT)
portal.db().update(d["pk"], {"expires_at": NEXT + 100 * DAY})
assert gl.sweep(NEXT + 20 * DAY)["done"] == [] and not fresh(d)["grants"]["queue"].get("paused")
say("a grant with no end date of its own follows the token's end date")

# ---------------------------------------------------------------- 11. an ended grant cannot be resumed until it is extended
e = make_app("esha", ("schedule",), days=5, now=NEXT)
gl.sweep(NEXT + 6 * DAY)
assert call("POST", f"/api/admin/tokens/{e['id']}/extras/resume", {"capability": "schedule"}, admin, now=NEXT + 6 * DAY)[0] == 409
say("an ended grant cannot be resumed before it is extended")

# ---------------------------------------------------------------- 12. move back by hand needs the confirm; only an app stack is ever deleted
f = make_app("faiz", ("queue",), now=NEXT)
assert call("POST", f"/api/admin/tokens/{f['id']}/extras/move-back", {}, admin, now=NEXT)[0] == 400 and not [s for s in cfn.deleted if "faiz" in s]
status, data = call("POST", f"/api/admin/tokens/{f['id']}/extras/move-back", {"confirm": True}, admin, now=NEXT)
assert status == 200 and fresh(f)["category"] == "user" and "cp-app-faiz" in cfn.deleted and data["token"]["aws_extras"] is None
try:
    provisioner.delete_stack("class-platform")
    raise SystemExit("the main stack must never be deletable here")
except portal.PortalError as error:
    assert error.status == 400
say("moving back needs confirm: true; only a stack named for an app can be deleted")

# ---------------------------------------------------------------- 13. the audit list
status, data = call("GET", "/api/admin/grants/audit", None, admin, now=NEXT + 50 * DAY)
events = {(row["slug"], row["event"]) for row in data["events"]}
assert {("asha", "grant_paused"), ("asha", "grant_resumed"), ("chandra", "moved_back"), ("faiz", "moved_back"), ("asha", "limits_changed"), ("asha", "warned")} <= events, events
assert [r["at"] for r in data["events"]] == sorted((r["at"] for r in data["events"]), reverse=True), "newest first"
assert all(row["by"] in ("teacher", "platform") for row in data["events"])
assert "justification" not in json.dumps(data)
say("every pause, resume, warning, limit change and move back is an audit line (who, when, what), newest first")

# ---------------------------------------------------------------- 14. the daily sweeper runs it, and one failure never stops the rest
result = portal.sweep(NEXT + 60 * DAY)
assert "aws_extras" in result or not result["failed"], result
os.environ.pop("PROVISION_ROLE_ARN")
assert gl.sweep(NEXT) == {"done": [], "failed": []}, "an older platform has nothing to sweep"
os.environ["PROVISION_ROLE_ARN"] = "arn:aws:iam::role/provision"
say("the daily sweeper runs it; an older platform without provisioning is left alone")

print("test_grant_lifecycle.py: caps, 80/100 percent, pause and resume, expiry, clean-up, move back, audit")
