"""Guards the Chatwoot adapter in template.yaml: off by default and independent of student backends, everything about it exists only when it is on, its own API with
its own throttle, a receiver that may only write its table, start the one worker and read the chatwoot/ secrets, a worker that may only update its table, read the same chatwoot/ secrets and call the one
Chatwoot address, and is never retried by the platform or reachable from the internet, and nobody else (no student role, no existing function) gains anything."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")


def block(name):
    start = template.index(f"\n  {name}:\n") + 1
    end = re.search(r"\n(?:  [A-Za-z]+:\n|  # -|\w+:\n|\n  # )", template[start + 1:])
    return template[start:start + 1 + end.start()] if end else template[start:]


# ---- off by default, and it does not need student backends ----
params = template[template.index("\nParameters:"):template.index("\nConditions:")]
assert re.search(r"  ChatwootEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "the adapter is off unless asked for"
assert "UseChatwoot: !Equals [!Ref ChatwootEnabled, 'true']" in template, "its own switch, not tied to backends"
assert re.search(r"  ChatwootSecretPrefix:\n    Type: String\n    Default: chatwoot/\n    AllowedPattern: '\^chatwoot\(-\[a-z0-9-\]\+\)\?/\$'", params), \
    "the secrets the adapter may read keep the first platform's prefix, and another stack's own prefix can only ever be chatwoot-<name>/"
for name in ("ChatwootTable", "ChatwootMemoryTable", "ChatwootApi", "ChatwootReceiverFunction", "ChatwootWorkerFunction", "ChatwootSweeperFunction", "ChatwootJanitorFunction", "ChatwootAdminFunction"):
    assert "Condition: UseChatwoot" in block(name), f"{name} exists only when the adapter is on"
assert "ChatwootWebhookUrl:\n    Condition: UseChatwoot" in template, "its output exists only when it is on"
globals_ = template[template.index("\nGlobals:"):template.index("\nResources:")]
assert "CHATWOOT" not in globals_, "the table and worker names go to the functions that need them only: in Globals every function would depend on them"

# ---- the table: ids and times only, expiring by itself ----
table = block("ChatwootTable")
assert "AWS::DynamoDB::Table" in table and "BillingMode: PAY_PER_REQUEST" in table
assert re.search(r"AttributeName: pk\n\s+KeyType: HASH", table) and "RANGE" not in table
assert re.search(r"TimeToLiveSpecification:\n\s+AttributeName: ttl\n\s+Enabled: true", table), "every item expires by itself"
assert "PointInTimeRecoveryEnabled: true" in table
assert "DeletionPolicy" not in table, "it holds only short-lived de-duplication records: nothing to keep"

# ---- the conversation memory: its own table, expiring, NO point-in-time recovery (customers' words must not sit in backups), only the worker touches it ----
memory_table = block("ChatwootMemoryTable")
assert "AWS::DynamoDB::Table" in memory_table and "BillingMode: PAY_PER_REQUEST" in memory_table
assert re.search(r"AttributeName: pk\n\s+KeyType: HASH", memory_table) and "RANGE" not in memory_table
assert re.search(r"TimeToLiveSpecification:\n\s+AttributeName: ttl\n\s+Enabled: true", memory_table), "every item expires by itself"
assert "PointInTimeRecovery" not in memory_table.split("Properties:")[1], "no point-in-time recovery: expired words must not live on in backups"
assert re.search(r"CKV_AWS_28\n?\s+comment:", memory_table) or "id: CKV_AWS_28" in memory_table, "the scan's rule about recovery is skipped here on purpose, in the resource, with its reason"
assert "DeletionPolicy" not in memory_table, "short-lived: nothing to keep"
assert "ChatwootMemoryTable" not in block("ChatwootReceiverFunction") and "ChatwootMemoryTable" not in block("ChatwootAdminFunction"), "only the worker reads or writes the memory"

# ---- its own API: the webhook route, its own throttle, not the student backend API ----
api = block("ChatwootApi")
assert "AWS::Serverless::HttpApi" in api and re.search(r"ThrottlingRateLimit: \d+", api) and re.search(r"ThrottlingBurstLimit: \d+", api), "its own throttle"
receiver = block("ChatwootReceiverFunction")
assert "Handler: chatwoot_api.handler" in receiver and "CodeUri: lambda/" in receiver and "Runtime: python3.12" in receiver
assert re.search(r"Path: /hooks/chatwoot/\{agentId\}\n\s+Method: POST", receiver) and "ApiId: !Ref ChatwootApi" in receiver, "one route, POST only"
assert receiver.count("Type: HttpApi") == 1
assert "BackendApi" not in receiver and "GatewayFunction" not in receiver and "/b/{slug}" not in receiver, "it does not go through the student gateway"
assert "CHATWOOT_TABLE: !Ref ChatwootTable" in receiver and "CHATWOOT_WORKER_FUNCTION: !Ref ChatwootWorkerFunction" in receiver

# ---- the receiver: write its table, start the worker, read the chatwoot/ secrets, nothing else ----
assert re.search(r"Action: \[dynamodb:PutItem, dynamodb:UpdateItem, dynamodb:DeleteItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['msg#\*'\]", receiver), \
    "its table: write one message item, count a repeat, remove on a failed hand-over, and nothing of the registry"
assert re.search(r"Action: dynamodb:GetItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['agent#\*', 'tenant#\*'\]", receiver), "it may read the registry (single items)"
assert re.search(r"Action: lambda:InvokeFunction\n\s+Resource: !GetAtt ChatwootWorkerFunction\.Arn", receiver) and receiver.count("lambda:") == 1, "it may start the worker and nothing else"
assert re.search(r"Action: secretsmanager:GetSecretValue\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:secretsmanager:\$\{AWS::Region\}:\$\{AWS::AccountId\}:secret:\$\{ChatwootSecretPrefix\}\*'", receiver), \
    "it reads only secrets named chatwoot/..."
assert receiver.count("Action: secretsmanager:") == 1
code = re.sub(r"#[^\n]*", "", receiver)
for forbidden in ("dynamodb:Scan", "dynamodb:Query", "dynamodb:BatchWriteItem", "dynamodb:*", "TokensTable", "SitesBucket", "s3:", "kms:", "iam:", "ssm:", "logs:",
                  "cloudfront", "StudentDataTable", "TracesTable", "KnowledgeWorker", "AiSecretName", "Resource: '*'", "Action: '*'"):
    assert forbidden not in code, f"the receiver must not have {forbidden}"

# ---- the worker: its message items and spend counters, the registry, the shelves of the businesses, the Google key; never retried, not reachable from the internet ----
worker = block("ChatwootWorkerFunction")
assert "Handler: chatwoot_api.worker" in worker and "CodeUri: lambda/" in worker and "Runtime: python3.12" in worker and "MemorySize: 1024" in worker, "a shelf is loaded into memory to be searched"
assert re.search(r"EventInvokeConfig:\n\s+MaximumRetryAttempts: 0", worker), "no automatic second run: the message item decides what has been done (an event may still arrive twice, the worker claims it once)"
assert "Events:" not in worker and "HttpApi" not in worker, "nothing on the internet reaches the worker directly"
assert "VpcConfig" not in worker, "it must reach Chatwoot and Google, so it is not in a private network without a way out"
assert "CHATWOOT_TABLE: !Ref ChatwootTable" in worker and "CHATWOOT_MEMORY_TABLE: !Ref ChatwootMemoryTable" in worker
assert "CHATWOOT_BASE_URL: !Ref ChatwootBaseUrl" in worker and "CHATWOOT_AUTH_STYLE: !Ref ChatwootAuthStyle" in worker, "the one Chatwoot address and the header style come from parameters"
assert re.search(r"Action: dynamodb:UpdateItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['msg#\*', 'usage#\*'\]", worker), "it updates message items and spend counters only"
assert re.search(r"Action: dynamodb:GetItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['agent#\*', 'tenant#\*', 'tester#\*', 'usage#\*', 'suite#\*', 'suitestate#\*', 'suiterun#\*', 'suitecentral#\*', 'repeat#\*', 'repeatstate#\*', 'tool#\*', 'toolconn#\*', 'medialib#\*', 'tcache#\*'\]", worker), "and reads the registry, tools, connections, spend counters and, for a suite run, the suite, its runs and its state"
assert re.search(r"Action: dynamodb:PutItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['suiterun#\*', 'suitestate#\*', 'repeat#\*', 'repeatstate#\*', 'tcache#\*'\]", worker), "and writes a suite run's progress and what it found, nothing else"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['sheetown#\*', 'sheetpend#\*'\]", worker), "sheet linking: it reads and writes the one-time code and the ownership records, and never deletes them"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem, dynamodb:UpdateItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['toolcap#\*'\]", worker), "durable daily tool cap: reads and bumps toolcap#* only"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['intentagg#\*', 'lead#\*', 'leadidx#\*', 'leadsalt#\*'\]", worker), "lead and intent analytics: single items only"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem\]\n\s+Resource: !GetAtt ChatwootMemoryTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['mem#\*'\]", worker), "it reads and writes the conversation memory items (mem#...) of the memory table and nothing else there"
assert re.search(r"Action: s3:GetObject\n\s+Resource: !Sub '\$\{SitesBucket\.Arn\}/knowledge/tenant/\*'", worker), "it reads the shelves of the businesses and nothing else in the bucket"
assert re.search(r"Action: s3:ListBucket\n\s+Resource: !GetAtt SitesBucket\.Arn\n\s+Condition:\n\s+StringLike:\n\s+s3:prefix: \['knowledge/tenant/\*'\]", worker), "listing is limited to the same prefix"
assert re.search(r"Action: secretsmanager:GetSecretValue\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:secretsmanager:\$\{AWS::Region\}:\$\{AWS::AccountId\}:secret:\$\{AiSecretName\}-\?\?\?\?\?\?'", worker), "the platform's Google key, this one secret"
assert re.search(r"Action: secretsmanager:GetSecretValue\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:secretsmanager:\$\{AWS::Region\}:\$\{AWS::AccountId\}:secret:\$\{ChatwootSecretPrefix\}\*'", worker), "the bot token and account id: secrets under the Chatwoot prefix"
assert worker.count("Action: secretsmanager:") == 2, "exactly two secret statements: the bot token and the platform's Google key"
code = re.sub(r"#[^\n]*", "", worker)
# a dynamic reference ({{resolve:ssm:...}}) is read by CloudFormation at deploy time with the deployer's rights; it grants the worker nothing
code = re.sub(r"\{\{resolve:[^}]*\}\}", "", code)
assert sorted(re.findall(r"Action: ([\w:]+)", code)) == ["bedrock:InvokeModel", "dynamodb:GetItem", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "lambda:InvokeFunction", "s3:GetObject", "s3:GetObject", "s3:ListBucket", "secretsmanager:GetSecretValue", "secretsmanager:GetSecretValue"], "exactly these single-action permissions"
assert re.search(r"- !If # Studio's save_lead tool[^\n]*\n\s+- UseLeads\n\s+- Effect: Allow\n\s+Action: lambda:InvokeFunction\n\s+Resource: !GetAtt LeadsFunction\.Arn\n\s+- !Ref AWS::NoValue", worker), \
    "the save_lead tool: only when lead analytics is installed, and only the leads function (which checks and keeps the lead itself)"
assert "LEADS_FUNCTION: !If [UseLeads, !Ref LeadsFunction, '']" in worker, "the worker knows the leads function only when lead analytics is installed"
bedrock_resources = re.findall(r"bedrock:[^\s']*", code)
assert sorted(bedrock_resources) == sorted(['bedrock:*:${AWS::AccountId}:inference-profile/us.anthropic.claude-haiku-5-5', 'bedrock:*:${AWS::AccountId}:inference-profile/us.anthropic.claude-sonnet-5-5', 'bedrock:*::foundation-model/anthropic.claude-haiku-5-5', 'bedrock:*::foundation-model/anthropic.claude-sonnet-5-5', 'bedrock:InvokeModel']), "Bedrock: asking the two offered Claude models, nothing else of Bedrock"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['consistchk#\*'\]", worker), "the consistency check's remembered answers: single items only"
assert re.findall(r"Action: \[([\w:, ]+)\]", code) == ["dynamodb:GetItem, dynamodb:PutItem", "dynamodb:GetItem, dynamodb:PutItem", "dynamodb:GetItem, dynamodb:PutItem, dynamodb:UpdateItem", "dynamodb:GetItem, dynamodb:PutItem", "dynamodb:GetItem, dynamodb:PutItem", "dynamodb:GetItem, dynamodb:UpdateItem", "dynamodb:PutItem, dynamodb:UpdateItem, dynamodb:BatchWriteItem"], "consistency answers, sheet linking, daily tool cap, lead analytics, memory table, AI route health, and trace writes"
assert re.search(r"UseTraces\n\s+- Effect: Allow\n\s+Action: \[dynamodb:PutItem, dynamodb:UpdateItem, dynamodb:BatchWriteItem\]\n\s+Resource: !GetAtt TracesTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['t#cw:\*'\]", worker), "traces: write only under a business's own prefix t#cw:, only when traces are on, never read or delete"
assert re.findall(r"\$\{SitesBucket\.Arn\}/[^']*", code) == ["${SitesBucket.Arn}/knowledge/tenant/*", "${SitesBucket.Arn}/chatwoot-media/*"], "objects under knowledge/tenant/ (read the shelves) and chatwoot-media/ (read the owners' media) only: not the class library, not a student's shelf, not a site"
tokens = re.findall(r"Action: ([^\n]+)\n\s+Resource: !GetAtt TokensTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: (\[[^\]]*\])", worker)
assert tokens == [("dynamodb:GetItem", "['aicfg#*']"), ("[dynamodb:GetItem, dynamodb:UpdateItem]", "['aihealth#*', 'aistat#*']")] and code.count("TokensTable") == 2, \
    "of the tokens table it may only read the central AI route list (aicfg#...) and keep the routes' health and daily counters: no student, no token"
assert code.count("lambda:") == 1, "one Lambda permission only: invoking the leads function for the save_lead tool"
code_no_leads = code.replace("lambda:InvokeFunction", "")
for forbidden in ("lambda:", "dynamodb:Scan", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:*", "s3:PutObject", "s3:DeleteObject", "s3:*", "kms:", "iam:", "ssm:", "cloudfront",
                  "StudentDataTable", "Resource: '*'", "Action: '*'", "knowledge/student", "knowledge/class", "sites/", "portal/"):
    assert forbidden not in code_no_leads, f"the worker must not have {forbidden}"
assert template.count("bedrock:InvokeModel") == 3, "only the worker, the AI proxy and the Knowledge Base trial's own role (off by default, below) may ask Bedrock: no student role, no other function"

# ---- the Bedrock Knowledge Base trial (track B, step B0): off by default, its own role, one model, one index, one source prefix ----
switch = re.search(r"  BedrockKbEnabled:\n((?:    [^\n]*\n|      [^\n]*\n)*)", params).group(1)
assert "Default: 'false'" in switch and "AllowedValues: ['false', 'true']" in switch, "off by default"
assert re.search(r"UseBedrockKb: !And \[!Condition UseChatwoot, !Equals \[!Ref BedrockKbEnabled, 'true'\]\]", template), "it needs the adapter and its own switch"
for name in ("BooksVectorBucket", "BooksVectorIndex", "BooksKnowledgeBaseRole", "BooksKnowledgeBase", "BooksDataSource"):
    assert "Condition: UseBedrockKb" in block(name), f"{name} exists only when the trial is switched on"
kb_role = re.sub(r"#[^\n]*", "", block("BooksKnowledgeBaseRole"))
assert "Service: bedrock.amazonaws.com" in kb_role and "aws:SourceAccount" in kb_role and "knowledge-base/*" in kb_role, "only Bedrock, for this account's knowledge bases, may use the role"
assert sorted(re.findall(r"Action: (\[[^\]]*\]|[\w:]+)", kb_role)) == ["[s3vectors:PutVectors, s3vectors:GetVectors, s3vectors:DeleteVectors, s3vectors:QueryVectors, s3vectors:ListVectors, s3vectors:GetIndex]", "bedrock:InvokeModel", "s3:GetObject", "s3:ListBucket", "sts:AssumeRole"], "exactly these permissions"
assert re.findall(r"foundation-model/[\w.:-]+", kb_role) == ["foundation-model/amazon.titan-embed-text-v2:0"], "one embedding model"
assert re.findall(r"\$\{SitesBucket\.Arn\}/[^']*", kb_role) == ["${SitesBucket.Arn}/kb-sources/*"] and "s3:prefix: ['kb-sources/*']" in kb_role, "the sources prefix only"
assert "Resource: !Ref BooksVectorIndex" in kb_role and "s3:Put" not in kb_role and "s3:Delete" not in kb_role and "Resource: '*'" not in kb_role, "one index, no writes to the sites bucket"
assert "InclusionPrefixes: [kb-sources/]" in block("BooksDataSource") and "Type: S3_VECTORS" in block("BooksKnowledgeBase") and "Dimension: 1024" in block("BooksVectorIndex"), "the trial reads only kb-sources/ and stores on S3 Vectors"
assert "BooksKnowledgeBase" not in block("ChatwootWorkerFunction") and "BooksKnowledgeBase" not in block("ChatwootAdminFunction"), "nothing answers from it yet"
base_url_parameter = re.search(r"  ChatwootBaseUrl:\n((?:    [^\n]*\n|      [^\n]*\n)*)", params).group(1)
assert "Default: ''" in base_url_parameter and "AllowedPattern: '^(https://" in base_url_parameter, "https only, empty until the teacher sets it"
auth_style_parameter = re.search(r"  ChatwootAuthStyle:\n((?:    [^\n]*\n|      [^\n]*\n)*)", params).group(1)
assert "Default: bearer" in auth_style_parameter and "AllowedValues: [bearer, api_access_token]" in auth_style_parameter
assert "CHATWOOT_BASE_URL" not in block("ChatwootReceiverFunction"), "the receiver never calls out"
assert "s3:" not in block("ChatwootReceiverFunction") and "knowledge" not in block("ChatwootReceiverFunction"), "only the worker reads shelves and the model's key"

# ---- the media janitor: once a day, ledgers only, deletes under chatwoot-media/ and nothing else ----
janitor = block("ChatwootJanitorFunction")
assert "Handler: chatwoot_janitor.handler" in janitor and "CodeUri: lambda/" in janitor and "Runtime: python3.12" in janitor and "HttpApi" not in janitor
assert re.search(r"Type: Schedule\n\s+Properties:\n\s+Schedule: rate\(1 day\)", janitor) and janitor.count("Type: Schedule") == 1, "a daily schedule, nothing on the internet"
jcode = re.sub(r"#[^\n]*", "", janitor)
assert sorted(re.findall(r"Action: ([\w:]+)", jcode)) == ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Scan", "s3:DeleteObject"], "exactly these permissions"
assert re.search(r"Action: dynamodb:GetItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['agent#\*', 'tenant#\*', 'media#\*', 'medialib#\*'\]", janitor), "it reads agents, their versions and the ledgers"
assert re.search(r"Action: dynamodb:PutItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['media#\*'\]", janitor), "and writes ledgers only"
assert re.search(r"Action: s3:DeleteObject\n\s+Resource: !Sub '\$\{SitesBucket\.Arn\}/chatwoot-media/\*'", janitor) and re.findall(r"\$\{SitesBucket\.Arn\}/[^']*", jcode) == ["${SitesBucket.Arn}/chatwoot-media/*"], "it deletes media files only"
for forbidden in ("secretsmanager:", "lambda:", "dynamodb:Query", "dynamodb:DeleteItem", "dynamodb:UpdateItem", "s3:PutObject", "s3:GetObject", "s3:*", "dynamodb:*", "kms:", "iam:", "ssm:", "Resource: '*'", "Action: '*'", "ChatwootMemoryTable", "TokensTable"):
    assert forbidden not in jcode, f"the janitor must not have {forbidden}"
assert "CHATWOOT_TABLE: !Ref ChatwootTable" in janitor and "CHATWOOT_BASE_URL" not in janitor and "ChatwootJanitorFunction" not in block("ChatwootWorkerFunction")

# ---- the sweeper: message items only, the one worker, on a schedule; no secrets, no Chatwoot, no memory table, nothing else ----
sweeper = block("ChatwootSweeperFunction")
assert "Handler: chatwoot_sweeper.handler" in sweeper and "CodeUri: lambda/" in sweeper and "Runtime: python3.12" in sweeper and "MemorySize: 256" in sweeper
assert re.search(r"Type: Schedule\n\s+Properties:\n\s+Schedule: rate\(10 minutes\)", sweeper) and sweeper.count("Type: Schedule") == 1 and "HttpApi" not in sweeper, "a schedule, nothing on the internet"
assert "CHATWOOT_TABLE: !Ref ChatwootTable" in sweeper and "CHATWOOT_WORKER_FUNCTION: !Ref ChatwootWorkerFunction" in sweeper and "CHATWOOT_MEMORY_TABLE" not in sweeper
assert re.search(r"Action: dynamodb:Scan\n\s+Resource: !GetAtt ChatwootTable\.Arn", sweeper), "it scans the adapter's own table to find stuck message items"
assert re.search(r"Action: dynamodb:UpdateItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['msg#\*'\]", sweeper), "and marks message items only"
assert re.search(r"Action: lambda:InvokeFunction\n\s+Resource: !GetAtt ChatwootWorkerFunction\.Arn", sweeper) and sweeper.count("lambda:InvokeFunction") == 1, "it may start the one worker"
code = re.sub(r"#[^\n]*", "", sweeper)
assert sorted(re.findall(r"Action: ([\w:]+)", code)) == ["dynamodb:Scan", "dynamodb:UpdateItem", "lambda:InvokeFunction"], "exactly these permissions"
for forbidden in ("secretsmanager", "s3:", "ssm:", "kms:", "iam:", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:GetItem", "dynamodb:Query", "dynamodb:*", "TokensTable", "StudentDataTable", "TracesTable", "ChatwootMemoryTable", "CHATWOOT_BASE_URL",
                  "SitesBucket", "Resource: '*'", "Action: '*'"):
    assert forbidden not in code, f"the sweeper must not have {forbidden}"
assert "ChatwootSweeperFunction" not in block("ChatwootReceiverFunction") and "ChatwootSweeperFunction" not in block("ChatwootWorkerFunction"), "nothing depends on the sweeper"

# ---- the admin function: the registry, and the one worker for Studio's dry run; no secrets, no Chatwoot, nothing else ----
admin = block("ChatwootAdminFunction")
assert "Handler: chatwoot_admin.handler" in admin and "CodeUri: lambda/" in admin and "Runtime: python3.12" in admin
assert re.search(r"Path: /admin/\{proxy\+\}\n\s+Method: ANY", admin) and "ApiId: !Ref ChatwootApi" in admin and admin.count("Type: HttpApi") == 1, "one route family, on the adapter's own API"
assert "/hooks/chatwoot" not in admin and "BackendApi" not in admin and "GatewayFunction" not in admin
assert "CHATWOOT_TABLE: !Ref ChatwootTable" in admin and "CHATWOOT_BASE_URL" not in admin and "CHATWOOT_AUTH_STYLE" not in admin and "CHATWOOT_WORKER_FUNCTION: !Ref ChatwootWorkerFunction" in admin and "CHATWOOT_MEMORY_TABLE" not in admin
assert re.search(r"Timeout: 29", admin), "it waits for the worker's dry run"
assert re.search(r"Action: lambda:InvokeFunction\n\s+Resource: !GetAtt ChatwootWorkerFunction\.Arn", admin) and admin.count("lambda:InvokeFunction") == 2 and re.search(r"Action: lambda:InvokeFunction\n\s+Resource: !GetAtt ChatwootBooksFunction\.Arn", admin), "it may start the one worker and the books function, nothing else"
assert re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem\]\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['tenant#\*', 'agent#\*', 'suite#\*', 'suitestate#\*', 'suiterun#\*', 'teach#\*', 'teachidx#\*', 'media#\*', 'medialib#\*', 'repeat#\*', 'repeatstate#\*', 'projidx#\*', 'userproj#\*', 'audit#\*', 'toolconn#\*', 'toolconnidx#\*', 'tool#\*', 'toolidx#\*', 'toolrev#\*', 'intentagg#\*', 'lead#\*', 'leadidx#\*', 'site#\*', 'tester#\*'\]", admin), "the registry, tool library, connections, suite, teach sessions, lead analytics, Studio's project items and client site links, one at a time"
assert re.search(r"Action: dynamodb:GetItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['usage#\*'\]", admin), "Studio's spending view reads the usage counters, read only"
assert "dynamodb:Scan" not in admin, "the admin function never scans a table"
assert re.search(r"UseChatwootAlerts\n\s+- Effect: Allow\n\s+Action: sns:Publish\n\s+Resource: !Ref AlertsTopic\n", admin) and "ALERTS_TOPIC_ARN: !If [UseChatwootAlerts, !Ref AlertsTopic, '']" in admin, "it may publish to the alert topic only, when there is one"
assert re.search(r"Action: dynamodb:DeleteItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['agent#\*', 'suiterun#\*', 'lead#\*', 'site#\*'\]", admin), "it may remove an agent item, a run it could not start, a hashed lead (DPDP deletion) and a client site link, nothing else"
code = re.sub(r"#[^\n]*", "", admin)
assert sorted(re.findall(r"Action: (\[[^\]]*\]|[\w:]+)", code)) == ["[dynamodb:GetItem, dynamodb:PutItem]", "[dynamodb:GetItem, dynamodb:PutItem]", "[dynamodb:GetItem, dynamodb:PutItem]", "[dynamodb:GetItem, dynamodb:Query]", "[s3:PutObject, s3:GetObject]", "[s3:PutObject, s3:GetObject]", "[secretsmanager:GetSecretValue, secretsmanager:PutSecretValue, secretsmanager:CreateSecret]", "dynamodb:DeleteItem", "dynamodb:GetItem", "dynamodb:GetItem", "dynamodb:Query", "lambda:InvokeFunction", "lambda:InvokeFunction", "sns:Publish", "sqs:SendMessage"], "exactly these permissions (Studio's spending view reads the usage counters; the two traces reads are read only and prefix limited; the books ones are the list item, the upload prefix and the books function; the connection one is the secrets below; the workflow engine's job items and queue are checked in test_template_engine.py)"
assert re.search(r"Action: dynamodb:GetItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['suitecentral#\*'\]", admin), "the admin function can READ the central safety suite on its own statement"
assert "suitecentral" not in re.search(r"Action: \[dynamodb:GetItem, dynamodb:PutItem\].*?LeadingKeys: \[[^\]]*\]", admin, re.S).group(0), "and cannot write it (only the teacher's command does)"
assert re.search(r"Action: \[s3:PutObject, s3:GetObject\]\n\s+Resource: !Sub '\$\{SitesBucket\.Arn\}/chatwoot-media/\*'", admin) and re.findall(r"\$\{SitesBucket\.Arn\}/[^']*", code) == ["${SitesBucket.Arn}/chatwoot-media/*", "${SitesBucket.Arn}/chatwoot-books/*"], "the admin function writes and checks the owners' media files under chatwoot-media/ only (it signs the upload forms)"
plain = re.sub(r"- !If[^\n]*\n\s+- UseTraces\n.*?- !Ref AWS::NoValue\n", "", code, flags=re.S)  # the two traces statements are checked on their own just below
assert re.search(r"UseTraces\n\s+- Effect: Allow\n\s+Action: \[dynamodb:GetItem, dynamodb:Query\]\n\s+Resource: !GetAtt TracesTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['t#cw:\*'\]", admin), "traces: read only, under a business's own prefix"
assert re.search(r"UseTraces\n\s+- Effect: Allow\n\s+Action: dynamodb:Query\n\s+Resource: !Sub '\$\{TracesTable\.Arn\}/index/by-app'\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['cw:\*'\]", admin), "and the by-app index for cw: owners only"
assert re.search(r"Action: \[secretsmanager:GetSecretValue, secretsmanager:PutSecretValue, secretsmanager:CreateSecret\]\n\s+Resource: !Sub 'arn:\$\{AWS::Partition\}:secretsmanager:\$\{AWS::Region\}:\$\{AWS::AccountId\}:secret:\$\{ChatwootSecretPrefix\}\*'", admin) and len(re.findall(r"secretsmanager:[A-Z]", code)) == 3, "Studio's connection card: read, put and create, on the Chatwoot prefix only"
assert "AiSecretName" not in admin and "DeleteSecret" not in admin and "secretsmanager:*" not in admin, "never the platform's Google key, never a delete"
plain = re.sub(r"Action: \[secretsmanager:[^\]]*\]\n\s+Resource: [^\n]*\{ChatwootSecretPrefix\}\*'\n", "", plain)  # that one statement is checked just above
for forbidden in ("secretsmanager:", "dynamodb:Scan", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:BatchWriteItem", "dynamodb:*", "msg#", "TokensTable", "s3:DeleteObject", "s3:ListBucket", "s3:*", "kms:", "ChatwootMemoryTable",
                  "iam:", "ssm:", "cloudfront", "StudentDataTable", "TracesTable", "AiSecretName", "Resource: '*'", "Action: '*'", "VpcConfig"):
    assert forbidden not in plain, f"the admin function must not have {forbidden}"
assert "ChatwootAdminFunction" not in block("ChatwootReceiverFunction") and "/admin" not in block("ChatwootReceiverFunction"), "the webhook function does not serve the admin routes"
assert re.search(r"ChatwootTableName:\n    Condition: UseChatwoot\n    Description: [^\n]+\n    Value: !Ref ChatwootTable\n", template), "the table name is an output only when the adapter is on"

# ---- nobody else gains anything: no student role, no existing function mentions the adapter ----
for name in ("StudentSandboxRole", "StudentSandboxBoundary", "GatewayFunction", "SweeperFunction", "KnowledgeFunction", "KnowledgeWorkerFunction", "AiProxyFunction",
             "JobRunnerFunction", "StorageFunction", "BackendApi"):
    assert "Chatwoot" not in block(name) and "chatwoot" not in block(name), f"{name} must not know about the adapter"
assert not re.search(r"secretsmanager:\*|secret:\*", template)
# the portal (DeployFunction) knows only the chat's address, may read which agent answers a site (site#...), nothing else of the Chatwoot table, and may ask the
# chat worker for a signed-in client's test chat (client_chat.py)
deploy = block("DeployFunction")
assert [line.strip() for line in deploy.splitlines() if "hatwoot" in line] == [
    "SITE_CHAT_URL: !If [UseChatwoot, !Sub 'https://${SiteChatApi}.execute-api.${AWS::Region}.${AWS::URLSuffix}', ''] # Studio chat's script line (site_chat_switch.py)",
    "CHATWOOT_TABLE: !If [UseChatwoot, !Ref ChatwootTable, ''] # only to read which agent answers a site (site#...)",
    "CHATWOOT_WORKER_FUNCTION: !If [UseChatwoot, !Ref ChatwootWorkerFunction, ''] # a signed-in client tries their bot (client_chat.py)",
    "- UseChatwoot", "Resource: !GetAtt ChatwootWorkerFunction.Arn",
    "- !If # Studio chat on client sites: the drawer shows which agent answers a site (site#...); reads only, nothing else in the Chatwoot table",
    "- UseChatwoot", "Resource: !GetAtt ChatwootTable.Arn"], "the portal's only Chatwoot lines"
assert re.search(r"- UseChatwoot\n\s+- Effect: Allow\n\s+Action: dynamodb:GetItem\n\s+Resource: !GetAtt ChatwootTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \['site#\*'\]\n\s+- !Ref AWS::NoValue", deploy), "a read of site#... only, when the adapter is on"
assert re.search(r"- UseChatwoot\n\s+- Effect: Allow\n\s+Action: lambda:InvokeFunction\n\s+Resource: !GetAtt ChatwootWorkerFunction\.Arn\n\s+- !Ref AWS::NoValue", deploy), "one invoke, the chat worker, when the adapter is on"

# ---- the address is an output only when on ----
assert re.search(r"ChatwootWebhookUrl:\n    Condition: UseChatwoot\n    Description: [^\n]+\n    Value: !Sub 'https://\$\{ChatwootApi\}\.execute-api\.\$\{AWS::Region\}\.\$\{AWS::URLSuffix\}/hooks/chatwoot'", template)

print("test_template_chatwoot.py: the Chatwoot adapter is off by default, scoped to its own table, secrets and worker, and nobody else gains anything")

# ---- the books function (Studio's Knowledge tab): the only writer of the shelves, reached only by the admin function
books_fn = re.sub(r"#[^\n]*", "", block("ChatwootBooksFunction"))
assert "Condition: UseChatwoot" in books_fn and "Handler: chatwoot_books.handler" in books_fn and "MaximumRetryAttempts: 0" in books_fn and "Events:" not in books_fn, "no way in except the admin function's invoke"
assert sorted(re.findall(r"Action: (\[[^\]]*\]|[\w:]+)", books_fn)) == ["[dynamodb:GetItem, dynamodb:PutItem]", "[s3:GetObject, s3:DeleteObject]", "[s3:GetObject, s3:PutObject, s3:DeleteObject]", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "s3:ListBucket", "secretsmanager:GetSecretValue"], "exactly these permissions"
assert re.findall(r"\$\{SitesBucket\.Arn\}/[^']*", books_fn) == ["${SitesBucket.Arn}/chatwoot-books/*", "${SitesBucket.Arn}/knowledge/tenant/*"] and "s3:prefix: ['knowledge/tenant/*']" in books_fn, "its own two prefixes only"
books_raw = block("ChatwootBooksFunction")  # with the keys (they hold a #)
assert "dynamodb:LeadingKeys: ['books#*', 'tenant#*', 'usage#*']" in books_raw and books_raw.count("dynamodb:LeadingKeys: ['books#*']") == 1 and books_raw.count("dynamodb:LeadingKeys: ['usage#*']") == 1 \
    and books_raw.count("dynamodb:LeadingKeys: ['emb#*']") == 1, "the book list, the business and its spend, and the embedding cache; writes to the list, the spend and the cache only"
assert re.search(r"secret:\$\{AiSecretName\}-\?\?\?\?\?\?'", books_fn) and "chatwoot/*" not in books_fn and "ChatwootSecretPrefix" not in books_fn, "the Google key and no bot secret"
assert "ChatwootBooksFunction" not in block("ChatwootReceiverFunction") and "ChatwootBooksFunction" not in block("ChatwootWorkerFunction") and "ChatwootBooksFunction" not in block("ChatwootSweeperFunction"), "only the admin function may call it"
print("  ok  the books function: its own narrow permissions (the list item, two bucket prefixes, the Google key), no way in except the admin function")

# ---- the purge of archived agents: one daily function, the agent's own items only
purge_fn = block("ChatwootPurgeFunction")
pcode = re.sub(r"#[^\n]*", "", purge_fn)
assert "Condition: UseChatwoot" in purge_fn and "Handler: chatwoot_archive.handler" in purge_fn and re.search(r"Type: Schedule\n\s+Properties:\n\s+Schedule: rate\(1 day\)", purge_fn) and purge_fn.count("Type: Schedule") == 1 and "HttpApi" not in purge_fn, "a daily schedule, nothing on the internet"
assert sorted(re.findall(r"Action: ([\w:]+)", pcode)) == ["dynamodb:DeleteItem", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Scan"], "exactly these permissions"
assert "dynamodb:LeadingKeys: ['agent#*', 'suite#*', 'suitestate#*', 'suiterun#*', 'repeat#*', 'repeatstate#*', 'teach#*', 'teachidx#*', 'site#*']" in purge_fn, "it removes an agent's own items (and its client site links) only (never msg#, mem#, media#, books#, usage# or tenant#)"
assert purge_fn.count("dynamodb:LeadingKeys: ['tenant#*']") == 1 and "dynamodb:LeadingKeys: ['agent#*', 'tenant#*', 'site#*']" in purge_fn, "it writes only its business's list"
for forbidden in ("secretsmanager:", "lambda:", "s3:", "SitesBucket", "TokensTable", "ChatwootMemoryTable", "bedrock", "dynamodb:UpdateItem"):
    assert forbidden not in pcode, f"the purge function must not have {forbidden}"
print("  ok  the purge function: daily, the agent's own items only, no secret, no bucket, no message or memory item")

# ---- the alarms for the agents: each watches its own function (or the worker's own metric) and tells the same topic
for alarm, metric, namespace, who in (("ChatwootWorkerErrorsAlarm", "Errors", "AWS/Lambda", "ChatwootWorkerFunction"), ("ChatwootReceiverErrorsAlarm", "Errors", "AWS/Lambda", "ChatwootReceiverFunction"),
                                      ("ChatwootAdminErrorsAlarm", "Errors", "AWS/Lambda", "ChatwootAdminFunction"), ("ChatwootBooksErrorsAlarm", "Errors", "AWS/Lambda", "ChatwootBooksFunction"),
                                      ("ChatwootFailedAnswersAlarm", "FailedAnswers", "ChatwootAgents", None), ("ChatwootLeadWriteErrorsAlarm", "LeadWriteErrors", "ChatwootAgents", None)):
    text = block(alarm)
    assert "Condition: UseChatwootAlerts" in text and f"MetricName: {metric}" in text and f"Namespace: {namespace}" in text and "AlarmActions: [!Ref AlertsTopic]" in text and "TreatMissingData: notBreaching" in text, alarm
    assert (f"Value: !Ref {who}" in text) if who else "Dimensions" not in text, alarm
assert re.search(r"UseChatwootAlerts: !And \[!Condition UseChatwoot, !Condition UseAlerts\]", template), "only with the adapter and an alert address"
print("  ok  the agents' alarms: worker, receiver, admin and books errors and failed answers, each only with the adapter and an alert address, all telling the one alert topic")

# ---- every key prefix the code builds must be allowed somewhere, and the shared Media library to the three functions that read it ----
def leading_keys(text):
    return [key for group in re.findall(r"dynamodb:LeadingKeys: \[([^\]]*)\]", text) for key in re.findall(r"'([^']+)'", group)]


for function in ("ChatwootAdminFunction", "ChatwootWorkerFunction", "ChatwootJanitorFunction"):
    assert "medialib#*" in leading_keys(block(function)), f"{function} must be allowed to read medialib#"
assert {"agent#*", "tenant#*", "media#*"} <= set(leading_keys(block("ChatwootJanitorFunction"))), "the janitor reads the business to find its agents"
lambda_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lambda")
prefixes = set()
for name in os.listdir(lambda_dir):
    if name.startswith(("chatwoot_", "tool_library")) and name.endswith(".py"):
        with open(os.path.join(lambda_dir, name), encoding="utf-8") as handle:
            prefixes.update(re.findall(r'return f"([a-z]+)#\{', handle.read()))
unlisted = sorted(p for p in prefixes if f"{p}#*" not in leading_keys(template))
assert not unlisted, f"the code builds keys that no policy allows: {unlisted}"
print("  ok  the key prefixes in the code are allowed by the template")
