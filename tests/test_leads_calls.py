"""Unit tests for phone calls into the Leads tab (lambda/leads_calls.py, its route in lambda/leads_api.py, and missed calls first on the client's
Follow up now list). Guide: docs/LEADS.md, "Real caller numbers"."""
import contextlib
import io
import json
import os
import sys
import urllib.parse

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("LEADS_TABLE", "LEADS_URL", "META_SECRET_NAME", "CALLS_SECRET_NAME", "ALERTS_TOPIC_ARN"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import lead_clients  # noqa: E402
import leads  # noqa: E402
import leads_api  # noqa: E402
import leads_calls  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
KEY, OTHER_KEY = "a" * 32, "b" * 40
LINE = "08047000001"  # the rented number
portal._store = portal.MemoryStore()
for n, slug in enumerate(("coaching", "library", "closed")):
    tid = str(n) * 64
    portal._store.put({"pk": f"slug#{slug}", "token": tid})
    portal._store.put({"pk": f"tok#{tid}", "slug": slug, "status": "active", "expires_at": T0 + 10**8, "leads": {"enabled": slug != "closed"}})
assert portal.status_of(leads.site_item("coaching"), T0) == "active"


def ring(key=KEY, query=None, body="", method="GET", now=T0):
    event = {"rawPath": f"/v1/call/{key}", "requestContext": {"http": {"method": method, "sourceIp": "3.3.3.3"}}, "headers": {},
             "queryStringParameters": query, "body": body}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        status = leads_api.handler(event, now=now)["statusCode"]
    lines = [json.loads(line) for line in out.getvalue().splitlines() if '"lead_call"' in line]
    for secret in (KEY, OTHER_KEY, "98765", "recording"):
        assert secret not in out.getvalue(), "no key, number or recording in the log"
    return status, lines[-1]["outcome"] if lines else None


def exotel(caller, result, sid, **more):
    return {"CallSid": sid, "CallFrom": caller, "CallTo": LINE, "Direction": "incoming", "CallStatus": "in-progress", "DialCallStatus": result,
            "CallType": "completed" if result == "completed" else "incomplete", "RecordingUrl": "https://recording.example.com/x", **more}


def lead_of(phone, slug="coaching", now=T0):
    return leads.find_person(slug, leads.person_key(phone, ""), now)


# ---- off: the address is not found, and nothing is read ----
os.environ["LEADS_TABLE"] = "leads"
leads._store = portal.MemoryStore()
assert ring(query=exotel("09876500001", "no-answer", "off")) == (404, None) and not leads._store.items
print("  ok  without LeadsCallsEnabled the address is not found")

os.environ["CALLS_SECRET_NAME"] = "leads-calls/test"
broken = leads_calls.leads_meta.read_secret
leads_calls.leads_meta.read_secret = lambda name: {"lines": []}
assert ring(query={}) == (503, "secret")
leads_calls.leads_meta.read_secret = broken
leads_calls._secret.update(at=10**12, value={"lines": {
    "one": {"key": KEY, "site": "coaching", "numbers": [LINE]}, "two": {"key": OTHER_KEY, "site": "library"},
    "short": {"key": "short", "site": "library"}, "shut": {"key": "c" * 32, "site": "closed"}, "gone": {"key": "d" * 32, "site": "nosuch"}}})  # cached: no AWS call
for wrong in ("", "short", "z" * 32, KEY + "x", KEY[:-1]):
    assert ring(wrong, exotel("09876500001", "no-answer", "k")) == (404, "key"), wrong
assert ring("c" * 32, exotel("09876500001", "no-answer", "k")) == (200, "site_off")
assert ring("d" * 32, exotel("09876500001", "no-answer", "k")) == (200, "site_unknown")
assert ring(KEY, exotel("09876500001", "no-answer", "k"), body="x" * 70000, method="POST")[0] == 413
assert not leads._store.items
print("  ok  a wrong or short key opens nothing; a site with its card off keeps nothing")

# ---- a missed and an answered call each make one lead ----
assert ring(query=exotel("09876500001", "no-answer", "c1")) == (200, "new")
missed = lead_of("+919876500001")
assert (missed["channel"], missed["level"], missed["missed_call"], missed["status"], missed["consent"]["version"]) == ("call", "hot", T0, "new", "phone_call")
assert missed["history"] == [{"at": T0, "note": "Missed call", "channel": "call"}] and "recording" not in json.dumps(leads._store.items)
assert ring(query=exotel("+91 98765 00002", "completed", "c2")) == (200, "new")
answered = lead_of("+919876500002")
assert (answered["level"], answered["missed_call"], answered["history"][0]["note"]) == ("interested", 0, "Answered call")
print("  ok  a missed and an answered call each make one lead, with the caller's number")

# ---- the same notice again, and the same person again ----
assert ring(query=exotel("09876500001", "no-answer", "c1"), now=T0 + 5) == (200, "repeat")
assert ring(query=exotel("9876500001", "busy", "c3"), now=T0 + 600) == (200, "merged")
again = lead_of("+919876500001")
assert again["pk"] == missed["pk"] and again["visits"] == 2 and again["missed_call"] == T0 + 600 and len(again["history"]) == 2
assert ring(query=exotel("919876500001", "completed", "c4"), now=T0 + 900) == (200, "merged")
assert lead_of("+919876500001")["missed_call"] == 0, "somebody spoke to them"
assert len([k for k in leads._store.items if k.startswith("lead#")]) == 2
print("  ok  a repeated notice counts once; a repeat call joins the lead, and an answered one settles the missed one")

# ---- one call told twice: unanswered while it rings on, answered at the end ----
assert ring(query=exotel("09876500003", "", "c5", CallType="call-attempt"), now=T0) == (200, "new")
assert ring(query=exotel("09876500003", "completed", "c5"), now=T0 + 60) == (200, "answered_later")
late = lead_of("+919876500003")
assert late["missed_call"] == 0 and [m["note"] for m in late["history"]] == ["Answered call"] and late["visits"] == 1
assert ring(query=exotel("09876500003", "no-answer", "c5"), now=T0 + 70) == (200, "repeat") and lead_of("+919876500003")["missed_call"] == 0
print("  ok  one call told twice stays one call, and answered wins")

# ---- not kept ----
for query, why in ((exotel("", "no-answer", "n1"), "no_number"), (exotel("anonymous", "no-answer", "n2"), "no_number"), (exotel("12345", "no-answer", "n3"), "no_number"),
                   (exotel(LINE, "no-answer", "n4"), "own_number"), (exotel("09876500009", "no-answer", "n5", Direction="outbound-dial"), "outgoing"),
                   (exotel("09876500009", "no-answer", "n6", CallTo="08047000099"), "other_number"),
                   ({"CallSid": "n7", "From": "09876500009", "CallStatus": "ringing"}, "running")):
    assert ring(query=query) == (200, why), (why, query)
assert lead_of("+919876500009") is None
print("  ok  withheld, outgoing, unfinished and other numbers' calls keep nothing")

# ---- other providers: a form, JSON, JSON inside a form field, and names given in the secret ----
form = lambda fields: urllib.parse.urlencode(fields)  # noqa: E731
assert ring(OTHER_KEY, body=form({"$caller_id_number": "9876500011", "call_status": "Missed", "call_id": "s1", "direction": "inbound"}), method="POST") == (200, "new")
assert ring(OTHER_KEY, body=json.dumps({"caller_id_number": "9876500012", "call_status": "Answered by agent", "call_id": "s2"}), method="POST") == (200, "new")
assert ring(OTHER_KEY, body=form({"myoperator": json.dumps({"_cl": "+919876500013", "_su": 2, "_ai": "m1", "_ev": 1})}), method="POST") == (200, "new")
assert ring(OTHER_KEY, body=form({"myoperator": json.dumps({"_cl": "+919876500014", "_su": 1, "_ai": "m2", "_ev": 2})}), method="POST") == (200, "outgoing")
assert ring(OTHER_KEY, {"SourceNumber": "9876500015", "Status": "ANSWER", "CallSid": "d1", "Direction": "IVR"}) == (200, "new")
assert ring(OTHER_KEY, {"From": "+14155550123", "CallStatus": "completed", "CallSid": "t1"}) == (200, "new")
got = {p: bool(lead_of(p, "library")["missed_call"]) for p in ("+919876500011", "+919876500012", "+919876500013", "+919876500015", "+14155550123")}
assert got == {"+919876500011": True, "+919876500012": False, "+919876500013": True, "+919876500015": False, "+14155550123": True}, got
assert lead_of("+14155550123", "library")["history"][0]["note"].startswith("Phone call, not known"), "a bare 'completed' does not say that anybody answered"
own = {"fields": {"caller": "Who", "status": "How"}}
assert leads_calls._values(own, leads_calls.read_fields({"Who": "9876500016", "from": "1"}, ""), "caller") == [("who", "9876500016")]
assert leads_calls.result_of(own, {"how": "missed"}) == "missed"
assert ring(OTHER_KEY, body="%%%&&&", method="POST") == (200, "no_number") and ring(OTHER_KEY, body="[1]", method="POST") == (200, "no_number")
print("  ok  Exotel, MyOperator, Smartflo, CallerDesk and Twilio shapes are read; a provider's own names can be given")

# ---- numbers: landlines and foreign ones too ----
for raw, want in (("01125550123", "+911125550123"), ("1125550123", "+911125550123"), ("+1 415 555 0123", "+14155550123"), ("0014155550123", "+14155550123"),
                  ("919876500001", "+919876500001"), ("sip:98", None), ("0000000000000", None)):
    assert leads_calls.caller_number(raw) == want, (raw, leads_calls.caller_number(raw))
print("  ok  mobile, landline and foreign callers get one number each")

# ---- without a call id: two notices within two minutes are one call ----
bare = {"From": "9876500021", "Status": "missed"}
assert [ring(OTHER_KEY, bare, now=T0 + s)[1] for s in (0, 30, 3600)] == ["new", "repeat", "merged"]

# ---- a person who already wrote: their words stay, the call joins, and the client sees the missed call first ----
item = leads.site_item("coaching")
with contextlib.redirect_stdout(io.StringIO()):
    leads.keep_lead(item, name="Asha", phone="+919876500031", email="", interest="", note="What are the fees?", channel="form", form=True, now=T0,
                    source={"page": "/fees", "ref": "", "utm": {}, "click": {}, "vid": "", "lang": ""}, consent={"version": "v", "adult": True, "marketing": False, "at": T0})
ring(query=exotel("09876500031", "no-answer", "w1"), now=T0 + 100)
asha = lead_of("+919876500031")
assert (asha["name"], asha["note"], asha["channel"], asha["channels"], len(asha["history"])) == ("Asha", "What are the fees?", "form", ["form", "call"], 2)
assert lead_clients._todo(asha, T0) == (-1, "missed") and leads._lead_view(asha)["missed_call"] is True
order = sorted((r for r in leads._all("coaching") if lead_clients._todo(r, T0)), key=lambda r: lead_clients._todo(r, T0)[0])
assert order[0]["pk"] == asha["pk"], "missed calls before hot leads"
lid = leads.lead_id(asha["pk"])
with contextlib.redirect_stdout(io.StringIO()):
    leads.update_lead(lid, {"needs_reply": False}, T0 + 200)
    assert not lead_of("+919876500031")["missed_call"], "Mark as replied settles it"
    ring(query=exotel("09876500031", "no-answer", "w2"), now=T0 + 300)
    assert lead_of("+919876500031")["missed_call"]
    view = leads.update_lead(lid, {"status": "contacted"}, T0 + 400)
assert view["missed_call"] is False and lead_clients._todo(lead_of("+919876500031"), T0) is None, "so does a new status"
print("  ok  what the person wrote stays; missed calls come first until answered, marked as replied or given a new status")

# ---- the daily limit ----
leads_calls.PER_SITE_DAY = 2
day = T0 + 5 * leads.DAY
assert [ring(query=exotel(f"098765000{n}", "busy", f"r{n}"), now=day)[1] for n in (41, 42, 43)] == ["new", "new", "rate_site"]
print("  ok  at most leads.callsPerSiteDay calls a day are kept")
