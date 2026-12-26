"""Guards phone calls into the Leads tab in template.yaml (docs/LEADS.md, "Real caller numbers"): off by default, only with lead analytics, one more
secret by name, and no other resource, route or permission."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")
params = template[template.index("\nParameters:"):template.index("\nConditions:")]
assert re.search(r"  LeadsCallsEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "off unless asked for"
assert "UseLeadsCalls: !And [!Condition UseLeads, !Equals [!Ref LeadsCallsEnabled, 'true']]" in template, "it needs lead analytics"
start = template.index("\n  LeadsFunction:\n")
fn = template[start:template.index("\n  # ----------", start)]
assert "CALLS_SECRET_NAME: !If [UseLeadsCalls, !Sub 'leads-calls/${AWS::StackName}', '']" in fn
assert re.search(r"- UseLeadsCalls\n\s+- Effect: Allow\n\s+Action: secretsmanager:GetSecretValue\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:secretsmanager:\$\{AWS::Region\}:"
                 r"\$\{AWS::AccountId\}:secret:leads-calls/\$\{AWS::StackName\}-\*'\n\s+- !Ref AWS::NoValue", fn), "one secret, by name"
assert len(re.findall(r"\bUseLeadsCalls\b", template)) == 3, "the condition, one variable, one permission: nothing else depends on the switch"
print("  ok  phone calls: off by default, one variable and one secret, nothing else")
