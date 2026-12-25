"""Leads from a site's own form and the import of old enquiries (lambda/lead_intake.py; docs/LEADS.md): the storage API route, what the leads function
checks again, the merge into one person, a dry run that keeps nothing, a second run that changes nothing, and the outside sites the owner names."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", LEADS_TABLE="leads", LEADS_URL="https://leads.example.com")
os.environ.pop("LEADS_FUNCTION", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import lead_intake as intake  # noqa: E402
import leads  # noqa: E402
import leads_api  # noqa: E402
import leads_chat  # noqa: E402
import portal  # noqa: E402
import storage_api  # noqa: E402

T0 = 1_800_000_000
DAY = leads.DAY
say = lambda m: print(f"  ok  {m}")  # noqa: E731
portal._store, leads._store = portal.MemoryStore(), portal.MemoryStore()
NUMBER, OTHER = "98" + "7654" + "3210", "91" + "2345" + "6789"
MAIL = "riya" + "@" + "mail.test"


def project(slug, **lead):
    tid = (slug.encode().hex() + "0" * 64)[:64]
    portal.db().put({"pk": f"slug#{slug}", "token": tid})
    portal.db().put({"pk": f"tok#{tid}", "slug": slug, "student_name": slug.title(), "expires_at": T0 + 90 * DAY, "created_at": T0, "leads": lead})
    return portal.db().get(f"tok#{tid}")


asha, bela = project("asha", enabled=True), project("bela", enabled=False)
logs = io.StringIO()


class Lambda:
    """The storage function's invoke, answered by the real leads function."""
    def __init__(self):
        self.calls = []

    def invoke(self, FunctionName, InvocationType, Payload):
        self.calls.append((FunctionName, InvocationType, json.loads(Payload)))
        with contextlib.redirect_stdout(logs):
            answer = leads_api.handler(json.loads(Payload), now=T0)
        return {"Payload": io.BytesIO(json.dumps(answer).encode())}


fake = Lambda()
leads_chat._client["c"] = fake
form = {"name": "Riya", "phone": NUMBER, "interest": "Maths", "note": "Please call me, see https://x.example", "page": "/fees", "utm_campaign": "diwali"}

# ---- the site's own form ----
assert storage_api.save_lead(asha, form) == {"saved": False, "outcome": "not_installed"} and not fake.calls
os.environ["LEADS_FUNCTION"] = "leads-fn"
assert storage_api.save_lead(asha, {**form, "site": "bela", "kind": "leads_import", "consent": True}) == {"saved": True, "outcome": "new"}
name, how, sent = fake.calls[0]
assert (name, how) == ("leads-fn", "RequestResponse") and sent["site"] == "asha" and sent["kind"] == "site_lead" and "consent" not in sent, "the site comes from the key"
lead = leads._lead_view(leads._all("asha")[0])
assert (lead["channel"], lead["phone"], lead["page"], lead["utm"]["utm_campaign"], lead["consent_version"]) == ("site_form", "+91" + NUMBER, "/fees", "diwali", "site_form")
assert "https" not in lead["note"] and lead["note"].startswith("Please call") and lead["level"] == "hot"
assert storage_api.save_lead(asha, {"phone": "+91 " + NUMBER, "email": MAIL}) == {"saved": True, "outcome": "merged"}
lead = leads._lead_view(leads._all("asha")[0])
assert len(leads._all("asha")) == 1 and lead["visits"] == 2 and lead["email"] == MAIL and lead["name"] == "Riya"
assert storage_api.save_lead(bela, form)["outcome"] == "off" and not leads._all("bela"), "a site whose lead card is off keeps nothing"
assert storage_api.save_lead(asha, {"phone": "12"}) == {"saved": False, "outcome": "contact"}
assert [storage_api.save_lead(asha, form)["outcome"] for _ in range(3)] == ["merged", "merged", "rate_contact"], "the same limits as the card"
for bad in ({}, {"name": "Riya"}, {"phone": 5}, {"phone": NUMBER, "note": ["x"]}):
    try:
        storage_api.save_lead(asha, bad)
        raise AssertionError(bad)
    except storage_api.ApiError as error:
        assert error.status == 400
event = {"rawPath": "/v1/lead", "requestContext": {"http": {"method": "POST", "sourceIp": "1.1.1.1"}}, "headers": {}, "kind": "site_lead", "site": "asha", "body": json.dumps(form)}
assert not intake.is_intake_event(event), "nothing sent over HTTP is taken for a direct call"
assert NUMBER not in logs.getvalue() and "Riya" not in logs.getvalue() and MAIL not in logs.getvalue(), "nothing about the person is logged"
say("a site's own form: the site from the key, checked again, one person one lead, the card's limits, off when the card is off, nothing logged")

# ---- the import ----
leads._store = portal.MemoryStore()
quiet = []
leads.alert_new_lead = lambda *a: quiet.append("alert")
import lead_sync  # noqa: E402
lead_sync.send = lambda *a, **k: quiet.append("sync")
iso = lambda days: __import__("datetime").datetime.fromtimestamp(T0 - days * DAY, __import__("datetime").timezone.utc).isoformat()  # noqa: E731
rows = [
    {"date": iso(100), "name": "Riya", "phone": NUMBER, "note": "First", "status": "contacted"},
    {"date": str(T0 - 40 * DAY), "phone": "+91" + NUMBER, "email": MAIL, "interest": "Maths", "note": "Second"},
    {"date": iso(181), "phone": OTHER}, {"date": "yesterday", "phone": OTHER}, {"date": iso(-3), "phone": OTHER}, {"date": iso(5), "name": "No contact"},
    {"date": iso(5)[:10], "email": "sam" + "@" + "mail.test", "status": "odd"},
]


def run(write, some=None, site="asha"):
    with contextlib.redirect_stdout(logs):
        return leads_api.handler({"kind": "leads_import", "site": site, "rows": rows if some is None else some, "write": write}, now=T0)


dry = run("yes")
assert [r[0] for r in dry["rows"]] == ["new", "new", "old", "date", "date", "contact", "new"] and dry["rows"][0][1] == dry["rows"][1][1]
assert not leads._store.items, "a dry run keeps nothing, and only write: true writes"
assert [r[0] for r in run(True)["rows"]] == ["new", "merged", "old", "date", "date", "contact", "new"]
kept = {i["name"]: i for i in leads._all("asha")}
riya = kept["Riya"]
assert riya["created_at"] == T0 - 100 * DAY and riya["last_at"] == T0 - 40 * DAY and riya["ttl"] == T0 - 40 * DAY + leads.RETENTION_DAYS * DAY, "dates are kept"
assert (riya["status"], riya["visits"], riya["note"], riya["email"], riya["interest"]) == ("contacted", 2, "First", MAIL, "Maths")
assert kept[""]["status"] == "new" and kept[""]["channel"] == "site_form" and not quiet, "no alert, no sync"
before = json.dumps(leads._store.items, sort_keys=True)
assert [r[0] for r in run(True)["rows"]] == ["repeat", "repeat", "old", "date", "date", "contact", "repeat"]
assert json.dumps(leads._store.items, sort_keys=True) == before, "a second run changes nothing"
leads.update_lead(leads.lead_id(riya["pk"]), {"status": "won"}, T0)
run(True, [{"date": iso(120), "phone": NUMBER, "name": "Other", "note": "Older", "status": "new"}])
riya = [i for i in leads._all("asha") if i["pk"] == riya["pk"]][0]
assert (riya["status"], riya["name"], riya["note"], riya["last_at"], riya["visits"]) == ("won", "Riya", "First", T0 - 40 * DAY, 3), "the team's work stays"
assert run(True, site="nobody")["ok"] is False and run(True, some=[{}] * 101)["ok"] is False and run(True, some=["x"])["ok"] is False
assert NUMBER not in logs.getvalue() and "Riya" not in logs.getvalue() and MAIL not in logs.getvalue()
assert intake.when(str((T0 - 5) * 1000)) == T0 - 5 and intake.when(True) is None and intake.when("2026-13-40") is None
say("the import: dry run by default, dates kept, one person one lead, the team's work stays, a second run changes nothing, nobody is told")

# ---- outside sites ----
OUT = "https://www.old-site.example"
for bad in ("http://a.example", "https://a.example/page", "https://a.example:8443", "https://*.example.org", "https://localhost", "a.example", ["https://a.example"] * 0 + [5],
            [f"https://s{i}.example" for i in range(6)], {"a": 1}):
    try:
        leads.validate_settings({"origins": bad})
        raise AssertionError(bad)
    except portal.PortalError as error:
        assert error.status == 400
with contextlib.redirect_stdout(logs):
    asha, _ = leads.set_settings(asha, {"origins": f"{OUT.upper()}/, {OUT}"}, T0)
assert leads.settings(asha)["origins"] == [OUT] and OUT in leads.allowed_origins(asha) and OUT not in leads.allowed_origins(bela)
ask = lambda origin: json.loads(leads_api.handler({"rawPath": "/v1/config", "requestContext": {"http": {"method": "GET"}}, "headers": {"origin": origin},  # noqa: E731
                                                    "queryStringParameters": {"site": "asha"}}, now=T0)["body"])
assert ask(OUT)["enabled"] is True and "origins" not in ask(OUT) and ask("https://old-site.example") == {"enabled": False}, "exactly the address named"
assert leads.view(asha)["script"] == '<script src="https://leads.example.com/v1/lead.js" data-site="asha" defer></script>'
say("outside sites: at most 5 exact https addresses, only those, never shown to visitors, with the script line to copy")
print("test_lead_intake.py: site forms, the import and outside sites pass")
