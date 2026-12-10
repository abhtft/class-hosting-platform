"""AWS capabilities a teacher can grant one app (phase R2 of docs/future/ADMIN_APPROVAL_PLAN.md): what each one creates, and the
CloudFormation template of an app's own stack.

Every granted capability lives in one small stack per app, `<platform stack>-app-<slug>`, made only from the fragments below:
nothing an AI or a student writes ever becomes a template. The stack always holds the app's own execution role `sd-<slug>-app`
(under the `StudentExtendedBoundary` permission boundary) with one statement per granted resource, on that resource's own ARN.

  schedule   an EventBridge Scheduler schedule that calls the app's backend every N hours (its own invoke role, same boundary)
  queue      one SQS queue (encrypted, retention in hours) the backend can send to and read from
  table      (R4) one DynamoDB table, on demand, key pk + sk (strings), encrypted; kept in the account when revoked
  bucket     (R4) one private S3 bucket (encrypted, TLS only, files deleted after N days); kept in the account when revoked
  email      (R4) sending e-mail through SES from the one address the teacher verified (no resource; off until it is set)

The backend learns the names from environment variables (`CLASS_RES_*`), so the student's code never holds an ARN or a key.
"""
import json
import os

import platform_settings

ROLE_SUFFIX = "-app"
STACK_INFIX = "-app-"

# id -> what the student and the teacher read, and the numbers that may be asked for (request name -> registry key)
AWS_CATALOGUE = {
    "schedule": {"title": "Timetable (schedule)", "service": "Amazon EventBridge Scheduler",
                 "what": "Calls the app's backend every N hours with the event {\"class_schedule\": {\"name\": \"every\"}}.",
                 "params": {"everyHours": "capabilities.scheduleEveryHours"}, "needs": ["backend"]},
    "queue": {"title": "Message queue", "service": "Amazon SQS",
              "what": "One private queue the backend can send messages to and read them back from (CLASS_RES_QUEUE_URL).",
              "params": {"retentionHours": "capabilities.queueRetentionHours"}, "needs": ["backend"]},
    "table": {"title": "Database table", "service": "Amazon DynamoDB",
              "what": "One private table (on demand; key pk and sk, both text) the backend reads and writes (CLASS_RES_TABLE). Kept if revoked.",
              "params": {}, "needs": ["backend"]},
    "bucket": {"title": "File bucket", "service": "Amazon S3",
               "what": "One private bucket for files the backend stores and reads (CLASS_RES_BUCKET); files are deleted after N days. Kept if revoked.",
               "params": {"keepDays": "capabilities.bucketKeepDays"}, "needs": ["backend"]},
    "email": {"title": "Send e-mail", "service": "Amazon SES",
              "what": "The backend may send e-mail from the class address the teacher verified (CLASS_RES_EMAIL_FROM). Offered only once the teacher set one.",
              "params": {}, "needs": ["backend"]},
}
DEFAULT_EVERY_HOURS = platform_settings.default("capabilities.scheduleEveryHours")
DEFAULT_RETENTION_HOURS = platform_settings.default("capabilities.queueRetentionHours")
DEFAULT_KEEP_DAYS = platform_settings.default("capabilities.bucketKeepDays")

# The only resource types an app stack may contain. A change set with any other type is refused before the teacher sees it.
ALLOWED_TYPES = {"AWS::IAM::Role", "AWS::SQS::Queue", "AWS::Scheduler::Schedule", "AWS::DynamoDB::Table", "AWS::S3::Bucket", "AWS::S3::BucketPolicy"}
# Types that hold data: a plan that would replace or remove one is refused (the same idea as the installer's STATEFUL list).
STATEFUL_TYPES = {"AWS::SQS::Queue", "AWS::DynamoDB::Table", "AWS::S3::Bucket"}
ENV_NAMES = ("CLASS_RES_QUEUE_URL", "CLASS_RES_SCHEDULE", "CLASS_RES_TABLE", "CLASS_RES_BUCKET", "CLASS_RES_EMAIL_FROM")
# grant output -> the variable the backend reads it from
ENV_OF = {("queue", "QueueUrl"): "CLASS_RES_QUEUE_URL", ("table", "TableName"): "CLASS_RES_TABLE",
          ("bucket", "BucketName"): "CLASS_RES_BUCKET", ("email", "EmailFrom"): "CLASS_RES_EMAIL_FROM"}


def available():
    """The platform was deployed with the provisioning pieces (the role and the boundary). False on older stacks."""
    return bool(os.environ.get("PROVISION_ROLE_ARN") and os.environ.get("APP_BOUNDARY_ARN") and os.environ.get("APP_STACK_PREFIX"))


def stack_name(slug):
    return f"{os.environ.get('APP_STACK_PREFIX', 'class-platform' + STACK_INFIX)}{slug}"


def role_name(slug):
    return f"sd-{slug}{ROLE_SUFFIX}"


def paused_ids(item):
    """The granted capabilities that are paused now (by the teacher, a spending cap, or an expired project): phase R3, extras.py."""
    return {cid for cid, g in grants(item).items() if g.get("paused")}


def grants(item):
    """The capabilities granted to this app: {id: {params, outputs, granted_at, request_id}}."""
    return dict(item.get("grants") or {})


def granted_params(item):
    return {cid: dict(g.get("params") or {}) for cid, g in grants(item).items()}


def role_for(item):
    """The execution role an app's function should run with: its own role once a capability is active, else the shared sandbox role."""
    arn = ((item.get("app_stack") or {}).get("outputs") or {}).get("AppRoleArn")
    return arn or os.environ["SANDBOX_ROLE_ARN"]


def env_for(item):
    """The variables the app's functions get for their granted resources (none until a grant is active)."""
    out = {}
    g = grants(item)
    for (cid, output), name in ENV_OF.items():
        if cid in g and (g[cid].get("outputs") or {}).get(output):
            out[name] = g[cid]["outputs"][output]
    if "schedule" in g:
        out["CLASS_RES_SCHEDULE"] = f"every {g['schedule']['params'].get('everyHours', DEFAULT_EVERY_HOURS)} hours"
    return out


def reserved_name(item, name):
    return name in ENV_NAMES and name in env_for(item)


# ---------------------------------------------------------------- the app stack's template

def _sub(text):
    return {"Fn::Sub": text}


def _rate(hours):
    hours = int(hours)
    return "rate(1 hour)" if hours == 1 else f"rate({hours} hours)"


def render(slug, wanted, paused=(), email_from=""):
    """The whole template of an app stack for the capabilities in `wanted` ({id: params}). Pure: no AWS call, same input, same output.

    A capability in `paused` keeps its resource (and its data) but loses its use: a paused queue's statement leaves the app role, a
    paused schedule is DISABLED. Pausing therefore never removes or replaces anything. A table and a bucket are kept in the account
    when they leave the stack (DeletionPolicy Retain): their data is deleted only by the teacher, from the terminal."""
    paused = set(paused or ())
    tags = [{"Key": "class:app", "Value": slug}, {"Key": "managed-by", "Value": "student-deploy"}]
    boundary = os.environ.get("APP_BOUNDARY_ARN", "")
    function_arn = _sub(f"arn:${{AWS::Partition}}:lambda:${{AWS::Region}}:${{AWS::AccountId}}:function:sd-{slug}")
    statements = [{"Effect": "Allow", "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
                   "Resource": _sub(f"arn:${{AWS::Partition}}:logs:${{AWS::Region}}:${{AWS::AccountId}}:log-group:/aws/lambda/sd-{slug}*:*")}]
    resources, outputs = {}, {}
    if "queue" in wanted:
        hours = int(wanted["queue"].get("retentionHours", DEFAULT_RETENTION_HOURS))
        resources["Queue"] = {"Type": "AWS::SQS::Queue", "Properties": {
            "QueueName": f"sd-{slug}-queue", "MessageRetentionPeriod": hours * 3600, "VisibilityTimeout": 60,
            "SqsManagedSseEnabled": True, "Tags": tags}}
        if "queue" not in paused:
            statements.append({"Effect": "Allow", "Action": ["sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage",
                                                             "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"],
                               "Resource": {"Fn::GetAtt": ["Queue", "Arn"]}})
        outputs["QueueUrl"] = {"Value": {"Ref": "Queue"}}
        outputs["QueueArn"] = {"Value": {"Fn::GetAtt": ["Queue", "Arn"]}}
    if "table" in wanted:
        resources["Table"] = {"Type": "AWS::DynamoDB::Table", "DeletionPolicy": "Retain", "UpdateReplacePolicy": "Retain", "Properties": {
            "TableName": f"sd-{slug}-table", "BillingMode": "PAY_PER_REQUEST", "Tags": tags,
            "AttributeDefinitions": [{"AttributeName": "pk", "AttributeType": "S"}, {"AttributeName": "sk", "AttributeType": "S"}],
            "KeySchema": [{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
            "SSESpecification": {"SSEEnabled": True}}}
        if "table" not in paused:
            statements.append({"Effect": "Allow", "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem",
                                                             "dynamodb:Query", "dynamodb:BatchGetItem", "dynamodb:BatchWriteItem", "dynamodb:ConditionCheckItem"],
                               "Resource": {"Fn::GetAtt": ["Table", "Arn"]}})
        outputs["TableName"] = {"Value": {"Ref": "Table"}}
        outputs["TableArn"] = {"Value": {"Fn::GetAtt": ["Table", "Arn"]}}
    if "bucket" in wanted:
        days = int(wanted["bucket"].get("keepDays", DEFAULT_KEEP_DAYS))
        resources["Bucket"] = {"Type": "AWS::S3::Bucket", "DeletionPolicy": "Retain", "UpdateReplacePolicy": "Retain", "Properties": {
            "BucketName": _sub(f"sd-{slug}-files-${{AWS::AccountId}}"), "Tags": tags,
            "BucketEncryption": {"ServerSideEncryptionConfiguration": [{"ServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}]},
            "PublicAccessBlockConfiguration": {"BlockPublicAcls": True, "BlockPublicPolicy": True, "IgnorePublicAcls": True, "RestrictPublicBuckets": True},
            "OwnershipControls": {"Rules": [{"ObjectOwnership": "BucketOwnerEnforced"}]},
            "LifecycleConfiguration": {"Rules": [{"Id": "expire", "Status": "Enabled", "ExpirationInDays": days,
                                                  "AbortIncompleteMultipartUpload": {"DaysAfterInitiation": 1}}]}}}
        resources["BucketPolicy"] = {"Type": "AWS::S3::BucketPolicy", "Properties": {"Bucket": {"Ref": "Bucket"}, "PolicyDocument": {
            "Version": "2012-10-17", "Statement": [{"Sid": "TlsOnly", "Effect": "Deny", "Principal": "*", "Action": "s3:*",
                                                    "Resource": [{"Fn::GetAtt": ["Bucket", "Arn"]}, _sub("${Bucket.Arn}/*")],
                                                    "Condition": {"Bool": {"aws:SecureTransport": "false"}}}]}}}
        if "bucket" not in paused:
            statements.append({"Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], "Resource": _sub("${Bucket.Arn}/*")})
            statements.append({"Effect": "Allow", "Action": "s3:ListBucket", "Resource": {"Fn::GetAtt": ["Bucket", "Arn"]}})
        outputs["BucketName"] = {"Value": {"Ref": "Bucket"}}
    if "email" in wanted:
        if not email_from:
            raise ValueError("email needs the teacher's verified sender")
        domain = email_from.split("@", 1)[1]
        if "email" not in paused:
            statements.append({"Effect": "Allow", "Action": ["ses:SendEmail", "ses:SendRawEmail"],
                               "Resource": [_sub(f"arn:${{AWS::Partition}}:ses:${{AWS::Region}}:${{AWS::AccountId}}:identity/{email_from}"),
                                            _sub(f"arn:${{AWS::Partition}}:ses:${{AWS::Region}}:${{AWS::AccountId}}:identity/{domain}")],
                               "Condition": {"StringEquals": {"ses:FromAddress": email_from}}})
        outputs["EmailFrom"] = {"Value": email_from}
    if "schedule" in wanted:
        hours = int(wanted["schedule"].get("everyHours", DEFAULT_EVERY_HOURS))
        resources["ScheduleRole"] = {"Type": "AWS::IAM::Role", "Properties": {
            "RoleName": f"sd-{slug}-sched", "PermissionsBoundary": boundary, "Tags": tags,
            "AssumeRolePolicyDocument": {"Version": "2012-10-17", "Statement": [{
                "Effect": "Allow", "Principal": {"Service": "scheduler.amazonaws.com"}, "Action": "sts:AssumeRole",
                "Condition": {"StringEquals": {"aws:SourceAccount": {"Ref": "AWS::AccountId"}}}}]},
            "Policies": [{"PolicyName": "invoke-own-backend", "PolicyDocument": {"Version": "2012-10-17", "Statement": [
                {"Effect": "Allow", "Action": "lambda:InvokeFunction", "Resource": function_arn}]}}]}}
        resources["Schedule"] = {"Type": "AWS::Scheduler::Schedule", "Properties": {
            "Name": f"sd-{slug}-every", "Description": f"Calls the backend of {slug} ({_rate(hours)})",
            "ScheduleExpression": _rate(hours), "FlexibleTimeWindow": {"Mode": "OFF"},
            "State": "DISABLED" if "schedule" in paused else "ENABLED",
            "Target": {"Arn": function_arn, "RoleArn": {"Fn::GetAtt": ["ScheduleRole", "Arn"]},
                       "Input": json.dumps({"class_schedule": {"name": "every"}}), "RetryPolicy": {"MaximumRetryAttempts": 0}}}}
        outputs["ScheduleName"] = {"Value": {"Ref": "Schedule"}}
    resources["AppRole"] = {"Type": "AWS::IAM::Role", "Properties": {
        "RoleName": role_name(slug), "PermissionsBoundary": boundary, "Tags": tags,
        "Description": f"Execution role of the backend of {slug}: its logs and the resources its teacher granted",
        "AssumeRolePolicyDocument": {"Version": "2012-10-17", "Statement": [{
            "Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"}, "Action": "sts:AssumeRole"}]},
        "Policies": [{"PolicyName": "granted", "PolicyDocument": {"Version": "2012-10-17", "Statement": statements}}]}}
    outputs["AppRoleArn"] = {"Value": {"Fn::GetAtt": ["AppRole", "Arn"]}}
    return {"AWSTemplateFormatVersion": "2010-09-09", "Description": f"Resources the teacher granted to the app {slug} (class platform)",
            "Resources": resources, "Outputs": outputs}


def permissions_text(wanted, slug):
    """What the app will be allowed to do, in plain words, for the teacher's card."""
    lines = [f"Write its own logs (sd-{slug})."]
    if "queue" in wanted:
        lines.append(f"Send, read and delete messages on its own queue sd-{slug}-queue (nothing else in SQS).")
    if "schedule" in wanted:
        lines.append(f"EventBridge Scheduler may call the backend sd-{slug}, and only that function.")
    if "table" in wanted:
        lines.append(f"Read and write items in its own table sd-{slug}-table (no other table; it cannot delete the table).")
    if "bucket" in wanted:
        lines.append(f"Read, write and delete files in its own private bucket sd-{slug}-files-<account> (no public access, TLS only).")
    if "email" in wanted:
        lines.append("Send e-mail through SES, only from the class address you verified, to anyone (SES's own sending limits apply).")
    return lines
