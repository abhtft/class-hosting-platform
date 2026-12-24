"""Guards for the student-backend infrastructure in template.yaml: the sandbox stays logs-only, student-function management
stays scoped to sd-*, the gateway can do no more than it needs, and everything is switchable off. Reads the text of the
template (CloudFormation tags make it awkward to parse as YAML) and asserts on the relevant blocks."""
import os
import re

template = open(os.path.join(os.path.dirname(__file__), "..", "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")


def block(name):
    """Text of one top-level resource: from '  Name:' to the next resource key or section comment at the same indent."""
    start = template.index(f"\n  {name}:\n") + 1
    end = re.search(r"\n(?:  [A-Za-z]+:\n|  # -|\w+:\n)", template[start + 1:])
    return template[start:start + 1 + end.start()] if end else template[start:]


def actions(text):
    found = re.findall(r"\b((?:logs|lambda|iam|dynamodb|s3|sts|ssm|cloudfront|acm|ec2|kms|secretsmanager|sqs|scheduler|cloudformation|ses|cloudwatch|\*):[A-Za-z*]+)", text)
    return sorted(set(found))


# ---- the sandbox every student function runs as: logs only, bounded by a permission boundary ----
role, boundary = block("StudentSandboxRole"), block("StudentSandboxBoundary")
allowed = {"logs:CreateLogStream", "logs:PutLogEvents"}
role_actions = {a for a in actions(role) if not a.startswith("sts:")}
assert role_actions == allowed, role_actions
assert set(actions(boundary)) == allowed, actions(boundary)
assert "PermissionsBoundary: !Ref StudentSandboxBoundary" in role, "the role must carry its boundary"
assert "log-group:/aws/lambda/sd-*" in role and "Resource: '*'" not in role and "Resource: '*'" not in boundary
assert "lambda.amazonaws.com" in role, "only Lambda can assume it"

# ---- the control plane (Deploy Lambda): student functions only by name prefix, one role only, one condition ----
deploy = block("DeployFunction")
start = deploy.index("student backends: manage ONLY functions named sd-*")
statement = deploy[start - 40:deploy.index("logs:CreateLogGroup")]
sd_statement = deploy[start - 40:deploy.index("- !If # class AI connector", start)]  # the sd-* statement alone: the connectors' own statements follow it
lambda_actions = [a for a in actions(sd_statement) if a.startswith("lambda:")]
assert "lambda:CreateFunction" in lambda_actions and not any(a in ("lambda:*", "lambda:InvokeFunction", "lambda:AddPermission", "lambda:CreateFunctionUrlConfig") for a in lambda_actions), lambda_actions
assert "function:sd-*" in sd_statement and "Resource: '*'" not in sd_statement
assert "Action: iam:PassRole" in statement and "- !GetAtt StudentSandboxRole.Arn" in statement
assert "role/sd-*-app'" in statement, "besides the sandbox role, only an app's own bounded role (made by its app stack) may be passed"
assert "'iam:PassedToService': lambda.amazonaws.com" in statement, "PassRole must be limited to Lambda"
# teacher-approved AWS extras (provisioner.py): the portal plans and runs only app stacks, and hands CloudFormation only the provision role
cfn = deploy[deploy.index("cloudformation:CreateChangeSet") - 200:deploy.index("cloudformation:CreateChangeSet") + 900]
assert "stack/${AWS::StackName}-app-*/*" in cfn and "cloudformation:*" not in deploy and "cloudformation:CreateStack" not in deploy
assert "Resource: !GetAtt StudentProvisionRole.Arn" in cfn and "'iam:PassedToService': cloudformation.amazonaws.com" in cfn
provision = block("StudentProvisionRole")
assert "iam:PermissionsBoundary': !Ref StudentExtendedBoundary" in provision, "a role is created only with the app boundary"
assert "iam:AttachRolePolicy" not in provision and "iam:DeleteRolePermissionsBoundary" not in provision and "iam:CreateUser" not in provision
assert "Resource: '*'" not in provision and provision.count("role/sd-*") >= 3 and "sqs:${AWS::Region}:${AWS::AccountId}:sd-*" in provision
assert "cloudformation.amazonaws.com" in provision, "only CloudFormation can use it"
extended = block("StudentExtendedBoundary")
assert set(actions(extended)) == {"logs:CreateLogStream", "logs:PutLogEvents", "sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage",
                                  "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes", "lambda:InvokeFunction",
                                  "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query",
                                  "dynamodb:BatchGetItem", "dynamodb:BatchWriteItem", "dynamodb:ConditionCheckItem",
                                  "s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket", "ses:SendEmail", "ses:SendRawEmail"}, actions(extended)
assert "dynamodb:DeleteTable" not in extended and "s3:DeleteBucket" not in extended and "table/sd-*" in extended and "s3:::sd-*" in extended
assert "dynamodb:DeleteTable" not in provision and "s3:DeleteBucket\b" not in provision and not re.search(r"s3:DeleteBucket[,\]]", provision), \
    "the provision role cannot delete a table or a bucket: data leaves the stack, never the account"
assert "Resource: '*'" not in extended and ":sd-*" in extended
assert "iam:*" not in deploy and "iam:CreateRole" not in deploy and "iam:AttachRolePolicy" not in deploy, "the Deploy Lambda must never create or change roles"
assert deploy.count("lambda:InvokeFunction") == 3 and re.search(r"- UseKnowledge\n\s+- Effect: Allow\n\s+Action: lambda:InvokeFunction\n\s+Resource: !GetAtt KnowledgeWorkerFunction\.Arn", deploy) \
    and re.search(r"- UseLeadsSync\n\s+- Effect: Allow\n\s+Action: lambda:InvokeFunction\n\s+Resource: !GetAtt LeadsFunction\.Arn", deploy) \
    and re.search(r"- UseChatwoot\n\s+- Effect: Allow\n\s+Action: lambda:InvokeFunction\n\s+Resource: !GetAtt ChatwootWorkerFunction\.Arn", deploy), \
    "the portal may invoke exactly three functions: the knowledge book reader (class knowledge on), the leads function for next-step jobs (lead sync on) and the chat worker for a client's test chat (Chatwoot on)"
log_statement = deploy[deploy.index("logs:CreateLogGroup") - 40:deploy.index("logs:CreateLogGroup") + 700]
assert "log-group:/aws/lambda/sd-*" in log_statement and "log-group:*" not in log_statement.replace("log-group:/aws", "")

# ---- the gateway: reads and counts in DynamoDB, invokes only sd-* functions, nothing else ----
gateway = block("GatewayFunction")
assert set(actions(gateway)) == {"dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "lambda:InvokeFunction"}, actions(gateway)
assert "function:sd-*" in gateway and "Resource: '*'" not in gateway
assert "Handler: gateway.handler" in gateway and "ANY" in gateway and "/b/{slug}/{proxy+}" in gateway

# ---- no dependency loop: the gateway must not reference the distribution that references the Backend API ----
assert "DISTRIBUTION_ID: ''" in gateway and "DISTRIBUTION_DOMAIN: ''" in gateway, "override the shared Globals references (circular dependency)"
assert "!Ref Distribution" not in gateway and "!GetAtt Distribution" not in gateway

# ---- everything public-facing is switchable off, and off is the default ----
for name in ("BackendApi", "GatewayFunction", "BackendRouteFunction"):
    assert "Condition: UseBackend" in block(name), name
assert re.search(r"BackendEnabled:\n    Type: String\n    Default: 'false'", template), "dark by default"
distribution = block("Distribution")
assert "!If\n          - UseBackend" in distribution and "x-origin-secret" in distribution, "the /api/* origin carries the secret header"
assert "PathPattern: /api/*" in distribution and "CachingDisabled" in distribution and "AllViewerExceptHostHeader" in distribution

# ---- the origin secret reaches the gateway through the shared environment ----
# A random secret made by the installer (OriginSecret, NoEcho) when given; the old stack-id value otherwise, and accepted as the previous one
# for a release after the random one arrives, so no request is refused during the switch (F-teacher-signin).
stack_secret = "!Select [2, !Split ['/', !Ref 'AWS::StackId']]"
assert f"ORIGIN_SECRET: !If [HasOriginSecret, !Ref OriginSecret, {stack_secret}]" in template
assert f"ORIGIN_SECRET_PREVIOUS: !If [HasOriginSecret, {stack_secret}, '']" in template
assert template.count(f"HeaderValue: !If [HasOriginSecret, !Ref OriginSecret, {stack_secret}]") == 2, "both distributions send the same secret"
assert "HeaderValue: " + stack_secret not in template, "no distribution keeps sending only the old value"
origin_param = block("OriginSecret")
assert "NoEcho: true" in origin_param and "Default: ''" in origin_param and "AllowedPattern: '^$|^[A-Za-z0-9_-]{32,128}$'" in origin_param
assert "HasOriginSecret: !Not [!Equals [!Ref OriginSecret, '']]" in template
assert "TEACHER_NEEDS_ORIGIN: 'true'" in template, "the teacher login answers only through CloudFront"

# ---- the teacher login is read from an encrypted parameter, and the old plain one is kept on update ----
assert "TEACHER_SECURE_PARAM: !Sub '${TeacherParameterName}-secure'" in template
teacher = block("TeacherAccount")
assert "DeletionPolicy: Retain" in teacher and "UpdateReplacePolicy: Retain" in teacher
assert "parameter${TeacherParameterName}-secure" in template, "the portal may read the encrypted login"

# ---- no wildcard action anywhere in the backend blocks ----
for name in ("StudentSandboxRole", "StudentSandboxBoundary", "GatewayFunction", "BackendApi"):
    assert "Action: '*'" not in block(name) and "lambda:*" not in block(name) and "logs:*" not in block(name), name

# ---- student sites carry security headers, and can still be embedded in a school page ----
policy = block("StudentSitesHeadersPolicy")
assert "AWS::CloudFront::ResponseHeadersPolicy" in policy
assert "ContentTypeOptions:\n            Override: true" in policy and "AccessControlMaxAgeSec: 31536000" in policy and "strict-origin-when-cross-origin" in policy
assert "IncludeSubdomains: false" in policy, "the root domain may host other things"
assert "FrameOptions" not in policy and "ContentSecurityPolicy" not in policy, "no frame restriction and no CSP: a student's site may be embedded and may load what it needs"
assert distribution.count("ResponseHeadersPolicyId: !Ref StudentSitesHeadersPolicy") == 2, "the pages and the /api/* behaviour both carry the policy"

# ---- speed of the front door (Studio's beta, docs/notes/PHASE-A-LATENCY.md) ----
for name, condition, parameter in (("GatewayFunction", "UseGatewayReserved", "GatewayReservedConcurrency"),
                                   ("StorageFunction", "UseStorageReserved", "StorageReservedConcurrency"),
                                   ("ChatwootAdminFunction", "UseChatwootAdminReserved", "ChatwootAdminReservedConcurrency")):
    fn = block(name)
    assert "MemorySize: 1024" in fn, name
    assert f"ReservedConcurrentExecutions: !If [{condition}, !Ref {parameter}, !Ref 'AWS::NoValue']" in fn, f"{name}: a reservation only when the parameter is set"
    assert f"  {condition}: !Not [!Equals [!Ref {parameter}, '0']]" in template, "0 means no reservation: reserving 0 executions would switch the function off"
    assert f"  {parameter}:\n    Type: Number\n    Default: 0\n" in template, f"{parameter} is off by default"
assert "OriginKeepaliveTimeout: 60" in block("Distribution"), "the connection to the backend API is kept open between requests"

print("test_template_backend.py: all passed")
