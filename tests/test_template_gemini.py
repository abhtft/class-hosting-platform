"""Guards the Gemini proxy in template.yaml: off by default, only the proxy function can read the secret for it (never a student function),
it gets no more table rights than it needs, and it has its own throttled API."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")


def block(name):
    start = template.index(f"\n  {name}:\n") + 1
    end = re.search(r"\n(?:  [A-Za-z]+:\n|  # -|\w+:\n)", template[start + 1:])
    return template[start:start + 1 + end.start()] if end else template[start:]


params = template[template.index("\nParameters:"):template.index("\nConditions:")]
assert re.search(r"  AiGeminiEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "Gemini is off unless asked for"
assert "UseGemini: !And [!Condition UseAi, !Condition UseBackend, !Equals [!Ref AiGeminiEnabled, 'true']]" in template
assert "AI_GEMINI_ENABLED: !Ref AiGeminiEnabled" in template[template.index("\nGlobals:"):template.index("\nResources:")]
# Bedrock is switched off unless asked for (ai.bedrockEnabled): every function reads the switch, and nothing else about Bedrock changes with it
assert re.search(r"  AiBedrockEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "Bedrock is off unless asked for"
assert "AI_BEDROCK_ENABLED: !Ref AiBedrockEnabled" in template[template.index("\nGlobals:"):template.index("\nResources:")]
assert "AiBedrockEnabled" not in template[template.index("\nConditions:"):template.index("\nGlobals:")], "the switch creates and removes nothing: the code and the permission stay"
assert re.search(r"  AiRouterEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "the shared AI router is off unless asked for"
assert "AI_ROUTER_ENABLED: !Ref AiRouterEnabled" in template[template.index("\nGlobals:"):template.index("\nResources:")]
worker = template[template.index("\n  ChatwootWorkerFunction:"):template.index("\n  ChatwootSweeperFunction:")]
assert re.search(r"Action: dynamodb:GetItem\n              Resource: !GetAtt TokensTable.Arn\n              Condition:\n                ForAllValues:StringLike:\n                  dynamodb:LeadingKeys: \['aicfg#\*'\]", worker), "site chat reads the central AI route list, and nothing else of the tokens table"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:UpdateItem\]\n              Resource: !GetAtt TokensTable.Arn\n              Condition:\n                ForAllValues:StringLike:\n                  dynamodb:LeadingKeys: \['aihealth#\*', 'aistat#\*'\]", worker), "site chat keeps the routes' health and daily counters only"
assert "UseAiRouterAlerts: !And [!Condition UseAlerts, !Equals [!Ref AiRouterEnabled, 'true']]" in template
for alarm, metric in (("AiFinalFailuresAlarm", "FinalFailures"), ("AiFallbackAnswersAlarm", "FallbackAnswers")):
    alarm_text = template[template.index(f"\n  {alarm}:"):][:900]
    assert "Condition: UseAiRouterAlerts" in alarm_text and "Namespace: ClassPlatform/AI" in alarm_text and f"MetricName: {metric}" in alarm_text and "AlarmActions: [!Ref AlertsTopic]" in alarm_text, alarm
assert "DeployFunctionName:" in template[template.index("\nOutputs:"):] and "Value: !Ref DeployFunction" in template[template.index("\nOutputs:"):], "the terminal's ai-routes command finds the function"

for name, kind in (("AiProxyApi", "AWS::Serverless::HttpApi"), ("AiProxyFunction", "AWS::Serverless::Function")):
    part = block(name)
    assert f"Type: {kind}" in part and "Condition: UseGemini" in part, f"{name} exists only when Gemini is on"
api, fn = block("AiProxyApi"), block("AiProxyFunction")
assert "ThrottlingRateLimit" in api, "the proxy API has its own throttle"
assert "Handler: ai_proxy.handler" in fn and "Timeout: 29" in fn

# the proxy may read exactly one secret and the tokens table (read + counter update), nothing else
assert fn.count("secretsmanager:GetSecretValue") == 1 and "${AiSecretName}-??????" in fn
assert "Action: [dynamodb:GetItem, dynamodb:UpdateItem]" in fn and "dynamodb:Scan" not in fn and "dynamodb:DeleteItem" not in fn
assert "s3:" not in fn and "lambda:" not in fn and "iam:" not in fn, "the proxy needs no storage, function or role rights"

# no student-facing role/function gets the secret through some other statement
for name in ("StudentSandboxRole", "GatewayFunction", "StorageFunction"):
    assert "secretsmanager" not in block(name), f"{name} must not read secrets"
assert "AI_PROXY_URL: !If [UseGemini," in block("DeployFunction"), "the portal learns the proxy address only when Gemini is on"
assert "AiProxyUrl:" in template[template.index("\nOutputs:"):]
print("test_template_gemini.py: all passed")
