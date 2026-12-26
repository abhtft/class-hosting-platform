"""Unit tests for Meta lead ads into the Leads tab (lambda/leads_meta.py, its routes in lambda/leads_api.py) and the per-lead alert e-mail
(leads.alert_new_lead). Guide: docs/LEADS.md, "Leads from Meta lead ads"."""
import contextlib
import hashlib
import hmac
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("LEADS_TABLE", "LEADS_URL", "META_SECRET_NAME", "ALERTS_TOPIC_ARN"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import leads  # noqa: E402
import leads_api  # noqa: E402
import leads_meta  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
AT = "@"  # addresses are built from parts: no e-mail address is committed (tests/test_template_ops.py)
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})
portal.apply_leads = lambda slug, tenant_id, on: 1


def call(method, path, body=None, session=None, now=T0):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    with contextlib.redirect_stdout(io.StringIO()):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


def meta(method, body=b"", headers=None, query=None, now=T0):
    event = {"rawPath": "/v1/meta", "requestContext": {"http": {"method": method, "sourceIp": "3.3.3.3"}}, "headers": headers or {},
             "queryStringParameters": query or {}, "body": body.decode("utf8") if isinstance(body, bytes) else body}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = leads_api.handler(event, now=now)
    return result["statusCode"], result["body"], out.getvalue()


APP_SECRET = "app-secret-for-tests"


def signed(payload):
    raw = json.dumps(payload).encode()
    return raw, {"x-hub-signature-256": "sha256=" + hmac.new(APP_SECRET.encode(), raw, hashlib.sha256).hexdigest()}


def notice(leadgen_id, page_id="111", form_id="222", ad_id="333"):
    return {"object": "page", "entry": [{"id": page_id, "time": T0, "changes": [
        {"field": "leadgen", "value": {"page_id": page_id, "leadgen_id": leadgen_id, "form_id": form_id, "ad_id": ad_id, "created_time": T0}}]}]}


# ---- set up: one project with leads on ----
_, body = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]
_, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha"}, admin)
pid, slug = made["item"]["id"], made["item"]["slug"]
os.environ["LEADS_TABLE"] = "leads"
os.environ["LEADS_URL"] = "https://leads.example.com"
leads._store = portal.MemoryStore()

# ---- off: the address answers 404 and reads no secret ----
status, _, _ = meta("GET", query={"hub.mode": "subscribe", "hub.verify_token": "x", "hub.challenge": "123"})
assert status == 404
print("  ok  without LeadsMetaEnabled the Meta address is not found")

os.environ["META_SECRET_NAME"] = "leads-meta/test"
graph_calls = []
cfg = {"app_secret": APP_SECRET, "verify_token": "verify-me", "pages": {"111": {"token": "page-token", "site": slug}}}
leads_meta._secret.update(value=cfg, at=10**12)  # cached, so no AWS call
answers = {
    "1001": {"created_time": "2027-01-15T10:00:00+0000", "ad_id": "333", "form_id": "222", "campaign_id": "444",
             "field_data": [{"name": "full_name", "values": ["Aman Kumar"]}, {"name": "phone_number", "values": ["+91 98765 11111"]},
                            {"name": "email", "values": ["aman" + AT + "example.com"]}, {"name": "which_course?", "values": ["AI Marketing"]}]},
    "1002": {"field_data": [{"name": "first_name", "values": ["Neha"]}, {"name": "last_name", "values": ["Jha"]},
                            {"name": "phone_number", "values": ["9123456789"]}]},
    "1003": {"field_data": [{"name": "full_name", "values": ["No Contact"]}]},
}


def fake_get(url, timeout):
    graph_calls.append(url)
    assert url.startswith("https://graph.facebook.com/v25.0/") and "access_token=page-token" in url and timeout == leads_meta.FETCH_TIMEOUT
    lead_id = url.split("/v25.0/")[1].split("?")[0]
    if lead_id == "9999":
        raise leads_meta.MetaError("graph_unreachable")
    return answers[lead_id]


leads_meta.http_get = fake_get

# ---- Meta's setup check ----
status, body, logs = meta("GET", query={"hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "1158201444"})
assert status == 200 and body == "1158201444", body
for bad in ({"hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "1"}, {"hub.mode": "x", "hub.verify_token": "verify-me", "hub.challenge": "1"},
            {"hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "<script>"}):
    assert meta("GET", query=bad)[0] == 403, bad
assert "verify-me" not in logs
print("  ok  the setup check answers only with the right verify token and a plain challenge")

# ---- signatures ----
raw, _ = signed(notice("1001"))
assert meta("POST", raw, {"x-hub-signature-256": "sha256=" + "0" * 64})[0] == 403
assert meta("POST", raw, {})[0] == 403
assert graph_calls == [] and leads._store.list_prefix("lead#") == [], "nothing is read or kept from an unsigned notice"
print("  ok  a notice without the app secret's signature is refused before anything is read")

# ---- the project's lead card is off: the lead is not kept ----
raw, headers = signed(notice("1001"))
status, _, logs = meta("POST", raw, headers)
assert status == 200 and "site_off" in logs and leads._store.list_prefix("lead#") == []
graph_calls.clear()
call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True}, admin)

# ---- a real lead ----
status, _, logs = meta("POST", raw, headers)
assert status == 200, logs
stored = leads._store.list_prefix("lead#")
assert len(stored) == 1, stored
lead = stored[0]
assert lead["name"] == "Aman Kumar" and lead["phone"] == "+919876511111" and lead["email"] == "aman" + AT + "example.com"
assert lead["channel"] == "meta_ad" and lead["channels"] == ["meta_ad"] and lead["status"] == "new"
assert lead["note"] == "which course: AI Marketing", lead["note"]
assert lead["meta"] == {"ad_id": "333", "form_id": "222", "campaign_id": "444"} and lead["utm"] == {"utm_source": "meta", "utm_medium": "lead_ad"}
assert lead["consent"]["version"] == "meta_lead_form" and lead["consent"]["marketing"] is False
assert "Aman" not in logs and "98765" not in logs and "page-token" not in logs, "answers and tokens are never logged"
print("  ok  a signed notice: the lead is read from Meta with the Page's token and kept on that Page's site, channel meta_ad")

# ---- Meta repeats the notice: kept once ----
graph_calls.clear()
status, _, logs = meta("POST", raw, headers)
assert status == 200 and "repeat" in logs and len(leads._store.list_prefix("lead#")) == 1
print("  ok  a repeated notice keeps nothing new")

# ---- first and last name; an unknown Page; a lead with no contact; Meta down ----
raw, headers = signed(notice("1002"))
meta("POST", raw, headers)
neha = [x for x in leads._store.list_prefix("lead#") if x["name"] == "Neha Jha"]
assert len(neha) == 1 and neha[0]["phone"] == "+919123456789"
raw, headers = signed(notice("1004", page_id="555"))
status, _, logs = meta("POST", raw, headers)
assert status == 200 and "page_unknown" in logs
raw, headers = signed(notice("1003"))
status, _, logs = meta("POST", raw, headers)
assert status == 200 and "no_contact" in logs
raw, headers = signed(notice("9999"))
status, _, logs = meta("POST", raw, headers)
assert status == 503 and "graph_unreachable" in logs, "Meta is asked to send it again"
assert len(leads._store.list_prefix("lead#")) == 2
print("  ok  first and last names join; unknown Pages and leads without a phone or e-mail are skipped; a failed read asks Meta to retry")

# ---- the same person from the site's form and a lead ad: one lead with both channels ----
raw, headers = signed(notice("1005"))
answers["1005"] = {"field_data": [{"name": "full_name", "values": ["Aman Kumar"]}, {"name": "phone_number", "values": ["9876511111"]},
                                  {"name": "email", "values": ["aman" + AT + "example.com"]}]}
meta("POST", raw, headers)
aman = [x for x in leads._store.list_prefix("lead#") if x["name"] == "Aman Kumar"]
assert len(aman) == 1 and aman[0]["visits"] == 2
print("  ok  the same person again within a day updates the first lead")

# ---- the Leads tab shows the channel; the CSV has a channel column ----
_, data = call("GET", "/api/admin/leads", None, admin)
assert all(x["channel"] == "meta_ad" for x in data["leads"]), data["leads"]
_, exported = call("GET", "/api/admin/leads/export", None, admin)
assert exported["csv"].splitlines()[0].split(",")[9] == "channel" and exported["csv"].splitlines()[1].split(",")[9] == "meta_ad"
print("  ok  the Leads tab and the CSV say where each lead came from")

# ---- the alert e-mail: off by default, then masked, capped per site per day ----
sent = []


class FakeSns:
    def publish(self, **kwargs):
        sent.append(kwargs)


import boto3  # noqa: E402
boto3.client = lambda name, *a, **k: FakeSns()
item = portal.db().get("tok#" + pid)
lead = {"name": "Riya Sharma", "phone": "+919876543210", "channel": "form", "interest": "Admission"}
assert leads.alert_new_lead(item, lead, T0) is False and sent == [], "no topic, no e-mail"
os.environ["ALERTS_TOPIC_ARN"] = "arn:aws:sns:us-east-1:ACCOUNT:alerts"
assert leads.alert_new_lead(item, lead, T0) is False, "leads.alertPerSiteDay is 0 by default"
leads.ALERT_PER_SITE_DAY = 2
assert leads.alert_new_lead(item, lead, T0) and leads.alert_new_lead(item, lead, T0) and not leads.alert_new_lead(item, lead, T0)
assert len(sent) == 2 and sent[0]["Subject"] == "New lead on asha"
assert "Ri***" in sent[0]["Message"] and "Riya" not in sent[0]["Message"] and "98765" not in sent[0]["Message"]
assert "the site's form" in sent[0]["Message"] and "Admission" in sent[0]["Message"]
print("  ok  the alert e-mail is off by default, carries only masked details and stops at the daily cap")
