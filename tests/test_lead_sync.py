"""New leads out to the workflow engine (lambda/lead_sync.py; docs/LEADS.md "Sending new leads to n8n").

Checks:
- Off unless the stack has both lead analytics and the engine (LEAD_SYNC_ENABLED) and the site's own `sync` setting is on.
- A new lead from the form makes one lead_sync job for "site-<name>", with the lead's details only in the queue message; the job record holds none.
- A merged repeat makes no job; a retried send of the same lead makes no second job.
- A queue or store failure never stops the lead from being kept, and logs no contact.
- `sync` is an admin setting: it is not in the site's public config.
"""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("LEADS_TABLE", "LEADS_URL", "META_SECRET_NAME", "ALERTS_TOPIC_ARN", "LEAD_SYNC_ENABLED", "WORKFLOW_ENGINE_QUEUE_URL", "CHATWOOT_TABLE"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import lead_sync  # noqa: E402
import leads  # noqa: E402
import leads_api  # noqa: E402
import portal  # noqa: E402
import workflow_engine as engine  # noqa: E402

T0 = 1_800_000_000
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})
portal.apply_leads = lambda slug, tenant_id, on: 1


def call(method, path, body=None, session=None, now=T0):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    with contextlib.redirect_stdout(io.StringIO()):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


_, body = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]
_, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha"}, admin)
pid, slug = made["item"]["id"], made["item"]["slug"]
os.environ["LEADS_TABLE"] = "leads"
os.environ["LEADS_URL"] = "https://leads.example.com"
leads._store = portal.MemoryStore()
call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True}, admin)

jobs = engine.MemoryStore()
sent = []
fail = {"queue": False}


def queue(message):
    if fail["queue"]:
        raise RuntimeError("queue down")
    sent.append(message)


engine.default_store = lambda: jobs
engine.default_queue = queue


def chat_lead(name, phone, note=""):
    event = {"kind": "chat_lead", "site": slug, "tenant_id": "mds", "agent_id": "desk", "name": name, "phone": phone, "interest": "ADCA", "note": note, "consent": True}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = leads_api.handler(event, now=T0)
    return result["outcome"], out.getvalue()


# ---- off: the stack has no engine ----
assert chat_lead("Ravi Kumar", "9876543210")[0] == "new" and not sent
print("  ok  without the engine on the stack, no job is made")

# ---- on for the stack, off for the site ----
os.environ.update(LEAD_SYNC_ENABLED="true", WORKFLOW_ENGINE_QUEUE_URL="https://sqs.example/q", CHATWOOT_TABLE="cw")
assert chat_lead("Neha Jha", "9123456789")[0] == "new" and not sent
assert leads.settings(leads.site_item(slug))["sync"] is False
print("  ok  with the engine on the stack but the site's sync off, no job is made")

# ---- on for the site ----
status, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"sync": True}, admin)
assert status == 200
item = leads.site_item(slug)
assert leads.settings(item)["sync"] is True and "sync" not in leads.public_config(item, T0)
outcome, logs = chat_lead("Aman Singh", "9988776655", note="Evening batch")
assert outcome == "new" and len(sent) == 1, (outcome, sent)
message = sent[0]
assert message["type"] == "lead_sync" and message["tenant"] == f"site-{slug}" and message["idem_key"].startswith("lead:")
data = message["input"]
assert data["site"] == slug and data["name"] == "Aman Singh" and data["phone"] == "+919988776655" and data["channel"] == "chat" and data["utm"]["utm_source"] == "chat"
job = jobs.get("job#" + message["job_id"])
assert job["status"] == "queued" and "Aman" not in json.dumps(job) and "9988776655" not in json.dumps(job)
assert not any(word in logs for word in ("Aman", "9988776655", "Evening")) and "lead_sync" in logs
print("  ok  a new lead makes one lead_sync job; its details travel only in the queue message, never in the job record or the logs")

# ---- a merged repeat makes no job; a retried send makes no second job ----
assert chat_lead("Aman Singh", "9988776655")[0] == "merged" and len(sent) == 1
lead = next(v for k, v in leads._store.items.items() if k.startswith("lead#") and v.get("name") == "Aman Singh")
with contextlib.redirect_stdout(io.StringIO()):
    assert lead_sync.send(item, lead, T0 + 5) == "repeat"
assert len(sent) == 1
print("  ok  a merged repeat and a retried send make no second job")

# ---- failures never stop the lead ----
fail["queue"] = True
outcome, logs = chat_lead("Pooja Devi", "9876501234")
assert outcome == "new" and any(v.get("name") == "Pooja Devi" for v in leads._store.items.values())
failed_jobs = [v for k, v in jobs.items.items() if k.startswith("job#") and v.get("status") == "failed"]
assert len(failed_jobs) == 1 and failed_jobs[0]["reason"] == "queue_unavailable" and failed_jobs[0].get("attention") is True
fail["queue"] = False
engine.default_store = lambda: (_ for _ in ()).throw(RuntimeError("table down"))
outcome, logs = chat_lead("Ritu Kumari", "9876505678")
assert outcome == "new" and "Ritu" not in logs and "9876505678" not in logs and "error" in logs, logs
print("  ok  a queue or table failure never stops the lead from being kept, and the failed job asks for attention")
print("lead sync: all checks passed")
