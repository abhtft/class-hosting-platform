"""class_moderation: keep the posts in your app kind (a guestbook, comments, a question wall). Standard library only.

    import class_moderation as moderation

    moderation.configure(owner_emails=["<the owner's Google address>"], post_collections=["guestbook"], under_18=False)

    def handler(event, context):
        answer = moderation.handle(event)   # serves the owner's routes under /moderation (the page /owner/moderation uses them)
        if answer:
            return answer

    @app.post("/guestbook", schema="entry", status=201)
    def add_entry(req):
        user = req.require_user()
        state = moderation.check(user, req.body["text"])            # refuses rude words and blocked visitors (a ready 400/403)
        class_account.save_for(user, "guestbook", new_id(), {"text": req.body["text"], "visitor": user["id"], "moderation": state})
        return {"state": state}                                       # "visible", or "pending" (waits for the owner on an under-18 app)

    @app.get("/guestbook")
    def list_entries(req):
        rows = storage.items("guestbook")
        return {"entries": moderation.visible(rows, req.user)}       # hides hidden posts, waiting posts (except the viewer's own) and blocked visitors

The rules (AGENTS.md, "Keeping posts kind"):
  * Save the author as "visitor": user["id"] (from class_auth, never from the page) and the state from check() as "moderation" in every post.
  * A post with a word from the list is refused with a polite message and not saved. The owner can add words at /owner/moderation.
  * configure(under_18=True): a visitor's first post waits for the owner's approval and only its author sees it until then; after one approval
    that visitor's posts appear at once.
  * The owner (signed in with an address given to configure) can hide or show a post, approve a waiting post, block or unblock a visitor.
  * It keeps the least: the visitor id of a blocked or approved visitor and the time, never an e-mail or an internet address. Nothing is sent anywhere.

Collections it owns (class storage names): moderation (the owner's word list and the blocked visitors), moderation-trusted (approved visitors).
"""
import base64
import json
import re
import time
import unicodedata

import class_app
import class_auth
import class_storage as storage

SETTINGS, TRUSTED = "moderation", "moderation-trusted"
OWN_COLLECTIONS = (SETTINGS, TRUSTED)
MAX_BLOCKED = 500
MAX_WORDS = 200
MAX_WORD_CHARS = 40
SCAN_PER_COLLECTION = 1000
RECENT_SHOWN = 50
PENDING_SHOWN = 100
PREVIEW_CHARS = 300
CACHE_SECONDS = 30
STATES = ("visible", "pending", "hidden")
TEXT_FIELDS = ("text", "message", "body", "content", "comment", "title", "name")
ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
COLLECTION_RE = re.compile(r"^[a-z0-9_-]{1,40}$")

# A short default list (English, Hindi, Hinglish). A word ending in * also matches longer words that start with it ("fuck*" matches "fucking").
# Matching ignores case, repeated letters and common look-alike signs (0 for o, 1 for i, 3 for e, 4 for a, 5 for s, 7 for t, @ for a, $ for s).
# Short or everyday words (bc, chod, kutta) are left out on purpose: they would refuse ordinary posts.
DEFAULT_WORDS = (
    "fuck*", "motherfuck*", "shit", "shitty", "bullshit", "bitch*", "bastard*", "asshole*", "cunt*", "dick", "dickhead*", "slut*", "whore*",
    "wanker*", "retard", "retarded",
    "chutiya*", "chutiye", "madarchod*", "maderchod*", "behenchod*", "bhenchod*", "bhenchot", "bsdk", "bhosdi*", "bhosdike",
    "gandu*", "gaand*", "lund", "lauda*", "lavda*", "randi*", "harami*", "kamina", "kamine",
    "चूतिया", "चुतिया", "मादरचोद", "बहनचोद", "भेनचोद", "भोसड़ी", "भोसडी", "भोसड़ीके", "गांडू", "गाँडू", "लौड़ा", "लंड", "रंडी", "हरामी", "कमीना",
)
_config = {"owners": (), "collections": (), "under_18": False, "words": ()}
_cache = {"at": 0.0, "value": None}
_LEET = str.maketrans({"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s"})


class Refused(class_app.HttpError):
    """Raised by check() for a post that may not be saved. In the route table it becomes the answer by itself; `.response` is a ready answer
    for older routes."""

    def __init__(self, status, kind, message):
        super().__init__(status, message, kind=kind)
        self.response = _answer(status, {"error": kind, "message": message})


def configure(owner_emails=(), post_collections=(), under_18=False, words=()):
    """Call once at the top of your backend. owner_emails: who may moderate; post_collections: the class-storage collections that hold posts;
    under_18=True: a new visitor's first post waits for approval; words: extra words to refuse (the owner can add more at /owner/moderation)."""
    _config["owners"] = tuple(str(e).strip().lower() for e in owner_emails if str(e).strip())
    collections = tuple(str(c).strip() for c in post_collections if str(c).strip())
    for name in collections:
        if not COLLECTION_RE.match(name) or name in OWN_COLLECTIONS or name.startswith("account-"):
            raise ValueError(f"class_moderation: {name!r} cannot be a post collection.")
    _config["collections"] = collections
    _config["under_18"] = bool(under_18)
    _config["words"] = tuple(_clean_words(words))
    _cache["at"], _cache["value"] = 0.0, None


def _answer(status, data):
    return class_auth._json(status, data)


def _now():
    return int(time.time())


# ---------- the word filter ----------
def _norm(text):
    text = unicodedata.normalize("NFKC", text if isinstance(text, str) else "").lower().translate(_LEET)
    text = "".join(ch if unicodedata.category(ch)[0] in "LM" else " " for ch in text)
    return re.sub(r"(.)\1+", r"\1", text)  # "fuuuck" -> "fuck"; the list is normalised the same way


def _key(word):
    """(normalised word, matches longer words) for a list entry such as "Spoiler*"."""
    word = str(word).strip().lower()[:MAX_WORD_CHARS]
    return _norm(word.rstrip("*")).strip(), word.endswith("*")


def _clean_words(words):
    """The owner's words as they typed them (lower case, trimmed), without blanks, phrases or repeats."""
    seen, out = set(), []
    for word in words or ():
        core, star = _key(word)
        if not core or " " in core or (core, star) in seen:
            continue
        seen.add((core, star))
        out.append(str(word).strip().lower()[:MAX_WORD_CHARS])
    return out


def rude_words(text, extra=()):
    """The listed words found in the text (default list + configure(words) + the owner's list). Empty when the text is fine."""
    exact, prefixes = set(), []
    for word in list(DEFAULT_WORDS) + list(_config["words"]) + list(extra):
        core, star = _key(word)
        if core and " " not in core:
            (prefixes.append(core) if star else exact.add(core))
    found = []
    for token in _norm(text).split():
        if token in exact or any(token.startswith(p) for p in prefixes):
            if token not in found:
                found.append(token)
    return found


# ---------- the owner's settings (word list and blocked visitors), read at most every 30 seconds ----------
def _settings(fresh=False):
    now = time.time()
    if not fresh and _cache["value"] is not None and now - _cache["at"] < CACHE_SECONDS:
        return _cache["value"]
    value = storage.get(SETTINGS, "settings", {}) or {}
    value = {"words": [w for w in value.get("words", []) if isinstance(w, str)],
             "blocked": [b for b in value.get("blocked", []) if isinstance(b, dict) and isinstance(b.get("id"), str)]}
    _cache["at"], _cache["value"] = now, value
    return value


def _save_settings(value):
    storage.put(SETTINGS, "settings", value)
    _cache["at"], _cache["value"] = time.time(), value


def is_blocked(user_id):
    return bool(user_id) and any(b["id"] == str(user_id) for b in _settings()["blocked"])


def is_owner(user):
    return bool(user) and bool(_config["owners"]) and str(user.get("email", "")).lower() in _config["owners"]


# ---------- for the student's own routes ----------
def check(user, text):
    """Call before saving a post. Returns the state to save with it: "visible", or "pending" when it waits for the owner (under-18 apps).
    Raises Refused for a blocked visitor (403) or a post with a listed word (400): nothing is saved then."""
    if user and not is_owner(user) and is_blocked(user["id"]):
        raise Refused(403, "blocked", "You can't post here. Ask the owner of this app if you think this is a mistake.")
    if rude_words(text, _settings()["words"]):
        raise Refused(400, "rude_words", "Please write this again without rude words.")
    if not _config["under_18"] or is_owner(user):
        return "visible"
    if user and storage.get(TRUSTED, user["id"], None):
        return "visible"
    return "pending"


def visible(rows, viewer=None):
    """Keep only what this viewer may see from storage.items(...) rows (or plain values): no hidden posts, no posts by blocked visitors,
    and waiting posts only for their own author. The owner sees everything."""
    if is_owner(viewer):
        return list(rows)
    blocked = {b["id"] for b in _settings()["blocked"]}
    me = str(viewer["id"]) if viewer else None
    out = []
    for row in rows:
        value = row.get("value") if isinstance(row, dict) and "value" in row and isinstance(row.get("value"), dict) else row
        if not isinstance(value, dict):
            continue
        state, author = value.get("moderation", "visible"), value.get("visitor")
        if state == "hidden" or (author and str(author) in blocked):
            continue
        if state == "pending" and (not me or str(author) != me):
            continue
        out.append(row)
    return out


# ---------- the owner's routes ----------
def _body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    try:
        data = json.loads(raw) if raw else {}
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _preview(value):
    for field in TEXT_FIELDS:
        if isinstance(value.get(field), str) and value[field].strip():
            return value[field].strip()[:PREVIEW_CHARS]
    return json.dumps({k: v for k, v in value.items() if k not in ("visitor", "moderation")})[:PREVIEW_CHARS]


def _posts():
    """Every post in the post collections (up to 1000 each), newest id last."""
    out = []
    for collection in _config["collections"]:
        rows, after = [], None
        while len(rows) < SCAN_PER_COLLECTION:
            page = storage.items(collection, limit=100, after=after)
            rows.extend(page)
            if len(page) < 100:
                break
            after = page[-1]["id"]
        for row in rows[:SCAN_PER_COLLECTION]:
            value = row.get("value")
            if isinstance(value, dict):
                out.append({"collection": collection, "id": row["id"], "text": _preview(value), "visitor": str(value.get("visitor") or ""),
                            "state": value.get("moderation", "visible") if value.get("moderation") in STATES else "visible",
                            "created_at": value.get("created_at")})
    return out


def _overview():
    posts = _posts()
    posts.sort(key=lambda p: (p["created_at"] if isinstance(p["created_at"], (int, float)) else 0, p["id"]))
    settings = _settings(fresh=True)
    return {"collections": list(_config["collections"]), "under_18": _config["under_18"],
            "pending": [p for p in posts if p["state"] == "pending"][:PENDING_SHOWN],
            "recent": [p for p in reversed(posts) if p["state"] != "pending"][:RECENT_SHOWN],
            "words": settings["words"], "blocked": settings["blocked"], "default_words": len(DEFAULT_WORDS)}


def _set_state(body, state):
    collection, key = str(body.get("collection", "")), str(body.get("id", ""))
    if collection not in _config["collections"] or not ID_RE.match(key):
        return None, _answer(404, {"error": "not_found", "message": "No such post."})
    value = storage.get(collection, key, None)
    if not isinstance(value, dict):
        return None, _answer(404, {"error": "not_found", "message": "No such post."})
    value["moderation"] = state
    storage.put(collection, key, value)
    return value, None


def handle(event):
    """Serve the owner's routes under /moderation. Returns an answer, or None for every other path."""
    path = event.get("rawPath") or ""
    if path != "/moderation" and not path.startswith("/moderation/"):
        return None
    method = ((event.get("requestContext") or {}).get("http") or {}).get("method", "GET")
    user = class_auth.current_user(event)
    if not user:
        return class_auth.SignInRequired().response
    if not is_owner(user):
        return _answer(403, {"error": "forbidden", "message": "Only the owner of this app can moderate it."})
    action = path[len("/moderation/"):] if path.startswith("/moderation/") else ""
    try:
        if method == "GET" and action == "":
            return _answer(200, _overview())
        if method != "POST":
            return _answer(405, {"error": "method_not_allowed", "message": "Use POST for this."})
        body = _body(event)
        if action in ("hide", "show", "approve"):
            value, problem = _set_state(body, "hidden" if action == "hide" else "visible")
            if problem:
                return problem
            author = str(value.get("visitor") or "")
            if action == "approve" and author and ID_RE.match(author):
                storage.put(TRUSTED, author, {"at": _now()})
            return _answer(200, {"ok": True, "state": value["moderation"]})
        if action in ("block", "unblock"):
            visitor = str(body.get("visitor", ""))
            if not ID_RE.match(visitor):
                return _answer(400, {"error": "bad_request", "message": "Say which visitor."})
            settings = _settings(fresh=True)
            blocked = [b for b in settings["blocked"] if b["id"] != visitor]
            if action == "block":
                if len(blocked) >= MAX_BLOCKED:
                    return _answer(400, {"error": "too_many", "message": f"At most {MAX_BLOCKED} visitors can be blocked."})
                blocked.append({"id": visitor, "at": _now()})
            _save_settings({"words": settings["words"], "blocked": blocked})
            return _answer(200, {"ok": True, "blocked": len(blocked)})
        if action == "words":
            words = body.get("words")
            if not isinstance(words, list) or len(words) > MAX_WORDS:
                return _answer(400, {"error": "bad_request", "message": f"Send a list of up to {MAX_WORDS} words."})
            settings = _settings(fresh=True)
            clean = _clean_words(words)
            _save_settings({"words": clean, "blocked": settings["blocked"]})
            return _answer(200, {"ok": True, "words": clean})
    except storage.StorageError as error:
        return _answer(403 if error.kind == "not_enabled" else 503, {"error": error.kind, "message": str(error)})
    return _answer(404, {"error": "not_found", "message": "No such moderation route."})
