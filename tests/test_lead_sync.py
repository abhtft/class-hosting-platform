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

# ---- next-step bots: a lead that reaches the site's status makes one next_step job ----
engine.default_store = lambda: jobs
invoked = []


class FakeLambda:
    def invoke(self, FunctionName, InvocationType, Payload):
        assert FunctionName == "leads-fn" and InvocationType == "Event"
        event = json.loads(Payload)
        invoked.append(event)
        invoked_answers.append(leads_api.handler(event, now=T0 + 100))


invoked_answers = []
leads._lambda_client["c"] = FakeLambda()
with contextlib.redirect_stdout(io.StringIO()):
    assert leads.start_next_step({"slug": slug, "status": "won"}, "x") == "not_installed", "without the template's function name, nothing is asked"
os.environ["LEADS_NEXT_STEP_FUNCTION"] = "leads-fn"
sent.clear()
for bad in ({"agent": "Bad Name", "kind": "reminder", "on": "won"}, {"agent": "fees", "kind": "spam", "on": "won"}, {"agent": "fees", "kind": "reminder", "on": "new"},
            {"agent": "fees", "kind": "reminder", "on": "won", "extra": 1}, "fees"):
    assert call("POST", f"/api/admin/tokens/{pid}/leads", {"next_step": bad}, admin)[0] == 400, bad
assert leads.settings(leads.site_item(slug))["next_step"] is None, "off until set"
aman = leads.lead_id(lead["pk"])
assert call("POST", f"/api/admin/leads/{aman}", {"status": "won"}, admin)[0] == 200 and not sent, "no next step set: no job"
assert call("POST", f"/api/admin/tokens/{pid}/leads", {"next_step": {"agent": "fees-reminder", "kind": "reminder", "on": "won"}}, admin)[0] == 200
item = leads.site_item(slug)
assert leads.settings(item)["next_step"] == {"agent": "fees-reminder", "kind": "reminder", "on": "won"} and "next_step" not in leads.public_config(item, T0)
n = len(invoked)
call("POST", f"/api/admin/leads/{aman}", {"status": "contacted"}, admin)
assert not sent and len(invoked) == n, "another status: nothing asked, no job"
out = io.StringIO()
with contextlib.redirect_stdout(out):
    status, _ = call("POST", f"/api/admin/leads/{aman}", {"status": "won"}, admin)
assert status == 200 and len(sent) == 1, sent
message = sent[0]
assert message["type"] == "next_step" and message["tenant"] == f"site-{slug}" and message["idem_key"] == "next:" + aman.replace("~", ":") + ":won"
assert message["input"]["agent"] == "fees-reminder" and message["input"]["kind"] == "reminder" and message["input"]["status"] == "won" and message["input"]["phone"] == "+919988776655"
assert "Aman" not in json.dumps(jobs.get("job#" + message["job_id"]))
assert invoked[-1] == {"kind": "next_step", "lead": aman} and invoked_answers[-1] == {"outcome": "made"}, "the portal names only the lead; the leads function makes the job"
assert "Aman" not in out.getvalue() and "9988776655" not in out.getvalue()
with contextlib.redirect_stdout(io.StringIO()):
    assert leads_api.handler({"kind": "next_step", "lead": "../x"}, now=T0) == {"outcome": "bad_event"}
    assert leads_api.handler({"kind": "next_step", "lead": slug + "~0000000001~deadbeef"}, now=T0) == {"outcome": "not_found"}
    assert leads_api.handler({"kind": "next_step", "lead": aman, "rawPath": "/v1/lead"}, now=T0)["statusCode"] == 404, "an HTTP request is never the direct invoke"
call("POST", f"/api/admin/leads/{aman}", {"status": "contacted"}, admin)
call("POST", f"/api/admin/leads/{aman}", {"status": "won"}, admin)
assert len(sent) == 1, "back to the same status: no second job"
print("  ok  next step: off until set, odd settings refused, one next_step job when a lead reaches the status, details only in the queue message, never twice")

# ---- a next offer is marketing: it needs the marketing tick ----
call("POST", f"/api/admin/tokens/{pid}/leads", {"next_step": {"agent": "next-course", "kind": "upsell", "on": "qualified"}}, admin)
call("POST", f"/api/admin/leads/{aman}", {"status": "qualified"}, admin)
assert len(sent) == 1 and invoked_answers[-1] == {"outcome": "no_consent"}, "a chat lead has no marketing tick: no next offer"
assert lead_sync.consented({"consent": {"version": "v1", "marketing": True}}, "upsell") and not lead_sync.consented({"consent": {"version": "v1", "marketing": False}}, "upsell")
assert lead_sync.consented({"consent": {"version": "chat_message"}}, "feedback") and not lead_sync.consented({}, "reminder")
assert not lead_sync.consented({"consent": {"version": "added_by_business", "marketing": False}}, "reminder"), "a lead the business typed in gave no consent"
assert call("POST", f"/api/admin/tokens/{pid}/leads", {"next_step": None}, admin)[0] == 200 and leads.settings(leads.site_item(slug))["next_step"] is None
print("  ok  a next offer needs the marketing tick; a reminder or feedback needs consent; null switches the next step off")
print("lead sync: all checks passed")
