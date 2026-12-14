"""Site feedback: the Feedback form on every student site (kit 2.21+), answered by the platform itself.

  GET  /api/_feedback          -> {"enabled": true|false}       is the form on for this site (the teacher's switch)
  POST /api/_feedback  {...}   -> {"ok": true}                   one structured message from a visitor

Both are reserved paths: the backend gateway (gateway.py) answers them before any check about the student's own backend,
so feedback works on every site, with or without a backend or class storage, and never costs the student a backend run.

A message is: type (bug, idea, ux, other), area (which part of the site, up to 40 chars), summary (required, up to 140),
details (optional, up to 2000), and optional page details the visitor left ticked (page path, window size, language,
kit version). The hidden "website" field is a honeypot: a bot that fills it gets {"ok": true} and nothing is stored.

Storage: one row per message in the tokens table, `afb#<slug>#<time>#<rand>`, deleted by the table's TTL after 180 days.
No new AWS resource or permission (the gateway and the portal already read and write that table).
Limits: 5 messages per visitor IP per site per 10 minutes, and 200 messages per site per day. The IP is only used, hashed,
as a short-lived counter key; it is never stored with the message. Logs never hold the text.

The teacher's switch: `site_feedback_off` on the token item (absent = on, so every project starts ON).
The teacher reads every site's messages in the portal's Feedback tab; the student reads their own site's messages.
"""
import hashlib
import json
import re
import secrets

import portal

TYPES = ("bug", "idea", "ux", "other")
PREFIX = "afb#"
MAX_SUMMARY = 140
MAX_DETAILS = 2000
MAX_AREA = 40
MAX_CONTEXT = 120
PER_IP_WINDOW = 600
PER_IP_LIMIT = 5
PER_SITE_PER_DAY = 200
KEEP_DAYS = 180
ID_RE = re.compile(r"^[0-9a-f]{16}$")
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
CONTEXT_KEYS = ("path", "viewport", "lang", "kit", "title")


def enabled(item):
    return not item.get("site_feedback_off")


def _reply(status, **body):
    return {"statusCode": status, "headers": {"content-type": "application/json", "cache-control": "no-store"}, "body": json.dumps(body)}


def _text(value, limit, multiline=False):
    if not isinstance(value, str):
        return ""
    value = value.replace("\r\n", "\n")
    value = CONTROL.sub(" ", value) if multiline else re.sub(r"\s+", " ", CONTROL.sub(" ", value))
    return value.strip()[:limit]


def clean(body):
    """The stored fields, or raises ValueError with a message safe to show the visitor."""
    if not isinstance(body, dict):
        raise ValueError("Send the feedback as JSON.")
    kind = body.get("type") if body.get("type") in TYPES else "other"
    summary = _text(body.get("summary") or body.get("message"), MAX_SUMMARY + 1)
    if not summary:
        raise ValueError("Write a short summary first.")
    if len(summary) > MAX_SUMMARY:
        raise ValueError(f"Keep the summary to {MAX_SUMMARY} characters; put the rest in the details.")
    details = _text(body.get("details"), MAX_DETAILS + 1, multiline=True)
    if len(details) > MAX_DETAILS:
        raise ValueError(f"Keep the details to {MAX_DETAILS} characters.")
    fields = {"type": kind, "summary": summary, "area": _text(body.get("area"), MAX_AREA)}
    if details:
        fields["details"] = details
    ctx = body.get("context")
    if isinstance(ctx, dict):
        kept = {k: _text(ctx.get(k), MAX_CONTEXT) for k in CONTEXT_KEYS if _text(ctx.get(k), MAX_CONTEXT)}
        if kept:
            fields["context"] = kept
    return fields


def handle(item, event, rest, ip, now):
    """Answer GET or POST /_feedback for one site (gateway.py). `item` is the site's token item."""
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    if rest not in ("/_feedback", "/_feedback/"):
        return _reply(404, error="not_found")
    if method == "GET":
        return _reply(200, enabled=enabled(item))
    if method != "POST":
        return _reply(405, error="method_not_allowed")
    if not enabled(item):
        return _reply(403, error="feedback_off", message="Feedback is switched off for this site.")
    try:
        body = json.loads(event.get("body") or "{}")
    except ValueError:
        return _reply(400, error="bad_request", message="Send the feedback as JSON.")
    if isinstance(body, dict) and str(body.get("website") or "").strip():
        return _reply(200, ok=True)  # honeypot: a bot filled the hidden field; it learns nothing
    try:
        fields = clean(body)
    except ValueError as error:
        return _reply(400, error="bad_request", message=str(error))
    slug = item["slug"]
    ip_key = f"afbip#{slug}#{hashlib.sha256(ip.encode()).hexdigest()[:16]}#{now // PER_IP_WINDOW}"
    if portal.db().counter_add(ip_key, 1, limit=PER_IP_LIMIT, ttl=now + 2 * PER_IP_WINDOW, now=now) is None:
        return _reply(429, error="feedback_limit", message="Thanks! You have sent a lot of feedback just now. Please wait a few minutes.")
    if portal.db().counter_add(f"afbday#{slug}#{now // portal.DAY}", 1, limit=PER_SITE_PER_DAY, ttl=now + 2 * portal.DAY, now=now) is None:
        return _reply(429, error="feedback_limit", message="This site has received a lot of feedback today. Please try again tomorrow.")
    fid = secrets.token_hex(8)
    portal.db().put({"pk": f"{PREFIX}{slug}#{int(now):010d}#{fid}", "id": fid, "slug": slug, **fields,
                     "created_at": int(now), "done": False, "ttl": int(now + KEEP_DAYS * portal.DAY)})
    print(json.dumps({"site_feedback": "saved", "slug": slug, "id": fid, "type": fields["type"], "length": len(fields["summary"]) + len(fields.get("details", ""))}))
    return _reply(201, ok=True, id=fid)


# ---------- the portal side: the teacher's switch, the teacher's inbox, the student's own list ----------
def view(item):
    """What the teacher drawer and the student page show about the switch."""
    return {"available": True, "enabled": enabled(item)}


def set_enabled(item, body, now):
    if not isinstance(body, dict) or not isinstance(body.get("enabled"), bool):
        raise portal.PortalError(400, "Send {\"enabled\": true} or {\"enabled\": false}.")
    if body["enabled"]:
        return portal.db().update(item["pk"], {"updated_at": int(now)}, remove=("site_feedback_off",))
    return portal.db().update(item["pk"], {"site_feedback_off": True, "updated_at": int(now)})


def _row(row, names):
    return {
        "id": row.get("id", ""), "slug": row.get("slug", ""), "student_name": names.get(row.get("slug", ""), {}).get("student_name", ""),
        "token_id": names.get(row.get("slug", ""), {}).get("id", ""),
        "type": row.get("type") or "other", "area": row.get("area", ""), "summary": row.get("summary", ""), "details": row.get("details", ""),
        "context": row.get("context") or None, "created_at": int(row.get("created_at") or 0), "done": bool(row.get("done")),
    }


def teacher_list(now, slug=None):
    """Every site's feedback (or one site's), open first then newest first."""
    names = {t["slug"]: t for t in portal.db().list_prefix("tok#") if t.get("slug")}
    rows = portal.db().list_prefix(f"{PREFIX}{slug}#" if slug else PREFIX)
    items = [_row(r, names) for r in rows if int(r.get("ttl") or now + 1) > now]
    items.sort(key=lambda x: (1 if x["done"] else 0, -x["created_at"]))
    return {"items": items, "open": sum(1 for x in items if not x["done"])}


def student_list(item, now):
    """The student's own site's feedback; never another site's."""
    rows = portal.db().list_prefix(f"{PREFIX}{item['slug']}#")
    items = [_row(r, {item["slug"]: item}) for r in rows if int(r.get("ttl") or now + 1) > now]
    items.sort(key=lambda x: -x["created_at"])
    return {"items": items, "open": sum(1 for x in items if not x["done"]), "enabled": enabled(item)}


def _find(fid, slug=None):
    if not ID_RE.match(fid or ""):
        raise portal.PortalError(400, "Invalid feedback id.")
    for row in portal.db().list_prefix(f"{PREFIX}{slug}#" if slug else PREFIX):
        if row.get("id") == fid:
            return row
    raise portal.PortalError(404, "Feedback not found.")


def mark_done(fid, now, slug=None, done=True):
    """Teacher (any site) or student (own site only, by slug) marks one message done or open again."""
    row = _find(fid, slug)
    portal.db().update(row["pk"], {"done": bool(done), "done_at": int(now)})
    return {"ok": True, "id": fid, "done": bool(done)}
