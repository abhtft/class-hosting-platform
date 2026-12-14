"""The kit's moderation helper (student/class_moderation.py): the word filter (English, Hindi, Hinglish, look-alike signs, the owner's words),
check() on save (refused, blocked, waiting on under-18 apps, trusted after approval), visible() for each viewer, the owner-only routes (hide,
show, approve, block, unblock, words), only configured collections, other paths left alone, and storage off. Local mode: a temporary folder."""
import json
import os
import shutil
import sys
import tempfile

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(here, "..", "student"))
for name in list(os.environ):
    if name.startswith("CLASS_AUTH_") or name.startswith("CLASS_STORAGE_") or name == "AWS_LAMBDA_FUNCTION_NAME":
        del os.environ[name]
work = tempfile.mkdtemp(prefix="moderation-")
os.environ["CLASS_STORAGE_DIR"] = work
import class_app  # noqa: E402
import class_auth as ca  # noqa: E402
import class_moderation as mod  # noqa: E402
import class_storage as storage  # noqa: E402

say = lambda m: print(f"  ok  {m}")  # noqa: E731
AT = "@"
OWNER = "owner" + AT + "mail.test"
ANA = {"id": "111", "email": "ana" + AT + "mail.test", "name": "Ana"}
RAVI = {"id": "222", "email": "ravi" + AT + "mail.test", "name": "Ravi"}
BOSS = {"id": "999", "email": OWNER, "name": "Owner"}


def session(user):
    return ca._session_cookie(user).split(";")[0]


def call(method, path, body=None, user=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method}}, "headers": {"cookie": session(user)} if user else {},
             "body": json.dumps(body) if body is not None else ""}
    answer = mod.handle(event)
    return answer["statusCode"], json.loads(answer["body"]) if answer and answer["body"] else {}


def refused(user, text):
    try:
        mod.check(user, text)
    except mod.Refused as error:
        return error.status, error.kind, json.loads(error.response["body"])["message"]
    return None


try:
    mod.configure(owner_emails=[OWNER], post_collections=["guestbook"])
    # ---------- word filter ----------
    for text in ("what the fuuuck", "a55hole", "you are a chutiyapa", "Bhenchod yaar", "तू हरामी है", "shit!", "fucking hell"):
        assert mod.rude_words(text), text
    for text in ("hello friends", "the dickens novel", "bc I said so", "chod do yaar", "2021 was good", "Scunthorpe", "assess the class", "नमस्ते दोस्तों"):
        assert not mod.rude_words(text), text
    say("the default list catches English, Hindi and Hinglish words, repeated letters and look-alike digits, and leaves ordinary words alone")
    mod.configure(owner_emails=[OWNER], post_collections=["guestbook"], words=["Spoiler*", "  ", "a b"])
    assert mod.rude_words("big SPOILERS here") and not mod.rude_words("a b c")
    say("configure(words=...) adds words; * matches longer words; blank and two-word entries are dropped")

    # ---------- check on save ----------
    assert refused(ANA, "you shit") == (400, "rude_words", "Please write this again without rude words.")
    assert isinstance(mod.Refused(400, "x", "y"), class_app.HttpError)
    assert mod.check(ANA, "Lovely site!") == "visible" and mod.check(None, "hi") == "visible"
    say("a post with a listed word is refused (400, polite message); a kind post is visible at once on an ordinary app")

    # ---------- owner routes need the owner ----------
    assert mod.handle({"rawPath": "/health", "requestContext": {"http": {"method": "GET"}}}) is None
    assert mod.handle({"rawPath": "/moderations", "requestContext": {"http": {"method": "GET"}}}) is None
    assert call("GET", "/moderation")[0] == 401
    assert call("GET", "/moderation", user=ANA)[0] == 403
    status, data = call("GET", "/moderation", user=BOSS)
    assert status == 200 and data["collections"] == ["guestbook"] and data["pending"] == [] and data["default_words"] == len(mod.DEFAULT_WORDS)
    assert call("DELETE", "/moderation/hide", {}, user=BOSS)[0] == 405 and call("POST", "/moderation/nope", {}, user=BOSS)[0] == 404
    say("other paths are left alone; the routes need sign-in (401) and the owner's address (403); a wrong method is 405")

    # ---------- posts, hide, show, block ----------
    storage.put("guestbook", "0001", {"text": "Hello from Ana", "visitor": ANA["id"], "moderation": mod.check(ANA, "Hello from Ana"), "created_at": 1})
    storage.put("guestbook", "0002", {"text": "Ravi was here", "visitor": RAVI["id"], "moderation": "visible", "created_at": 2})
    storage.put("guestbook", "0003", {"message": "old post without a state", "visitor": RAVI["id"]})
    storage.put("notes", "n1", {"text": "not a post"})
    assert len(mod.visible(storage.items("guestbook"))) == 3
    assert call("POST", "/moderation/hide", {"collection": "notes", "id": "n1"}, user=BOSS)[0] == 404
    assert call("POST", "/moderation/hide", {"collection": "guestbook", "id": "../x"}, user=BOSS)[0] == 404
    assert call("POST", "/moderation/hide", {"collection": "guestbook", "id": "0404"}, user=BOSS)[0] == 404
    assert storage.get("notes", "n1")["text"] == "not a post"
    assert call("POST", "/moderation/hide", {"collection": "guestbook", "id": "0002"}, user=ANA)[0] == 403
    say("only the configured post collections can be touched, a bad or missing id is a 404, and a visitor cannot hide")
    assert call("POST", "/moderation/hide", {"collection": "guestbook", "id": "0002"}, user=BOSS) == (200, {"ok": True, "state": "hidden"})
    assert storage.get("guestbook", "0002")["moderation"] == "hidden" and storage.get("guestbook", "0002")["text"] == "Ravi was here"
    assert [r["id"] for r in mod.visible(storage.items("guestbook"), RAVI)] == ["0001", "0003"]
    assert len(mod.visible(storage.items("guestbook"), BOSS)) == 3
    assert call("POST", "/moderation/show", {"collection": "guestbook", "id": "0002"}, user=BOSS)[1]["state"] == "visible"
    assert len(mod.visible(storage.items("guestbook"))) == 3
    say("hide keeps the post but nobody but the owner sees it; show brings it back")
    assert call("POST", "/moderation/block", {"visitor": ""}, user=BOSS)[0] == 400
    assert call("POST", "/moderation/block", {"visitor": RAVI["id"]}, user=BOSS) == (200, {"ok": True, "blocked": 1})
    assert call("POST", "/moderation/block", {"visitor": RAVI["id"]}, user=BOSS)[1]["blocked"] == 1
    assert refused(RAVI, "Hello again")[:2] == (403, "blocked")
    assert [r["id"] for r in mod.visible(storage.items("guestbook"))] == ["0001"]
    assert mod.check(BOSS, "the owner can still post") == "visible"
    saved = storage.get("moderation", "settings")
    assert saved["blocked"][0]["id"] == RAVI["id"] and set(saved["blocked"][0]) == {"id", "at"} and AT not in json.dumps(saved)
    say("a blocked visitor cannot post (403) and their posts disappear for others; only the id and the time are kept, never an e-mail")
    assert call("POST", "/moderation/unblock", {"visitor": RAVI["id"]}, user=BOSS)[1]["blocked"] == 0
    assert mod.check(RAVI, "back") == "visible" and len(mod.visible(storage.items("guestbook"))) == 3
    say("unblock lets the visitor post again and shows their posts")

    # ---------- the owner's words ----------
    assert call("POST", "/moderation/words", {"words": "x"}, user=BOSS)[0] == 400
    assert call("POST", "/moderation/words", {"words": ["w"] * 201}, user=BOSS)[0] == 400
    status, data = call("POST", "/moderation/words", {"words": ["Pineapple", "pineapple", "tomato*", ""]}, user=BOSS)
    assert status == 200 and data["words"] == ["pineapple", "tomato*"]
    assert refused(ANA, "I like PINEAPPLE")[1] == "rude_words" and refused(ANA, "tomatoes are fine")[1] == "rude_words"
    assert call("GET", "/moderation", user=BOSS)[1]["words"] == ["pineapple", "tomato*"]
    call("POST", "/moderation/words", {"words": []}, user=BOSS)
    assert mod.check(ANA, "I like pineapple") == "visible"
    say("the owner's word list is saved, used at once by check() and can be emptied again")

    # ---------- under-18 apps ----------
    mod.configure(owner_emails=[OWNER], post_collections=["guestbook"], under_18=True)
    assert mod.check(ANA, "first post") == "pending" and mod.check(None, "signed out") == "pending" and mod.check(BOSS, "hi") == "visible"
    storage.put("guestbook", "0004", {"text": "first post", "visitor": ANA["id"], "moderation": "pending", "created_at": 4})
    assert "0004" in [r["id"] for r in mod.visible(storage.items("guestbook"), ANA)]
    assert "0004" not in [r["id"] for r in mod.visible(storage.items("guestbook"), RAVI)]
    assert "0004" not in [r["id"] for r in mod.visible(storage.items("guestbook"))]
    status, data = call("GET", "/moderation", user=BOSS)
    assert data["under_18"] is True and [p["id"] for p in data["pending"]] == ["0004"] and data["pending"][0]["text"] == "first post"
    assert data["recent"][0]["id"] == "0002" and any(p["text"] == "old post without a state" for p in data["recent"])
    say("under 18: a new visitor's first post waits, only its author sees it, and the owner's list shows it as pending")
    assert call("POST", "/moderation/approve", {"collection": "guestbook", "id": "0004"}, user=BOSS)[1]["state"] == "visible"
    assert "0004" in [r["id"] for r in mod.visible(storage.items("guestbook"), RAVI)]
    assert mod.check(ANA, "second post") == "visible" and mod.check(RAVI, "my first") == "pending"
    assert set(storage.get("moderation-trusted", ANA["id"])) == {"at"}
    say("approving the post shows it to everyone, and that visitor's later posts appear at once (only the id and time are kept)")

    # ---------- configure guards ----------
    for bad in (["account-owned"], ["moderation"], ["Bad Name"]):
        try:
            mod.configure(owner_emails=[OWNER], post_collections=bad)
            raise AssertionError(bad)
        except ValueError:
            pass
    mod.configure(owner_emails=[], post_collections=["guestbook"])
    assert call("GET", "/moderation", user=BOSS)[0] == 403
    say("the helper's own and the account helper's collections cannot be post collections; with no owner nobody can moderate")

    # ---------- storage off ----------
    mod.configure(owner_emails=[OWNER], post_collections=["guestbook"])
    real_get, real_items = storage.get, storage.items

    def off(*args, **kwargs):
        raise storage.StorageError("not_enabled", "Class storage is not switched on for you.")
    storage.get = storage.items = off
    mod._cache["value"] = None
    status, data = call("GET", "/moderation", user=BOSS)
    assert status == 403 and data["error"] == "not_enabled"
    try:
        mod.check(ANA, "hi")
        raise AssertionError("check should raise")
    except storage.StorageError as error:
        assert error.kind == "not_enabled"
    storage.get, storage.items = real_get, real_items
    say("storage off: the owner's page says so plainly (403 not_enabled) and check() raises StorageError, which the route table answers")
    print("class_moderation (Python): all good")
finally:
    shutil.rmtree(work, ignore_errors=True)
