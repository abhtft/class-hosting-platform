"""Tests for phase R4 of docs/archive/plans/ADMIN_APPROVAL_PLAN.md: the table, bucket and email extras, proposals, and extras the teacher
adds themselves (their own admin apps). Fake CloudFormation, Lambda and SES; nothing reaches AWS. Run: python tests/test_more_extras.py
"""
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b",
                  DISTRIBUTION_ID="E", DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", SANDBOX_ROLE_ARN="arn:aws:iam::role/sandbox",
                  PROVISION_ROLE_ARN="arn:aws:iam::role/provision", APP_BOUNDARY_ARN="arn:aws:iam::policy/boundary",
                  APP_STACK_PREFIX="cp-app-", BACKEND_ENABLED="true")
os.environ.pop("ALERTS_TOPIC_ARN", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import portal  # noqa: E402
import backends  # noqa: E402
import capabilities  # noqa: E402
import extras  # noqa: E402
import provisioner  # noqa: E402
import resource_requests as rr  # noqa: E402

T0 = 1_800_000_000
ROLE = "arn:aws:iam::role/provision"
SENDER = "class" + chr(64) + "school.test"  # built from parts: no address is written in the repo
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731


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
        if "Table" in template["Resources"]:
            outputs.update(TableName=f"sd-{slug}-table", TableArn=f"arn:aws:dynamodb:table/sd-{slug}-table")
        if "Bucket" in template["Resources"]:
            outputs["BucketName"] = f"sd-{slug}-files-acct"
        if "EmailFrom" in template["Outputs"]:
            outputs["EmailFrom"] = template["Outputs"]["EmailFrom"]["Value"]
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




class FakeSes:
    def __init__(self):
        self.verified = set()

    def get_email_identity(self, EmailIdentity):
        if EmailIdentity not in self.verified and EmailIdentity != "unknown.test":
            raise aws_error("NotFoundException", "not found")
        return {"VerifiedForSendingStatus": EmailIdentity in self.verified}


cfn, lam, ses = FakeCloudFormation(), FakeLambda(), FakeSes()
provisioner._clients.update(cloudformation=cfn, sesv2=ses)
backends._clients["lambda"] = lam

salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("correct horse", salt)),
    "secret": portal.b64(b"0" * 32)})


def call(method, path, body=None, session=None, now=T0):
    if session == "ADMIN":
        session = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"}, now=now)[1]["session"]
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


GOOD = {"goal": "Keep each visitor's saved lists", "why_needed": "The lists must outlive the page"}

# ---------------------------------------------------------------- 1. the templates (pure)
t = capabilities.render("asha", {"table": {}, "bucket": {"keepDays": 30}, "email": {}}, email_from=SENDER)
assert {r["Type"] for r in t["Resources"].values()} <= capabilities.ALLOWED_TYPES
table, bucket = t["Resources"]["Table"], t["Resources"]["Bucket"]
assert table["DeletionPolicy"] == "Retain" == bucket["DeletionPolicy"] and table["UpdateReplacePolicy"] == "Retain" == bucket["UpdateReplacePolicy"], "data is kept"
assert table["Properties"]["BillingMode"] == "PAY_PER_REQUEST" and table["Properties"]["SSESpecification"]["SSEEnabled"] is True
bp = bucket["Properties"]
assert all(bp["PublicAccessBlockConfiguration"].values()) and bp["OwnershipControls"]["Rules"][0]["ObjectOwnership"] == "BucketOwnerEnforced"
assert bp["LifecycleConfiguration"]["Rules"][0]["ExpirationInDays"] == 30 and "AES256" in json.dumps(bp["BucketEncryption"])
assert t["Resources"]["BucketPolicy"]["Properties"]["PolicyDocument"]["Statement"][0]["Condition"] == {"Bool": {"aws:SecureTransport": "false"}}
statements = t["Resources"]["AppRole"]["Properties"]["Policies"][0]["PolicyDocument"]["Statement"]
dyn = [s for s in statements if "dynamodb:GetItem" in s["Action"]][0]
assert dyn["Resource"] == {"Fn::GetAtt": ["Table", "Arn"]} and "dynamodb:DeleteTable" not in dyn["Action"]
mail = [s for s in statements if "ses:SendEmail" in s["Action"]][0]
assert mail["Condition"] == {"StringEquals": {"ses:FromAddress": SENDER}}, "only from the teacher's address"
assert t["Outputs"]["EmailFrom"]["Value"] == SENDER
try:
    capabilities.render("asha", {"email": {}})
    raise AssertionError("email without a sender")
except ValueError:
    pass
p = capabilities.render("asha", {"table": {}, "bucket": {}, "email": {}}, paused={"table", "bucket", "email"}, email_from=SENDER)
actions = json.dumps(p["Resources"]["AppRole"]["Properties"]["Policies"][0]["PolicyDocument"]["Statement"])
assert "dynamodb:" not in actions and "s3:" not in actions and "ses:" not in actions and "Table" in p["Resources"] and "Bucket" in p["Resources"]
assert provisioner.check([{"id": "Table", "type": "AWS::DynamoDB::Table", "action": "Remove", "replacement": ""}])
assert provisioner.check([{"id": "Bucket", "type": "AWS::S3::Bucket", "action": "Modify", "replacement": "True"}])
item = {"grants": {"table": {"params": {}, "outputs": {"TableName": "sd-a-table"}}, "bucket": {"params": {}, "outputs": {"BucketName": "sd-a-files-1"}},
                   "email": {"params": {}, "outputs": {"EmailFrom": SENDER}}}}
assert capabilities.env_for(item) == {"CLASS_RES_TABLE": "sd-a-table", "CLASS_RES_BUCKET": "sd-a-files-1", "CLASS_RES_EMAIL_FROM": SENDER}
say("table and bucket: encrypted, private, kept when removed, permissions on their own ARN; email only from the teacher's address; pause takes each away")

# ---------------------------------------------------------------- portal setup
status, data = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha", "slug": "asha"}, "ADMIN")
token_value, token_id = data["token"], data["item"]["id"]
portal.db().update(f"tok#{token_id}", {"backend": {"enabled": True, "function_name": "sd-asha", "state": "ready"}})
student = call("POST", "/api/student/login", {"token": token_value})[1]["session"]

# ---------------------------------------------------------------- 2. email: off until a verified sender is set
status, data = call("GET", "/api/student/resource-requests", session=student)
ids = {c["id"] for c in data["capabilities"]}
assert {"table", "bucket", "proposal"} <= ids and "email" not in ids, ids
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "email"}], "justification": GOOD}, student)
assert status == 400 and "sender" in data["error"], data
status, data = call("POST", "/api/admin/extras/email-sender", {"address": "not an address"}, "ADMIN")
assert status == 400
status, data = call("POST", "/api/admin/extras/email-sender", {"address": SENDER}, "ADMIN")
assert status == 409 and "Verify" in data["error"], data
ses.verified.add("school.test")  # the domain is verified
status, data = call("POST", "/api/admin/extras/email-sender", {"address": SENDER}, "ADMIN")
assert status == 200 and data["email_sender"] == SENDER, data
assert not any(SENDER in json.dumps(e) for e in extras.audit_list()), "the address is not written into the history"
status, data = call("GET", "/api/student/resource-requests", session=student)
assert "email" in {c["id"] for c in data["capabilities"]}
say("email is not offered until the teacher sets a sender SES has verified (address or domain); the history does not hold the address")

# ---------------------------------------------------------------- 3. proposals: read by the teacher, never create anything
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "proposal", "proposal": {"service": "Amazon Rekognition"}}], "justification": GOOD}, student)
assert status == 400 and "what it would do" in data["error"], data
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "proposal", "proposal": {"service": "Amazon Rekognition", "what": "Tag the photos visitors upload"}}],
                                                              "justification": GOOD, "drafted_by": "ai"}, student, now=T0 + 10)
assert status == 201, data
pid = data["request"]["id"]
assert not cfn.calls, "a proposal plans nothing"
status, data = call("GET", "/api/admin/resource-requests", session="ADMIN", now=T0 + 11)
w = [x for x in data["waiting"] if x["id"] == pid][0]
assert w["plan"] is None and w["items"][0]["kind"] == "proposal" and w["items"][0]["proposal"]["service"] == "Amazon Rekognition"
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{pid}/approve", {"items": [{"capability": "proposal"}], "reason": "noted for next term"}, "ADMIN", now=T0 + 12)
assert status == 200 and data["outcome"] == "approved", data
item = portal.get_token(token_id)
assert (item.get("category") or "user") == "user" and not capabilities.grants(item), "a proposal changes nothing"
assert "proposal_noted" in [e["event"] for e in extras.audit_list()]
say("a proposal needs a service and what it would do; the teacher reads it and can note it; nothing is planned or switched on")

# ---------------------------------------------------------------- 4. the teacher adds a table and e-mail themselves
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests", {"items": [{"capability": "table"}, {"capability": "email"}], "justification": {"goal": "My own demo app"}}, "ADMIN", now=T0 + 20)
assert status == 201 and data["request"]["drafted_by"] == "teacher", data
tid = data["request"]["id"]
template = json.loads(cfn.calls[-1][1]["TemplateBody"])
assert "Table" in template["Resources"] and template["Outputs"]["EmailFrom"]["Value"] == SENDER
call("GET", "/api/admin/resource-requests", session="ADMIN", now=T0 + 21)
status, data = call("GET", "/api/admin/resource-requests", session="ADMIN", now=T0 + 22)
w = [x for x in data["waiting"] if x["id"] == tid][0]
assert w["plan"]["status"] == "ready" and any("SES" in line for line in w["plan"]["permissions"])
status, data = call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{tid}/approve", {"plan_id": w["plan"]["plan_id"]}, "ADMIN", now=T0 + 23)
assert status == 200 and data["outcome"] == "provisioning", data
call("GET", "/api/admin/resource-requests", session="ADMIN", now=T0 + 24)
call("GET", "/api/admin/resource-requests", session="ADMIN", now=T0 + 25)
item = portal.get_token(token_id)
assert set(capabilities.grants(item)) == {"table", "email"} and item["category"] == "admin"
assert lam.env["sd-asha"]["CLASS_RES_TABLE"] == "sd-asha-table" and lam.env["sd-asha"]["CLASS_RES_EMAIL_FROM"] == SENDER
status, data = call("POST", "/api/admin/extras/email-sender", {"address": ""}, "ADMIN", now=T0 + 26)
assert status == 409 and "Revoke" in data["error"], "the sender cannot be cleared while an app sends from it"
say("the teacher adds extras to a project (their own app) through the same request, plan and approval; the app gets CLASS_RES_TABLE and CLASS_RES_EMAIL_FROM")

# ---------------------------------------------------------------- 5. a bucket, then revoking the table keeps it in the account
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "bucket", "params": {"keepDays": 400}}], "justification": GOOD}, student, now=T0 + 30)
assert status == 400 and "must be from" in data["error"]
status, data = call("POST", "/api/student/resource-requests", {"items": [{"capability": "bucket", "params": {"keepDays": 14}}], "justification": GOOD}, student, now=T0 + 30)
bid = data["request"]["id"]
call("GET", "/api/admin/resource-requests", session="ADMIN", now=T0 + 31)
status, data = call("GET", "/api/admin/resource-requests", session="ADMIN", now=T0 + 32)
w = [x for x in data["waiting"] if x["id"] == bid][0]
assert {c["type"] for c in w["plan"]["changes"] if c["action"] == "Add"} == {"AWS::S3::Bucket", "AWS::S3::BucketPolicy"}, w["plan"]["changes"]
call("POST", f"/api/admin/tokens/{token_id}/resource-requests/{bid}/approve", {"plan_id": w["plan"]["plan_id"]}, "ADMIN", now=T0 + 33)
call("GET", "/api/student/resource-requests", session=student, now=T0 + 34)
status, data = call("GET", "/api/student/resource-requests", session=student, now=T0 + 35)
assert {g["capability"] for g in data["extras"]["grants"]} == {"table", "email", "bucket"}
assert lam.env["sd-asha"]["CLASS_RES_BUCKET"] == "sd-asha-files-acct"


def update_stack(**kw):
    cfn.calls.append(("update_stack", kw))
    cfn.stacks[kw["StackName"]]["template"] = json.loads(kw["TemplateBody"])


cfn.update_stack = update_stack
status, data = call("POST", f"/api/admin/tokens/{token_id}/extras/table/revoke", {}, "ADMIN", now=T0 + 40)
assert status == 200 and "Table" not in cfn.stacks["cp-app-asha"]["template"]["Resources"], "the table leaves the stack (Retain keeps it in the account)"
assert "CLASS_RES_TABLE" not in lam.env["sd-asha"] and lam.env["sd-asha"]["CLASS_RES_BUCKET"]
say("a bucket with a lifecycle in range and a TLS-only policy; revoking the table takes it out of the stack and the variables")

print("test_more_extras.py: all passed")
