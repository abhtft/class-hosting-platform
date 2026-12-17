"""The bridge between the platform's job queue and n8n, on the engine machine (docs/WORKFLOW_ENGINE.md).

It only makes outbound calls; nothing on the machine is open to the internet.

- **Pull:** long-polls the platform's SQS queue (20-second wait, up to 5 messages). Its AWS key can only receive, delete and extend messages on that one queue.
- **Hand over:** for each job it calls n8n inside Docker's private network: POST <N8N_URL>/webhook/<job type> with X-Job-Id and X-Signature (hex HMAC-SHA256 of the
  body with N8N_SIGNING_SECRET). Only when n8n answers 2xx (it has saved the job) does the bridge delete the message and tell the platform the job is `running`.
  If n8n is down the message comes back after the queue's visibility timeout and is tried again; after 5 tries SQS moves it to the dead-letter queue.
- **Relay results:** n8n flows post their result to the bridge, http://bridge:8080/events/<job id> (inside Docker only). The bridge signs it with the engine's
  secret and forwards it to the platform: POST <PLATFORM_ENGINE_URL>/jobs/<job id>/events with X-Engine-Timestamp and X-Engine-Signature = HMAC-SHA256 of
  "<timestamp>.<job id>.<body>". So the platform secret lives in the bridge only, never in a flow.
- **Heartbeat:** every 60 seconds PUT <PLATFORM_ENGINE_URL>/heartbeat with its version, the jobs it handed over in the last 10 minutes and the free disk.

Settings come from the environment (engine/.env): JOBS_QUEUE_URL, PLATFORM_ENGINE_URL, ENGINE_SECRET, N8N_URL, N8N_SIGNING_SECRET, AWS_REGION and the
queue-only AWS key (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY). It logs ids, types and statuses, never a job's input.
"""
import hashlib
import hmac
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "1.0.0"
JOB_ID = re.compile(r"j_[0-9a-f]{24}")
JOB_TYPE = re.compile(r"[a-z][a-z0-9_]{0,39}")
MAX_EVENT_BYTES = 24 * 1024
TIMEOUT = 30


def plain_numbers(value):
    """Whole-number floats become ints (100.0 -> 100), so the compact JSON the bridge signs is the same text n8n rebuilds with JSON.stringify."""
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e15:
        return int(value)
    if isinstance(value, dict):
        return {key: plain_numbers(item) for key, item in value.items()}
    if isinstance(value, list):
        return [plain_numbers(item) for item in value]
    return value


def log(what, **details):
    print(json.dumps({"bridge": what, "at": int(time.time()), **details}), flush=True)


def sign(secret, message):
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def http(method, url, body, headers, timeout=TIMEOUT):
    """(status, text). A refused connection or a timeout is status 0."""
    request = urllib.request.Request(url, data=body.encode() if body is not None else None, method=method, headers={"content-type": "application/json", **headers})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as answer:
            return answer.status, answer.read().decode("utf8", "replace")
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode("utf8", "replace")
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        return 0, type(error).__name__


class Bridge:
    def __init__(self, config, sqs=None, send=None, clock=time.time, disk=None):
        self.config = config
        self.sqs = sqs
        self.send = send or http
        self.clock = clock
        self.disk = disk or (lambda: round(shutil.disk_usage("/").free / 1e9, 1))
        self.handed = []  # times of recent hand-overs, for the heartbeat

    # ---- platform calls ----
    def report(self, job_id, event):
        """Sign one event and send it to the platform. Returns the platform's status (0 when it could not be reached)."""
        body = json.dumps(event, separators=(",", ":"))
        stamp = str(int(self.clock()))
        signature = sign(self.config["ENGINE_SECRET"], f"{stamp}.{job_id}.{body}")
        status, text = self.send("POST", f"{self.config['PLATFORM_ENGINE_URL']}/jobs/{job_id}/events", body, {"x-engine-timestamp": stamp, "x-engine-signature": signature})
        log("reported", job_id=job_id, status=event.get("status"), answer=status)
        return status

    def heartbeat(self):
        now = self.clock()
        self.handed = [at for at in self.handed if now - at < 600]
        body = json.dumps({"version": VERSION, "running": len(self.handed), "free_disk_gb": self.disk()}, separators=(",", ":"))
        stamp = str(int(now))
        status, _ = self.send("PUT", f"{self.config['PLATFORM_ENGINE_URL']}/heartbeat", body,
                              {"x-engine-timestamp": stamp, "x-engine-signature": sign(self.config["ENGINE_SECRET"], f"{stamp}.heartbeat.{body}")})
        if status != 200:
            log("heartbeat_failed", answer=status)
        return status

    # ---- the queue ----
    def handle(self, message):
        """One SQS message. True when it may be deleted (handed to n8n, or unusable)."""
        try:
            job = json.loads(message["Body"])
            job_id, job_type = job["job_id"], job["type"]
        except (ValueError, KeyError, TypeError):
            log("unreadable_message")
            return True  # it can never succeed; keep it out of the retries
        if not JOB_ID.fullmatch(str(job_id)) or not JOB_TYPE.fullmatch(str(job_type)):
            log("bad_ids")
            return True
        deadline = job.get("deadline_epoch")
        if isinstance(deadline, int) and deadline <= self.clock():  # the platform's sweeper has run or will run the fallback; doing it now could act twice
            log("past_deadline", job_id=job_id, type=job_type)
            return True
        body = json.dumps(plain_numbers(job), separators=(",", ":"))
        status, _ = self.send("POST", f"{self.config['N8N_URL']}/webhook/{job_type}", body,
                              {"x-job-id": job_id, "x-signature": sign(self.config["N8N_SIGNING_SECRET"], body)})
        if not 200 <= status < 300:
            log("n8n_refused", job_id=job_id, type=job_type, answer=status)
            return False  # back on the queue after its visibility timeout
        self.handed.append(self.clock())
        log("handed", job_id=job_id, type=job_type)
        self.report(job_id, {"event_id": f"{job_id}:handed", "status": "running"})
        return True

    def poll_once(self):
        answer = self.sqs.receive_message(QueueUrl=self.config["JOBS_QUEUE_URL"], MaxNumberOfMessages=5, WaitTimeSeconds=20)
        for message in answer.get("Messages", []):
            if self.handle(message):
                self.sqs.delete_message(QueueUrl=self.config["JOBS_QUEUE_URL"], ReceiptHandle=message["ReceiptHandle"])

    # ---- n8n's way back: http://bridge:8080/events/<job id> ----
    def relay(self, path, body):
        """(status, payload) for a result a flow posts to the bridge."""
        found = re.fullmatch(r"/events/(j_[0-9a-f]{24})", path)
        if not found:
            return 404, {"error": "not_found"}
        if len(body) > MAX_EVENT_BYTES:
            return 413, {"error": "too_large"}
        try:
            event = json.loads(body)
        except ValueError:
            return 400, {"error": "bad_json"}
        if not isinstance(event, dict):
            return 400, {"error": "bad_json"}
        status = self.report(found.group(1), event)
        return (200, {"ok": True}) if status == 200 else (502, {"error": "platform_refused", "answer": status})


def serve(bridge, port):
    class Relay(BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("content-length") or 0)
            body = self.rfile.read(min(length, MAX_EVENT_BYTES + 1)).decode("utf8", "replace")
            status, payload = bridge.relay(self.path, body)
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("0.0.0.0", port), Relay)  # reachable only inside Docker's network: the compose file publishes no port for the bridge
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


REQUIRED = ("JOBS_QUEUE_URL", "PLATFORM_ENGINE_URL", "ENGINE_SECRET", "N8N_URL", "N8N_SIGNING_SECRET")


def config_from_env(env):
    missing = [name for name in REQUIRED if not env.get(name)]
    if missing:
        raise SystemExit("Missing settings in engine/.env: " + ", ".join(missing))
    if len(env["ENGINE_SECRET"]) < 32 or len(env["N8N_SIGNING_SECRET"]) < 32:
        raise SystemExit("ENGINE_SECRET and N8N_SIGNING_SECRET are at least 32 characters.")
    if not env["PLATFORM_ENGINE_URL"].startswith("https://"):
        raise SystemExit("PLATFORM_ENGINE_URL starts with https://")
    return {name: env[name].rstrip("/") if name.endswith("_URL") else env[name] for name in REQUIRED}


def main():
    import boto3
    config = config_from_env(os.environ)
    bridge = Bridge(config, sqs=boto3.client("sqs"))
    serve(bridge, int(os.environ.get("BRIDGE_PORT", "8080")))
    log("started", version=VERSION)
    last_beat = 0
    while True:
        if time.time() - last_beat >= 60:
            bridge.heartbeat()
            last_beat = time.time()
        try:
            bridge.poll_once()
        except Exception as error:  # the internet or AWS is away: wait and try again; jobs wait safely in the queue
            log("poll_failed", error=type(error).__name__)
            time.sleep(15)


if __name__ == "__main__" and "--check" not in sys.argv:
    main()
