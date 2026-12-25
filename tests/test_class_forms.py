"""The kit's public-form helper (student/class_forms.py): a good entry is saved, the honeypot, field and size limits, the hourly limit per visitor, the
owner-only list, other paths left alone, and storage off. Local mode: a temporary storage folder."""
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
work = tempfile.mkdtemp(prefix="forms-")
os.environ["CLASS_STORAGE_DIR"] = work
import class_auth as ca  # noqa: E402
import class_forms as forms  # noqa: E402
import class_storage as storage  # noqa: E402

say = lambda m: print(f"  ok  {m}")  # noqa: E731


def session(uid, email):
    return ca._session_cookie({"id": uid, "email": email, "name": uid}).split(";")[0]


def call(method, path, body=None, cookie=None, ip="203.0.113.7"):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}}, "headers": {"cookie": cookie} if cookie else {}, "body": json.dumps(body) if body is not None else ""}
    answer = forms.handle(event)
    return answer["statusCode"], json.loads(answer["body"]) if answer and answer["body"] else {}


OWNER = "".join(["own", "er", "@", "mail.test"])
try:
    assert forms.handle({"rawPath": "/health", "requestContext": {"http": {"method": "GET"}}}) is None
    assert call("POST", "/forms/Bad_Name", {"fields": {"a": "b"}})[0] == 404
    say("other paths are left alone and a bad form name is a 404")

    assert call("POST", "/forms/contact", {"fields": {"name": "Ana", "message": "Hello\x00 there"}})[0] == 201
    rows = storage.items("forms-contact")
    assert len(rows) == 1 and rows[0]["value"]["fields"] == {"name": "Ana", "message": "Hello  there"} and "visitor" not in rows[0]["value"]
    say("a good entry is saved with the time and no visitor id when nobody is signed in")

    assert call("POST", "/forms/contact", {"fields": {"message": "buy now"}, "website": "http://spam"}, ip="198.51.100.1")[0] == 200
    assert len(storage.items("forms-contact")) == 1, "the honeypot entry is thrown away"
    say("a filled honeypot gets an ok and keeps nothing")

    ip = "198.51.100.2"
    for bad in ({}, {"fields": {}}, {"fields": {"a": ""}}, {"fields": {"Bad": "x"}}, {"fields": {"a": "x" * 2001}}, {"fields": {f"f{i}": "x" for i in range(13)}}, {"fields": [1]},
                {"fields": {k: "x" * 1500 for k in "abcdefg"}}):
        assert call("POST", "/forms/contact", bad, ip=ip)[0] == 400, bad
    assert call("POST", "/forms/contact", None, ip=ip)[0] == 400
    say("missing, empty, badly named, too long, too many and too big forms are refused")

    ip = "198.51.100.3"
    codes = [call("POST", "/forms/contact", {"fields": {"message": f"m{i}"}}, ip=ip)[0] for i in range(7)]
    assert codes == [201] * 5 + [429] * 2, codes
    assert call("POST", "/forms/contact", {"fields": {"message": "other address"}}, ip="198.51.100.4")[0] == 201
    cookie = session("u1", "u1.mail.test")
    assert [call("POST", "/forms/contact", {"fields": {"message": "x"}}, cookie=cookie, ip=ip)[0] for _ in range(6)] == [201] * 5 + [429], "a signed-in visitor has their own allowance"
    mine = [r["id"] for r in storage.items("forms-contact", limit=100) if r["value"].get("visitor") == "u1"]
    assert len(mine) == 5
    owned = (storage.get("account-owned", "u1") or {}).get("items", [])
    assert sorted(owned) == sorted(["forms-contact", i] for i in mine), "a signed-in entry is registered, so 'delete my account' finds it"
    say("five entries an hour per visitor or address; the signed-in id is kept and the entry is registered as theirs")

    assert call("GET", "/forms/contact/entries")[0] == 401
    assert call("GET", "/forms/contact/entries", cookie=cookie)[0] == 403
    forms.configure(owner_emails=[OWNER.upper()])
    assert call("GET", "/forms/contact/entries", cookie=cookie)[0] == 403
    status, data = call("GET", "/forms/contact/entries", cookie=session("o1", OWNER))
    assert status == 200 and len(data["entries"]) >= 12 and data["entries"][0]["created_at"] >= data["entries"][-1]["created_at"]
    forms.configure()
    assert call("GET", "/forms/contact/entries", cookie=session("o1", OWNER))[0] == 403, "no owner set: nobody reads"
    say("only the owner (signed in with the configured address) reads the entries, newest first")

    # ---- a contact entry also becomes a lead (class_leads), and nothing about that can fail the form ----
    import class_account
    import class_leads
    sent, log = [], os.path.join(work, "leads.jsonl")
    lines = lambda: [json.loads(x) for x in open(log, encoding="utf8")] if os.path.exists(log) else []  # noqa: E731
    before = len(lines())
    PHONE = "98" + "7654" + "3210"
    event = {"rawPath": "/forms/contact", "requestContext": {"http": {"method": "POST", "sourceIp": "198.51.100.20"}},
             "headers": {"Referer": "https://ana.example.com/fees?utm_campaign=diwali&x=1"},
             "body": json.dumps({"fields": {"name": "Ana", "reply": PHONE, "message": "Call me"}})}
    assert forms.handle(event)["statusCode"] == 201
    assert lines()[before:] == [{"name": "Ana", "phone": PHONE, "page": "/fees", "note": "Call me", "utm_campaign": "diwali"}], lines()[before:]
    assert call("POST", "/forms/contact", {"fields": {"reply": "ana" + "@" + "mail.test", "message": "Hi"}}, ip="198.51.100.21")[0] == 201
    assert lines()[-1] == {"email": "ana" + "@" + "mail.test", "note": "Hi"}
    count = len(lines())
    assert call("POST", "/forms/contact", {"fields": {"message": "no way to answer"}}, ip="198.51.100.21")[0] == 201
    assert call("POST", "/forms/survey", {"fields": {"phone": PHONE}}, ip="198.51.100.21")[0] == 201
    class_account.configure(under_18=True)
    assert call("POST", "/forms/contact", {"fields": {"reply": PHONE, "message": "I am 12"}}, ip="198.51.100.21")[0] == 201
    class_account.configure()
    assert len(lines()) == count, "no contact, another form, or an app for under 18: nothing is sent"
    real, storage.save_lead = storage.save_lead, lambda lead: sent.append(lead) or (_ for _ in ()).throw(storage.StorageError("unavailable"))
    assert call("POST", "/forms/contact", {"fields": {"reply": PHONE, "message": "x"}}, ip="198.51.100.22")[0] == 201 and len(sent) == 1
    storage.save_lead = lambda lead: 1 / 0
    assert call("POST", "/forms/contact", {"fields": {"reply": PHONE, "message": "x"}}, ip="198.51.100.22")[0] == 201
    assert class_leads.save(phone=PHONE) == {"saved": False, "outcome": "error"} and class_leads.save(name="Ana") == {"saved": False, "outcome": "contact"}
    storage.save_lead = lambda lead: {"saved": False, "outcome": "off"}
    assert class_leads.save(phone=PHONE) == {"saved": False, "outcome": "off"}
    storage.save_lead = real
    say("a contact entry with a number or an e-mail also becomes a lead; other forms and under-18 apps do not; a failure never fails the form")

    os.environ["AWS_LAMBDA_FUNCTION_NAME"] = "sd-ana"
    status, data = call("POST", "/forms/contact", {"fields": {"message": "x"}}, ip="198.51.100.9")
    assert status == 403 and data["error"] == "not_enabled"
    say("with class storage off the form says so plainly (403 not_enabled)")
finally:
    shutil.rmtree(work, ignore_errors=True)
print("test_class_forms.py: the form helper (Python) passes")
