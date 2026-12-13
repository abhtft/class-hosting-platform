"""Unit tests for the teacher exports (lambda/exports.py; plan docs/future/EXPORTS_PLAN.md, guide docs/EXPORTS.md): fake S3, fake site fetch, no AWS."""
import contextlib
import csv
import io
import json
import os
import re
import sys
import urllib.request

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
os.environ.pop("LEADS_TABLE", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import exports  # noqa: E402
import leads  # noqa: E402
import portal  # noqa: E402

AT = "@"  # addresses are built from parts: no e-mail address is committed (tests/test_template_ops.py)
T0 = 1_800_000_000
DAY = 86400
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})


def call(method, path, body=None, session=None, now=T0, query=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    if query:
        event["queryStringParameters"] = query
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"]), result["headers"], out.getvalue()


def table(text):
    return list(csv.DictReader(io.StringIO(text)))


status, body, _, _ = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]
made = {}
for name in ("Asha", "Bina", "Chitra", "Dev", "Esha", "Fara", "Gita", "Hari", "=Evil"):
    status, got, _, _ = call("POST", "/api/admin/tokens", {"days": 30, "student_name": name}, admin)
    assert status == 201, got
    made[name] = got
slug = lambda name: made[name]["item"]["slug"]  # noqa: E731
pk = lambda name: "tok#" + made[name]["item"]["id"]  # noqa: E731
for name in ("Asha", "Dev", "Esha", "Fara", "Gita", "Hari", "=Evil"):
    portal.db().update(pk(name), {"last_deploy_at": T0 - DAY})
portal.db().update(pk("Dev"), {"expires_at": T0 + 3 * DAY})
status, _, _, _ = call("POST", f"/api/admin/tokens/{made['Chitra']['item']['id']}/revoke", {}, admin)
assert status == 200
portal.db().update(pk("Hari"), {"domain": "hari.example.org", "domain_state": "live"})
portal.db().update(pk("Asha"), {"regen": {"state": "pending", "requested_at": T0}})
student_token = made["Asha"]["token"]

asked, probed = [], []


class FakeS3:
    def head_object(self, Bucket, Key):
        asked.append(Key)
        if Key == f"sites/{slug('Esha')}/index.html":
            err = Exception("missing")
            err.response = {"Error": {"Code": "404"}}
            raise err
        return {}


def fake_fetch(url):
    probed.append(url)
    if url == site_url(slug("Fara")):
        return 404, "text/html", 40
    if url == site_url(slug("Gita")):
        return 200, "text/html; charset=utf-8", 4100
    if url == "https://hari.example.org/":
        raise TimeoutError("timed out")
    return 200, "text/html; charset=utf-8", 120


exports._s3 = lambda: FakeS3()
exports.fetch = fake_fetch

# ---- teacher only ----
for who in (None, "not-a-session"):
    status, _, _, _ = call("GET", "/api/admin/exports/sites-status", session=who)
    assert status in (401, 403), status
_, signed, _, _ = call("POST", "/api/student/login", {"token": student_token})
status, _, _, _ = call("GET", "/api/admin/exports", session=signed["session"])
assert status in (401, 403), "a student session cannot reach the exports"
status, _, _, _ = call("GET", "/api/admin/exports/nope", session=admin)
assert status == 404
print("  ok  teacher session only; unknown export is a 404")

# ---- the list ----
status, listing, headers, _ = call("GET", "/api/admin/exports", session=admin)
assert status == 200 and [e["name"] for e in listing["exports"]] == ["sites-status", "leads-short", "leads-sites"], listing
assert all(e["last"] is None for e in listing["exports"]) and headers["cache-control"] == "no-store"
assert next(e for e in listing["exports"] if e["name"] == "leads-short")["personal"] is True
print("  ok  the list names each export, its columns and whether it holds personal data")

# ---- sites status: every state of the plan ----
status, page, _, log = call("GET", "/api/admin/exports/sites-status", session=admin)
assert status == 200 and page["total"] == 9 and page["next"] is None and page["rows"] == 9, page
rows = {r["project"]: r for r in table(page["csv"])}
assert list(table(page["csv"])[0]) == list(exports.SITES_COLUMNS)
assert rows[slug("Asha")]["status"] == "Working" and rows[slug("Asha")]["http_code"] == "200" and rows[slug("Asha")]["published"] == "yes"
assert rows[slug("Asha")]["renewal_request"] == "pending" and rows[slug("Asha")]["token_status"] == "active"
assert rows[slug("Bina")]["status"] == "Not published" and rows[slug("Bina")]["reason"] == "No deploy yet" and rows[slug("Bina")]["http_code"] == ""
assert rows[slug("Chitra")]["status"] == "Offline (expected)" and rows[slug("Chitra")]["reason"] == "Token revoked"
assert rows[slug("Dev")]["status"] == "Working, attention" and rows[slug("Dev")]["reason"] == "Expires in 3 days" and rows[slug("Dev")]["days_left"] == "3"
assert rows[slug("Esha")]["status"] == "Not working" and rows[slug("Esha")]["reason"] == "No index.html in storage"
assert site_url(slug("Esha")) not in probed, "a site without index.html is not requested"
assert rows[slug("Fara")]["status"] == "Not working" and rows[slug("Fara")]["reason"] == "Site returns 404" and rows[slug("Fara")]["http_code"] == "404"
assert rows[slug("Gita")]["status"] == "Working, attention" and rows[slug("Gita")]["reason"] == "Slow (4100 ms)" and rows[slug("Gita")]["response_ms"] == "4100"
assert rows[slug("Hari")]["status"] == "Working, attention" and "Custom domain: Timed out (over 5 seconds)" in rows[slug("Hari")]["reason"], rows[slug("Hari")]
assert rows[slug("Hari")]["custom_domain"] == "hari.example.org" and rows[slug("Hari")]["domain_state"] == "live"
assert rows[slug("Asha")]["checked_at"].endswith("UTC") and rows[slug("Bina")]["checked_at"] == ""
print("  ok  sites status: Working, attention, Not working (three reasons), Not published, Offline (expected)")

# ---- only the platform's own addresses are requested ----
allowed = {site_url(slug(n)) for n in ("Asha", "Dev", "Fara", "Gita", "Hari", "=Evil")} | {"https://hari.example.org/"}
assert set(probed) == allowed, set(probed) ^ allowed
portal.db().update(pk("Asha"), {"domain": "evil.example.net", "domain_state": "waiting_dns"})
del probed[:]
call("GET", "/api/admin/exports/sites-status", session=admin, query={"limit": "20"})
assert "https://evil.example.net/" not in probed, "a custom domain is requested only when it is live"
portal.db().update(pk("Asha"), {"domain": "", "domain_state": ""})
print("  ok  only addresses the platform made (and a live custom domain) are requested")

# ---- an expired token in its grace days ----
portal.db().update(pk("Dev"), {"expires_at": T0 - 2 * DAY})
_, page, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin)
dev = {r["project"]: r for r in table(page["csv"])}[slug("Dev")]
assert dev["token_status"] == "expired" and dev["status"] == "Working, attention" and dev["reason"].startswith("Token expired, site goes offline on "), dev
portal.db().update(pk("Dev"), {"expires_at": T0 - 100 * DAY})
_, page, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin)
dev = {r["project"]: r for r in table(page["csv"])}[slug("Dev")]
assert dev["status"] == "Offline (expected)" and dev["reason"].startswith("Expired and offline since "), dev
portal.db().update(pk("Esha"), {"archived": True, "archived_at": T0 - DAY})
_, page, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin)
esha = {r["project"]: r for r in table(page["csv"])}[slug("Esha")]
assert esha["status"] == "Offline (expected)" and esha["reason"].startswith("Taken offline on "), esha
portal.db().update(pk("Esha"), {"archived": False})
portal.db().update(pk("Dev"), {"expires_at": T0 + 3 * DAY})
print("  ok  expired in grace is attention, past grace and taken offline are expected-offline")

# ---- paging: the browser joins the pages, the header only on the first ----
status, p1, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, query={"offset": "0", "limit": "4"})
assert p1["rows"] == 4 and p1["next"] == 4 and p1["total"] == 9 and p1["csv"].startswith("project,")
status, p2, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, query={"offset": "4", "limit": "4"})
assert p2["next"] == 8 and not p2["csv"].startswith("project,")
status, p3, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, query={"offset": "8", "limit": "4"})
assert p3["rows"] == 1 and p3["next"] is None
joined = table(p1["csv"] + p2["csv"] + p3["csv"])
assert [r["project"] for r in joined] == sorted(r["project"] for r in joined) and len(joined) == 9
status, big, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, query={"limit": "9999"})
assert big["rows"] == 9, "the page size is capped by exports.checkBatch"
exports.CHECK_BATCH = 4
status, capped, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, query={"limit": "9999"})
assert capped["rows"] == 4 and capped["next"] == 4
exports.CHECK_BATCH = 20
print("  ok  paging: header once, offsets, the page size is capped")

# ---- the record-only form does no requests ----
del probed[:], asked[:]
_, page, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, query={"live": "0"})
assert probed == [] and asked == []
assert {r["project"]: r for r in table(page["csv"])}[slug("Asha")]["reason"] == "Not checked"
print("  ok  live=0 reads only the records")

# ---- nothing secret, and every cell guarded ----
_, page, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin)
every = page["csv"]
for secret in (student_token, made["Asha"]["item"]["id"], made["Asha"]["item"]["hint"]):
    assert secret not in every
assert "mds_" not in every and "mdg_" not in every and not re.search(r"[0-9a-f]{64}", every) and "nonce" not in every.lower()
assert "'=Evil" in every and "\n=Evil" not in every and ",=Evil" not in every, "a student name that starts with = is quoted"
assert exports.cell("+919876543210") == "+919876543210" and exports.cell("-1+2") == "'-1+2" and exports.cell(AT + "x") == "'" + AT + "x" and exports.cell(None) == ""
print("  ok  no token, id, hint, hash or nonce in the file; formula cells are guarded")

# ---- the redirect rule ----
handler = exports._SameHost()
same = urllib.request.Request("https://a.example.com/")
assert handler.redirect_request(same, None, 301, "x", {}, "https://b.example.net/") is None
assert handler.redirect_request(same, None, 301, "x", {}, "https://a.example.com/index.html") is not None
print("  ok  a redirect to another host is not followed")

# ---- the audit line, the history, the rate limit ----
status, _, _, log = call("GET", "/api/admin/exports/sites-status", session=admin)
line = json.loads([x for x in log.splitlines() if '"export"' in x][-1])
assert line["portal"] == "export" and line["name"] == "sites-status" and line["total"] == 9 and line["done"] is True and "token" not in json.dumps(line)
_, listing, _, _ = call("GET", "/api/admin/exports", session=admin)
last = next(e for e in listing["exports"] if e["name"] == "sites-status")["last"]
assert last == {"at": T0, "rows": 9}, last
exports.PER_HOUR = 2
status, body, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, now=T0 + 7200)
status, body, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, now=T0 + 7200)
assert status == 200
status, body, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, now=T0 + 7200)
assert status == 429 and "At most 2 exports an hour" in body["error"], body
status, _, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, now=T0 + 7200, query={"offset": "4"})
assert status == 200, "the later pages of a file are not new exports"
status, _, _, _ = call("GET", "/api/admin/exports/sites-status", session=admin, now=T0 + 7200 + 3700)
assert status == 200, "the hour passes"
exports.PER_HOUR = 30
for n in range(110):
    portal.db().put({"pk": f"exp#{T0 + n}#aaaaaa", "at": T0 + n, "name": "leads-short", "rows": 1, "filters": {}, "ttl": T0 * 2})
call("GET", "/api/admin/exports/leads-sites", session=admin, query={"offset": "0"})
print("  ok  audit line without personal data, history, rate limit")

# ---- leads: not installed ----
status, body, _, _ = call("GET", "/api/admin/exports/leads-short", session=admin)
assert status == 409 and "plan --enable leads" in body["error"]

# ---- leads: short and per site ----
os.environ["LEADS_TABLE"] = "leads"
leads._store = portal.MemoryStore()
portal.db().update(pk("Asha"), {"leads": {"enabled": True}})
portal.db().update(pk("Gita"), {"leads": {"enabled": True}})


def lead(who, n, at, name, phone, status="new", marketing=False, **extra):
    leads._store.put({"pk": f"lead#{slug(who)}#{at}#{n:06d}", "kind": "lead", "slug": slug(who), "created_at": at, "name": name, "phone": phone, "email": extra.pop("email", ""),
                      "interest": extra.pop("interest", ""), "status": status, "tags": [], "notes": "private note", "consent": {"marketing": marketing, "version": "v1"}, **extra})


lead("Asha", 1, T0 - DAY, "Riya Sharma", "+919876543210", marketing=True, utm={"utm_source": "instagram", "utm_campaign": "diwali"}, email="riya" + AT + "example.com", interest="Demo class")
lead("Asha", 2, T0 - 3 * DAY, "=SUM(A1)", "+919811111111", status="won", click={"fbclid": "abc"})
lead("Asha", 3, T0 - 20 * DAY, "Old Lead", "+919822222222", status="lost", ref="https://www.google.com/search")
lead("Dev", 4, T0 - 2 * DAY, "Dev Lead", "+919833333333", status="contacted")
status, page, headers, _ = call("GET", "/api/admin/exports/leads-short", session=admin)
assert status == 200 and page["total"] == 4 and headers["cache-control"] == "no-store"
short = table(page["csv"])
assert list(short[0]) == list(exports.LEADS_SHORT_COLUMNS) and len(exports.LEADS_SHORT_COLUMNS) == 9
assert [r["name"] for r in short] == ["Riya Sharma", "Dev Lead", "'=SUM(A1)", "Old Lead"], "newest first"
by_name = {r["name"]: r for r in short}
assert by_name["Riya Sharma"]["source"] == "instagram" and by_name["Riya Sharma"]["marketing_ok"] == "yes" and by_name["Riya Sharma"]["phone"] == "+919876543210"
assert by_name["'=SUM(A1)"]["source"] == "meta" and by_name["Old Lead"]["source"] == "www.google.com" and by_name["Dev Lead"]["source"] == "direct"
assert "private note" not in page["csv"] and "notes" not in short[0], "teacher notes are not in the short file"
_, page, _, _ = call("GET", "/api/admin/exports/leads-short", session=admin, query={"slug": slug("Asha"), "status": "won"})
assert page["total"] == 1
status, _, _, _ = call("GET", "/api/admin/exports/leads-short", session=admin, query={"status": "bogus"})
assert status == 400
status, _, _, _ = call("GET", "/api/admin/exports/leads-short", session=admin, query={"slug": "../x"})
assert status == 400
exports.MAX_ROWS = 2
_, page, _, _ = call("GET", "/api/admin/exports/leads-short", session=admin)
assert page["total"] == 2 and page["rows"] == 2
exports.MAX_ROWS = 20000
print("  ok  short leads: nine columns, source, filters, formula guard, no teacher notes, row cap")

status, page, _, _ = call("GET", "/api/admin/exports/leads-sites", session=admin)
assert status == 200 and page["total"] == 3
per = {r["site"]: r for r in table(page["csv"])}
asha = per[slug("Asha")]
assert (asha["total"], asha["last_7_days"], asha["last_30_days"], asha["new"], asha["won"], asha["lost"]) == ("3", "2", "3", "1", "1", "1"), asha
assert asha["lead_card_on"] == "yes" and asha["student_name"] == "Asha" and asha["marketing_ok_share"] == "33%" and asha["top_source"] in ("instagram", "meta", "www.google.com")
assert per[slug("Gita")]["total"] == "0" and per[slug("Gita")]["lead_card_on"] == "yes" and per[slug("Gita")]["last_lead"] == "", "a site with the card on and no leads still has a row"
assert per[slug("Dev")]["lead_card_on"] == "no" and per[slug("Dev")]["contacted"] == "1"
for banned in ("+91", "riya" + AT, "Riya", "private note", "=SUM"):
    assert banned not in page["csv"], banned
print("  ok  leads per site: counts by status and period, sites with the card on and no leads, no contact details")
print("test_exports.py: ok")
