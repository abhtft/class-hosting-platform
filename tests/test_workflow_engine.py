"""The workflow engine's platform side (lambda/workflow_engine.py, docs/WORKFLOW_ENGINE.md), checkpoint CP1, all offline:
off by default, a job is made once per idempotency key, a bad or old signature is refused, a repeated event is ignored, a status never moves backwards, each action
runs once, an overdue job runs its fallback once, the heartbeat shows online and offline, Studio's routes see only the business's own jobs, and the DynamoDB store
sends the conditional writes the design relies on."""
import hashlib
import hmac
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
os.environ.setdefault("CHATWOOT_TABLE", "test-table")

import workflow_engine as we  # noqa: E402

LOGS = []
we.log = lambda what, **details: LOGS.append({"what": what, **details})
NOW = 1_800_000_000
SECRET = "s" * 40


def engine_secret(now):
    return {"engine": "laptop", "secret": SECRET}


def signed(subject, body, stamp=NOW, secret=SECRET):
    return {"x-engine-timestamp": str(stamp), "x-engine-signature": hmac.new(secret.encode(), f"{stamp}.{subject}.{body}".encode(), hashlib.sha256).hexdigest()}


def http(method, path, body="", headers=None):
    return {"requestContext": {"http": {"method": method}}, "rawPath": path, "headers": headers or {}, "body": body}


def call(store, method, path, body, headers, now=NOW, alerts=None):
    answer = we.handler(http(method, path, body, headers), None, now=now, store=store, secret=engine_secret, alert=(alerts.append if alerts is not None else (lambda *a: None)))
    return answer["statusCode"], json.loads(answer["body"])


def event(job_id, event_id, status, **more):
    return json.dumps({"event_id": event_id, "status": status, **more}, separators=(",", ":"))


# ---- off by default: nothing answers and nothing is swept ----
os.environ.pop("WORKFLOW_ENGINE_ENABLED", None)
store = we.MemoryStore()
assert we.handler(http("PUT", "/engine/heartbeat", "{}"), None, now=NOW, store=store, secret=engine_secret)["statusCode"] == 404
assert we.handler({}, None, now=NOW, store=store) == {"off": True}
assert we.admin_route("acme", "GET", "/admin/jobs", dict, NOW, store=store) == (404, {"error": "not_found", "message": "The workflow engine is not switched on."})
assert we.admin_route("acme", "GET", "/admin/agents", dict, NOW, store=store) is None, "other admin routes are not the engine's"
assert store.items == {}
os.environ["WORKFLOW_ENGINE_ENABLED"] = "true"
print("  ok  off by default: every route answers not found and the sweeper does nothing")

# ---- making a job: once per idempotency key, input only in the queue message ----
sent = []
job, made = we.create_job(store, sent.append, "acme", "hello", {"to": "me"}, "acme:hello:1", NOW)
assert made and job["status"] == "queued" and job["type"] == "hello" and job["deadline"] == NOW + 3600
job_id = job["job_id"]
assert we.JOB_ID.fullmatch(job_id)
assert len(sent) == 1 and sent[0]["job_id"] == job_id and sent[0]["input"] == {"to": "me"} and sent[0]["tenant"] == "acme" and sent[0]["deadline_epoch"] == NOW + 3600
assert sent[0]["deadline"] == "2027-01-15T09:00:00Z" and sent[0]["attempt"] == 1
assert "input" not in store.items["job#" + job_id], "the input travels only in the queue message"
again, made_again = we.create_job(store, sent.append, "acme", "hello", {"to": "me"}, "acme:hello:1", NOW + 5)
assert not made_again and again["job_id"] == job_id and len(sent) == 1, "a repeat (the customer sent YES twice) makes nothing new"
other, made_other = we.create_job(store, sent.append, "other-biz", "hello", {}, "acme:hello:1", NOW)
assert made_other and other["job_id"] != job_id, "the key is per business"
assert store.items["jobidx#acme"]["jobs"] == [job_id]
for bad in (("nope", {}, "k"), ("hello", [], "k"), ("hello", {}, ""), ("hello", {}, "bad key!"), ("hello", {"x": "y" * (33 * 1024)}, "k")):
    try:
        we.create_job(store, sent.append, "acme", *bad, NOW)
        raise AssertionError(f"accepted {bad[0]!r}")
    except we.Invalid:
        pass
for seconds in (59, 15 * 86400):
    try:
        we.create_job(store, sent.append, "acme", "hello", {}, f"k{seconds}", NOW, seconds)
        raise AssertionError("deadline outside 60 s to 14 days")
    except we.Invalid:
        pass


def broken(message):
    raise RuntimeError("sqs down")


failed, _ = we.create_job(store, broken, "acme", "hello", {}, "acme:hello:broken", NOW)
assert failed["status"] == "failed" and failed["reason"] == "queue_unavailable" and failed["attention"] is True, "a job that cannot reach the queue is flagged at once"
print("  ok  a job is made once per business and key, its input only in the queue; a queue failure shows under Needs attention")

# ---- signatures ----
body = event(job_id, "e1", "running")
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body, {}) == (401, {"error": "unauthorized", "message": "Bad or old signature."})
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body, signed(job_id, body, secret="x" * 40))[0] == 401, "another secret"
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body, signed(job_id, body, stamp=NOW - 301))[0] == 401, "older than 5 minutes"
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body, signed(job_id, body, stamp=NOW + 301))[0] == 401, "too far ahead"
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body, signed("j_" + "0" * 24, body))[0] == 401, "signed for another job"
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body + " ", signed(job_id, body))[0] == 401, "a changed body"
assert call(store, "PUT", "/engine/heartbeat", "{}", signed(job_id, "{}"))[0] == 401, "a job signature is not a heartbeat signature"
assert store.items["job#" + job_id]["status"] == "queued", "nothing changed"
print("  ok  unsigned, wrongly signed, old, future and replayed-for-another-job calls are refused")

# ---- events: forward only, repeats ignored, actions once ----
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body, signed(job_id, body)) == (200, {"ok": True, "status": "running", "actions": []})
assert call(store, "POST", f"/engine/jobs/{job_id}/events", body, signed(job_id, body))[1]["ignored"] == "repeat"
wait = event(job_id, "e2", "waiting_approval", result={"batch": 42})
assert call(store, "POST", f"/engine/jobs/{job_id}/events", wait, signed(job_id, wait))[1]["status"] == "waiting_approval"
back = event(job_id, "e3", "running")
assert call(store, "POST", f"/engine/jobs/{job_id}/events", back, signed(job_id, back))[1] == {"ok": True, "ignored": "not_forward", "status": "waiting_approval"}
actions = [{"action_id": f"{job_id}:note", "kind": "owner_note", "text": "42 reminders sent"}, {"action_id": f"{job_id}:wa", "kind": "whatsapp_send", "text": "hi"},
           {"action_id": "j_other:note", "kind": "owner_note", "text": "x"}, {"action_id": f"{job_id}:empty", "kind": "owner_note", "text": " "}]
done = event(job_id, "e4", "done", result={"sent": 42, "skipped": 3}, actions=actions)
status, payload = call(store, "POST", f"/engine/jobs/{job_id}/events", done, signed(job_id, done))
assert status == 200 and payload["status"] == "done"
assert [one["outcome"] for one in payload["actions"]] == ["done", "skipped", "refused", "refused"], payload["actions"]
item = store.items["job#" + job_id]
assert item["status"] == "done" and item["result"] == {"sent": 42, "skipped": 3} and [n["text"] for n in item["notes"]] == ["42 reminders sent"]
again = event(job_id, "e5", "done", actions=actions[:1])
assert call(store, "POST", f"/engine/jobs/{job_id}/events", again, signed(job_id, again))[1]["ignored"] == "not_forward", "a finished job stays finished"
assert len(store.items["job#" + job_id]["notes"]) == 1, "the owner's note is written once"
expired_try = event(job_id, "e6", "expired")
assert call(store, "POST", f"/engine/jobs/{job_id}/events", expired_try, signed(job_id, expired_try))[0] == 400, "only the platform may expire a job"
missing = "j_" + "a" * 24
nobody = event(missing, "e1", "running")
assert call(store, "POST", f"/engine/jobs/{missing}/events", nobody, signed(missing, nobody))[0] == 404
for bad in ("not json", json.dumps([1]), json.dumps({"event_id": "bad id!", "status": "done"}), json.dumps({"event_id": "x", "status": "done", "result": "text"}),
            json.dumps({"event_id": "x", "status": "done", "actions": [1] * 21})):
    assert call(store, "POST", f"/engine/jobs/{job_id}/events", bad, signed(job_id, bad))[0] == 400, bad
job2, _ = we.create_job(store, sent.append, "acme", "hello", {}, "acme:hello:2", NOW)
failing = event(job2["job_id"], "f1", "failed", reason="sheet_unreachable")
assert call(store, "POST", f"/engine/jobs/{job2['job_id']}/events", failing, signed(job2["job_id"], failing))[1]["status"] == "failed"
assert store.items["job#" + job2["job_id"]]["attention"] is True and store.items["job#" + job2["job_id"]]["reason"] == "sheet_unreachable"
print("  ok  status moves only forward, a repeated event is ignored, each action runs once, unknown kinds are skipped, a failure needs attention")

# ---- heartbeat ----
beat = json.dumps({"version": "1.0.0", "running": 2, "free_disk_gb": 31.5})
assert call(store, "PUT", "/engine/heartbeat", beat, signed("heartbeat", beat)) == (200, {"ok": True})
assert we.engine_status(store, "laptop", NOW + 60)["online"] is True
off = we.engine_status(store, "laptop", NOW + 181)
assert off["online"] is False and off["offline_since"] == NOW and off["version"] == "1.0.0" and off["running"] == 2 and off["free_disk_gb"] == 31.5
assert we.engine_status(store, "laptop2", NOW) == {"engine": "laptop2", "online": False, "last_seen": None}
later = NOW + 4000
assert call(store, "PUT", "/engine/heartbeat", beat, signed("heartbeat", beat, stamp=later), now=later)[0] == 200
assert store.items["engine#laptop"]["gaps"] == [{"from": NOW, "to": later}], "a gap is kept for the uptime review"
assert call(store, "PUT", "/engine/heartbeat", "[]", signed("heartbeat", "[]"))[0] == 400
print("  ok  the heartbeat shows the engine online, then offline since its last call, and keeps the gaps")

# ---- the sweeper: overdue jobs expire once and run their fallback ----
sweep_store = we.MemoryStore()
alerts = []
late, _ = we.create_job(sweep_store, sent.append, "acme", "hello", {}, "late", NOW)
fine, _ = we.create_job(sweep_store, sent.append, "acme", "followup_batch", {}, "fine", NOW)
done_job, _ = we.create_job(sweep_store, sent.append, "acme", "hello", {}, "done-already", NOW)
sweep_store.items["job#" + done_job["job_id"]]["status"] = "done"
result = we.handler({"source": "aws.events"}, None, now=NOW + 3601, store=sweep_store, alert=lambda subject, text: alerts.append((subject, text)))
assert result == {"expired": 1, "errors": 0}
late_item = sweep_store.items["job#" + late["job_id"]]
assert late_item["status"] == "expired" and late_item["reason"] == "deadline_passed" and late_item["attention"] is True and late_item["fallback_done"] == "owner_alert"
assert len(alerts) == 1 and late["job_id"] in alerts[0][1] and "acme" in alerts[0][1]
assert sweep_store.items["job#" + fine["job_id"]]["status"] == "queued" and sweep_store.items["job#" + done_job["job_id"]]["status"] == "done"
assert we.sweep(sweep_store, NOW + 3700, lambda *a: alerts.append(a)) == {"expired": 0, "errors": 0} and len(alerts) == 1, "swept once"
late_event = event(late["job_id"], "late1", "done")
assert call(sweep_store, "POST", f"/engine/jobs/{late['job_id']}/events", late_event, signed(late["job_id"], late_event, stamp=NOW + 3800), now=NOW + 3800)[1]["ignored"] == "not_forward", \
    "the engine finishing after the deadline changes nothing: the fallback already ran"
assert sweep_store.items["jobsweep#cursor"]["hour"] == (NOW + 3601) // 3600, "every earlier hour is finished, so the cursor moves to now"
fine_hour = (NOW + 86400) // 3600
assert fine["job_id"] in sweep_store.items[f"jobdue#{fine_hour}"]["jobs"], "each job sits in its deadline hour's bucket"
reads = []
original_get = sweep_store.get
sweep_store.get = lambda pk: (reads.append(pk), original_get(pk))[1]
we.sweep(sweep_store, NOW + 3900, None)
assert all(not pk.startswith("jobdue#") or int(pk.split("#")[1]) >= (NOW + 3601) // 3600 for pk in reads), "a later run starts at its cursor, not 15 days back"
assert not any(pk.startswith("jobdue#") and int(pk.split("#")[1]) > (NOW + 3900) // 3600 for pk in reads), "and never reads a future hour"
sweep_store.get = original_get
assert we.sweep(sweep_store, NOW + 86401, None) == {"expired": 1, "errors": 0} and sweep_store.items["job#" + fine["job_id"]]["status"] == "expired", \
    "the cursor walks forward hour by hour and catches the next job at its deadline"
# a job whose status moved while the sweeper ran keeps the cursor at its hour, so it is looked at again
race_store = we.MemoryStore()
racer, _ = we.create_job(race_store, sent.append, "acme", "hello", {}, "racer", NOW)
real_move = race_store.move
race_store.move = lambda pk, expected, changes: False
assert we.sweep(race_store, NOW + 7200, None)["expired"] == 0 and race_store.items["jobsweep#cursor"]["hour"] == (NOW + 3600) // 3600
race_store.move = real_move
assert we.sweep(race_store, NOW + 7500, None)["expired"] == 1, "the next run expires it"
print("  ok  an overdue job expires once, its fallback alerts once, a late result from the engine is ignored, and the sweeper reads only its hour buckets")

# ---- list items: two writers at once never lose a job id ----
list_store = we.MemoryStore()
we.add_to_list(list_store, "jobidx#acme", "j_" + "1" * 24, limit=3)
first_put = list_store.put_versioned
state = {"raced": False}


def racing_put(item, version):  # another create slips in between this writer's read and write
    if not state["raced"]:
        state["raced"] = True
        first_put({**list_store.items["jobidx#acme"], "jobs": ["j_" + "2" * 24] + list_store.items["jobidx#acme"]["jobs"], "version": version + 1}, version)
    return first_put(item, version)


list_store.put_versioned = racing_put
we.add_to_list(list_store, "jobidx#acme", "j_" + "3" * 24, limit=3)
assert list_store.items["jobidx#acme"]["jobs"] == ["j_" + "3" * 24, "j_" + "2" * 24, "j_" + "1" * 24] and list_store.items["jobidx#acme"]["version"] == 3
list_store.put_versioned = lambda item, version: False
try:
    we.add_to_list(list_store, "jobidx#acme", "j_" + "4" * 24, limit=3)
    raise AssertionError("a list that never takes the write is reported")
except we.Invalid:
    pass
full = we.MemoryStore()
full.items["jobdue#1"] = {"pk": "jobdue#1", "jobs": [f"j_{n:024x}" for n in range(we.BUCKET_LIMIT)], "version": 1}
try:
    we.add_to_list(full, "jobdue#1", "j_" + "f" * 24, limit=None)
    raise AssertionError("a full hour bucket is refused")
except we.Invalid:
    pass
print("  ok  a business's job list and an hour's bucket never lose an id when two jobs are made at once, and a full bucket is refused")

# ---- Studio's routes: only the business's own jobs ----
os.environ["WORKFLOW_ENGINE_NAME"] = "laptop"
status, listing = we.admin_route("acme", "GET", "/admin/jobs", dict, NOW, store=store)
assert status == 200 and {j["job_id"] for j in listing["jobs"]} >= {job_id, job2["job_id"]} and all("idem_key" not in j for j in listing["jobs"])
assert {j["job_id"] for j in listing["attention"]} == {failed["job_id"], job2["job_id"]}
assert other["job_id"] not in {j["job_id"] for j in listing["jobs"]}
assert we.admin_route("acme", "GET", f"/admin/jobs/{other['job_id']}", dict, NOW, store=store)[0] == 404, "another business's job is not found"
assert we.admin_route("other-biz", "GET", f"/admin/jobs/{other['job_id']}", dict, NOW, store=store)[1]["job"]["job_id"] == other["job_id"]
assert we.admin_route("acme", "DELETE", f"/admin/jobs/{job_id}", dict, NOW, store=store)[0] == 405
posted = []
status, made_payload = we.admin_route("acme", "POST", "/admin/jobs", lambda: {"type": "hello", "idem_key": "studio-1"}, NOW, store=store, queue=posted.append)
assert status == 201 and made_payload["made"] is True and posted[0]["input"] == {}
assert we.admin_route("acme", "POST", "/admin/jobs", lambda: {"type": "hello", "idem_key": "studio-1"}, NOW, store=store, queue=posted.append)[0] == 200
status, health = we.admin_route("acme", "GET", "/admin/engine", dict, NOW + 4010, store=store)
assert status == 200 and health["online"] is True and health["engine"] == "laptop"
print("  ok  Studio lists the business's own jobs and those needing attention, makes a job once, and reads the engine's health")

# ---- through the Chatwoot admin function (after its service key check) ----
import chatwoot_admin as admin  # noqa: E402
import chatwoot_projects as projects  # noqa: E402

we._AWS["store"] = store
import chatwoot_registry as reg  # noqa: E402

try:
    admin.route(None, {"tenant_id": "acme"}, "POST", "/admin/jobs", {"body": json.dumps({"type": "nope", "idem_key": "x"})}, NOW)
    raise AssertionError("an unknown type is refused")
except reg.Invalid as error:
    assert "type is one of" in str(error), "a bad request becomes the admin function's 400"
os.environ["WORKFLOW_ENGINE_QUEUE_URL"] = "https://sqs.example/queue"
sent_by_admin = []
we.default_queue = sent_by_admin.append
status, payload = admin.route(None, {"tenant_id": "acme"}, "POST", "/admin/jobs", {"body": json.dumps({"type": "hello", "idem_key": "via-admin"})}, NOW)
assert status == 201 and payload["made"] and sent_by_admin[0]["job_id"] == payload["job"]["job_id"]
assert admin.route(None, {"tenant_id": "acme"}, "GET", "/admin/engine", {}, NOW + 4010)[1]["online"] is True
assert projects.classify("POST", "/admin/jobs") == ("job.create", None) and projects.classify("GET", "/admin/jobs") is None, "making a job is recorded in the audit trail"
print("  ok  the admin function serves the job routes after its key check, and a job made through Studio is recorded")


# ---- the DynamoDB store: the conditional writes the design relies on ----
class ConditionFailed(Exception):
    pass


class FakeTable:
    def __init__(self):
        self.calls = []
        self.fail_next = False

    def _maybe_fail(self):
        if self.fail_next:
            from botocore.exceptions import ClientError
            self.fail_next = False
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "op")

    def put_item(self, **kw):
        self.calls.append(("put", kw))
        self._maybe_fail()

    def update_item(self, **kw):
        self.calls.append(("update", kw))
        self._maybe_fail()

    def get_item(self, **kw):
        self.calls.append(("get", kw))
        return {}

    def delete_item(self, **kw):
        self.calls.append(("delete", kw))



table = FakeTable()
dynamo = we.DynamoJobStore(table)
assert dynamo.put_new({"pk": "jobkey#a#b", "job_id": "j"}) is True
assert table.calls[-1][1]["ConditionExpression"] == "attribute_not_exists(pk)"
table.fail_next = True
assert dynamo.put_new({"pk": "jobkey#a#b"}) is False, "a second writer of the same key loses"
assert dynamo.move("job#1", "queued", {"status": "running", "updated_at": 5}) is True
kind, kw = table.calls[-1]
assert kind == "update" and kw["ConditionExpression"] == "#status = :expected" and kw["ExpressionAttributeValues"][":expected"] == "queued"
assert kw["UpdateExpression"] == "SET #k0 = :v0, #k1 = :v1" and kw["ExpressionAttributeNames"]["#k0"] == "status"
table.fail_next = True
assert dynamo.move("job#1", "queued", {"status": "expired"}) is False, "a status that moved meanwhile is not overwritten"
assert dynamo.put_versioned({"pk": "jobidx#a", "jobs": [], "version": 1}, 0) is True and table.calls[-1][1]["ConditionExpression"] == "attribute_not_exists(pk)"
assert dynamo.put_versioned({"pk": "jobidx#a", "jobs": [], "version": 4}, 3) is True
kw = table.calls[-1][1]
assert kw["ConditionExpression"] == "#version = :version" and kw["ExpressionAttributeValues"] == {":version": 3}
table.fail_next = True
assert dynamo.put_versioned({"pk": "jobidx#a", "version": 4}, 3) is False, "a list item changed meanwhile is read again"
assert not hasattr(dynamo, "overdue") and not hasattr(table, "scan"), "nothing scans the table"
assert dynamo.get("job#x") is None and table.calls[-1][1]["ConsistentRead"] is True
print("  ok  the DynamoDB store makes each item once, moves a status only from the one it read, writes a list only over the version it read, and never scans")

# ---- the secret ----
assert we.parse_secret(json.dumps({"secret": "a" * 64}), "laptop") == {"engine": "laptop", "secret": "a" * 64}
for raw, name in ((json.dumps({"secret": "short"}), "laptop"), (json.dumps({"secret": "a" * 64}), "Bad Name"), ("[]", "laptop")):
    try:
        we.parse_secret(raw, name)
        raise AssertionError("accepted a bad secret")
    except we.Invalid:
        pass
broken_secret = we.handler(http("PUT", "/engine/heartbeat", "{}"), None, now=NOW, store=store, secret=lambda now: (_ for _ in ()).throw(RuntimeError("no secret")))
assert broken_secret["statusCode"] == 503
assert not any("secret" in json.dumps(line).lower() and SECRET in json.dumps(line) for line in LOGS), "the secret is never logged"
print("test_workflow_engine.py: CP1 holds offline (signatures, repeats, forward-only status, actions once, deadlines and fallbacks, heartbeat, Studio routes)")
