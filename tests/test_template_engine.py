"""Guards the workflow engine in template.yaml (docs/WORKFLOW_ENGINE.md): off by default and only with the Chatwoot adapter, everything about it exists only when it is
on, the laptop's policy can only take jobs from the one queue, the engine's function touches only job items, one secret and the alert topic, never scans, and is reached
only through /engine on the adapter's API; the admin function may only make jobs and read the heartbeat."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")


def block(name):
    start = template.index(f"\n  {name}:\n") + 1
    end = re.search(r"\n(?:  [A-Za-z]+:\n|  # -|\w+:\n|\n  # )", template[start + 1:])
    return template[start:start + 1 + end.start()] if end else template[start:]


# ---- off by default, and only with the adapter ----
params = template[template.index("\nParameters:"):template.index("\nConditions:")]
assert re.search(r"  WorkflowEngineEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "the engine is off unless asked for"
assert re.search(r"  WorkflowEngineName:\n    Type: String\n    Default: laptop\n    AllowedPattern: '\^\[a-z0-9\]\[a-z0-9-\]\{0,39\}\$'", params)
assert "UseWorkflowEngine: !And [!Condition UseChatwoot, !Equals [!Ref WorkflowEngineEnabled, 'true']]" in template, "it needs the adapter (its table and API)"
assert "UseWorkflowEngineAlerts: !And [!Condition UseWorkflowEngine, !Condition UseAlerts]" in template
for name in ("EngineJobsDeadLetterQueue", "EngineJobsQueue", "EngineBridgePolicy", "WorkflowEngineFunction"):
    assert "Condition: UseWorkflowEngine\n" in block(name), f"{name} exists only when the engine is on"
assert "Condition: UseWorkflowEngineAlerts" in block("EngineDeadLettersAlarm")
for output in ("EngineJobsQueueUrl", "EngineBridgePolicyArn", "EngineApiUrl"):
    assert re.search(rf"  {output}:\n    Condition: UseWorkflowEngine\n", template), f"{output} is an output only when on"
assert sum(1 for line in template.splitlines() if "WorkflowEngine" in line or "EngineJobs" in line or "EngineBridge" in line) < 40, "the engine stays a small, separate part"
print("  ok  off by default, only with the adapter, and every resource and output exists only when it is on")

# ---- the queue: encrypted, 14 days, five tries then the dead-letter queue ----
queue = block("EngineJobsQueue")
assert "MessageRetentionPeriod: 1209600" in queue and "ReceiveMessageWaitTimeSeconds: 20" in queue and "SqsManagedSseEnabled: true" in queue
assert re.search(r"RedrivePolicy:\n\s+deadLetterTargetArn: !GetAtt EngineJobsDeadLetterQueue\.Arn\n\s+maxReceiveCount: 5", queue)
assert "SqsManagedSseEnabled: true" in block("EngineJobsDeadLetterQueue")
assert "QueuePolicy" not in template[template.index("EngineJobsDeadLetterQueue"):template.index("WorkflowEngineFunction:")], "no resource policy opens the queue to anyone"
alarm = block("EngineDeadLettersAlarm")
assert "QueueName, Value: !GetAtt EngineJobsDeadLetterQueue.QueueName" in alarm and "Threshold: 1" in alarm
print("  ok  the queue keeps jobs 14 days, encrypted, and a job that fails five times goes to the dead-letter queue with an alarm")

# ---- the laptop's policy: take jobs from the one queue, nothing else ----
bridge = block("EngineBridgePolicy")
assert "AWS::IAM::ManagedPolicy" in bridge and "Users:" not in bridge and "Roles:" not in bridge, "the stack makes no user or key; Ani attaches it (tools/engine_ctl.mjs)"
assert re.findall(r"Action: (\[[^\]]*\])", bridge) == ["[sqs:ReceiveMessage, sqs:DeleteMessage, sqs:ChangeMessageVisibility, sqs:GetQueueAttributes]"]
assert re.findall(r"Resource: ([^\n]+)", bridge) == ["!GetAtt EngineJobsQueue.Arn"]
assert "SendMessage" not in bridge and "*" not in bridge.replace("'2012-10-17'", "")
print("  ok  the laptop's key can only receive, delete and extend messages on the job queue")

# ---- the engine's function ----
engine = block("WorkflowEngineFunction")
assert "Handler: workflow_engine.handler" in engine and "Runtime: python3.12" in engine and "Timeout: 29" in engine
assert re.search(r"Path: /engine/\{proxy\+\}\n\s+Method: ANY", engine) and "ApiId: !Ref ChatwootApi" in engine and engine.count("Type: HttpApi") == 1
assert "Schedule: rate(5 minutes)" in engine, "the deadline sweeper"
assert "WORKFLOW_ENGINE_SECRET: !Sub 'workflow-engine/${AWS::StackName}/${WorkflowEngineName}'" in engine
code = re.sub(r"#[^\n]*", "", engine)
assert sorted(re.findall(r"Action: (\[[^\]]*\]|[\w:]+)", code)) == ["[dynamodb:GetItem, dynamodb:PutItem, dynamodb:UpdateItem]", "secretsmanager:GetSecretValue", "sns:Publish"], \
    "exactly these permissions"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem, dynamodb:UpdateItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+"
                 r"dynamodb:LeadingKeys: \['job#\*', 'jobevent#\*', 'jobaction#\*', 'engine#\*', 'jobdue#\*', 'jobsweep#\*'\]", engine), "job items only, one at a time"
assert re.search(r"Action: secretsmanager:GetSecretValue\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:secretsmanager:\$\{AWS::Region\}:\$\{AWS::AccountId\}:secret:workflow-engine/\$\{AWS::StackName\}/\$\{WorkflowEngineName\}-\?\?\?\?\?\?'", engine), \
    "the one engine secret, read only"
assert re.search(r"UseWorkflowEngineAlerts\n\s+- Effect: Allow\n\s+Action: sns:Publish\n\s+Resource: !Ref AlertsTopic", engine)
for forbidden in ("dynamodb:Scan", "dynamodb:Query", "dynamodb:DeleteItem", "sqs:", "ChatwootSecretPrefix", "chatwoot/", "AiSecretName", "lambda:InvokeFunction", "s3:", "iam:",
                  "Resource: '*'", "Action: '*'", "tenant#", "agent#", "lead#", "ChatwootMemoryTable", "StudentDataTable"):
    assert forbidden not in code, f"the engine's function must not have {forbidden}"
print("  ok  the engine's function: /engine routes and the 5-minute sweeper, job items and its own secret only, no scan, no customer data, nothing to send")

# ---- the admin function: make a job, read the heartbeat ----
admin = block("ChatwootAdminFunction")
assert "WORKFLOW_ENGINE_ENABLED: !If [UseWorkflowEngine, 'true', 'false']" in admin and "WORKFLOW_ENGINE_QUEUE_URL: !If [UseWorkflowEngine, !Ref EngineJobsQueue, '']" in admin
assert re.search(r"- UseWorkflowEngine\n\s+- Effect: Allow\n\s+Action: \[dynamodb:GetItem, dynamodb:PutItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+"
                 r"dynamodb:LeadingKeys: \['job#\*', 'jobkey#\*', 'jobidx#\*', 'jobdue#\*', 'engine#\*'\]\n\s+- !Ref AWS::NoValue", admin)
assert re.search(r"- UseWorkflowEngine\n\s+- Effect: Allow\n\s+Action: sqs:SendMessage\n\s+Resource: !GetAtt EngineJobsQueue\.Arn\n\s+- !Ref AWS::NoValue", admin)
assert "jobevent#" not in admin and "jobaction#" not in admin and "jobsweep#" not in admin and "workflow-engine/" not in admin, \
    "the admin function cannot fake an engine event, run an action or read the engine's secret"
print("  ok  the admin function may make a job and read the heartbeat, only when the engine is on")

# ---- nobody else gains anything ----
for name in ("StudentSandboxRole", "GatewayFunction", "SweeperFunction", "ChatwootReceiverFunction", "ChatwootWorkerFunction", "DeployFunction", "AiProxyFunction"):
    assert "Engine" not in block(name) and "engine" not in block(name).lower().replace("engine_", ""), f"{name} must not know about the workflow engine"
print("test_template_engine.py: the workflow engine is off by default, separate, and least-privilege")
