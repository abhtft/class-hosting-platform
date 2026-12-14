"""Guards Studio chat on client sites in template.yaml (docs/SITE_CHAT.md): it exists only with the Chatwoot part, has its own API with a low throttle and
its own function with its own code folder (sitechat/), and that function may only read a project's switch, read the site's link to an agent, bump the two
expiring counters and ask the one worker. The limits agree with the settings registry, and the address is an output only when on."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")


def block(name):
    start = template.index(f"\n  {name}:\n") + 1
    end = re.search(r"\n(?:  [A-Za-z]+:\n|  # -|\w+:\n|\n  # )", template[start + 1:])
    return template[start:start + 1 + end.start()] if end else template[start:]


api = block("SiteChatApi")
assert "Type: AWS::Serverless::HttpApi" in api and "Condition: UseChatwoot" in api
assert "ThrottlingBurstLimit: 40" in api and "ThrottlingRateLimit: 20" in api, "a low throttle of its own, like the lead card's"

fn = block("SiteChatFunction")
assert "Condition: UseChatwoot" in fn and "CodeUri: sitechat/" in fn and "Handler: site_chat_api.handler" in fn, "its own code folder: none of the platform's lambda/ code"
assert "Runtime: python3.12" in fn and "Architectures: [arm64]" in fn and "MemorySize: 256" in fn and "Timeout: 29" in fn
assert re.search(r"Path: /\{proxy\+\}\n\s+Method: ANY", fn) and "ApiId: !Ref SiteChatApi" in fn and fn.count("Type: HttpApi") == 1
for name, value in (("SITE_CHAT_PER_VISITOR_HOUR", "20"), ("SITE_CHAT_PER_SITE_DAY", "300"), ("SITE_CHAT_MAX_CHARS", "1000"), ("SITE_CHAT_HISTORY_TURNS", "6")):
    assert f"{name}: '{value}'" in fn, name
assert "CHATWOOT_TABLE: !Ref ChatwootTable" in fn and "CHATWOOT_WORKER_FUNCTION: !Ref ChatwootWorkerFunction" in fn
assert "LEADS_URL: !If [UseLeads, " in fn, "the lead form inside the chat only when lead analytics is installed"
code = re.sub(r"#[^\n]*", "", fn)
assert sorted(re.findall(r"Action: (\[[^\]]*\]|[\w:]+)", code)) == ["dynamodb:GetItem", "dynamodb:GetItem", "dynamodb:UpdateItem", "lambda:InvokeFunction"], "exactly these permissions"
assert re.search(r"Action: dynamodb:GetItem\n\s+Resource: !GetAtt TokensTable\.Arn\n", code), "the project's switch: a read"
assert re.search(r"Action: dynamodb:GetItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['site#\*'\]", fn), "the site's link: a read, site#... only"
assert re.search(r"Action: dynamodb:UpdateItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['chatrate#\*', 'chatday#\*'\]", fn), "the two counters only"
assert re.search(r"Action: lambda:InvokeFunction\n\s+Resource: !GetAtt ChatwootWorkerFunction\.Arn", code), "the one worker"
for forbidden in ("s3:", "secretsmanager:", "ssm:", "PutItem", "DeleteItem", "Scan", "Query", "ChatwootMemoryTable", "LeadsTable", "TracesTable", "Resource: '*'", "iam:", "kms:"):
    assert forbidden not in code, f"the site chat function must not have {forbidden}"

assert re.search(r"SiteChatApiUrl:\n    Condition: UseChatwoot\n    Description: [^\n]+\n    Value: !Sub 'https://\$\{SiteChatApi\}\.execute-api\.\$\{AWS::Region\}\.\$\{AWS::URLSuffix\}'", template)

# sitechat/ imports nothing of lambda/: what the function ships is only its own folder
for name in os.listdir(os.path.join(root, "sitechat")):
    if name.endswith(".py"):
        text = open(os.path.join(root, "sitechat", name), encoding="utf8").read()
        imported = set(re.findall(r"^\s*(?:import|from)\s+([A-Za-z_][\w]*)", text, re.M))
        assert imported <= {"base64", "hashlib", "json", "os", "re", "time", "boto3", "site_chat", "urllib", "dataclasses", "datetime", "typing", "math", "collections", "functools"}, (name, imported)
print("test_template_site_chat.py: Studio chat has its own API and function, reads only what it needs, and exists only with the Chatwoot part")
