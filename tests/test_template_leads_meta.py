"""Guards Meta lead ads, lead alert e-mails and lead clients in template.yaml (docs/LEADS.md): off by default and only with lead analytics; the leads
function may read only its one Meta secret and publish only to the alerts topic, and still never scans or deletes; the portal writes only client records."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")
params = template[template.index("\nParameters:"):template.index("\nConditions:")]
assert re.search(r"  LeadsMetaEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "Meta lead ads are off unless asked for"
assert "UseLeadsMeta: !And [!Condition UseLeads, !Equals [!Ref LeadsMetaEnabled, 'true']]" in template, "they need lead analytics"
assert "UseLeadsAlerts: !And [!Condition UseLeads, !Condition UseAlerts]" in template
print("  ok  off by default, and only with lead analytics")

start = template.index("\n  LeadsFunction:\n")
fn = template[start:template.index("\n  # ----------", start)]
assert "META_SECRET_NAME: !If [UseLeadsMeta, !Sub 'leads-meta/${AWS::StackName}', '']" in fn
assert "ALERTS_TOPIC_ARN: !If [UseLeadsAlerts, !Ref AlertsTopic, '']" in fn
assert re.search(r"- UseLeadsMeta\n\s+- Effect: Allow\n\s+Action: secretsmanager:GetSecretValue\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:secretsmanager:\$\{AWS::Region\}:"
                 r"\$\{AWS::AccountId\}:secret:leads-meta/\$\{AWS::StackName\}-\*'", fn), "one secret, by name"
assert re.search(r"- UseLeadsAlerts\n\s+- Effect: Allow\n\s+Action: sns:Publish\n\s+Resource: !Ref AlertsTopic", fn), "the alerts topic only"
assert "Scan" not in fn and "DeleteItem" not in fn and "secretsmanager:*" not in fn and "sns:*" not in fn
print("  ok  the leads function reads one secret, publishes to one topic, and never scans or deletes")

# ---- new leads to the workflow engine (lead_sync.py): only with both installed, the engine's job keys and its one queue ----
assert "UseLeadsSync: !And [!Condition UseLeads, !Condition UseWorkflowEngine]" in template, "lead sync needs lead analytics and the engine"
assert "LEAD_SYNC_ENABLED: !If [UseLeadsSync, 'true', 'false']" in fn and "WORKFLOW_ENGINE_QUEUE_URL: !If [UseLeadsSync, !Ref EngineJobsQueue, '']" in fn
assert re.search(r"- UseLeadsSync\n\s+- Effect: Allow\n\s+Action: \[dynamodb:GetItem, dynamodb:PutItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n"
                 r"\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['job#\*', 'jobkey#\*', 'jobidx#\*', 'jobdue#\*'\]", fn), "job records only, no engine heartbeat, no agents"
assert re.search(r"- UseLeadsSync\n\s+- Effect: Allow\n\s+Action: sqs:SendMessage\n\s+Resource: !GetAtt EngineJobsQueue\.Arn", fn), "send to the engine's queue only"
assert fn.count("ChatwootTable") == 2 and "UpdateItem\n                Resource: !GetAtt ChatwootTable" not in fn and "sqs:ReceiveMessage" not in fn
print("  ok  lead sync: job records and one queue, only when lead analytics and the engine are both installed")

deploy_start = template.index("\n  DeployFunction:")
deploy = template[deploy_start:template.index("\n  # ----------", deploy_start)]
assert "LEADS_NEXT_STEP_FUNCTION: !If [UseLeadsSync, !Ref LeadsFunction, '']" in deploy
assert re.search(r"- UseLeadsSync\n\s+- Effect: Allow\n\s+Action: lambda:InvokeFunction\n\s+Resource: !GetAtt LeadsFunction\.Arn", deploy), "next step: the portal may only ask the leads function"
print("  ok  next step: the portal may ask the leads function, only when lead sync is installed, and never touches the job queue")

# ---- lead clients (lead_clients.py): the portal writes client records, memberships and hand-added leads in the leads table ----
portal_start = template.index("\n  DeployFunction:\n")  # the portal API (portal.py)
portal_fn = template[portal_start:template.index("\n  # ----------", portal_start)]
assert re.search(r"- UseLeads\n\s+- Effect: Allow\n\s+Action: dynamodb:PutItem\n\s+Resource: !GetAtt LeadsTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n"
                 r"\s+dynamodb:LeadingKeys: \['leadbiz#\*', 'leadmember#\*', 'lead#\*', 'person#\*'\]", portal_fn), "client records, memberships and leads only"
assert len(re.findall(r"dynamodb:PutItem\n\s+Resource: !GetAtt LeadsTable\.Arn", portal_fn)) == 1, "no other put on the leads table"
print("  ok  the portal writes only client records, memberships and leads in the leads table")
