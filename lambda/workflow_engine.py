"""The workflow engine's platform side (docs/WORKFLOW_ENGINE.md): jobs that can wait, run by an engine (n8n) on a machine that pulls them from a queue.

Only work that can wait goes to the engine. A customer's live reply never waits on it: nothing here is on the webhook or worker path, and an agent without engine jobs is
exactly as fast as before. Everything is behind the WorkflowEngineEnabled switch (off by default; with it off none of this is created and every /admin/jobs route answers
"not found").

How a job moves:

1. **Create.** Studio (or, later, the worker) asks for a job: a known type, the business, an input and an idempotency key. A conditional write on
   `jobkey#<tenant>#<key>` makes the same job once, even if the customer sends "YES" twice. The job item `job#<id>` keeps ids, status and times; the input travels
   only in the queue message (SQS keeps it at most 14 days).
2. **Pull.** The bridge on the engine machine long-polls the queue (its AWS key can only receive, delete and extend messages on that one queue), hands the job to n8n
   and deletes the message once n8n has saved it. Nothing on that machine is open to the internet.
3. **Report.** The bridge signs every call back to the platform: `X-Engine-Timestamp` and `X-Engine-Signature` = hex HMAC-SHA256 of `<timestamp>.<job id>.<body>` (the
   heartbeat signs `<timestamp>.heartbeat.<body>`) with the engine's secret from Secrets Manager. A timestamp more than 5 minutes off, a bad signature, an event id seen
   before and a status that would move backwards are all refused or ignored. Status moves only forward: queued -> running -> waiting_approval -> done | failed | expired.
4. **Act.** Each `action` in an event is carried out once, keyed by its `action_id`. The platform, never the engine, does anything a customer could see; today the only
   action kind is `owner_note` (a line the owner reads in Studio). Other kinds are recorded as skipped.
5. **Deadline.** Every job type has a deadline. Creating a job also adds its id to the hour bucket `jobdue#<hour of its deadline>`. The sweeper (every 5 minutes)
   reads only the buckets from its cursor (`jobsweep#cursor`) up to the current hour, never the whole table, marks an overdue job `expired` and runs its type's
   fallback on AWS, without the engine: today `owner_alert` (the job shows under "Needs attention" in Studio, and the operators get an e-mail when alerts are set up).
6. **Heartbeat.** Every minute the bridge says it is alive (version, running jobs, free disk). Studio shows "Engine online" or "offline since ...".
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time

import platform_settings

STATUSES = ("queued", "running", "waiting_approval", "done", "failed", "expired")
RANK = {"queued": 0, "running": 1, "waiting_approval": 2, "done": 3, "failed": 3, "expired": 3}
FINAL = {"done", "failed", "expired"}
ENGINE_SETS = {"running", "waiting_approval", "done", "failed"}  # `expired` is the platform's word alone (the sweeper)

# The job types the platform knows. A type the engine has no flow for simply waits in the queue until its deadline, then its fallback runs.
JOB_TYPES = {
    "hello": {"deadline_seconds": platform_settings.value("engine.deadlineHelloSeconds"), "fallback": "owner_alert", "about": "A test job: the engine answers done. Used for CP2 (queue -> engine -> callback)."},
    "followup_batch": {"deadline_seconds": platform_settings.value("engine.deadlineFollowupSeconds"), "fallback": "owner_alert", "about": "Follow-up Desk: an owner-approved WhatsApp batch to a list (first real flow, E5)."},
    "review_request": {"deadline_seconds": platform_settings.value("engine.deadlineReviewSeconds"), "fallback": "owner_alert", "about": "Ask customers for a Google review, then draft replies (later)."},
    "lead_sync": {"deadline_seconds": platform_settings.value("engine.deadlineLeadSyncSeconds"), "fallback": "owner_alert", "about": "Send a new lead to a sheet, CRM or e-mail (later)."},
    "next_step": {"deadline_seconds": platform_settings.value("engine.deadlineNextStepSeconds"), "fallback": "owner_alert", "about": "A lead reached a status: the site's next-step bot (reminder, feedback or next offer) writes to the person."},
}
ACTION_KINDS = {"owner_note"}

SKEW_SECONDS = platform_settings.value("engine.timestampToleranceSeconds")
ONLINE_SECONDS = platform_settings.value("engine.onlineSeconds")  # three missed heartbeats (one a minute) and the engine shows offline
MAX_INPUT = platform_settings.kb("engine.maxInputKB")
MAX_RESULT = platform_settings.kb("engine.maxResultKB")
MAX_ACTIONS = platform_settings.value("engine.maxActions")
MAX_NOTE = platform_settings.value("engine.maxNoteChars")
MAX_NOTES = platform_settings.value("engine.maxNotes")
INDEX_SIZE = platform_settings.value("engine.jobListSize")  # the newest jobs of a business that Studio can list
BUCKET_LIMIT = platform_settings.value("engine.jobsPerHour")  # job ids in one hour's deadline bucket (keeps the item far below DynamoDB's 400 KB)
SWEEP_HOURS = 15 * 24  # how far back a sweeper with no cursor looks (no job's deadline is more than 14 days out)
LIST_WRITE_TRIES = 6  # a list item (an index or a bucket) is written with a version check; two writers at once retry
EVENT_TTL = platform_settings.value("engine.eventKeepDays") * 86400
JOB_TTL = platform_settings.value("engine.jobKeepDays") * 86400  # a finished job is kept 90 days, then DynamoDB removes it
JOB_ID = re.compile(r"j_[0-9a-f]{24}")
EVENT_ID = re.compile(r"[A-Za-z0-9_.:-]{1,80}")
IDEM_KEY = re.compile(r"[A-Za-z0-9_.:@-]{1,160}")
TENANT_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
ENGINE_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
SECRET_CACHE_SECONDS = 300


class Invalid(Exception):
    pass


def log(what, **details):
    print(json.dumps({"workflow_engine": what, **details}))


def enabled():
    return os.environ.get("WORKFLOW_ENGINE_ENABLED") == "true"


def new_job_id():
    return "j_" + secrets.token_hex(12)


# ---------- storage ----------

class MemoryStore:
    """The same contract as DynamoJobStore, in memory, for the tests."""

    def __init__(self):
        self.items = {}

    def get(self, pk):
        item = self.items.get(pk)
        return json.loads(json.dumps(item)) if item is not None else None

    def put_new(self, item):
        if item["pk"] in self.items:
            return False
        self.items[item["pk"]] = json.loads(json.dumps(item))
        return True

    def put(self, item):
        self.items[item["pk"]] = json.loads(json.dumps(item))

    def move(self, pk, expected_status, changes):
        """Write `changes` only if the item is still at `expected_status` (one writer wins)."""
        item = self.items.get(pk)
        if item is None or item.get("status") != expected_status:
            return False
        item.update(json.loads(json.dumps(changes)))
        return True

    def put_versioned(self, item, version):
        """Write `item` only if the stored one still has `version` (0: none stored yet). True when written."""
        current = self.items.get(item["pk"])
        if (current or {}).get("version", 0) != version:
            return False
        self.items[item["pk"]] = json.loads(json.dumps(item))
        return True

    def delete(self, pk):
        self.items.pop(pk, None)


class DynamoJobStore:
    """Single items of the Chatwoot table: job#, jobkey#, jobidx#, jobdue#, jobsweep#, jobevent#, jobaction#, engine#. No scans and no queries."""

    def __init__(self, table):
        self.table = table

    def get(self, pk):
        item = self.table.get_item(Key={"pk": pk}, ConsistentRead=True).get("Item")
        return _plain(item) if item else None

    def put_new(self, item):
        from botocore.exceptions import ClientError
        try:
            self.table.put_item(Item=_dynamo(item), ConditionExpression="attribute_not_exists(pk)")
            return True
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                return False
            raise

    def put(self, item):
        self.table.put_item(Item=_dynamo(item))

    def move(self, pk, expected_status, changes):
        from botocore.exceptions import ClientError
        names = {"#status": "status"}
        values = {":expected": expected_status}
        sets = []
        for number, (key, value) in enumerate(changes.items()):
            names[f"#k{number}"] = key
            values[f":v{number}"] = _dynamo(value)
            sets.append(f"#k{number} = :v{number}")
        try:
            self.table.update_item(Key={"pk": pk}, UpdateExpression="SET " + ", ".join(sets), ConditionExpression="#status = :expected",
                                   ExpressionAttributeNames=names, ExpressionAttributeValues=values)
            return True
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                return False
            raise

    def put_versioned(self, item, version):
        from botocore.exceptions import ClientError
        try:
            if version:
                self.table.put_item(Item=_dynamo(item), ConditionExpression="#version = :version", ExpressionAttributeNames={"#version": "version"},
                                    ExpressionAttributeValues={":version": version})
            else:
                self.table.put_item(Item=_dynamo(item), ConditionExpression="attribute_not_exists(pk)")
            return True
        except ClientError as error:
            if error.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                return False
            raise

    def delete(self, pk):
        self.table.delete_item(Key={"pk": pk})


def _dynamo(value):
    """Python values to what DynamoDB takes (floats as Decimal)."""
    from decimal import Decimal
    return json.loads(json.dumps(value), parse_float=Decimal)


def _plain(value):
    from decimal import Decimal
    if isinstance(value, Decimal):
        return int(value) if value == int(value) else float(value)
    if isinstance(value, dict):
        return {key: _plain(inner) for key, inner in value.items()}
    if isinstance(value, list):
        return [_plain(inner) for inner in value]
    return value


_AWS = {}


def aws_client(service):
    if service not in _AWS:
        import boto3
        _AWS[service] = boto3.client(service)
    return _AWS[service]


def default_store():
    if "store" not in _AWS:
        import boto3
        _AWS["store"] = DynamoJobStore(boto3.resource("dynamodb").Table(os.environ["CHATWOOT_TABLE"]))
    return _AWS["store"]


def default_queue(message):
    aws_client("sqs").send_message(QueueUrl=os.environ["WORKFLOW_ENGINE_QUEUE_URL"], MessageBody=json.dumps(message))


def default_alert(subject, text):
    topic = os.environ.get("ALERTS_TOPIC_ARN") or ""
    if topic:
        aws_client("sns").publish(TopicArn=topic, Subject=subject[:99], Message=text)


_SECRET = {"at": None, "value": None}


def default_secret(now):
    """The engine's signing secret from Secrets Manager ({"secret": "..."}), kept five minutes so a rotation reaches every instance soon."""
    if _SECRET["value"] is None or _SECRET["at"] is None or now - _SECRET["at"] > SECRET_CACHE_SECONDS:
        raw = aws_client("secretsmanager").get_secret_value(SecretId=os.environ["WORKFLOW_ENGINE_SECRET"])["SecretString"]
        _SECRET["value"], _SECRET["at"] = parse_secret(raw, os.environ.get("WORKFLOW_ENGINE_NAME", "")), now
    return _SECRET["value"]


def parse_secret(raw, name):
    data = json.loads(raw)
    secret = data.get("secret") if isinstance(data, dict) else None
    if not ENGINE_NAME.fullmatch(name or "") or not isinstance(secret, str) or len(secret) < 32:
        raise Invalid("The engine secret must be JSON {\"secret\": \"<at least 32 characters>\"} and WORKFLOW_ENGINE_NAME a short name.")
    return {"engine": name, "secret": secret}


# ---------- signing ----------

def sign(secret, timestamp, subject, body):
    return hmac.new(secret.encode(), f"{timestamp}.{subject}.{body}".encode(), hashlib.sha256).hexdigest()


def verify(secret, headers, subject, body, now):
    """True when the call is signed with the engine's secret and its timestamp is within five minutes. The same work whichever part is wrong."""
    stamp = headers.get("x-engine-timestamp") or ""
    given = headers.get("x-engine-signature") or ""
    expected = sign(secret, stamp, subject, body)
    same = hmac.compare_digest(expected, given.lower())
    fresh = stamp.isdigit() and abs(now - int(stamp)) <= SKEW_SECONDS
    return same and fresh


# ---------- jobs ----------

def check_input(job_type, data, idem_key):
    if job_type not in JOB_TYPES:
        raise Invalid("type is one of: " + ", ".join(sorted(JOB_TYPES)) + ".")
    if not isinstance(idem_key, str) or not IDEM_KEY.fullmatch(idem_key):
        raise Invalid("idem_key is 1 to 160 letters, digits and _ . : @ -.")
    if not isinstance(data, dict):
        raise Invalid("input is a JSON object.")
    if len(json.dumps(data)) > MAX_INPUT:
        raise Invalid(f"input is at most {MAX_INPUT // 1024} KB.")


def create_job(store, queue, tenant_id, job_type, data, idem_key, now, deadline_seconds=None):
    """Make a job once per (business, idempotency key) and put it on the queue. Returns (job, made); a repeat returns the first job and made=False."""
    check_input(job_type, data, idem_key)
    if not TENANT_ID.fullmatch(tenant_id or ""):
        raise Invalid("No such business.")
    spec = JOB_TYPES[job_type]
    seconds = spec["deadline_seconds"] if deadline_seconds is None else int(deadline_seconds)
    if not 60 <= seconds <= 14 * 86400:
        raise Invalid("deadline_seconds is between 60 and 1209600 (SQS keeps a message 14 days).")
    job_id = new_job_id()
    key = f"jobkey#{tenant_id}#{idem_key}"
    if not store.put_new({"pk": key, "job_id": job_id, "created_at": now, "ttl": now + seconds + JOB_TTL}):
        first = store.get(key) or {}
        job = store.get("job#" + str(first.get("job_id")))
        if job:
            return view(job), False
        raise Invalid("This job is being made; try again in a moment.")
    job = {"pk": "job#" + job_id, "job_id": job_id, "tenant_id": tenant_id, "type": job_type, "status": "queued", "idem_key": idem_key, "created_at": now,
           "updated_at": now, "deadline": now + seconds, "fallback": spec["fallback"], "notes": [], "ttl": now + seconds + JOB_TTL}
    store.put(job)
    add_to_list(store, f"jobdue#{(now + seconds) // 3600}", job_id, limit=None, ttl=now + seconds + EVENT_TTL)  # before the queue: the sweeper must always see it
    add_to_index(store, tenant_id, job_id)
    message = {"job_id": job_id, "type": job_type, "tenant": tenant_id, "idem_key": idem_key, "deadline": iso(now + seconds), "deadline_epoch": now + seconds,
               "input": data, "attempt": 1}
    try:
        queue(message)
    except Exception as error:  # the job cannot reach the engine: say so now rather than let it sit until its deadline
        job.update({"status": "failed", "reason": "queue_unavailable", "updated_at": now, "attention": True})
        store.put(job)  # a plain write: nothing else knows this job yet (the admin function has no update right)
        log("queue_failed", job_id=job_id, error=type(error).__name__)
        return view(job), True
    log("created", job_id=job_id, tenant=tenant_id, type=job_type)
    return view(job), True


def add_to_index(store, tenant_id, job_id):
    add_to_list(store, f"jobidx#{tenant_id}", job_id, limit=INDEX_SIZE)


def add_to_list(store, key, job_id, limit, ttl=None):
    """Put a job id in a list item (a business's index: newest first, cut at `limit`; or an hour's deadline bucket: every id kept). Two writers at once never
    lose an id: each write checks the version it read and the loser reads again."""
    for _ in range(LIST_WRITE_TRIES):
        current = store.get(key) or {"pk": key, "jobs": [], "version": 0}
        version = current.get("version", 0)
        jobs = [job_id] + [one for one in current.get("jobs", []) if one != job_id]
        if limit:
            jobs = jobs[:limit]
        elif len(jobs) > BUCKET_LIMIT:
            raise Invalid("Too many jobs are due in the same hour; try again later.")
        item = {**current, "jobs": jobs, "version": version + 1}
        if ttl:
            item["ttl"] = max(ttl, current.get("ttl", 0))
        if store.put_versioned(item, version):
            return
    raise Invalid("Busy making other jobs; try again in a moment.")


def iso(epoch):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(epoch))


def view(job):
    shown = {k: job.get(k) for k in ("job_id", "type", "status", "created_at", "updated_at", "deadline", "reason", "result", "notes", "attention", "fallback_done")}
    return {k: v for k, v in shown.items() if v is not None}


def apply_event(store, job_id, body, now, alert=None):
    """One event from the engine. Returns (http status, payload). Repeats and backward moves are answered 200 with what happened, so the bridge does not retry them."""
    if not JOB_ID.fullmatch(job_id):
        return 404, {"error": "not_found", "message": "No such job."}
    try:
        event = json.loads(body or "{}")
    except ValueError:
        return 400, {"error": "bad_request", "message": "The body is JSON."}
    if not isinstance(event, dict):
        return 400, {"error": "bad_request", "message": "The body is a JSON object."}
    event_id, status = event.get("event_id"), event.get("status")
    if not isinstance(event_id, str) or not EVENT_ID.fullmatch(event_id):
        return 400, {"error": "bad_request", "message": "event_id is 1 to 80 letters, digits and _ . : -."}
    if status not in ENGINE_SETS:
        return 400, {"error": "bad_request", "message": "status is running, waiting_approval, done or failed."}
    result, actions = event.get("result"), event.get("actions") or []
    if result is not None and (not isinstance(result, dict) or len(json.dumps(result)) > MAX_RESULT):
        return 400, {"error": "bad_request", "message": f"result is a JSON object of at most {MAX_RESULT // 1024} KB."}
    if not isinstance(actions, list) or len(actions) > MAX_ACTIONS or not all(isinstance(one, dict) for one in actions):
        return 400, {"error": "bad_request", "message": f"actions is a list of at most {MAX_ACTIONS} objects."}
    job = store.get("job#" + job_id)
    if not job:
        return 404, {"error": "not_found", "message": "No such job."}
    if not store.put_new({"pk": f"jobevent#{job_id}#{event_id}", "at": now, "ttl": now + EVENT_TTL}):
        return 200, {"ok": True, "ignored": "repeat", "status": job["status"]}
    current = job["status"]
    if RANK[status] < RANK[current] or current in FINAL or (status == current and status != "running"):
        log("backward_ignored", job_id=job_id, current=current, given=status)
        return 200, {"ok": True, "ignored": "not_forward", "status": current}
    changes = {"status": status, "updated_at": now}
    if result is not None:
        changes["result"] = result
    if status == "failed":
        changes["attention"] = True
        reason = event.get("reason")
        changes["reason"] = reason[:120] if isinstance(reason, str) and reason else "engine_failed"
    if not store.move(job["pk"], current, changes):  # another event or the sweeper moved it first: tell the engine where it stands now
        latest = store.get(job["pk"]) or job
        return 200, {"ok": True, "ignored": "moved_meanwhile", "status": latest["status"]}
    done = [run_action(store, job, action, now, alert) for action in actions]
    log("event", job_id=job_id, status=status, actions=len(done))
    return 200, {"ok": True, "status": status, "actions": done}


def run_action(store, job, action, now, alert=None):
    """Carry out one action once (keyed by action_id). Only the platform acts; the engine only asks."""
    action_id, kind = action.get("action_id"), action.get("kind")
    if not isinstance(action_id, str) or not EVENT_ID.fullmatch(action_id) or not action_id.startswith(job["job_id"]):
        return {"action_id": action_id if isinstance(action_id, str) else None, "outcome": "refused", "reason": "action_id starts with the job id"}
    if not store.put_new({"pk": f"jobaction#{action_id}", "job_id": job["job_id"], "kind": str(kind)[:40], "at": now, "ttl": now + EVENT_TTL}):
        return {"action_id": action_id, "outcome": "already_done"}
    if kind not in ACTION_KINDS:
        log("action_skipped", job_id=job["job_id"], kind=str(kind)[:40])
        return {"action_id": action_id, "outcome": "skipped", "reason": "unknown_kind"}
    text = action.get("text")
    if not isinstance(text, str) or not text.strip():
        return {"action_id": action_id, "outcome": "refused", "reason": "text is required"}
    add_note(store, job["pk"], text.strip()[:MAX_NOTE], now)
    return {"action_id": action_id, "outcome": "done"}


def add_note(store, pk, text, now):
    for _ in range(3):  # read, add, write only if nothing else changed the status meanwhile
        job = store.get(pk)
        if not job:
            return
        notes = (job.get("notes") or []) + [{"at": now, "text": text}]
        if store.move(pk, job["status"], {"notes": notes[-MAX_NOTES:]}):
            return


def heartbeat(store, engine, body, now):
    try:
        data = json.loads(body or "{}")
    except ValueError:
        return 400, {"error": "bad_request", "message": "The body is JSON."}
    if not isinstance(data, dict):
        return 400, {"error": "bad_request", "message": "The body is a JSON object."}
    version = str(data.get("version") or "")[:40]
    running = data.get("running") if isinstance(data.get("running"), int) and 0 <= data.get("running") < 100000 else None
    disk = data.get("free_disk_gb") if isinstance(data.get("free_disk_gb"), (int, float)) and 0 <= data.get("free_disk_gb") < 1e6 else None
    key = f"engine#{engine}"
    before = store.get(key) or {}
    item = {"pk": key, "engine": engine, "last_seen": now, "version": version, "running": running, "free_disk_gb": disk,
            "first_seen": before.get("first_seen", now)}
    if before and now - int(before.get("last_seen", now)) > ONLINE_SECONDS:  # back after a gap: keep the last few gaps for the uptime review (CP6)
        item["gaps"] = (before.get("gaps") or [])[-49:] + [{"from": before["last_seen"], "to": now}]
    elif before.get("gaps"):
        item["gaps"] = before["gaps"]
    store.put(item)
    return 200, {"ok": True}


def engine_status(store, engine, now):
    item = store.get(f"engine#{engine}") if engine else None
    if not item:
        return {"engine": engine, "online": False, "last_seen": None}
    online = now - int(item.get("last_seen", 0)) <= ONLINE_SECONDS
    status = {"engine": engine, "online": online, "last_seen": item.get("last_seen"), "version": item.get("version"), "running": item.get("running"),
              "free_disk_gb": item.get("free_disk_gb")}
    if not online:
        status["offline_since"] = item.get("last_seen")
    return status


def sweep(store, now, alert=None):
    """Mark overdue jobs expired (one sweeper wins per job) and run each type's fallback on AWS. Reads the hour buckets from the cursor up to now; the cursor
    moves past an hour only once every job in it is final, so a job whose expiry did not stick is tried again on the next run."""
    expired = errors = 0
    current_hour = now // 3600
    cursor = store.get("jobsweep#cursor") or {"pk": "jobsweep#cursor", "hour": current_hour - SWEEP_HOURS}
    start = max(int(cursor.get("hour", current_hour)), current_hour - SWEEP_HOURS)
    next_cursor = None
    for hour in range(start, current_hour + 1):
        bucket = store.get(f"jobdue#{hour}") or {"jobs": []}
        open_left = False
        for job_id in bucket.get("jobs", []):
            job = store.get("job#" + job_id)
            if not job or job.get("status") in FINAL:
                continue
            if job.get("deadline", now + 1) > now:
                open_left = True  # due later this hour
                continue
            if not store.move(job["pk"], job["status"], {"status": "expired", "reason": "deadline_passed", "updated_at": now, "attention": True}):
                open_left = True  # its status moved meanwhile: look again next run
                continue
            expired += 1
            try:
                run_fallback(store, store.get(job["pk"]) or job, now, alert)
            except Exception as error:
                errors += 1
                log("fallback_failed", job_id=job_id, error=type(error).__name__)
        if open_left and next_cursor is None:
            next_cursor = hour
    next_cursor = current_hour if next_cursor is None else next_cursor
    if next_cursor != cursor.get("hour"):
        store.put({"pk": "jobsweep#cursor", "hour": next_cursor, "updated_at": now})
    log("swept", expired=expired, errors=errors, hours=current_hour + 1 - start)
    return {"expired": expired, "errors": errors}


def run_fallback(store, job, now, alert=None):
    """owner_alert: the job shows in Studio's Needs attention (attention=True above) and the operators get one e-mail when alerts are set up."""
    fallback = JOB_TYPES.get(job.get("type"), {}).get("fallback", "owner_alert")
    if fallback == "owner_alert":
        if alert:
            alert("Workflow job not finished in time", f"Job {job['job_id']} ({job.get('type')}) of business {job.get('tenant_id')} passed its deadline without the engine "
                  "finishing it. It shows under Needs attention in Studio. Check whether the engine is online (docs/WORKFLOW_ENGINE.md).")
        store.move(job["pk"], "expired", {"fallback_done": "owner_alert"})


# ---------- the routes ----------

def reply(status, payload):
    return {"statusCode": status, "headers": {"content-type": "application/json", "cache-control": "no-store"}, "body": json.dumps(payload)}


def raw_body(event):
    body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        body = base64.b64decode(body).decode("utf8", "replace")
    return body


JOB_EVENTS = re.compile(r"/engine/jobs/([A-Za-z0-9_]{1,40})/events")


def handler(event, context=None, now=None, store=None, secret=None, alert=None):
    """Two kinds of call: the 5-minute schedule (the sweeper) and the engine's signed HTTP calls under /engine."""
    now = int(now if now is not None else time.time())
    if not enabled():
        return reply(404, {"error": "not_found", "message": "Not found."}) if "requestContext" in (event or {}) else {"off": True}
    store = store or default_store()
    alert = alert if alert is not None else default_alert
    if "requestContext" not in (event or {}):  # EventBridge schedule
        return sweep(store, now, alert)
    method = event["requestContext"]["http"]["method"]
    path = (event.get("rawPath") or "").rstrip("/")
    headers = {name.lower(): value for name, value in (event.get("headers") or {}).items()}
    body = raw_body(event)
    if len(body) > MAX_RESULT + 8 * 1024:
        return reply(413, {"error": "too_large", "message": "The request is too large."})
    try:
        engine = secret(now) if secret else default_secret(now)
    except Exception as error:
        log("secret_unavailable", error=type(error).__name__)
        return reply(503, {"error": "try_again", "message": "Try again in a moment."})
    found = JOB_EVENTS.fullmatch(path)
    if found and method == "POST":
        if not verify(engine["secret"], headers, found.group(1), body, now):
            log("refused", path="events")
            return reply(401, {"error": "unauthorized", "message": "Bad or old signature."})
        status, payload = apply_event(store, found.group(1), body, now, alert)
        return reply(status, payload)
    if path == "/engine/heartbeat" and method == "PUT":
        if not verify(engine["secret"], headers, "heartbeat", body, now):
            log("refused", path="heartbeat")
            return reply(401, {"error": "unauthorized", "message": "Bad or old signature."})
        status, payload = heartbeat(store, engine["engine"], body, now)
        return reply(status, payload)
    return reply(404, {"error": "not_found", "message": "Not found."})


def admin_route(tenant_id, method, path, read_body, now, store=None, queue=None, engine_name=None):
    """Studio's routes (inside the Chatwoot admin function, after the service key check). None when the path is not one of them.

    GET /admin/engine            the engine's health: online or offline since when, version, running jobs, free disk
    GET /admin/jobs              the business's newest jobs (?attention=1 for those that need a person)
    POST /admin/jobs             make a job {"type", "input", "idem_key", "deadline_seconds"?}
    GET /admin/jobs/<id>         one job of the business
    """
    if path != "/admin/engine" and path != "/admin/jobs" and not path.startswith("/admin/jobs/"):
        return None
    if not enabled():
        return 404, {"error": "not_found", "message": "The workflow engine is not switched on."}
    store = store or default_store()
    if path == "/admin/engine":
        if method != "GET":
            return 405, {"error": "method_not_allowed", "message": "GET only."}
        return 200, engine_status(store, engine_name if engine_name is not None else os.environ.get("WORKFLOW_ENGINE_NAME", ""), now)
    if path == "/admin/jobs":
        if method == "POST":
            body = read_body()
            if not isinstance(body, dict):
                raise Invalid("The body is a JSON object.")
            job, made = create_job(store, queue or default_queue, tenant_id, body.get("type"), body.get("input") if "input" in body else {}, body.get("idem_key"), now,
                                   body.get("deadline_seconds"))
            return (201 if made else 200), {"job": job, "made": made}
        if method != "GET":
            return 405, {"error": "method_not_allowed", "message": "GET or POST."}
        index = store.get(f"jobidx#{tenant_id}") or {"jobs": []}
        jobs = [store.get("job#" + one) for one in index.get("jobs", [])[:50]]
        jobs = [view(job) for job in jobs if job and job.get("tenant_id") == tenant_id]
        return 200, {"jobs": jobs, "attention": [job for job in jobs if job.get("attention")]}
    job_id = path[len("/admin/jobs/"):]
    if method != "GET":
        return 405, {"error": "method_not_allowed", "message": "GET only."}
    job = store.get("job#" + job_id) if JOB_ID.fullmatch(job_id) else None
    if not job or job.get("tenant_id") != tenant_id:  # another business's job is "not found", the same as a missing one
        return 404, {"error": "not_found", "message": "No such job."}
    return 200, {"job": view(job)}
