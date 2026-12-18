"""Portal feedback: messages from the student, teacher, and help pages, plus a read-only summary of app feedback.

Student token feedback lives on the token item under `feedback` (capped to the newest 50 items).
Portal-wide feedback (from Help, Teacher, or Google-signed-in visitors without a project token) lives under `fb#<ts>#<rand>`
in the tokens table so it needs no new AWS resource.

Structured feedback (the "Send feedback" form): a type (bug, idea, ux, other), an area (the screen it is about), a short summary,
optional details, optional screen details (project, screen, window size) and an optional screenshot. The old shape
({page, message}) is still accepted and old stored items still show: `message` always holds the summary, so anything that
reads only `message` keeps working.

Screenshots never pass through the Lambda: the browser asks for a short-lived upload form (POST .../feedback/upload) and sends
the file straight to S3 under feedback/ in the sites bucket (PNG, JPEG or WebP, up to 5 MB, checked by S3). Only signed-in
senders (student, teacher, Google user) may attach one. Only the teacher can see it, through a short-lived link. An image is
deleted with its feedback when the feedback is trimmed, and a bucket lifecycle rule removes feedback/ files after 180 days.

Logs record only `request_id`, `token_id` (or sender kind), `page`, `type` and `length` — never the message text.
"""
import json
import os
import re
import secrets
import time

import portal

ALLOWED_PAGES = ("student", "teacher", "help")
TYPES = ("bug", "idea", "ux", "other")
MAX_MESSAGE_CHARS = 1000      # the old one-box message
MAX_SUMMARY_CHARS = 140
MAX_DETAILS_CHARS = 2000
MAX_AREA_CHARS = 40
MAX_CONTEXT_CHARS = 80
IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024
IMAGE_PREFIX = "feedback/"
IMAGE_KEY_RE = re.compile(r"^feedback/\d{6}/[0-9a-f]{32}\.(png|jpg|webp)$")
UPLOAD_SECONDS = 300
VIEW_SECONDS = 900
IMAGE_UPLOADS_PER_HOUR = 20
VIEWPORT_RE = re.compile(r"^\d{2,5}x\d{2,5}$")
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


def _text(value, limit, name, required=False, multiline=False):
    """Clean one text field: control characters become spaces (newlines kept in multi-line fields), trimmed, length-checked."""
    if value is None or value == "":
        if required:
            raise ValueError(f"Write a short {name} first.")
        return ""
    if not isinstance(value, str):
        raise ValueError(f"{name} must be text.")
    pattern = r"[\x00-\x08\x0b-\x1f\x7f]" if multiline else r"[\x00-\x1f\x7f]"
    out = re.sub(pattern, " ", value).strip()
    if required and not out:
        raise ValueError(f"Write a short {name} first.")
    if len(out) > limit:
        raise ValueError(f"{name[:1].upper() + name[1:]} is too long (max {limit} characters).")
    return out


def _context(raw):
    """Screen details the sender chose to include: project, screen and window size. Anything else is dropped."""
    if raw in (None, {}, False):
        return None
    if not isinstance(raw, dict):
        raise ValueError("context must be an object.")
    out = {}
    for key in ("project", "screen"):
        value = _text(raw.get(key), MAX_CONTEXT_CHARS, key)
        if value:
            out[key] = value
    viewport = raw.get("viewport")
    if viewport not in (None, ""):
        if not isinstance(viewport, str) or not VIEWPORT_RE.match(viewport):
            raise ValueError("viewport must look like 1280x800.")
        out["viewport"] = viewport
    return out or None


def _validate(body):
    """Returns (page, entry fields, error). Accepts the new form (summary, ...) and the old one ({page, message})."""
    if not isinstance(body, dict):
        return None, None, _bad("Request body must be a JSON object.")
    page = body.get("page")
    if not isinstance(page, str) or page not in ALLOWED_PAGES:
        return None, None, _bad(f"page must be one of: {', '.join(ALLOWED_PAGES)}.")
    try:
        if "summary" not in body:  # the old one-box form (a page cached before this change)
            if not isinstance(body.get("message"), str):
                raise ValueError("message must be text.")
            msg = _text(body["message"], MAX_MESSAGE_CHARS, "message", required=True, multiline=True)
            return page, {"message": msg}, None
        kind = body.get("type", "other")
        if kind not in TYPES:
            raise ValueError(f"type must be one of: {', '.join(TYPES)}.")
        summary = _text(body.get("summary"), MAX_SUMMARY_CHARS, "summary", required=True)
        fields = {
            "type": kind,
            "area": _text(body.get("area"), MAX_AREA_CHARS, "area"),
            "summary": summary,
            "message": summary,  # older readers show `message`
            "details": _text(body.get("details"), MAX_DETAILS_CHARS, "details", multiline=True),
        }
        context = _context(body.get("context"))
        if context:
            fields["context"] = context
        image = body.get("image")
        if image not in (None, ""):
            if not isinstance(image, str) or not IMAGE_KEY_RE.match(image):
                raise ValueError("That image upload is not valid. Choose the image again.")
            fields["image"] = image
        return page, {k: v for k, v in fields.items() if v != ""}, None
    except ValueError as e:
        return None, None, _bad(str(e))


def _bucket():
    return os.environ.get("BUCKET", "")


def _s3():
    import backends
    return backends.client("s3")


def _image_ok(key):
    """The image the sender uploaded is really there and within the size limit (S3 already checked type and size)."""
    try:
        head = _s3().head_object(Bucket=_bucket(), Key=key)
    except Exception:  # noqa: BLE001 - missing, or the bucket permission is not applied yet
        return False
    return 0 < int(head.get("ContentLength") or 0) <= MAX_IMAGE_BYTES


def _drop_image(key):
    if not key:
        return
    try:
        _s3().delete_object(Bucket=_bucket(), Key=key)
    except Exception:  # noqa: BLE001 - the lifecycle rule removes it later anyway
        pass


def _check_image(fields):
    if fields.get("image") and not _image_ok(fields["image"]):
        raise portal.PortalError(400, "The screenshot did not upload. Remove it and try again, or send without it.")


def upload_form(sender_id, body, now):
    """A short-lived S3 upload form for one screenshot. S3 enforces the content type and the 5 MB limit."""
    if not isinstance(body, dict):
        return _bad("Request body must be a JSON object.")
    content_type = body.get("content_type")
    size = body.get("size")
    if content_type not in IMAGE_TYPES:
        return _bad("Use a PNG, JPEG or WebP image.")
    if isinstance(size, bool) or not isinstance(size, int) or size <= 0:
        return _bad("size must be the image size in bytes.")
    if size > MAX_IMAGE_BYTES:
        return _bad("That image is larger than 5 MB.")
    if portal.db().counter_add(f"fbimg#{sender_id}", 1, limit=IMAGE_UPLOADS_PER_HOUR, ttl=int(now + 3600), now=now) is None:
        raise portal.PortalError(429, "Too many screenshots this hour. Please try again later.")
    key = f"{IMAGE_PREFIX}{time.strftime('%Y%m', time.gmtime(now))}/{secrets.token_hex(16)}.{IMAGE_TYPES[content_type]}"
    form = _s3().generate_presigned_post(
        Bucket=_bucket(), Key=key, Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", 1, MAX_IMAGE_BYTES]], ExpiresIn=UPLOAD_SECONDS)
    _log("upload_form", sender=sender_id.split("#")[0], size=size)
    return 200, {"key": key, "upload": {"url": form["url"], "fields": form["fields"]}, "expires_in": UPLOAD_SECONDS}


def _sender_id(event, now):
    """Who may upload a screenshot: a signed-in teacher or Google user. Visitors send text only."""
    header = (event.get("headers") or {}).get("authorization", "")
    if header.lower().startswith("bearer "):
        try:
            import staff
            staff.current(event, now)  # the teacher, or an admin when admins are switched on (staff.py)
            return "teacher"
        except portal.PortalError:
            pass
        import identity
        user, _ = identity.current_user(event, now)
        return f"user#{user.get('pk', '')[-24:]}"
    raise portal.PortalError(401, "Sign in to attach a screenshot.")


def portal_upload_form(event, body, now):
    return upload_form(_sender_id(event, now), body, now)


def student_upload_form(item, body, now):
    if item.get("revoked"):
        raise portal.PortalError(409, "This project is revoked.")
    return upload_form(f"tok#{item['id']}", body, now)


def add_student_feedback(item, body, now):
    """Student (project token or teacher preview): store feedback on the token item (newest 50)."""
    if item.get("revoked"):
        raise portal.PortalError(409, "This project is revoked.")
    page, fields, err = _validate(body)
    if err:
        return err
    _check_image(fields)
    eid = secrets.token_hex(8)
    entry = {"id": eid, "page": page, **fields, "created_at": int(now), "done": False}
    entries = list(item.get("feedback") or []) + [entry]
    for old in entries[:-MAX_TOKEN_ITEMS]:
        _drop_image(old.get("image"))
    entries = entries[-MAX_TOKEN_ITEMS:]
    portal.db().update(item["pk"], {"feedback": entries})
    _log("saved", request_id=eid, token_id=item["id"], page=page, type=fields.get("type", "message"), length=len(fields["message"]))
    return 200, {"ok": True, "id": eid}


def _portal_sender(event, now):
    """Determine sender kind from existing session header without recording email or token values."""
    header = (event.get("headers") or {}).get("authorization", "")
    if header.lower().startswith("bearer "):
        try:
            import staff
            staff.current(event, now)  # the teacher, or an admin when admins are switched on (staff.py)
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
    page, fields, err = _validate(body)
    if err:
        return err
    sender = _portal_sender(event, now)
    if fields.get("image") and sender == "visitor":
        raise portal.PortalError(401, "Sign in to attach a screenshot.")
    if sender != "teacher":
        ip = portal.client_ip(event)
        if portal.db().counter_add(f"fbfail#{ip}", 1, limit=RATE_LIMIT_PER_HOUR, ttl=int(now + 3600), now=now) is None:
            raise portal.PortalError(429, "Too many feedback messages. Please try again later.")
    _check_image(fields)
    eid = secrets.token_hex(8)
    pk = f"{PORTAL_PREFIX}{int(now):010d}#{eid}"
    portal.db().put({
        "pk": pk, "id": eid, "page": page, "sender": sender, **fields,
        "created_at": int(now), "done": False, "ttl": int(now + 180 * portal.DAY),
    })
    existing = portal.db().list_prefix(PORTAL_PREFIX)
    if len(existing) > MAX_PORTAL_ITEMS:
        for old in existing[:len(existing) - MAX_PORTAL_ITEMS]:
            _drop_image(old.get("image"))
            portal.db().delete(old["pk"])
    _log("saved", request_id=eid, sender=sender, page=page, type=fields.get("type", "message"), length=len(fields["message"]))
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


def _structured(entry, with_image=False):
    """The structured fields of one stored item. Old items (message only) read as type 'other' with the message as summary."""
    out = {
        "type": entry.get("type") or "other",
        "area": entry.get("area", ""),
        "summary": entry.get("summary") or entry.get("message", ""),
        "details": entry.get("details", ""),
        "context": entry.get("context") or None,
        "has_image": bool(entry.get("image")),
    }
    if with_image and entry.get("image"):
        try:
            out["image_url"] = _s3().generate_presigned_url("get_object", Params={"Bucket": _bucket(), "Key": entry["image"]}, ExpiresIn=VIEW_SECONDS)
        except Exception:  # noqa: BLE001 - the item still shows without its picture
            pass
    return out


def student_list(item):
    """A student's own feedback (newest first) for the Inbox button. Never anyone else's, never an image link."""
    entries = sorted(item.get("feedback") or [], key=lambda e: -int(e.get("created_at") or 0))
    items = [{"id": e["id"], "page": e.get("page", "student"), **_structured(e), "created_at": int(e.get("created_at") or 0),
              "done": bool(e.get("done")), **_reply(e)} for e in entries]
    return {"items": items, "open": sum(1 for x in items if not x["done"])}


def teacher_list(now):
    """Teacher inbox: all portal feedback (student token items + fb# items, newest first) and app feedback."""
    items = []
    tokens = portal.db().list_prefix("tok#")
    for tok in tokens:
        for entry in tok.get("feedback") or []:
            items.append({
                "id": entry["id"],
                "kind": "student",
                "token_id": tok["id"],
                "slug": tok["slug"],
                "student_name": tok.get("student_name", ""),
                "page": entry.get("page", "student"),
                "message": entry.get("message", ""),
                **_structured(entry, with_image=True),
                "created_at": int(entry.get("created_at") or 0),
                "done": bool(entry.get("done")),
                "done_at": entry.get("done_at"),
                **_reply(entry),
            })
    sites = _site_hosts(tokens)
    for row in portal.db().list_prefix(PORTAL_PREFIX):
        items.append({
            "id": row["id"],
            "kind": "portal",
            "sender": row.get("sender", "visitor"),
            "page": row.get("page", "help"),
            "message": row.get("message", ""),
            **_structured(row, with_image=True),
            "created_at": int(row.get("created_at") or 0),
            "done": bool(row.get("done")),
            "done_at": row.get("done_at"),
            **(_report_view(row, sites) if row.get("page") == "report" else {}),
        })
    items.sort(key=lambda x: (1 if x["done"] else 0, -x["created_at"]))
    return {
        "portal": items,
        "open": sum(1 for x in items if not x["done"]),
        "apps": _app_feedback(),
    }


# ---------- reports about student sites: the takedown queue (site_reports.py, docs/future/END_USER_PLAN.md EU4) ----------
REPORT_STATES = ("open", "acted", "dismissed")
_REPORT_SITE_RE = re.compile(r"^Report about ([a-z0-9.-]+) \(")


def _site_hosts(tokens):
    """Every host a project here is served at (name, public name, custom domain) -> the project, for matching a report to its site."""
    root = os.environ.get("ROOT_DOMAIN", "").strip().lower()
    hosts = {}
    for tok in tokens:
        names = [tok.get("slug"), tok.get("alias")] if root else []
        for host in [f"{n}.{root}" for n in names if n] + [str(tok.get("domain") or "").lower()]:
            if host:
                hosts[host] = tok
    return hosts


def _report_view(row, sites):
    """A report's site, reason, status and, when the site belongs to a project here, that project (so the teacher can take it offline)."""
    site = row.get("site")
    if not site:  # reports sent before the queue kept the site: read it from the message
        found = _REPORT_SITE_RE.match(row.get("message", ""))
        site = found.group(1) if found else ""
    status = row.get("status") if row.get("status") in REPORT_STATES else ("acted" if row.get("done") else "open")
    tok = sites.get(site)
    project = {"token_id": tok["id"], "slug": tok["slug"], "archived": bool(tok.get("archived")), "revoked": bool(tok.get("revoked"))} if tok else None
    return {"site": site, "reason": row.get("reason", ""), "status": status, "project": project}


def set_report_status(feedback_id, body, now):
    """Teacher: move a report to open, acted (something was done, such as taking the site offline) or dismissed (nothing to do)."""
    if not ID_RE.match(feedback_id or ""):
        return _bad("Invalid feedback id.")
    status = (body or {}).get("status") if isinstance(body, dict) else None
    if status not in REPORT_STATES:
        return _bad("Choose open, acted or dismissed.")
    for row in portal.db().list_prefix(PORTAL_PREFIX):
        if row.get("id") == feedback_id:
            if row.get("page") != "report":
                return _bad("Only a report about a site has a status.")
            done = status != "open"
            if done:
                portal.db().update(row["pk"], {"status": status, "done": True, "done_at": int(now)})
            else:
                portal.db().update(row["pk"], {"status": status, "done": False}, remove=("done_at",))
            _log("report_status", request_id=feedback_id, status=status)
            return 200, {"ok": True, "id": feedback_id, "status": status}
    raise portal.PortalError(404, "Report not found.")


MAX_REPLY_CHARS = 500


def _reply(entry):
    """The teacher's reply on one student item, if any: {"reply": {"text", "at"}}. Empty dict when there is none."""
    r = entry.get("reply")
    if not isinstance(r, dict) or not r.get("text"):
        return {}
    return {"reply": {"text": r["text"], "at": int(r.get("at") or 0)}}


def reply(feedback_id, body, now):
    """Teacher: answer a student's feedback with a short note the student sees in their own feedback list. Also marks it done.
    Only items a student sent from their page have someone to read a reply; portal or visitor items get Mark done only."""
    if not ID_RE.match(feedback_id or ""):
        return _bad("Invalid feedback id.")
    try:
        text = _text((body or {}).get("text"), MAX_REPLY_CHARS, "reply", required=True, multiline=True)
    except ValueError as e:
        return _bad(str(e))
    for tok in portal.db().list_prefix("tok#"):
        entries = list(tok.get("feedback") or [])
        for entry in entries:
            if entry.get("id") == feedback_id:
                entry["reply"] = {"text": text, "at": int(now)}
                entry["done"] = True
                entry["done_at"] = entry.get("done_at") or int(now)
                portal.db().update(tok["pk"], {"feedback": entries})
                _log("reply", request_id=feedback_id, token_id=tok["id"], length=len(text))
                return 200, {"ok": True, "id": feedback_id}
    for row in portal.db().list_prefix(PORTAL_PREFIX):
        if row.get("id") == feedback_id:
            return _bad("This feedback came from the portal, so there is no student to read a reply. Mark it done instead.")
    raise portal.PortalError(404, "Feedback not found.")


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
