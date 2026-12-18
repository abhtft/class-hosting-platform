"""The engine machine's bridge (engine/bridge/bridge.py), offline: it hands a job to n8n and only then deletes it from the queue, leaves it on the queue when n8n
is down, drops unusable or overdue messages, and signs results and heartbeats so that the platform's own check (lambda/workflow_engine.py) accepts them."""
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "engine", "bridge"))
sys.path.insert(0, os.path.join(root, "lambda"))
os.environ.setdefault("CHATWOOT_TABLE", "test-table")

import bridge as br  # noqa: E402
import workflow_engine as we  # noqa: E402

br.log = lambda *a, **k: None
we.log = lambda *a, **k: None
NOW = 1_800_000_000
CONFIG = {"JOBS_QUEUE_URL": "https://sqs.example/q", "PLATFORM_ENGINE_URL": "https://api.example/engine", "ENGINE_SECRET": "e" * 40,
          "N8N_URL": "http://n8n:5678", "N8N_SIGNING_SECRET": "n" * 40}

# ---- the platform answers the bridge's calls through its real handler, so the signatures are checked end to end ----
os.environ["WORKFLOW_ENGINE_ENABLED"] = "true"
store = we.MemoryStore()
job, _ = we.create_job(store, lambda message: None, "acme", "hello", {"name": "Asha"}, "acme:hello:bridge", NOW)
JOB_ID = job["job_id"]
calls = []
n8n_answer = {"status": 202}


def send(method, url, body, headers):
    calls.append({"method": method, "url": url, "body": body, "headers": headers})
    if url.startswith(CONFIG["N8N_URL"]):
        return n8n_answer["status"], ""
    path = url[len("https://api.example"):]
    answer = we.handler({"requestContext": {"http": {"method": method}}, "rawPath": path, "headers": headers, "body": body}, None, now=NOW + 1, store=store,
                        secret=lambda now: {"engine": "laptop", "secret": CONFIG["ENGINE_SECRET"]}, alert=lambda *a: None)
    return answer["statusCode"], answer["body"]


bridge = br.Bridge(CONFIG, send=send, clock=lambda: NOW + 1, disk=lambda: 42.0)


def message(body, receipt="r1"):
    return {"Body": body if isinstance(body, str) else json.dumps(body), "ReceiptHandle": receipt}


queued = {"job_id": JOB_ID, "type": "hello", "tenant": "acme", "idem_key": "acme:hello:bridge", "deadline_epoch": NOW + 3600, "input": {"name": "Asha"}, "attempt": 1}

# ---- n8n down: the message stays on the queue ----
n8n_answer["status"] = 0
assert bridge.handle(message(queued)) is False and store.items["job#" + JOB_ID]["status"] == "queued"
n8n_answer["status"] = 503
assert bridge.handle(message(queued)) is False
print("  ok  when n8n is down or refuses, the job stays on the queue for another try")

# ---- n8n saves it: the bridge signs the hand-over for n8n and tells the platform it is running ----
n8n_answer["status"] = 202
calls.clear()
assert bridge.handle(message(queued)) is True
to_n8n, to_platform = calls
assert to_n8n["url"] == "http://n8n:5678/webhook/hello" and to_n8n["headers"]["x-job-id"] == JOB_ID
assert to_n8n["headers"]["x-signature"] == br.sign(CONFIG["N8N_SIGNING_SECRET"], to_n8n["body"]) and json.loads(to_n8n["body"])["input"] == {"name": "Asha"}
assert to_platform["url"].endswith(f"/engine/jobs/{JOB_ID}/events") and store.items["job#" + JOB_ID]["status"] == "running", "the platform accepted the bridge's signature"
print("  ok  a job handed to n8n is signed for n8n, and the platform accepts the bridge's signed 'running' report")

# ---- unusable or overdue messages are dropped, not retried ----
calls.clear()
for bad in ("not json", {"type": "hello"}, {"job_id": "x", "type": "hello"}, {"job_id": JOB_ID, "type": "Bad-Type"}, {**queued, "deadline_epoch": NOW}):
    assert bridge.handle(message(bad)) is True
assert calls == [], "nothing is sent for a message that cannot succeed, or one whose deadline passed (the platform runs its fallback)"
print("  ok  unreadable, badly named and overdue messages are dropped without calling n8n")

# ---- the queue loop deletes only what was handed over ----
class FakeSqs:
    def __init__(self, messages):
        self.messages, self.deleted, self.asked = messages, [], None

    def receive_message(self, **kw):
        self.asked = kw
        return {"Messages": self.messages}

    def delete_message(self, **kw):
        self.deleted.append(kw["ReceiptHandle"])


job2, _ = we.create_job(store, lambda m: None, "acme", "hello", {}, "acme:hello:two", NOW)
sqs = FakeSqs([message({**queued, "job_id": job2["job_id"], "idem_key": "acme:hello:two"}, "keep-or-delete"), message("junk", "junk")])
bridge.sqs = sqs
n8n_answer["status"] = 500
bridge.poll_once()
assert sqs.asked == {"QueueUrl": CONFIG["JOBS_QUEUE_URL"], "MaxNumberOfMessages": 5, "WaitTimeSeconds": 20} and sqs.deleted == ["junk"]
n8n_answer["status"] = 200
bridge.poll_once()
assert sqs.deleted == ["junk", "keep-or-delete", "junk"]
print("  ok  the queue loop long-polls and deletes a message only once n8n has it")

# ---- results from a flow are relayed with the engine's signature ----
status, payload = bridge.relay(f"/events/{JOB_ID}", json.dumps({"event_id": f"{JOB_ID}:done", "status": "done", "result": {"greeting": "Hello Asha"},
                                                                "actions": [{"action_id": f"{JOB_ID}:note", "kind": "owner_note", "text": "Said hello"}]}))
assert (status, payload) == (200, {"ok": True}) and store.items["job#" + JOB_ID]["status"] == "done"
assert store.items["job#" + JOB_ID]["result"] == {"greeting": "Hello Asha"}
assert bridge.relay("/events/nope", "{}")[0] == 404 and bridge.relay(f"/events/{JOB_ID}", "[1]")[0] == 400 and bridge.relay(f"/events/{JOB_ID}", "{")[0] == 400
assert bridge.relay(f"/events/{JOB_ID}", json.dumps({"x": "y" * (25 * 1024)}))[0] == 413
status, payload = bridge.relay(f"/events/{JOB_ID}", json.dumps({"event_id": f"{JOB_ID}:back", "status": "running"}))
assert status == 200, "a backwards status is ignored by the platform, not an error"
assert store.items["job#" + JOB_ID]["status"] == "done"
wrong = br.Bridge({**CONFIG, "ENGINE_SECRET": "w" * 40}, send=send, clock=lambda: NOW + 1)
assert wrong.relay(f"/events/{JOB_ID}", json.dumps({"event_id": "x:1", "status": "done"})) == (502, {"error": "platform_refused", "answer": 401})
print("  ok  a flow's result is relayed with the engine's signature; a wrong secret is refused by the platform")

# ---- heartbeat ----
assert bridge.heartbeat() == 200
engine = store.items["engine#laptop"]
assert engine["version"] == br.VERSION and engine["free_disk_gb"] == 42.0 and engine["running"] >= 1
print("  ok  the heartbeat is signed and shows the engine online with its version, recent jobs and free disk")

# ---- settings ----
assert br.config_from_env({**CONFIG, "PLATFORM_ENGINE_URL": "https://api.example/engine/"})["PLATFORM_ENGINE_URL"] == "https://api.example/engine"
for broken in ({**CONFIG, "ENGINE_SECRET": "short"}, {**CONFIG, "PLATFORM_ENGINE_URL": "http://api.example/engine"}, {k: v for k, v in CONFIG.items() if k != "N8N_URL"}):
    try:
        br.config_from_env(broken)
        raise AssertionError("a broken setting was accepted")
    except SystemExit:
        pass
print("test_engine_bridge.py: the bridge hands jobs over safely and its signatures match the platform's check")
