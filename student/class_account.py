"""class_account: profile, settings, "download my data" and "delete my account" for the visitors of your app. Standard library only.

    import class_account

    def handler(event, context):
        answer = class_account.handle(event)          # serves /account/profile, /account/settings, /account/export, /account/delete, /account/signout-all
        if answer:
            return answer
        user = class_account.current_user(event)      # the same as class_auth.current_user, but a session ended by "sign out everywhere" is refused
        class_account.save_for(user, "notes", "n1", {"text": "hi"})   # saves under YOUR collection AND remembers it belongs to this visitor
        class_account.notify(user["id"], "Your answer was marked.")   # a short in-app notice the visitor sees in the app's Notices page
        class_account.register(user, "feedback", record_id)         # a record saved another way (feedback, a form entry) that is still theirs

"Delete my account" removes the visitor's records, their profile, settings and notices, the feedback and form entries they sent while signed in
(the ones registered, plus a scan of the `scan_collections` for older ones), and this site's lead-card entries with their e-mail. Everyone,
signed in or not, can read how at /account/delete-info (the page app stores link to).

The rules that keep it honest (AGENTS.md, "The app baseline"):
  * Save a visitor's own records with save_for(), so "download my data" and "delete my account" find them. A record saved another way is not found.
  * The visitor always comes from the signed-in session (class_auth), never from anything the page sends.
  * Class storage must be switched on for the app to keep a profile or settings on the server. When it is off the routes answer 503 "not_enabled"
    and the page says plainly that nothing is kept on the server (the theme stays in the browser).
  * If people under 18 may use the app, call configure(under_18=True): no bio, and the profile is never public.

Collections it owns (class storage names): account-profile, account-settings, account-owned (the list of a visitor's records), account-notices.
"""
import base64
import json
import re
import time

import class_auth
import class_storage as storage

PROFILE, SETTINGS, OWNED, NOTICES = "account-profile", "account-settings", "account-owned", "account-notices"
OWN_COLLECTIONS = (PROFILE, SETTINGS, OWNED, NOTICES)
MAX_OWNED = 500
MAX_NOTICES = 50
THEMES = ("system", "light", "dark")
LANGUAGE_RE = re.compile(r"^[a-z]{2,3}(-[A-Za-z]{2,4})?$")
SCAN_DEFAULT = ("feedback", "forms-contact")  # where the starter keeps feedback and contact-form entries
SCAN_MAX_PER_COLLECTION = 1000
_config = {"under_18": False, "scan": SCAN_DEFAULT}
_floors = {}  # user id -> (time read, value): "sign out everywhere" is read at most every 30 seconds per visitor


def is_under_18():
    """What the app said in configure(): people under 18 may use it. class_forms asks before it sends a contact entry on."""
    return _config["under_18"]


def configure(under_18=False, scan_collections=SCAN_DEFAULT):
    """Call once at the top of your backend. `under_18=True` when people under 18 may use the app (it then keeps the least).

    scan_collections: collections where records carry {"visitor": <id>} (feedback, form entries). "Delete my account" also removes this
    visitor's records there, up to 1000 records read per collection. Records saved with save_for() or register() are always found."""
    _config["under_18"] = bool(under_18)
    _config["scan"] = tuple(c for c in scan_collections if isinstance(c, str) and c not in OWN_COLLECTIONS)


def _now():
    return int(time.time())


def _answer(status, data, cookies=None):
    return class_auth._json(status, data, cookies)


def _clean(text, limit):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", text if isinstance(text, str) else "").strip()[:limit]


def _body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    try:
        data = json.loads(raw) if raw else {}
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


# ---------- "sign out everywhere" ----------
def _floor(user_id):
    """The earliest start time a session may have. 0 (no limit) when nothing was set or storage cannot be read: a storage problem never locks anyone out."""
    now = time.time()
    cached = _floors.get(user_id)
    if cached and now - cached[0] < 30:
        return cached[1]
    try:
        value = int((storage.get(SETTINGS, user_id, {}) or {}).get("valid_after") or 0)
    except (storage.StorageError, ValueError, TypeError):
        value = 0
    _floors[user_id] = (now, value)
    return value


class_auth.set_session_floor(_floor)


def current_user(event):
    """The signed-in visitor, or None. Same as class_auth.current_user (which already honours "sign out everywhere" once this module is imported)."""
    return class_auth.current_user(event)


# ---------- the visitor's records ----------
def _owned(user_id):
    record = storage.get(OWNED, user_id, {}) or {}
    return [tuple(pair) for pair in record.get("items", []) if isinstance(pair, (list, tuple)) and len(pair) == 2]


def register(user, collection, key):
    """Remember that a record saved another way (feedback, a form entry) belongs to this visitor, so "download my data" and "delete my account" find it."""
    if collection in OWN_COLLECTIONS:
        raise storage.StorageError("bad_request", "That collection belongs to the account helper.")
    pairs = _owned(user["id"])
    if (collection, key) not in pairs:
        if len(pairs) >= MAX_OWNED:
            raise storage.StorageError("quota_exceeded", "This account has too many saved records.")
        storage.put(OWNED, user["id"], {"items": [list(p) for p in pairs + [(collection, key)]]})


def save_for(user, collection, key, value):
    """Save a record that belongs to this visitor and remember it, so their data can be downloaded and deleted."""
    register(user, collection, key)
    return storage.put(collection, key, value)


def forget_for(user, collection, key):
    """Delete one of this visitor's records and take it off their list."""
    storage.delete(collection, key)
    pairs = [p for p in _owned(user["id"]) if p != (collection, key)]
    storage.put(OWNED, user["id"], {"items": [list(p) for p in pairs]})


# ---------- notices (a short message the app leaves for a visitor; no e-mail is sent) ----------
def notify(user_id, text):
    """Leave a short notice (1 to 200 characters) for a visitor. The newest 50 are kept. Nothing is sent anywhere else."""
    text = _clean(text, 200)
    if not text or not user_id:
        return False
    record = storage.get(NOTICES, user_id, {}) or {}
    items = [n for n in record.get("items", []) if isinstance(n, dict)]
    items.append({"id": f"{int(time.time() * 1000):013d}", "text": text, "at": _now(), "read": False})
    storage.put(NOTICES, user_id, {"items": items[-MAX_NOTICES:]})
    return True


def _notices_view(user_id):
    items = [n for n in (storage.get(NOTICES, user_id, {}) or {}).get("items", []) if isinstance(n, dict)]
    return {"notices": list(reversed(items)), "unread": sum(1 for n in items if not n.get("read"))}


# ---------- the routes ----------
def _profile_view(user):
    saved = storage.get(PROFILE, user["id"], {}) or {}
    under = _config["under_18"]
    return {"name": saved.get("name") or user["name"], "bio": "" if under else saved.get("bio", ""), "public": False if under else bool(saved.get("public", False))}


def _export(user):
    items = []
    for collection, key in _owned(user["id"]):
        items.append({"collection": collection, "id": key, "value": storage.get(collection, key)})
    return {
        "exported_at": _now(),
        "account": {"id": user["id"], "email": user["email"], "name": user["name"]},
        "profile": storage.get(PROFILE, user["id"]),
        "settings": storage.get(SETTINGS, user["id"]),
        "notices": storage.get(NOTICES, user["id"]),
        "records": items,
    }


def _scan(user, skip):
    """Older feedback and form entries carry {"visitor": <id>} but were never registered: find them, at most 1000 records read per collection."""
    removed = 0
    for collection in _config["scan"]:
        after, seen = None, 0
        while seen < SCAN_MAX_PER_COLLECTION:
            try:
                page = storage.items(collection, limit=100, after=after)
            except storage.StorageError as error:
                if error.kind == "not_found":
                    break
                raise
            for row in page:
                value = row.get("value")
                if isinstance(value, dict) and value.get("visitor") == user["id"] and (collection, row["id"]) not in skip:
                    if storage.delete(collection, row["id"]):
                        removed += 1
            seen += len(page)
            if len(page) < 100:
                break
            after = page[-1]["id"]
    return removed


def _forget_leads(user):
    """This site's lead-card entries with the visitor's e-mail. None when the platform could not do it (an older platform, storage off)."""
    if not user.get("email"):
        return 0
    try:
        return int((storage.forget_visitor_leads(user["email"]) or {}).get("deleted") or 0)
    except storage.StorageError:
        return None


def _delete(user):
    """Everything the app keeps about this visitor. The account's own records go last, so a retry after a storage problem still finds the list."""
    removed = 0
    pairs = _owned(user["id"])
    for collection, key in pairs:
        if storage.delete(collection, key):
            removed += 1
    removed += _scan(user, set(pairs))
    leads = _forget_leads(user)
    for collection in OWN_COLLECTIONS:
        storage.delete(collection, user["id"])
    _floors.pop(user["id"], None)
    return removed, leads


def handle(event):
    """Serve the account routes. Returns an answer for /account/..., or None for every other path."""
    path = event.get("rawPath") or ""
    if not path.startswith("/account/"):
        return None
    method = ((event.get("requestContext") or {}).get("http") or {}).get("method", "GET")
    user = current_user(event)
    if not user:
        return class_auth.SignInRequired().response
    try:
        if path == "/account/profile" and method == "GET":
            return _answer(200, {"profile": _profile_view(user), "limits": {"bio": not _config["under_18"], "public": not _config["under_18"]}})
        if path == "/account/profile" and method == "PUT":
            body = _body(event)
            name = _clean(body.get("name"), 60)
            if not name:
                return _answer(400, {"error": "bad_request", "message": "Write the name you want to show (1 to 60 characters)."})
            under = _config["under_18"]
            record = {"name": name, "bio": "" if under else _clean(body.get("bio"), 280), "public": False if under else body.get("public") is True}
            storage.put(PROFILE, user["id"], record)
            return _answer(200, {"profile": record})
        if path == "/account/settings" and method == "GET":
            saved = storage.get(SETTINGS, user["id"], {}) or {}
            return _answer(200, {"settings": {"theme": saved.get("theme", "system"), "language": saved.get("language", "")}})
        if path == "/account/settings" and method == "PUT":
            body = _body(event)
            theme, language = body.get("theme", "system"), _clean(body.get("language"), 8)
            if theme not in THEMES or (language and not LANGUAGE_RE.match(language)):
                return _answer(400, {"error": "bad_request", "message": "Choose a theme: system, light or dark, and a language code such as en or hi."})
            saved = storage.get(SETTINGS, user["id"], {}) or {}
            saved.update({"theme": theme, "language": language})  # valid_after (sign out everywhere) is kept
            storage.put(SETTINGS, user["id"], saved)
            return _answer(200, {"settings": {"theme": theme, "language": language}})
        if path == "/account/notices" and method == "GET":
            return _answer(200, _notices_view(user["id"]))
        if path == "/account/notices/read" and method == "POST":
            record = storage.get(NOTICES, user["id"], {}) or {}
            for n in record.get("items", []):
                if isinstance(n, dict):
                    n["read"] = True
            storage.put(NOTICES, user["id"], {"items": record.get("items", [])})
            return _answer(200, _notices_view(user["id"]))
        if path == "/account/export" and method == "GET":
            return _answer(200, _export(user))
        if path == "/account/delete" and method == "POST":
            if _body(event).get("confirm") is not True:
                return _answer(400, {"error": "bad_request", "message": "Send confirm: true to delete the account."})
            removed, leads = _delete(user)
            return _answer(200, {"ok": True, "removed": removed, "leads": leads}, [class_auth.logout_cookie()])
        if path == "/account/signout-all" and method == "POST":
            saved = storage.get(SETTINGS, user["id"], {}) or {}
            saved["valid_after"] = _now() + 1
            storage.put(SETTINGS, user["id"], saved)
            _floors.pop(user["id"], None)
            return _answer(200, {"ok": True}, [class_auth.logout_cookie()])
    except storage.StorageError as error:
        status = 403 if error.kind == "not_enabled" else 503
        return _answer(status, {"error": error.kind, "message": str(error)})
    return _answer(404, {"error": "not_found", "message": "No such account route."})
