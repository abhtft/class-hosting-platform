"""class_forms: a safe public form for your app (a contact form, a sign-up list, a question box). Standard library only.

    import class_forms

    class_forms.configure(owner_emails=["<the owner's Google address>"])  # who may read the entries (they must be signed in with that address)

    def handler(event, context):
        answer = class_forms.handle(event)     # serves  POST /forms/<name>  and  GET /forms/<name>/entries
        if answer:
            return answer

From the page:  fetch('/api/forms/contact', { method: 'POST', body: JSON.stringify({ fields: { name, message }, website: '' }) })
`website` is the hidden "honeypot" field: people leave it empty, many bots fill it in; a filled one is answered "ok" and thrown away.

What it does for you (AGENTS.md, "The app baseline"): a form name is 1 to 30 letters, digits and hyphens; up to 12 fields of up to 2000 characters, 6000 in all; at most
5 entries an hour from one visitor (signed in, or the same internet address); the entry is saved in the class-storage collection "forms-<name>" with the time, and
the visitor's id only when signed in. An entry of the form named "contact" with a phone number or an e-mail address also becomes a lead in the team's list of enquiries
when the lead card is on for this site (class_leads; not for an app that says people under 18 use it). Reading the entries is for the owner only. Class storage must be switched on (else 403 not_enabled).
"""
import hashlib
import json
import re
import secrets
import time
import urllib.parse

import class_auth
import class_storage as storage

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
FIELD_RE = re.compile(r"^[a-z][a-z0-9_]{0,29}$")
MAX_FIELDS, MAX_FIELD_CHARS, MAX_TOTAL_CHARS = 12, 2000, 6000
MAX_PER_HOUR = 5
_config = {"owners": ()}
_recent = {}


def configure(owner_emails=()):
    """Call once at the top of your backend. owner_emails: the people who may read the entries."""
    _config["owners"] = tuple(str(e).strip().lower() for e in owner_emails if str(e).strip())


def _answer(status, data):
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": json.dumps(data)}


def _who(event, user):
    if user:
        return "u:" + user["id"]
    ip = (((event.get("requestContext") or {}).get("http") or {}).get("sourceIp")) or "unknown"
    return "ip:" + hashlib.sha256(ip.encode()).hexdigest()[:16]


def _limited(who):
    now = time.time()
    hits = [t for t in _recent.get(who, []) if now - t < 3600]
    if len(hits) >= MAX_PER_HOUR:
        _recent[who] = hits
        return True
    hits.append(now)
    _recent[who] = hits
    if len(_recent) > 5000:  # never grow without limit
        for key in [k for k, v in _recent.items() if not v or now - v[-1] > 3600]:
            _recent.pop(key, None)
    return False


def _clean(value):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", value).strip() if isinstance(value, str) else ""


def _register(user, collection, entry_id):
    """A signed-in visitor's entry is theirs: "delete my account" finds it. Never fails the form (the delete also scans for older entries)."""
    try:
        import class_account
        class_account.register(user, collection, entry_id)
    except Exception:  # noqa: BLE001 (an app without class_account, or a full list: the entry is still saved)
        pass


def _send_lead(event, fields):
    """A contact entry also reaches the team's list of enquiries (class_leads). An extra: the entry is already saved, and a failure is only logged."""
    try:
        import class_account
        if class_account.is_under_18():
            return  # an app for people under 18 keeps the least: their messages stay in the app
    except ImportError:
        pass
    try:
        import class_leads
        reply = fields.get("reply", "")
        headers = {str(k).lower(): v for k, v in (event.get("headers") or {}).items()}
        page = urllib.parse.urlsplit(str(headers.get("referer") or ""))
        marks = {k: v for k, v in urllib.parse.parse_qsl(page.query) if k in class_leads.TRACKING}
        class_leads.save(name=fields.get("name", ""), phone=fields.get("phone") or ("" if "@" in reply else reply),
                         email=fields.get("email") or (reply if "@" in reply else ""), interest=fields.get("interest", ""),
                         message=fields.get("message", ""), page=page.path, **marks)
    except Exception as error:  # noqa: BLE001 (an app without class_leads, or anything else: the form still answers)
        print(f"class_forms: lead not sent ({type(error).__name__})")


def handle(event):
    """Serve the form routes. Returns an answer for /forms/..., or None for every other path."""
    path = event.get("rawPath") or ""
    if not path.startswith("/forms/"):
        return None
    method = ((event.get("requestContext") or {}).get("http") or {}).get("method", "GET")
    parts = path.split("/")[2:]
    name = parts[0] if parts else ""
    if not NAME_RE.match(name):
        return _answer(404, {"error": "not_found", "message": "No such form."})
    collection = f"forms-{name}"
    user = class_auth.current_user(event)
    try:
        if method == "POST" and len(parts) == 1:
            raw = event.get("body") or ""
            if event.get("isBase64Encoded"):
                import base64
                raw = base64.b64decode(raw).decode("utf-8", "replace")
            try:
                body = json.loads(raw) if raw else {}
            except ValueError:
                body = {}
            body = body if isinstance(body, dict) else {}
            if _clean(body.get("website")):
                return _answer(200, {"ok": True})  # a bot filled the hidden field: pretend it worked, keep nothing
            fields = body.get("fields")
            if not isinstance(fields, dict) or len(fields) > MAX_FIELDS or not fields:
                return _answer(400, {"error": "bad_request", "message": "Fill in the form (up to 12 fields)."})
            clean = {}
            for key, value in fields.items():
                text = _clean(value)
                if not FIELD_RE.match(str(key)) or len(text) > MAX_FIELD_CHARS:
                    return _answer(400, {"error": "bad_request", "message": "A field is missing a name or is too long (2000 characters at most)."})
                clean[key] = text
            if not any(clean.values()) or sum(len(v) for v in clean.values()) > MAX_TOTAL_CHARS:
                return _answer(400, {"error": "bad_request", "message": "Write something, and keep the whole form under 6000 characters."})
            if _limited(_who(event, user)):
                return _answer(429, {"error": "too_many_requests", "message": "Too many messages from you for now. Please try again in an hour."})
            record = {"fields": clean, "created_at": int(time.time())}
            if user:
                record["visitor"] = user["id"]
            entry_id = f"{int(time.time() * 1000):013d}-{secrets.token_hex(4)}"
            storage.put(collection, entry_id, record)
            if user:
                _register(user, collection, entry_id)
            if name == "contact":
                _send_lead(event, clean)
            return _answer(201, {"ok": True})
        if method == "GET" and len(parts) == 2 and parts[1] == "entries":
            if not user:
                return class_auth.SignInRequired().response
            if not _config["owners"] or user["email"].lower() not in _config["owners"]:
                return _answer(403, {"error": "forbidden", "message": "Only the owner of this app can read the entries."})
            rows, after = [], None
            for _ in range(10):  # up to 1000 entries are read; the newest 100 are shown
                page = storage.items(collection, limit=100, after=after)
                rows.extend(page)
                if len(page) < 100:
                    break
                after = page[-1]["id"]
            return _answer(200, {"entries": [row["value"] for row in rows[-100:]][::-1]})
    except storage.StorageError as error:
        return _answer(403 if error.kind == "not_enabled" else 503, {"error": error.kind, "message": str(error)})
    return _answer(404, {"error": "not_found", "message": "No such form route."})
