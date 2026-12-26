"""Gateway Lambda: the only way to reach a student's backend function.

  Browser -> CloudFront /api/* -> API Gateway  ANY /b/{slug}/{proxy+}  -> this handler -> student's function sd-<slug>

Checks, in order (each failure is a small JSON error, and only a run that passes all of them is counted):
  1 origin secret (direct calls to the API URL are refused)      2 path and slug            3 body size
  4 student backend exists (ready, or being updated) and the token's lifecycle allows it   5 teacher toggle (ON/OFF)  6 per-visitor-IP rate limit
  7 in-flight limiter (protects the rest of the AWS account; waits briefly for a free slot when INFLIGHT_WAIT_MS is set)      8 run allowance (atomic)    9 invoke
Then the response is validated and shaped. See docs/TECHNICAL_SPECIFICATION.md (the backend gateway).
The reserved path /_jobs (background jobs, see jobs.py) is answered after check 6 and never reaches the student's function.
The reserved path /_feedback (the site's Feedback form, see site_feedback.py) is answered right after check 3, so it works on
sites with no backend and never counts as a backend run.
A request from a preview address (the backend route function sets x-class-side: preview, trusted only with the origin secret) goes to the
preview function sd-<slug>_preview instead (preview_backend.py), under the same switch, allowance and limits; /_jobs and /_feedback stay live-only.
"""
import base64
import hashlib
import json
import os
import random
import re
import time
import urllib.parse

from botocore.exceptions import ClientError

import backends
import jobs
import portal
import preview as preview_mod
import site_feedback
from portal import db
import platform_settings
import trusted_ip

SLUG_PATH = re.compile(r"^/b/([a-z0-9][a-z0-9-]{0,29})(/.*)?$")
MAX_BODY_CHARS = platform_settings.kb("gateway.maxBodyKB")
MAX_RESPONSE_BYTES = platform_settings.kb("gateway.maxResponseKB")
LEAK_SECONDS = platform_settings.value("gateway.leakSeconds")  # an in-flight counter untouched for this long while above zero is considered leaked
STRIP_REQUEST_HEADERS = {"x-origin-secret", "x-viewer-ip", "x-class-side"}
DROP_RESPONSE_HEADERS = {"transfer-encoding", "connection", "content-length", "keep-alive"}

# A backend that is being updated keeps answering in AWS (the old code until the new code is in place), so "creating" is served too: only a status check
# moves it to "ready", and after a publish from a chat or a Make live nobody may ask for one. AWS itself says when a new function can't run yet (invoke).
SERVED_STATES = ("ready", "creating")
_cache = {}


def signin_bounce(item, label, side, event, rest):
    """A Google sign-in started on the address the app does not sign in on goes to the one it does first (docs/plans/F-alias-signin.md): the
    sign-in cookie belongs to one host, and Google always comes back to the app's return address. The host comes only from that stored
    address, never from the request. Live side, GET /auth/login only; None for everything else."""
    if side != "live" or rest != "/auth/login":
        return None
    if ((event.get("requestContext") or {}).get("http") or {}).get("method", "GET") != "GET":
        return None
    a = item.get("auth") or {}
    root = os.environ.get("ROOT_DOMAIN", "").lower()
    host = (urllib.parse.urlparse(str(a.get("callback") or "")).hostname or "").lower()
    if not (a.get("enabled") and root and host.endswith("." + root)):
        return None
    if host[: -len(root) - 1] == label:
        return None
    query = event.get("rawQueryString") or ""
    return {"statusCode": 302, "headers": {"location": f"https://{host}/api/auth/login" + (f"?{query}" if query else ""), "cache-control": "no-store"},
            "body": ""}


def reply(status, headers=None, **body):
    return {"statusCode": status, "headers": {"content-type": "application/json", "cache-control": "no-store", **(headers or {})},
            "body": json.dumps(body)}


def starting():
    return reply(503, {"retry-after": "3"}, error="backend_starting", message="The backend is starting. Please try again in a few seconds.")


def handler(event, context=None, now=None):
    now = int(now if now is not None else time.time())
    started = time.time()
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if not trusted_ip.origin_ok(headers):  # only our CloudFront (the student distribution or a custom domain's) reaches a backend
        return reply(403, error="forbidden")

    match = SLUG_PATH.match(event.get("rawPath", ""))
    if not match:
        return reply(404, error="not_found")
    slug, rest = match.group(1), match.group(2) or "/"

    if len(event.get("body") or "") > MAX_BODY_CHARS:
        return reply(413, error="payload_too_large", message="The request body is too large.")

    side = "preview" if headers.get("x-class-side") == "preview" else "live"
    if side == "preview" and not preview_mod.enabled():
        return reply(404, error="not_found")
    item = load_token(slug, now, side)
    label = slug  # the name in the address the visitor used: the real name or the public name
    if item:
        slug = item["slug"]  # a public name (alias.py) reaches the same site: its allowance and counters belong to the real name
        bounce = signin_bounce(item, label, side, event, rest)
        if bounce:
            return bounce
    reserved = rest in ("/_feedback", "/_jobs") or rest.startswith(("/_feedback/", "/_jobs/"))
    if side == "preview" and reserved:  # a preview's test messages and jobs would land in the live site's inbox and queue
        return reply(404, error="live_only", message="This works on the live site only, not on a preview.")
    if item and (rest == "/_feedback" or rest.startswith("/_feedback/")):  # the site's Feedback form (site_feedback.py): needs no backend
        if portal.status_of(item, now) in ("revoked", "offline", "expired"):
            return reply(404, error="not_found")
        ip = trusted_ip.client_ip(event)
        return site_feedback.handle(item, event, rest, ip, now)
    b = backends.settings(item) if item else {}
    target = (b.get("preview") or {}) if side == "preview" else b
    if not item or not target.get("function_name") or target.get("state") not in SERVED_STATES:
        if side == "preview":
            return reply(404, error="no_backend", message="This preview has no backend. Publish one to the preview side.")
        return reply(404, error="no_backend", message="This site has no backend.")
    status = portal.status_of(item, now)
    if status == "revoked":
        return reply(403, error="forbidden")
    if status == "offline":
        return reply(503, error="site_offline", message="This site is offline.")
    if status == "expired":
        return reply(403, error="token_expired", message="This site's token has expired.")
    if not b.get("enabled"):
        return reply(503, error="backend_off", message="This backend is turned off by the site owner.")
    if side == "preview" and target.get("state") == "creating" and target.get("env_pending"):
        return starting()  # new code without its variables yet (preview_backend.advance writes them): not something to run

    ip = trusted_ip.client_ip(event)
    ip_key = f"ip#{slug}#{hashlib.sha1(ip.encode()).hexdigest()[:12]}#{now // 60}"
    if db().counter_add(ip_key, 1, limit=platform_settings.value("gateway.perIpPerMinute"), ttl=now + 120, now=now) is None:
        return reply(429, {"retry-after": "30"}, error="too_many_requests", message="Too many requests. Please slow down.")

    if rest == "/_jobs" or rest.startswith("/_jobs/"):  # background jobs (jobs.py): answered here, never passed to the student's web function
        return jobs.handle(item, event, rest, now)

    slots = [("inflight#global", platform_settings.value("gateway.inflightGlobal")), (f"inflight#{slug}", backends.inflight_cap(b, platform_settings.value("gateway.inflightPerStudent")))]
    taken = []
    try:
        deadline = time.time() + platform_settings.value("gateway.waitMs") / 1000
        for key, cap in slots:
            if not acquire_waiting(key, cap, now, deadline):
                return reply(429, {"retry-after": "1"}, error="busy", message="The backend is busy. Please retry in a moment.")
            taken.append(key)

        period_id, resets_at = backends.period_info(b.get("runs_period", "month"), now)
        ttl = resets_at + 7 * portal.DAY if resets_at else None
        if db().counter_add(f"runs#{slug}#{period_id}", 1, limit=b.get("runs_limit", backends.DEFAULT_RUNS), ttl=ttl, now=now) is None:
            retry = {"retry-after": str(max(resets_at - now, 1))} if resets_at else {}
            return reply(429, retry, error="allowance_exhausted", resets_at=resets_at,
                         message="This site's backend has used its allowed runs. Please contact the site owner.")

        result = invoke(target["function_name"], student_event(event, headers, rest, ip))
        print(json.dumps({"slug": slug, "side": side, "status": result["statusCode"], "ms": int((time.time() - started) * 1000)}))
        return result
    finally:
        for key in taken:
            db().counter_sub(key, now=now)


def load_token(slug, now, side="live"):
    """Settings are cached briefly. A site WITHOUT a ready backend (on the side asked for) is cached for much less, so a student who has just
    finished deploying is not told "no backend" for seconds afterwards (found in the first live run)."""
    cached = _cache.get(slug)
    if cached:
        b = backends.settings(cached[1]) if cached[1] is not None else {}
        ready = (((b.get("preview") or {}) if side == "preview" else b).get("state") == "ready")
        ttl = platform_settings.value("gateway.cacheSeconds") if ready else platform_settings.value("gateway.negativeCacheSeconds")
        if 0 <= now - cached[0] < ttl:  # a negative age (clock skew) is never treated as fresh
            return cached[1]
    lock = db().get(f"slug#{slug}")
    item = db().get(f"tok#{lock['token']}") if lock else None
    _cache[slug] = (now, item)
    return item


def acquire_waiting(key, cap, now, deadline, sleep=time.sleep):
    """Take a slot, waiting (a few short sleeps with a little jitter) until `deadline` for one to free up. With no wait configured this is one try, as before.
    Only the platform's own slot counters wait here; the student's function has not been called yet, so nothing is run twice."""
    while True:
        if acquire(key, cap, now):
            return True
        if time.time() >= deadline:
            return False
        sleep(0.12 + random.random() * 0.1)


def acquire(key, cap, now):
    """Take one in-flight slot. A counter stuck above zero (a crash between increment and decrement) heals itself."""
    if db().counter_add(key, 1, limit=cap, now=now) is not None:
        return True
    record = db().get(key) or {}
    if record.get("count", 0) > 0 and now - record.get("updated_at", now) > LEAK_SECONDS:
        db().put({"pk": key, "count": 0, "updated_at": now})
        return db().counter_add(key, 1, limit=cap, now=now) is not None
    return False


def student_event(event, headers, rest, ip):
    """The standard contract: an API Gateway HTTP API (payload v2) event for the student's function."""
    http = {**event.get("requestContext", {}).get("http", {}), "path": rest, "sourceIp": ip}
    return {
        "version": "2.0", "routeKey": "$default", "rawPath": rest, "rawQueryString": event.get("rawQueryString", ""),
        "headers": {k: v for k, v in headers.items() if k not in STRIP_REQUEST_HEADERS},
        "queryStringParameters": event.get("queryStringParameters"), "requestContext": {**event.get("requestContext", {}), "http": http},
        "body": event.get("body"), "isBase64Encoded": bool(event.get("isBase64Encoded")),
        **({"cookies": [str(c) for c in event["cookies"]]} if isinstance(event.get("cookies"), list) else {}),  # payload v2 carries cookies apart from the headers
    }


def invoke(function, payload):
    try:
        response = backends.client("lambda").invoke(FunctionName=function, InvocationType="RequestResponse",
                                                    Payload=json.dumps(payload).encode())
    except ClientError as e:
        code = e.response["Error"].get("Code", "")
        if code == "TooManyRequestsException":
            return reply(429, {"retry-after": "1"}, error="busy", message="The backend is busy. Please retry in a moment.")
        if code == "ResourceConflictException":  # a function that is still being made can't be run yet
            return starting()
        if code == "ResourceNotFoundException":
            return reply(404, error="no_backend", message="This site has no backend.")
        print(f"invoke failed for {function}: {e}")
        return reply(502, error="backend_unavailable", message="The backend is unavailable.")
    raw = response["Payload"].read()
    if response.get("FunctionError"):
        try:
            message = str(json.loads(raw).get("errorMessage", ""))
        except ValueError:
            message = ""
        print(f"function error in {function}")  # the message may hold student secrets: it stays in the student's own function logs
        if "timed out" in message.lower():
            return reply(504, error="function_timeout", message="The backend took too long to respond.")
        return reply(502, error="function_error", message="The backend returned an error.")
    return shape(raw)


def shape(raw):
    """Turn the function's return value into an HTTP response, as API Gateway does for payload v2."""
    try:
        value = json.loads(raw)
    except ValueError:
        return reply(502, error="bad_response", message="The backend returned something that is not JSON.")
    if isinstance(value, dict) and "statusCode" in value:
        status = value["statusCode"]
        if isinstance(status, bool) or not isinstance(status, int) or not 100 <= status <= 599:
            return reply(502, error="bad_response", message="The backend returned an invalid status code.")
        headers = value.get("headers") or {}
        if not isinstance(headers, dict):
            return reply(502, error="bad_response", message="The backend returned invalid headers.")
        out = {str(k).lower(): str(v) for k, v in headers.items() if str(k).lower() not in DROP_RESPONSE_HEADERS}
        body, encoded = value.get("body", ""), bool(value.get("isBase64Encoded"))
        if body is None:
            body = ""
        if not isinstance(body, str):  # a non-string body is serialized as JSON
            out.setdefault("content-type", "application/json")
            body = json.dumps(body)
    else:  # a plain value: API Gateway answers 200 with it as the body
        status, out, encoded = 200, {"content-type": "application/json"}, False
        body = value if isinstance(value, str) else json.dumps(value)
    size = len(base64.b64decode(body, validate=False)) if encoded else len(body.encode())
    if size > MAX_RESPONSE_BYTES:
        return reply(502, error="response_too_large", message="The backend's response is too large.")
    out.setdefault("x-content-type-options", "nosniff")
    out.setdefault("cache-control", "no-store")
    result = {"statusCode": status, "headers": out, "body": body, "isBase64Encoded": encoded}
    if isinstance(value, dict) and isinstance(value.get("cookies"), list):
        result["cookies"] = [str(c) for c in value["cookies"]]
    return result
