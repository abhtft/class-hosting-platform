"""Guards the retry and failure settings in template.yaml (docs/TECHNICAL_SPECIFICATION.md, "Retries").

  * every platform function's AWS clients use the standard retry mode with a small number of tries;
  * background functions are never retried by Lambda (a second run could do the work twice);
  * a crashed or timed-out background run is kept in one encrypted queue and emails the teacher, except the Chatwoot worker, whose event holds the
    customer's message text and is covered by its own alarm and the sweeper.
Reads the text of the template (CloudFormation tags make it awkward to parse as YAML)."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")


def block(name):
    start = template.index(f"\n  {name}:\n") + 1
    end = re.search(r"\n(?:  [A-Za-z]+:\n|  # -|\w+:\n)", template[start + 1:])
    return template[start:start + 1 + end.start()] if end else template[start:]


globals_text = template[template.index("\nGlobals:"):template.index("\nResources:")]
assert re.search(r"\n        AWS_RETRY_MODE: standard\n", globals_text), "every AWS client retries in the standard mode"
assert re.search(r"\n        AWS_MAX_ATTEMPTS: '3'\n", globals_text), "3 tries per AWS call"
print("  ok  AWS clients: standard retry mode, 3 tries, set once for every platform function")

with_queue = ("JobRunnerFunction", "KnowledgeWorkerFunction", "ChatwootBooksFunction")
for name in with_queue + ("ChatwootWorkerFunction",):
    assert re.search(r"EventInvokeConfig:\n        MaximumRetryAttempts: 0\b", block(name)), f"{name}: Lambda must not run a failed background event again"
for name in with_queue:
    assert re.search(r"OnFailure:\n            Type: SQS\n            Destination: !GetAtt AsyncFailuresQueue.Arn", block(name)), f"{name}: a failed run is kept in the queue"
assert "OnFailure" not in block("ChatwootWorkerFunction"), "the Chatwoot worker's event holds customer text: it must not be kept in a queue"
assert template.count("Destination: !GetAtt AsyncFailuresQueue.Arn") == len(with_queue), "a new failure destination must be added to this check"
print("  ok  background functions: never retried by Lambda; a failed job, book read or books task is kept; customer messages are not")

queue = block("AsyncFailuresQueue")
assert "Condition: UseAsyncFailures" in queue and "SqsManagedSseEnabled: true" in queue and "MessageRetentionPeriod: 1209600" in queue
assert "UseAsyncFailures: !Or [!Condition UseBackend, !Condition UseChatwoot]" in template, "the queue exists whenever one of its functions does"
alarm = block("AsyncFailuresAlarm")
assert "Condition: UseAsyncFailuresAlerts" in alarm and "UseAsyncFailuresAlerts: !And [!Condition UseAsyncFailures, !Condition UseAlerts]" in template
assert "Namespace: AWS/SQS" in alarm and "MetricName: NumberOfMessagesSent" in alarm and "Statistic: Sum" in alarm, "each new failure alerts"
assert "Value: !GetAtt AsyncFailuresQueue.QueueName" in alarm and "AlarmActions: [!Ref AlertsTopic]" in alarm and "TreatMissingData: notBreaching" in alarm
assert not re.search(r"Events:[\s\S]{0,200}Type: SQS[\s\S]{0,200}AsyncFailuresQueue", template), "nothing reads the failure queue automatically"
print("  ok  failure queue: encrypted, kept 14 days, read by nothing; its alarm emails the teacher on each new failure")
print("test_template_retries.py: all passed")
