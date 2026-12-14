"""App-wide feedback button route (separate from study.py's /feedback thumbs on AI answers).

  POST /app-feedback  {"message": "..."}  -> saves one message (1..1000 chars) to class_storage collection "feedback".

No visitor identity is stored unless class_auth is active and a visitor is signed in (and then only their id).
"""
import re
import secrets
import time

import class_account
import class_auth
import class_storage as storage

MAX_CHARS = 1000
WINDOW_SECONDS = 600
MAX_PER_WINDOW = 5
_RECENT = {}


def _rate_limited(visitor_id, now):
    hits = [t for t in _RECENT.get(visitor_id, []) if now - t < WINDOW_SECONDS]
    if len(hits) >= MAX_PER_WINDOW:
        _RECENT[visitor_id] = hits
        return True
    hits.append(now)
    _RECENT[visitor_id] = hits
    return False


def route(method, path, event, body):
    """Return (status, data) for /app-feedback, or None for any other path."""
    if (method, path) != ("POST", "/app-feedback"):
        return None
    raw = body.get("message") if isinstance(body, dict) else None
    if not isinstance(raw, str):
        return 400, {"error": "bad_request", "message": "Send a message of 1 to 1000 characters."}
    msg = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", raw).strip()
    if not msg or len(msg) > MAX_CHARS:
        return 400, {"error": "bad_request", "message": "Send a message of 1 to 1000 characters."}

    now = time.time()
    user = class_auth.current_user(event)
    if user and _rate_limited(user["id"], now):
        return 429, {"error": "too_many_requests", "message": "Too many feedback messages. Please wait a few minutes."}

    record = {"message": msg, "created_at": int(now)}
    if user:
        record["visitor"] = user["id"]
    record_id = f"{int(now * 1000):013d}-{secrets.token_hex(4)}"
    try:
        storage.put("feedback", record_id, record)
    except storage.StorageError as error:
        status = 403 if error.kind == "not_enabled" else 503
        return status, {"error": error.kind, "message": str(error)}
    if user:
        try:
            class_account.register(user, "feedback", record_id)  # so "delete my account" finds it
        except storage.StorageError:
            pass  # the feedback is saved; the delete also scans the feedback collection
    return 201, {"ok": True}
