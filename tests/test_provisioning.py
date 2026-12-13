"""Tests for phase R2 of docs/archive/plans/ADMIN_APPROVAL_PLAN.md: teacher-approved AWS resources in an app's own stack.

lambda/capabilities.py (the template of an app stack), lambda/provisioner.py (change sets bound to a plan id) and their use in
lambda/resource_requests.py, against a fake CloudFormation and a fake Lambda. Nothing reaches AWS. Run: python tests/test_provisioning.py
"""
import copy
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", SANDBOX_ROLE_ARN="arn:aws:iam::role/sandbox")
os.environ.pop("ALERTS_TOPIC_ARN", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import portal  # noqa: E402
import backends  # noqa: E402
import capabilities  # noqa: E402
import provisioner  # noqa: E402
import resource_requests as rr  # noqa: E402

T0 = 1_800_000_000
DAY = portal.DAY
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
ROLE = "arn:aws:iam::role/provision"
BOUNDARY = "arn:aws:iam::policy/boundary"


def say(text):
    print(f"  ok  {text}")


# ---------------------------------------------------------------- fakes
class ClientError(Exception):
    pass


from botocore.exceptions import ClientError  # noqa: E402,F811


def aws_error(code, message):
    return ClientError({"Error": {"Code": code, "Message": message}}, "op")


class FakeCloudFormation:
    """Change sets are planned on the first describe, and a stack finishes on the second describe_stacks after execute."""

    def __init__(self):
        self.stacks, self.change_sets, self.calls = {}, {}, []
        self.fail_next_stack = False
        self.extra_change = None  # a change CloudFormation "adds" to the next plan (to test the type check)

    def describe_stacks(self, StackName):
        s = self.stacks.get(StackName)
        if not s:
            raise aws_error("ValidationError", f"Stack with id {StackName} does not exist")
        if s["status"].endswith("_IN_PROGRESS") and s.get("polls", 0) >= 1:
            s["status"] = "ROLLBACK_COMPLETE" if s.get("fail") else s["status"].replace("_IN_PROGRESS", "_COMPLETE")
        s["polls"] = s.get("polls", 0) + 1
        outputs = [{"OutputKey": k, "OutputValue": v} for k, v in s.get("outputs", {}).items()]
        return {"Stacks": [{"StackStatus": s["status"], "StackStatusReason": "fake failure" if s.get("fail") else "", "Outputs": outputs}]}

    def create_change_set(self, **kw):
        self.calls.append(("create_change_set", kw))
        assert kw["RoleARN"] == ROLE and kw["Capabilities"] == ["CAPABILITY_NAMED_IAM"]
        cid = f"arn:cs/{kw['ChangeSetName']}"
        self.change_sets[cid] = {"kw": kw, "polls": 0, "extra": self.extra_change}
        self.extra_change = None
        return {"Id": cid}

    def _changes(self, cs):
        template = json.loads(cs["kw"]["TemplateBody"])
        current = (self.stacks.get(cs["kw"]["StackName"]) or {}).get("template", {"Resources": {}})["Resources"]
        out = []
        for logical, res in template["Resources"].items():
            action = "Modify" if logical in current else "Add"
            if action == "Modify" and current[logical] == res:
                continue
            out.append({"ResourceChange": {"Action": action, "LogicalResourceId": logical, "ResourceType": res["Type"], "Replacement": "False" if action == "Modify" else ""}})
        for logical, res in current.items():
            if logical not in template["Resources"]:
                out.append({"ResourceChange": {"Action": "Remove", "LogicalResourceId": logical, "ResourceType": res["Type"]}})
        if cs["extra"]:
            out.append({"ResourceChange": cs["extra"]})
        return out

    def describe_change_set(self, ChangeSetName):
        cs = self.change_sets[ChangeSetName]
        cs["polls"] += 1
        if cs["polls"] == 1:
            return {"Status": "CREATE_IN_PROGRESS"}
        changes = self._changes(cs)
        if not changes:
            return {"Status": "FAILED", "StatusReason": "The submitted information didn't contain changes."}
        return {"Status": "CREATE_COMPLETE", "Changes": changes}

    def execute_change_set(self, ChangeSetName):
        self.calls.append(("execute_change_set", ChangeSetName))
        cs = self.change_sets[ChangeSetName]
        kw = cs["kw"]
        template = json.loads(kw["TemplateBody"])
        slug = kw["StackName"].rsplit("-app-", 1)[1]
        outputs = {"AppRoleArn": f"arn:aws:iam::role/sd-{slug}-app"}
        if "Queue" in template["Resources"]:
            outputs.update(QueueUrl=f"https://sqs.example/sd-{slug}-queue", QueueArn=f"arn:aws:sqs:sd-{slug}-queue")
        if "Schedule" in template["Resources"]:
            outputs["ScheduleName"] = f"sd-{slug}-every"
        self.stacks[kw["StackName"]] = {"status": "CREATE_IN_PROGRESS" if kw["ChangeSetType"] == "CREATE" else "UPDATE_IN_PROGRESS",
                                        "template": template, "outputs": outputs, "fail": self.fail_next_stack}
        self.fail_next_stack = False


class FakeLambda:
    def __init__(self):
        self.env, self.roles, self.calls = {}, {}, []

    def get_function_configuration(self, FunctionName):
        return {"Environment": {"Variables": dict(self.env.get(FunctionName, {}))}}

    def update_function_configuration(self, FunctionName, **kw):
        self.calls.append((FunctionName, kw))
        if "Environment" in kw:
            self.env[FunctionName] = dict(kw["Environment"]["Variables"])
        if "Role" in kw:
            self.roles[FunctionName] = kw["Role"]


cfn, lam = FakeCloudFormation(), FakeLambda()
provisioner._clients["cloudformation"] = cfn
backends._clients["lambda"] = lam

# ---------------------------------------------------------------- 1. the template of an app stack (pure)
os.environ.update(APP_BOUNDARY_ARN=BOUNDARY)
t = capabilities.render("asha", {"queue": {"retentionHours": 2}, "schedule": {"everyHours": 1}})
types = {r["Type"] for r in t["Resources"].values()}
assert types <= capabilities.ALLOWED_TYPES, types
roles = [r for r in t["Resources"].values() if r["Type"] == "AWS::IAM::Role"]
assert len(roles) == 2 and all(r["Properties"]["PermissionsBoundary"] == BOUNDARY for r in roles), "every role carries the boundary"
assert all(r["Properties"]["RoleName"].startswith("sd-asha-") for r in roles)
app = t["Resources"]["AppRole"]["Properties"]
statements = app["Policies"][0]["PolicyDocument"]["Statement"]
assert not any(s["Resource"] == "*" for s in statements), "no wildcard resource"
queue_stmt = [s for s in statements if any(a.startswith("sqs:") for a in s["Action"])][0]
assert queue_stmt["Resource"] == {"Fn::GetAtt": ["Queue", "Arn"]}, "the queue permission is on that one queue"
assert t["Resources"]["Queue"]["Properties"]["MessageRetentionPeriod"] == 7200 and t["Resources"]["Queue"]["Properties"]["SqsManagedSseEnabled"] is True
assert t["Resources"]["Schedule"]["Properties"]["ScheduleExpression"] == "rate(1 hour)"
assert capabilities.render("asha", {"schedule": {"everyHours": 6}})["Resources"]["Schedule"]["Properties"]["ScheduleExpression"] == "rate(6 hours)"
sched_role = t["Resources"]["ScheduleRole"]["Properties"]["Policies"][0]["PolicyDocument"]["Statement"][0]
assert sched_role["Action"] == "lambda:InvokeFunction" and "function:sd-asha}" not in json.dumps(sched_role) and "function:sd-asha" in json.dumps(sched_role)
assert capabilities.render("asha", {"queue": {}}) == capabilities.render("asha", {"queue": {}}), "same input, same template"
say("an app stack: only the catalogue types, every role under the boundary and named sd-<slug>-*, each permission on its own resource, encrypted queue")

# ---------------------------------------------------------------- 2. the checks on a plan
assert provisioner.check([{"id": "X", "type": "AWS::EC2::Instance", "action": "Add", "replacement": ""}])
assert provisioner.check([{"id": "Queue", "type": "AWS::SQS::Queue", "action": "Remove", "replacement": ""}])
assert provisioner.check([{"id": "Queue", "type": "AWS::SQS::Queue", "action": "Modify", "replacement": "True"}])
assert not provisioner.check([{"id": "Queue", "type": "AWS::SQS::Queue", "action": "Modify", "replacement": "False"}])
assert provisioner.plan_id("a", []) != provisioner.plan_id("b", []) and len(provisioner.plan_id("a", [])) == 16
say("a plan is blocked by a type outside the catalogue, or by removing or replacing a queue (its messages)")

# ---------------------------------------------------------------- portal setup
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"0" * 32)})


def call(method, path, body=None, session=None, now=T0):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]
status, data = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha", "slug": "asha"}, admin)
token_value, token_id = data["token"], data["item"]["id"]
student = call("POST", "/api/student/login", {"token": token_value})[1]["session"]
GOOD = {"goal": "Send a reminder to each signed-up visitor every morning", "why_needed": "The page cannot run when nobody has it open"}

# ---------------------------------------------------------------- 3. without provisioning: not offered, refused
for name in ("PROVISION_ROLE_ARN", "APP_STACK_PREFIX"):
    os.environ.pop(name, None)
status, data = call("GET", "/api/student/resource-requests", session=student)
assert "queue" not in {c["id"] for c in data["capabilities"]}
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "queue"}], "justification": GOOD}, student)
assert status == 400 and "not offered" in data["error"], data
os.environ.update(PROVISION_ROLE_ARN=ROLE, APP_STACK_PREFIX="cp-app-")
say("an older platform (no provision role) neither offers nor accepts AWS capabilities")

# ---------------------------------------------------------------- 4. a queue: needs the backend; planned, not run
status, data = call("GET", "/api/student/resource-requests", session=student)
caps = {c["id"]: c for c in data["capabilities"]}
assert caps["queue"]["kind"] == "aws" and caps["queue"]["on"] is False and caps["queue"]["params"][0]["maximum"] == 336
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "queue"}], "justification": GOOD}, student)
assert status == 400 and "needs Backend function" in data["error"], data
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "queue", "params": {"retentionHours": 500}}, {"capability": "backend"}], "justification": GOOD}, student)
assert status == 400 and "must be from" in data["error"]
assert not cfn.calls, "a refused request plans nothing"
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "backend"}, {"capability": "queue", "params": {"retentionHours": 48}}],
                                                              "justification": GOOD, "drafted_by": "ai"}, student)
assert status == 201, data
qid = data["request"]["id"]
assert [c[0] for c in cfn.calls] == ["create_change_set"] and cfn.calls[0][1]["StackName"] == "cp-app-asha" and cfn.calls[0][1]["ChangeSetType"] == "CREATE"
say("a queue needs the backend (asked in the same request is fine); a good request creates a change set and runs nothing")

# ---------------------------------------------------------------- 5. the teacher sees the plan once CloudFormation has made it
status, data = call("GET", "/api/admin/resource-requests", session=admin)
w = data["waiting"][0]
assert w["plan"]["status"] == "creating" and w["plan"]["plan_id"] is None
status, data = call("GET", "/api/admin/resource-requests", session=admin)
w = data["waiting"][0]
plan = w["plan"]
assert plan["status"] == "ready" and len(plan["plan_id"]) == 16 and not plan["problems"]
assert {(c["action"], c["type"]) for c in plan["changes"]} == {("Add", "AWS::SQS::Queue"), ("Add", "AWS::IAM::Role")}
assert any("sd-asha-queue" in line for line in plan["permissions"])
queue_item = [i for i in w["items"] if i["capability"] == "queue"][0]
assert queue_item["kind"] == "aws" and queue_item["params"][0]["asked"] == 48
say("the teacher's list moves the plan on: what will be created and what the app may do, with a plan id")

# ---------------------------------------------------------------- 6. approval is bound to the plan id
backends_calls = []
backends.set_backend = lambda it, body, now: backends_calls.append(body) or portal.db().update(it["pk"], {"backend": {**(portal.db().get(it["pk"]).get("backend") or {}), **body}})
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{qid}/approve", {}, admin)
assert status == 409 and "not the current plan" in data["error"], data
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{qid}/approve", {"plan_id": "0" * 16}, admin)
assert status == 409
assert not backends_calls and "execute_change_set" not in [c[0] for c in cfn.calls], "a refused approval changes nothing"
# CloudFormation's change set no longer matches what was shown (it is re-described and re-hashed before it runs)
cs = cfn.change_sets[f"arn:cs/rr-{qid}-1"]
cs["extra"] = {"Action": "Add", "LogicalResourceId": "Sneaky", "ResourceType": "AWS::SQS::Queue"}
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{qid}/approve", {"plan_id": plan["plan_id"]}, admin)
assert status == 409 and "changed since it was shown" in data["error"], data
cs["extra"] = None
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{qid}/approve", {"plan_id": plan["plan_id"]}, admin)
assert status == 200 and data["outcome"] == "provisioning", data
assert backends_calls == [{"enabled": True}], "the feature in the same request is switched on through its own save function"
assert "execute_change_set" in [c[0] for c in cfn.calls]
say("approval needs the plan id the teacher saw and a change set that still hashes to it; then the features switch on and the plan runs")

# ---------------------------------------------------------------- 7. the stack finishes: grant, role, variables, admin app
portal.db().update(f"tok#{token_id}", {"backend": {"enabled": True, "function_name": "sd-asha", "state": "ready"}})
lam.env["sd-asha"] = {"MY_KEY": "kept"}
status, data = call("GET", "/api/student/resource-requests", session=student)
assert data["requests"][0]["state"] == "provisioning"
status, data = call("GET", "/api/student/resource-requests", session=student)
mine = data["requests"][0]
assert mine["state"] == "approved", mine
assert data["category"] == "admin"
item = portal.get_token(token_id)
assert item["grants"]["queue"]["params"] == {"retentionHours": 48} and item["grants"]["queue"]["outputs"]["QueueUrl"].endswith("sd-asha-queue")
assert lam.roles["sd-asha"] == "arn:aws:iam::role/sd-asha-app", "the function now runs as the app's own role"
assert lam.env["sd-asha"] == {"MY_KEY": "kept", "CLASS_RES_QUEUE_URL": "https://sqs.example/sd-asha-queue"}, lam.env["sd-asha"]
assert capabilities.role_for(item) == "arn:aws:iam::role/sd-asha-app" and capabilities.env_for(item)["CLASS_RES_QUEUE_URL"]
assert capabilities.reserved_name(item, "CLASS_RES_QUEUE_URL") and not capabilities.reserved_name(item, "MY_KEY")
os.environ["BACKEND_ENABLED"] = "true"
try:
    backends.set_env(item, "CLASS_RES_QUEUE_URL", "x", T0)
    raise AssertionError("a granted resource's variable cannot be overwritten by the student")
except portal.PortalError as e:
    assert e.status == 400 and "granted" in str(e), e
say("when the stack is done: the grant and its outputs are stored, the function runs as sd-<slug>-app with CLASS_RES_QUEUE_URL, the student's own variables stay")

# ---------------------------------------------------------------- 8. adjust: a new plan, approved again; the queue is kept
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "schedule", "params": {"everyHours": 1}}], "justification": GOOD}, student, now=T0 + 60)
assert status == 201, data
sid = data["request"]["id"]
assert cfn.calls[-1][1]["ChangeSetType"] == "UPDATE"
assert set(json.loads(cfn.calls[-1][1]["TemplateBody"])["Resources"]) == {"Queue", "AppRole", "ScheduleRole", "Schedule"}, "the plan keeps what is granted"
call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 61)
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{sid}/approve", {"items": [{"capability": "schedule", "params": {"everyHours": 6}}], "reason": "every 6 hours is enough"}, admin, now=T0 + 62)
assert status == 202 and data["outcome"] == "replanned", data
assert json.loads(cfn.calls[-1][1]["TemplateBody"])["Resources"]["Schedule"]["Properties"]["ScheduleExpression"] == "rate(6 hours)"
call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 63)
status, data = call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 64)
w = [x for x in data["waiting"] if x["id"] == sid][0]
assert w["plan"]["status"] == "ready"
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{sid}/approve", {"plan_id": w["plan"]["plan_id"]}, admin, now=T0 + 65)
assert status == 200 and data["outcome"] == "provisioning", data
call("GET", "/api/student/resource-requests", session=student, now=T0 + 66)
status, data = call("GET", "/api/student/resource-requests", session=student, now=T0 + 67)
mine = [r for r in data["requests"] if r["id"] == sid][0]
assert mine["state"] == "approved" and mine["answer"]["adjusted"] is True and mine["items"][0]["params"] == {"everyHours": 6}
item = portal.get_token(token_id)
assert set(item["grants"]) == {"queue", "schedule"} and item["grants"]["schedule"]["params"] == {"everyHours": 6}
assert item["grants"]["queue"]["request_id"] == qid, "the earlier grant keeps its own request"
assert lam.env["sd-asha"]["CLASS_RES_SCHEDULE"] == "every 6 hours"
say("an adjustment makes a new plan the teacher approves again; the schedule is added and the queue kept")

# ---------------------------------------------------------------- 9. a stack that fails, and a blocked plan
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "queue", "params": {"retentionHours": 24}}], "justification": GOOD}, student, now=T0 + 100)
fid = data["request"]["id"]
call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 101)
status, data = call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 102)
w = [x for x in data["waiting"] if x["id"] == fid][0]
cfn.fail_next_stack = True
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{fid}/approve", {"plan_id": w["plan"]["plan_id"]}, admin, now=T0 + 103)
assert status == 200 and data["outcome"] == "provisioning", data
call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 104)
status, data = call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 105)
failed = [x for x in data["recent"] if x["id"] == fid][0]
assert failed["state"] == "failed" and "ROLLBACK_COMPLETE" in failed["error"]
assert portal.get_token(token_id)["grants"]["queue"]["params"] == {"retentionHours": 48}, "a failed stack changes no grant"

cfn.stacks["cp-app-asha"]["status"] = "UPDATE_COMPLETE"
cfn.extra_change = {"Action": "Add", "LogicalResourceId": "Box", "ResourceType": "AWS::EC2::Instance"}
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "queue", "params": {"retentionHours": 12}}], "justification": GOOD}, student, now=T0 + 200)
bid = data["request"]["id"]
call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 201)
status, data = call("GET", "/api/admin/resource-requests", session=admin, now=T0 + 202)
w = [x for x in data["waiting"] if x["id"] == bid][0]
assert w["plan"]["problems"] and "AWS::EC2::Instance" in w["plan"]["problems"][0]
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{bid}/approve", {"plan_id": w["plan"]["plan_id"]}, admin, now=T0 + 203)
assert status == 409 and "blocked" in data["error"], data
say("a stack that fails marks the request failed and changes no grant; a plan with a foreign type cannot be approved")

print("test_provisioning.py: all passed")
