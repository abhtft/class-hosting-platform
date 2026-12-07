"""Portal feedback: messages from the student, teacher, and help pages, plus a read-only summary of app feedback.

Student token feedback lives on the token item under `feedback` (capped to the newest 50 items).
Portal-wide feedback (from Help, Teacher, or Google-signed-in visitors without a project token) lives under `fb#<ts>#<rand>`
in the tokens table so it needs no new AWS resource.

Logs record only `request_id`, `token_id` (or sender kind), `page`, and `length` — never the message text.
"""
import json
import re
import secrets

import portal

ALLOWED_PAGES = ("student", "teacher", "help")
MAX_MESSAGE_CHARS = 1000
MAX_TOKEN_ITEMS = 50
MAX_PORTAL_ITEMS = 100
PORTAL_PREFIX = "fb#"
RATE_LIMIT_PER_HOUR = 20
ID_RE = re.compile(r"^[0-9a-f]{16}$")


def _log(what, **details):
    """Structured line for the platform logs. Never logs message text beyond its length."""
    print(json.dumps({"level": "info", "feedback": what, **details}))


def _bad(message):
    return 400, {"error": message, "message": message}


def _validate(body):
    if not isinstance(body, dict):
        return None, None, _bad("Request body must be a JSON object.")
    page = body.get("page")
    if not isinstance(page, str) or page not in ALLOWED_PAGES:
        return None, None, _bad(f"page must be one of: {', '.join(ALLOWED_PAGES)}.")
    raw = body.get("message")
    if not isinstance(raw, str):
        return None, None, _bad("message must be text.")
    msg = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", raw).strip()
    if not msg:
        return None, None, _bad("Write a short message first.")
    if len(msg) > MAX_MESSAGE_CHARS:
        return None, None, _bad(f"Message is too long (max {MAX_MESSAGE_CHARS} characters).")
    return page, msg, None


def add_student_feedback(item, body, now):
    """Student (project token or teacher preview): store feedback on the token item (newest 50)."""
    if item.get("revoked"):
        raise portal.PortalError(409, "This project is revoked.")
    page, msg, err = _validate(body)
    if err:
        return err
    eid = secrets.token_hex(8)
    entry = {"id": eid, "page": page, "message": msg, "created_at": int(now), "done": False}
    entries = list(item.get("feedback") or []) + [entry]
    entries = entries[-MAX_TOKEN_ITEMS:]
    portal.db().update(item["pk"], {"feedback": entries})
    _log("saved", request_id=eid, token_id=item["id"], page=page, length=len(msg))
    return 200, {"ok": True, "id": eid}


def _portal_sender(event, now):
    """Determine sender kind from existing session header without recording email or token values."""
    header = (event.get("headers") or {}).get("authorization", "")
    if header.lower().startswith("bearer "):
        try:
            portal.verify_session("teacher", event, now)
            return "teacher"
        except portal.PortalError:
            pass
        try:
            import identity
            identity.current_user(event, now)
            return "google"
        except portal.PortalError:
            pass
    return "visitor"


def add_portal_feedback(event, body, now):
    """Portal pages (help, teacher, or pre-project student): store feedback under fb# in the tokens table."""
    page, msg, err = _validate(body)
    if err:
        return err
    sender = _portal_sender(event, now)
    if sender != "teacher":
        ip = portal.client_ip(event)
        if portal.db().counter_add(f"fbfail#{ip}", 1, limit=RATE_LIMIT_PER_HOUR, ttl=int(now + 3600), now=now) is None:
            raise portal.PortalError(429, "Too many feedback messages. Please try again later.")
    eid = secrets.token_hex(8)
    pk = f"{PORTAL_PREFIX}{int(now):010d}#{eid}"
    portal.db().put({
        "pk": pk, "id": eid, "page": page, "sender": sender, "message": msg,
        "created_at": int(now), "done": False, "ttl": int(now + 180 * portal.DAY),
    })
    existing = portal.db().list_prefix(PORTAL_PREFIX)
    if len(existing) > MAX_PORTAL_ITEMS:
        for old in existing[:len(existing) - MAX_PORTAL_ITEMS]:
            portal.db().delete(old["pk"])
    _log("saved", request_id=eid, sender=sender, page=page, length=len(msg))
    return 200, {"ok": True, "id": eid}


def _app_feedback():
    """Read-only counts and newest messages from each student app's `feedback` collection (when storage is on)."""
    import storage
    if not storage.available():
        return []
    apps = []
    for item in sorted(portal.db().list_prefix("tok#"), key=lambda i: i.get("slug", "")):
        if item.get("revoked") or not storage.settings(item).get("enabled"):
            continue
        res = storage.read_feedback_collection(item["slug"], limit=10)
        if res["count"] > 0:
            apps.append({
                "token_id": item["id"],
                "slug": item["slug"],
                "student_name": item.get("student_name", ""),
                "count": res["count"],
                "messages": res["messages"],
            })
    return apps


def teacher_list(now):
    """Teacher inbox: all portal feedback (student token items + fb# items, newest first) and app feedback."""
    items = []
    for tok in portal.db().list_prefix("tok#"):
        for entry in tok.get("feedback") or []:
            items.append({
                "id": entry["id"],
                "kind": "student",
                "token_id": tok["id"],
                "slug": tok["slug"],
                "student_name": tok.get("student_name", ""),
                "page": entry.get("page", "student"),
                "message": entry.get("message", ""),
                "created_at": int(entry.get("created_at") or 0),
                "done": bool(entry.get("done")),
                "done_at": entry.get("done_at"),
            })
    for row in portal.db().list_prefix(PORTAL_PREFIX):
        items.append({
            "id": row["id"],
            "kind": "portal",
            "sender": row.get("sender", "visitor"),
            "page": row.get("page", "help"),
            "message": row.get("message", ""),
            "created_at": int(row.get("created_at") or 0),
            "done": bool(row.get("done")),
            "done_at": row.get("done_at"),
        })
    items.sort(key=lambda x: (1 if x["done"] else 0, -x["created_at"]))
    return {
        "portal": items,
        "open": sum(1 for x in items if not x["done"]),
        "apps": _app_feedback(),
    }


def mark_done(feedback_id, now):
    """Teacher: mark one portal feedback item done."""
    if not ID_RE.match(feedback_id or ""):
        return _bad("Invalid feedback id.")
    for tok in portal.db().list_prefix("tok#"):
        entries = list(tok.get("feedback") or [])
        for entry in entries:
            if entry.get("id") == feedback_id:
                entry["done"] = True
                entry["done_at"] = int(now)
                portal.db().update(tok["pk"], {"feedback": entries})
                _log("done", request_id=feedback_id, token_id=tok["id"])
                return 200, {"ok": True, "id": feedback_id}
    for row in portal.db().list_prefix(PORTAL_PREFIX):
        if row.get("id") == feedback_id:
            portal.db().update(row["pk"], {"done": True, "done_at": int(now)})
            _log("done", request_id=feedback_id)
            return 200, {"ok": True, "id": feedback_id}
    raise portal.PortalError(404, "Feedback not found.")
