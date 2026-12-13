"""Tests for phase R3 of docs/archive/plans/ADMIN_APPROVAL_PLAN.md: granted AWS extras after approval (lambda/extras.py).

Spend from CloudWatch, the app and class caps (warn at 80%, pause at 100%, lift in the new month), pause at expiry and removal
later, the teacher's pause / resume / revoke / cap / move back to a user app, and the history. Fake CloudFormation, CloudWatch and
Lambda; nothing reaches AWS. Run: python tests/test_extras.py
"""
import calendar
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", SANDBOX_ROLE_ARN="arn:aws:iam::role/sandbox",
                  PROVISION_ROLE_ARN="arn:aws:iam::role/provision", APP_BOUNDARY_ARN="arn:aws:iam::policy/boundary", APP_STACK_PREFIX="cp-app-")
os.environ.pop("ALERTS_TOPIC_ARN", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import portal  # noqa: E402
import backends  # noqa: E402
import capabilities  # noqa: E402
import extras  # noqa: E402
import provisioner  # noqa: E402
from botocore.exceptions import ClientError  # noqa: E402

T0 = calendar.timegm((2027, 3, 10, 12, 0, 0))  # the 10th of a 31-day month
DAY = portal.DAY
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731


def say(text):
    print(f"  ok  {text}")


class FakeCloudFormation:
    def __init__(self):
        self.stacks, self.calls = {}, []
        self.busy = False

    def describe_stacks(self, StackName):
        if StackName not in self.stacks:
            raise ClientError({"Error": {"Code": "ValidationError", "Message": "does not exist"}}, "DescribeStacks")
        return {"Stacks": [{"StackStatus": "UPDATE_IN_PROGRESS" if self.busy else "UPDATE_COMPLETE", "Outputs": []}]}

    def update_stack(self, **kw):
        self.calls.append(("update_stack", kw["StackName"]))
        template = json.loads(kw["TemplateBody"])
        if template == self.stacks[kw["StackName"]]:
            raise ClientError({"Error": {"Code": "ValidationError", "Message": "No updates are to be performed."}}, "UpdateStack")
        self.stacks[kw["StackName"]] = template

    def delete_stack(self, StackName, RoleARN):
        self.calls.append(("delete_stack", StackName))
        del self.stacks[StackName]


class FakeCloudWatch:
    def __init__(self):
        self.per_day = {}  # metric name -> value per day

    def get_metric_data(self, MetricDataQueries, StartTime, EndTime, **kw):
        days = max(1, int((EndTime - StartTime).total_seconds() // DAY))
        return {"MetricDataResults": [{"Id": q["Id"], "Values": [self.per_day.get(q["MetricStat"]["Metric"]["MetricName"], 0)] * days}
                                      for q in MetricDataQueries]}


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


cfn, cw, lam = FakeCloudFormation(), FakeCloudWatch(), FakeLambda()
provisioner._clients.update(cloudformation=cfn, cloudwatch=cw)
backends._clients["lambda"] = lam

salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"0" * 32)})


def call(method, path, body=None, session=None, now=T0):
    if session == "ADMIN":  # a fresh teacher session at this time (the tests jump weeks ahead)
        session = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"}, now=now)[1]["session"]
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


admin = "ADMIN"


def granted_app(slug, days=60, queue=True, schedule=True):
    """A project with granted extras, as phase R2 leaves it after an approved request."""
    status, data = call("POST", "/api/admin/tokens", {"days": days, "student_name": slug.title(), "slug": slug}, admin, now=T0 - 20 * DAY)
    item = data["item"]
    grants = {}
    if queue:
        grants["queue"] = {"params": {"retentionHours": 48}, "outputs": {"QueueUrl": f"https://sqs/sd-{slug}-queue"}, "granted_at": T0 - 9 * DAY, "request_id": "a" * 16}
    if schedule:
        grants["schedule"] = {"params": {"everyHours": 24}, "outputs": {"ScheduleName": f"sd-{slug}-every"}, "granted_at": T0 - 9 * DAY, "request_id": "a" * 16}
    stack = f"cp-app-{slug}"
    portal.db().update(f"tok#{item['id']}", {"grants": grants, "category": "admin", "backend": {"enabled": True, "function_name": f"sd-{slug}"},
                                             "app_stack": {"stack": stack, "outputs": {"AppRoleArn": f"arn:aws:iam::role/sd-{slug}-app"}}})
    cfn.stacks[stack] = capabilities.render(slug, {k: g["params"] for k, g in grants.items()})
    lam.env[f"sd-{slug}"] = {"OWN": "kept", "CLASS_RES_QUEUE_URL": f"https://sqs/sd-{slug}-queue"}
    lam.roles[f"sd-{slug}"] = f"arn:aws:iam::role/sd-{slug}-app"
    return item["id"]


def token(tid):
    return portal.get_token(tid)


# ---------------------------------------------------------------- 1. pausing keeps the resource, takes the use away
t = capabilities.render("asha", {"queue": {}, "schedule": {}}, paused={"queue", "schedule"})
assert "Queue" in t["Resources"] and t["Resources"]["Schedule"]["Properties"]["State"] == "DISABLED"
statements = t["Resources"]["AppRole"]["Properties"]["Policies"][0]["PolicyDocument"]["Statement"]
assert not any("sqs:SendMessage" in s["Action"] for s in statements), "a paused queue leaves the app role"
assert capabilities.render("asha", {"queue": {}})["Resources"]["Queue"] == t["Resources"]["Queue"], "the queue itself is unchanged (no replacement)"
say("a paused queue keeps its messages but the role loses it; a paused schedule is disabled")

# ---------------------------------------------------------------- 2. spend: measured, priced, stored
asha = granted_app("asha")
cw.per_day = {"NumberOfMessagesSent": 1000, "NumberOfMessagesReceived": 1000, "NumberOfMessagesDeleted": 1000, "NumberOfEmptyReceives": 1000}
by = extras.measure(token(asha), T0)
assert by["queue"] == round(9 * 4000 * extras.PRICES["sqs_request"]), by
assert by["schedule"] > 0 and by["schedule"] == extras._schedule_micro(token(asha), T0)
result = portal.sweep(now=T0)
assert not result["failed"], result
spend = token(asha)["extras"]["spend"]
assert spend["month"] == "2027-03" and spend["micro"] == sum(by.values())
status, data = call("GET", "/api/admin/extras", session=admin)
assert status == 200 and data["available"] and data["apps"][0]["slug"] == "asha" and data["apps"][0]["spend"]["cap_usd"] == 5.0
assert data["class"]["cap_usd"] == 50.0 and not any(g["paused"] for g in data["apps"][0]["grants"])
say("the daily run measures each app's extras from CloudWatch and its schedule's timetable; the teacher sees spend against the caps")

# ---------------------------------------------------------------- 3. warn at 80%, pause at 100%, lift in the new month
cw.per_day = {"NumberOfMessagesSent": 1_200_000}  # 9 days x 1.2M x $0.40/M = $4.32 (+ the schedule): over 80% of $5
portal.sweep(now=T0)
item = token(asha)
assert item["extras"]["warned"] == "2027-03" and not capabilities.paused_ids(item)
assert [e["event"] for e in extras.audit_list()].count("warned") == 1
portal.sweep(now=T0 + 60)
assert [e["event"] for e in extras.audit_list()].count("warned") == 1, "one warning a month"
cw.per_day = {"NumberOfMessagesSent": 2_000_000}  # $7.20: over the cap
calls_before = len(cfn.calls)
result = portal.sweep(now=T0 + 120)
item = token(asha)
assert capabilities.paused_ids(item) == {"queue", "schedule"} and item["grants"]["queue"]["paused"] == "cap", item["grants"]
assert cfn.calls[calls_before:] == [("update_stack", "cp-app-asha")]
assert cfn.stacks["cp-app-asha"]["Resources"]["Schedule"]["Properties"]["State"] == "DISABLED"
assert any("paused (cap)" in line for line in result["extras_changed"]), result
status, data = call("POST", f"/api/admin/tokens/{asha}/extras/queue/resume", {}, admin, now=T0 + 130)
assert status == 409 and "Raise the cap" in data["error"], data
next_month = calendar.timegm((2027, 4, 1, 3, 0, 0))
cw.per_day = {"NumberOfMessagesSent": 10}
portal.sweep(now=next_month)
item = token(asha)
assert not capabilities.paused_ids(item), "a cap pause lifts in the new month"
assert cfn.stacks["cp-app-asha"]["Resources"]["Schedule"]["Properties"]["State"] == "ENABLED"
say("80% sends one warning a month; 100% pauses the app's extras (stack updated); resume is refused over the cap; the new month lifts it")

# ---------------------------------------------------------------- 4. the teacher: pause, resume, cap, class cap
now = next_month + 3600
status, data = call("POST", f"/api/admin/tokens/{asha}/extras/schedule/pause", {}, admin, now=now)
assert status == 200 and token(asha)["grants"]["schedule"]["paused"] == "teacher"
portal.sweep(now=now + 60)
assert token(asha)["grants"]["schedule"]["paused"] == "teacher", "a teacher's pause is not lifted by the daily run"
status, data = call("POST", f"/api/admin/tokens/{asha}/extras/schedule/resume", {}, admin, now=now + 120)
assert status == 200 and not capabilities.paused_ids(token(asha))
status, data = call("POST", f"/api/admin/tokens/{asha}/extras-cap", {"usd": 1000}, admin, now=now)
assert status == 400 and "from 0.5 to 100" in data["error"]
cw.per_day = {"NumberOfMessagesSent": 15_000_000}  # one day of April: $6
portal.sweep(now=now + 200)
assert token(asha)["grants"]["queue"]["paused"] == "cap"
status, data = call("POST", f"/api/admin/tokens/{asha}/extras-cap", {"usd": 20}, admin, now=now + 300)
assert status == 200 and not capabilities.paused_ids(token(asha)), "raising the cap resumes at once"
assert data["apps"][0]["spend"]["cap_usd"] == 20.0 and data["apps"][0]["spend"]["cap_is_default"] is False
status, data = call("POST", "/api/admin/extras/class-cap", {"usd": 1}, admin, now=now + 400)
assert status == 200 and token(asha)["grants"]["queue"]["paused"] == "class_cap", token(asha)["grants"]
status, data = call("POST", "/api/admin/extras/class-cap", {"usd": ""}, admin, now=now + 500)
assert data["class"]["cap_usd"] == 50.0 and not capabilities.paused_ids(token(asha))
events = [e["event"] for e in extras.audit_list()]
assert {"paused", "resumed", "cap_set", "class_cap_set", "warned"} <= set(events)
say("the teacher pauses and resumes one extra, sets an app cap (range checked; raising it resumes) and the class cap; all in the history")

# ---------------------------------------------------------------- 5. revoke one, then move back to a user app
cw.per_day = {}
status, data = call("POST", f"/api/admin/tokens/{asha}/extras/queue/revoke", {}, admin, now=now + 600)
item = token(asha)
assert status == 200 and set(capabilities.grants(item)) == {"schedule"}
assert "Queue" not in cfn.stacks["cp-app-asha"]["Resources"]
assert "CLASS_RES_QUEUE_URL" not in lam.env["sd-asha"] and lam.env["sd-asha"]["OWN"] == "kept"
status, data = call("POST", f"/api/admin/tokens/{asha}/move-to-user", {}, admin, now=now + 700)
item = token(asha)
assert status == 200 and not capabilities.grants(item) and item["category"] == "user" and "app_stack" not in item
assert lam.roles["sd-asha"] == "arn:aws:iam::role/sandbox", "back on the sandbox role before the stack goes"
assert "cp-app-asha" not in cfn.stacks and cfn.calls[-1] == ("delete_stack", "cp-app-asha")
assert not data["apps"]
say("revoking one extra removes it from the stack and its variable; moving back to a user app switches to the sandbox role, then deletes the stack")

# ---------------------------------------------------------------- 6. expiry: paused, then removed 30 days later; revoked: removed
ben = granted_app("ben", days=25)  # expires 5 days after T0
expires = token(ben)["expires_at"]
portal.sweep(now=expires + 60)
assert token(ben)["grants"]["queue"]["paused"] == "expired"
status, data = call("POST", f"/api/admin/tokens/{ben}/extras/queue/resume", {}, admin, now=expires + 120)
assert status == 409 and "Extend the project" in data["error"]
portal.db().update(f"tok#{ben}", {"expires_at": expires + 90 * DAY})  # the teacher extends it
portal.sweep(now=expires + DAY)
assert not capabilities.paused_ids(token(ben)), "an extension brings the extras back"
portal.db().update(f"tok#{ben}", {"expires_at": expires})
portal.sweep(now=expires + extras.REMOVE_AFTER_DAYS * DAY + 1)
assert not capabilities.grants(token(ben)) and "cp-app-ben" not in cfn.stacks
cara = granted_app("cara")
portal.db().update(f"tok#{cara}", {"revoked": True})
portal.sweep(now=T0 + 2 * DAY)
assert not capabilities.grants(token(cara)) and "cp-app-cara" not in cfn.stacks
say("an expired project's extras are paused (an extension resumes them) and removed 30 days later; a revoked project's at once")

# ---------------------------------------------------------------- 7. a busy stack is retried; a stuck function postpones removal
dev = granted_app("dev")
cfn.busy = True
status, data = call("POST", f"/api/admin/tokens/{dev}/extras/queue/pause", {}, admin, now=T0)
assert token(dev)["extras"]["pending"] is True
cfn.busy = False
portal.sweep(now=T0 + 60)
assert token(dev)["extras"]["pending"] is False and "sqs:SendMessage" not in json.dumps(cfn.stacks["cp-app-dev"]["Resources"]["AppRole"])
original = lam.update_function_configuration
lam.update_function_configuration = lambda **kw: (_ for _ in ()).throw(ClientError({"Error": {"Code": "ResourceConflictException", "Message": "busy"}}, "x"))
call("POST", f"/api/admin/tokens/{dev}/move-to-user", {}, admin, now=T0 + 120)
assert "cp-app-dev" in cfn.stacks and token(dev)["extras"]["pending_remove"] == "cp-app-dev", "nothing is deleted while the function still uses the role"
lam.update_function_configuration = original
portal.sweep(now=T0 + 180)
assert "cp-app-dev" not in cfn.stacks and "pending_remove" not in token(dev)["extras"]
say("a pause on a busy stack is finished by the next daily run; a removal waits until the function is off the app role")

# ---------------------------------------------------------------- 8. older platforms: nothing happens
for name in ("PROVISION_ROLE_ARN",):
    os.environ.pop(name)
assert extras.daily(T0) == {"changed": [], "failed": []}
os.environ["PROVISION_ROLE_ARN"] = "arn:aws:iam::role/provision"
say("a platform without provisioning skips the extras run")

print("test_extras.py: all passed")
