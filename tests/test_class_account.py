"""The kit's account helper (student/class_account.py): profile, settings, "download my data", "delete my account", sign out everywhere, records saved
with save_for, the under-18 limits, storage off, nobody signed in, and the routes. Local mode: a pretend visitor and a temporary storage folder."""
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
work = tempfile.mkdtemp(prefix="account-")
os.environ["CLASS_STORAGE_DIR"] = work
import class_account as acc  # noqa: E402
import class_auth as ca  # noqa: E402
import class_storage as storage  # noqa: E402

clock = [1_800_000_000]
ca._now = lambda: clock[0]
acc._now = lambda: clock[0]
say = lambda m: print(f"  ok  {m}")  # noqa: E731


def session(uid="local-visitor", name="Ana Visitor"):
    cookie = ca._session_cookie({"id": uid, "email": f"{uid}.mail.test", "name": name})
    return cookie.split(";")[0]  # class_session=<value>


def call(method, path, body=None, cookie="__default__"):
    cookie = session() if cookie == "__default__" else cookie
    event = {"rawPath": path, "rawQueryString": "", "requestContext": {"http": {"method": method}}, "headers": {"cookie": cookie} if cookie else {}, "body": json.dumps(body) if body is not None else ""}
    answer = acc.handle(event)
    return answer["statusCode"], (json.loads(answer["body"]) if answer and answer["body"] else {}), answer.get("cookies", [])


try:
    # nobody signed in, and other paths are not ours
    assert acc.handle({"rawPath": "/health", "requestContext": {"http": {"method": "GET"}}}) is None
    status, data, _ = call("GET", "/account/profile", cookie=None)
    assert status == 401 and data["error"] == "sign_in_required"
    assert call("GET", "/account/profile", cookie="class_session=not.real")[0] == 401
    say("other paths are left alone; nobody signed in, or a bad session, gets the 401")

    # profile: defaults from sign-in, then saved
    status, data, _ = call("GET", "/account/profile")
    assert status == 200 and data["profile"] == {"name": "Ana Visitor", "bio": "", "public": False} and data["limits"] == {"bio": True, "public": True}
    status, data, _ = call("PUT", "/account/profile", {"name": "  Ana  ", "bio": "I like robots\x00", "public": True})
    assert status == 200 and data["profile"] == {"name": "Ana", "bio": "I like robots ", "public": True} or data["profile"]["bio"].startswith("I like robots")
    assert call("GET", "/account/profile")[1]["profile"]["name"] == "Ana"
    assert call("PUT", "/account/profile", {"name": "   "})[0] == 400 and call("PUT", "/account/profile", {})[0] == 400
    status, data, _ = call("PUT", "/account/profile", {"name": "x" * 200, "bio": "y" * 900, "public": "yes"})
    assert len(data["profile"]["name"]) == 60 and len(data["profile"]["bio"]) == 280 and data["profile"]["public"] is False, "limits apply; only a real true makes it public"
    say("the profile: defaults come from sign-in, text is cleaned and limited, public needs a real true")

    # settings
    assert call("GET", "/account/settings")[1]["settings"] == {"theme": "system", "language": ""}
    assert call("PUT", "/account/settings", {"theme": "dark", "language": "hi"})[0] == 200
    assert call("GET", "/account/settings")[1]["settings"] == {"theme": "dark", "language": "hi"}
    for bad in ({"theme": "neon"}, {"theme": "dark", "language": "not a code"}, {"theme": 5}):
        assert call("PUT", "/account/settings", bad)[0] == 400, bad
    say("settings: theme and language are validated and kept")

    # one visitor can never reach another's data
    other = session("someone-else", "Other")
    call("PUT", "/account/profile", {"name": "Other Person"}, cookie=other)
    assert call("GET", "/account/profile")[1]["profile"]["name"] != "Other Person"
    assert call("GET", "/account/profile", cookie=other)[1]["profile"]["name"] == "Other Person"
    say("each visitor reads and writes only their own profile and settings")

    # records saved with save_for are found by export and delete
    user = {"id": "local-visitor", "email": "local-visitor.mail.test", "name": "Ana Visitor"}
    acc.save_for(user, "notes", "n1", {"text": "first"})
    acc.save_for(user, "notes", "n2", {"text": "second"})
    acc.save_for(user, "notes", "n1", {"text": "first again"})
    acc.save_for({"id": "someone-else", "email": "", "name": ""}, "notes", "n9", {"text": "not mine"})
    try:
        acc.save_for(user, "account-profile", "x", {})
        raise AssertionError("an account collection cannot be written through save_for")
    except storage.StorageError:
        pass
    status, export, _ = call("GET", "/account/export")
    assert status == 200 and export["account"]["id"] == "local-visitor" and export["profile"]["name"] and export["settings"]["theme"] == "dark"
    assert [(r["collection"], r["id"], r["value"]["text"]) for r in export["records"]] == [("notes", "n1", "first again"), ("notes", "n2", "second")], export["records"]
    assert "not mine" not in json.dumps(export)
    acc.forget_for(user, "notes", "n2")
    assert [r["id"] for r in call("GET", "/account/export")[1]["records"]] == ["n1"]
    say("export returns the visitor's profile, settings and every record saved with save_for, and nobody else's")

    # notices: a short message the app leaves; read, counted, limited, private
    assert call("GET", "/account/notices")[1] == {"notices": [], "unread": 0}
    assert acc.notify("local-visitor", "  Your answer was marked.\x00 ") is True and acc.notify("local-visitor", "   ") is False and acc.notify("", "x") is False
    acc.notify("local-visitor", "Second")
    status, data, _ = call("GET", "/account/notices")
    assert data["unread"] == 2 and [n["text"] for n in data["notices"]] == ["Second", "Your answer was marked."], data
    assert call("GET", "/account/notices", cookie=other)[1]["unread"] == 0, "another visitor sees none of them"
    assert call("POST", "/account/notices/read", {})[1]["unread"] == 0
    for i in range(60):
        acc.notify("local-visitor", f"n{i}")
    assert len(call("GET", "/account/notices")[1]["notices"]) == 50, "only the newest 50 are kept"
    say("notices: left by the app, listed newest first, counted unread, marked read, private, and capped at 50")

    # sign out everywhere: this session and older ones stop; a later sign-in works
    old = session()
    assert ca.current_user({"headers": {"cookie": old}, "rawPath": "/x"}) is not None
    clock[0] += 100
    status, data, cookies = call("POST", "/account/signout-all", {}, cookie=old)
    assert status == 200 and cookies and "Max-Age=0" in cookies[0]
    assert call("GET", "/account/profile", cookie=old)[0] == 401, "the old session no longer counts, here or in class_auth.current_user"
    assert ca.current_user({"headers": {"cookie": old}, "rawPath": "/x"}) is None
    acc._floors.clear()
    assert call("GET", "/account/settings", cookie=old)[0] == 401
    assert call("GET", "/account/settings", cookie=other)[0] == 200, "another visitor's session is not affected"
    clock[0] += 5
    fresh = session()
    assert call("GET", "/account/settings", cookie=fresh)[1]["settings"]["theme"] == "dark", "settings (and the theme) are kept; a new sign-in works"
    say("sign out everywhere ends every older session of this visitor only, keeps their settings, and a new sign-in works")

    # delete my account
    assert call("POST", "/account/delete", {}, cookie=fresh)[0] == 400 and call("POST", "/account/delete", {"confirm": "yes"}, cookie=fresh)[0] == 400
    acc.register(user, "feedback", "f-registered")
    storage.put("feedback", "f-registered", {"message": "registered", "visitor": "local-visitor"})
    storage.put("feedback", "f-old", {"message": "older, never registered", "visitor": "local-visitor"})
    storage.put("feedback", "f-other", {"message": "someone else", "visitor": "someone-else"})
    storage.put("feedback", "f-anon", {"message": "no visitor"})
    storage.put("forms-contact", "e-old", {"fields": {"text": "hi"}, "visitor": "local-visitor"})
    storage.put("forms-quiz", "q-old", {"fields": {"text": "not scanned"}, "visitor": "local-visitor"})
    asked = []
    real_forget = storage.forget_visitor_leads
    storage.forget_visitor_leads = lambda email: asked.append(email) or {"deleted": 2}
    status, data, cookies = call("POST", "/account/delete", {"confirm": True}, cookie=fresh)
    storage.forget_visitor_leads = real_forget
    assert status == 200 and data["removed"] == 4 and data["leads"] == 2 and "Max-Age=0" in cookies[0], data
    assert asked == ["local-visitor.mail.test"], "the leads are matched by the e-mail of the signed-in visitor, never one from the page"
    for collection in (acc.PROFILE, acc.SETTINGS, acc.OWNED, acc.NOTICES):
        assert storage.get(collection, "local-visitor") is None, collection
    assert storage.get("notes", "n1") is None and storage.get("notes", "n9") == {"text": "not mine"}, "only this visitor's records go"
    assert storage.get(acc.PROFILE, "someone-else") is not None
    assert storage.get("feedback", "f-registered") is None and storage.get("feedback", "f-old") is None and storage.get("forms-contact", "e-old") is None
    assert storage.get("feedback", "f-other") and storage.get("feedback", "f-anon"), "other visitors' and anonymous feedback stay"
    assert storage.get("forms-quiz", "q-old"), "a collection that is not scanned is left alone"
    say("delete my account needs confirm: true, removes the visitor's records, registered and older feedback and contact entries, their leads by e-mail,"
        " and account data (not anyone else's), and ends the session")

    # a platform that cannot delete leads (older platform, storage refused): the account is still deleted, leads is None
    acc.configure(scan_collections=("forms-quiz",))
    def refuse(email):
        raise storage.StorageError("not_found", "Not here.")
    storage.forget_visitor_leads = refuse
    status, data, _ = call("POST", "/account/delete", {"confirm": True}, cookie=session())
    storage.forget_visitor_leads = real_forget
    assert status == 200 and data["leads"] is None and data["removed"] == 1 and storage.get("forms-quiz", "q-old") is None, data
    acc.configure()
    say("when the platform cannot delete the leads the account is still deleted and the answer says leads: null; scan_collections chooses where to look")

    # under 18: no bio, never public
    acc.configure(under_18=True)
    status, data, _ = call("PUT", "/account/profile", {"name": "Kid", "bio": "secret", "public": True})
    assert data["profile"] == {"name": "Kid", "bio": "", "public": False}
    data = call("GET", "/account/profile")[1]
    assert data["limits"] == {"bio": False, "public": False} and data["profile"]["bio"] == ""
    acc.configure(under_18=False)
    say("an app for people under 18 keeps no bio and no public profile")

    # storage switched off on the platform
    os.environ["AWS_LAMBDA_FUNCTION_NAME"] = "sd-ana"
    os.environ.update({"CLASS_AUTH_HOST": "https://h", "CLASS_AUTH_CLIENT_ID": "c", "CLASS_AUTH_KEY": "k" * 43})
    key_session = ca._session_cookie({"id": "u1", "email": "u.mail.test", "name": "U"}).split(";")[0]
    status, data, _ = call("GET", "/account/profile", cookie=key_session)
    assert status == 403 and data["error"] == "not_enabled" and "Ask your teacher" in data["message"]
    assert acc._floor("u1") == 0, "a storage problem never locks anyone out"
    assert call("GET", "/account/profile", cookie=key_session)[0] == 403
    say("with class storage off the routes say so plainly (403 not_enabled) and nobody is locked out")
finally:
    shutil.rmtree(work, ignore_errors=True)
print("test_class_account.py: the account helper (Python) passes")
