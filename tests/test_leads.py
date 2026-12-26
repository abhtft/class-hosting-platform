"""Unit tests for lead analytics (lambda/leads.py, lambda/leads_api.py, the publish hook in lambda/app.py; guide docs/LEADS.md)."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
os.environ.pop("LEADS_TABLE", None)
os.environ.pop("LEADS_URL", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import leads  # noqa: E402
import leads_api  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
AT = "@"  # addresses are built from parts: no e-mail address is committed (tests/test_template_ops.py)
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})
applied = []
portal.apply_leads = lambda slug, tenant_id, on: applied.append((slug, on)) or 3


def call(method, path, body=None, session=None, now=T0, query=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    if query:
        event["queryStringParameters"] = query
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"]), result["headers"], out.getvalue()


def public(method, path, body=None, origin="https://asha.example.com", ip="2.2.2.2", now=T0, query=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}}, "headers": {"origin": origin} if origin else {},
             "queryStringParameters": query or {}, "body": body if isinstance(body, str) else json.dumps(body or {})}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = leads_api.handler(event, now=now)
    data = json.loads(result["body"]) if result["headers"].get("content-type") == "application/json" else result["body"]
    return result["statusCode"], data, result["headers"], out.getvalue()


status, body, _, _ = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]
status, made, _, _ = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha"}, admin)
assert status == 201, made
pid, slug, student_token = made["item"]["id"], made["item"]["slug"], made["token"]
assert slug == "asha"
_, signed, _, _ = call("POST", "/api/student/login", {"token": student_token})
student = signed["session"]

# ---- not installed: the view says so, the switch is refused, the public API says off ----
assert made["item"]["leads"]["available"] is False and made["item"]["leads"]["enabled"] is False
status, body, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True}, admin)
assert status == 409 and "plan --enable leads" in body["error"], body
assert applied == []
print("  ok  without the leads table the switch is refused and nothing is touched")

os.environ["LEADS_TABLE"] = "leads"
os.environ["LEADS_URL"] = "https://leads.example.com"
leads._store = portal.MemoryStore()

# ---- off by default: the config is off, a form is refused ----
status, cfg, headers, _ = public("GET", "/v1/config", query={"site": slug})
assert status == 200 and cfg == {"enabled": False}, cfg
form = {"site": slug, "name": "Riya Sharma", "phone": "98765 43210", "adult": True, "ms": 8000}
status, body, _, _ = public("POST", "/v1/lead", form)
assert status == 404, body
assert leads.tag_for(portal.db().get("tok#" + pid)) is None
print("  ok  off for every project until the teacher switches it on")

# ---- the teacher switches it on: settings validated, the live pages change at once ----
status, body, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True, "trigger": "nope"}, admin)
assert status == 400
status, body, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True, "interests": ["Admission", "Demo class", "Admission"],
                                                                     "heading": "Join our next batch", "business": "Asha Coaching", "delay": 30}, admin)
assert status == 200, body
assert body["pages"] == 3 and applied == [("asha", True)]
assert body["token"]["leads"] == {"available": True, "enabled": True, "business": "Asha Coaching", "heading": "Join our next batch",
                                  "intro": leads.DEFAULTS["intro"], "interests": ["Admission", "Demo class"], "trigger": "scroll", "delay": 30, "button": "right", "lift": 0, "unmask": False, "sync": False, "next_step": None,
                                  "numbers": [], "followup": None, "origins": [], "script": '<script src="https://leads.example.com/v1/lead.js" data-site="asha" defer></script>'}
status, _, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"heading": "Changed"}, admin)
assert applied == [("asha", True)], "texts alone do not rewrite the pages"
status, _, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"heading": "see http://x"}, admin)
assert status == 400
status, _, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"delay": 999}, admin)
assert status == 400
assert leads.tag_for(portal.db().get("tok#" + pid)) == b'<script src="https://leads.example.com/v1/lead.js" data-site="asha" defer></script>'
for bad in ({"button": "top"}, {"lift": 201}, {"lift": -1}, {"lift": "40"}, {"lift": True}):
    assert call("POST", f"/api/admin/tokens/{pid}/leads", bad, admin)[0] == 400, bad
status, body, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"button": "left", "lift": 80}, admin)
assert status == 200 and body["token"]["leads"]["button"] == "left" and body["token"]["leads"]["lift"] == 80, body
assert applied == [("asha", True)], "moving the button does not rewrite the pages"
print("  ok  the switch: validated texts, pages rewritten only when it changes; the Enquire button's side and lift are checked")

# ---- the class notice: the institute is named, the marketing box is separate ----
status, body, _, _ = call("POST", "/api/admin/leads/settings", {"marketing": True}, admin)
assert status == 400, "no marketing box without the institute's name"
status, body, _, _ = call("POST", "/api/admin/leads/settings", {"institute": "Margdarshak Academy", "marketing": True, "privacy_url": "https://x.example.com/privacy"}, admin)
assert status == 200 and body["class"]["marketing"] is True
status, cfg, headers, _ = public("GET", "/v1/config", query={"site": slug})
assert status == 200 and cfg["enabled"] and headers["access-control-allow-origin"] == "https://asha.example.com"
assert "Asha Coaching and Margdarshak Academy may contact you" in cfg["consent"] and "180 days" in cfg["consent"]
assert cfg["marketing"] == "Also send me news and offers from Margdarshak Academy." and cfg["adult"].startswith("I am 18 or older")
assert cfg["interests"] == ["Admission", "Demo class"] and cfg["heading"] == "Changed" and len(cfg["version"]) == 12
assert cfg["button"] == "left" and cfg["lift"] == 80, "the card script learns where to put the Enquire button"
status, other, headers, _ = public("GET", "/v1/config", query={"site": slug}, origin="https://evil.example.org")
assert other == {"enabled": False} and "access-control-allow-origin" not in headers
status, other, _, _ = public("GET", "/v1/config", query={"site": "../x"})
assert other == {"enabled": False}
version = cfg["version"]
print("  ok  the notice names the site and the institute; another site cannot read the card")

# ---- a real form ----
form = {"site": slug, "version": version, "name": "Riya  Sharma", "phone": "98765 43210", "email": "", "interest": "Admission", "note": "Evening batch?",
        "adult": True, "marketing": True, "ms": 8000, "page": "/fees", "utm_source": "meta", "utm_campaign": "dec-admissions", "fbclid": "abc", "vid": "a1b2"}
status, body, headers, logs = public("POST", "/v1/lead", form)
assert status == 201 and body == {"ok": True}, body
assert headers["access-control-allow-origin"] == "https://asha.example.com"
assert "Riya" not in logs and "98765" not in logs and "Evening" not in logs, "a form's contents are never logged"
stored = [i for i in leads._store.list_prefix("lead#")]
assert len(stored) == 1
lead = stored[0]
assert lead["name"] == "Riya Sharma" and lead["phone"] == "+919876543210" and lead["interest"] == "Admission" and lead["status"] == "new"
assert lead["utm"] == {"utm_source": "meta", "utm_campaign": "dec-admissions"} and lead["click"] == {"fbclid": "abc"} and lead["page"] == "/fees"
assert lead["consent"] == {"version": version, "adult": True, "marketing": True, "at": T0}
assert lead["ttl"] == T0 + 180 * 86400
assert leads._store.get(f"consent#{version}")["consent"] == cfg["consent"], "the exact text shown is kept"
print("  ok  a form is kept with its source and the consent version; its words are not logged")

# ---- the same person again the same day: folded into the first lead ----
again = {**form, "interest": "Demo class", "note": "", "marketing": False}
status, body, _, _ = public("POST", "/v1/lead", again, ip="3.3.3.3", now=T0 + 600)
assert status == 200 and body == {"ok": True}
stored = leads._store.list_prefix("lead#")
assert len(stored) == 1 and stored[0]["visits"] == 2 and stored[0]["interests"] == ["Admission", "Demo class"]
assert stored[0]["consent"]["marketing"] is True, "a later form without the box does not take back an earlier yes"
print("  ok  a second form from the same person on the same day updates the first lead")

# ---- refusals and silent drops ----
count = lambda: len(leads._store.list_prefix("lead#"))  # noqa: E731
before = count()
assert public("POST", "/v1/lead", {**form, "phone": "", "email": f"a{AT}b.example.com", "website": "http://spam"}, ip="4.4.4.1")[:2] == (200, {"ok": True})
assert public("POST", "/v1/lead", {**form, "phone": "", "email": f"c{AT}b.example.com", "ms": 500}, ip="4.4.4.2")[:2] == (200, {"ok": True})
assert count() == before, "the honeypot and a too-fast form are dropped without telling the bot"
assert public("POST", "/v1/lead", {**form, "version": "old"}, ip="4.4.4.3")[0] == 409
assert public("POST", "/v1/lead", {**form, "adult": False}, ip="4.4.4.4")[0] == 400
assert public("POST", "/v1/lead", {**form, "phone": "12"}, ip="4.4.4.5")[0] == 400
assert public("POST", "/v1/lead", {**form, "phone": "", "email": "not-an-email"}, ip="4.4.4.6")[0] == 400
assert public("POST", "/v1/lead", {**form, "phone": "", "email": ""}, ip="4.4.4.7")[0] == 400
assert public("POST", "/v1/lead", {**form, "interest": "Something else"}, ip="4.4.4.8")[0] == 400
assert public("POST", "/v1/lead", {**form, "name": "<b>x</b>"}, ip="4.4.4.9")[0] == 400
assert public("POST", "/v1/lead", {**form, "note": "visit www.spam.example"}, ip="4.4.4.10")[0] == 400
status, body, headers, _ = public("POST", "/v1/lead", form, origin="https://evil.example.org", ip="4.4.4.11")
assert status == 403 and "access-control-allow-origin" not in headers
assert public("POST", "/v1/lead", form, origin=None, ip="4.4.4.12")[0] == 403
assert public("POST", "/v1/lead", "{not json", ip="4.4.4.13")[0] == 400
assert public("POST", "/v1/lead", "x" * 9000, ip="4.4.4.14")[0] == 413
assert count() == before
# per connection: 5 an hour
for i in range(5):
    assert public("POST", "/v1/lead", {**form, "phone": f"9{i}00000000"}, ip="5.5.5.5", now=T0 + 10)[0] in (200, 201)
assert public("POST", "/v1/lead", {**form, "phone": "9500000000"}, ip="5.5.5.5", now=T0 + 20)[0] == 429
# per contact: 3 a day (two already used above)
assert public("POST", "/v1/lead", form, ip="6.6.6.1", now=T0 + 30)[0] == 200
assert public("POST", "/v1/lead", form, ip="6.6.6.2", now=T0 + 40)[0] == 429
print("  ok  honeypot, timing, version, age line, field checks, origin and rate limits")

# ---- phone numbers ----
assert leads.normalise_phone("98765 43210") == "+919876543210"
assert leads.normalise_phone("098765-43210") == "+919876543210"
assert leads.normalise_phone("+91 98765 43210") == "+919876543210"
assert leads.normalise_phone("+44 20 7946 0000") == "+442079460000"
assert leads.normalise_phone("12345") is None and leads.normalise_phone("5876543210") is None
print("  ok  phone numbers are normalised (+91 for a 10-digit Indian mobile)")

# ---- the teacher's tab ----
status, data, headers, _ = call("GET", "/api/admin/leads", session=admin)
assert status == 200 and headers["cache-control"] == "no-store"
assert data["available"] and data["total"] == count() and data["leads"][0]["created_at"] >= data["leads"][-1]["created_at"]
site = next(r for r in data["sites"] if r["slug"] == slug)
assert site["enabled"] and site["total"] == count() and site["new"] == count()
assert data["sources"]["meta"] == count()
assert site["id"] == pid, "the Sites table opens the project"
status, one, _, _ = call("GET", "/api/admin/leads", session=admin, query={"slug": "nosuch"})
assert one["total"] == 0 and next(r for r in one["sites"] if r["slug"] == slug)["total"] == count(), "choosing one site does not zero the others"
riya = next(lead for lead in data["leads"] if lead["phone"] == "+919876543210")
assert riya["name"] == "Riya Sharma" and riya["marketing"] is True
status, body, _, _ = call("POST", f"/api/admin/leads/{riya['id']}", {"status": "contacted", "tags": "Hot, evening", "notes": "Called, wants a demo"}, admin)
assert status == 200 and body["lead"]["status"] == "contacted" and body["lead"]["tags"] == ["hot", "evening"]
assert call("POST", f"/api/admin/leads/{riya['id']}", {"status": "maybe"}, admin)[0] == 400
assert call("POST", "/api/admin/leads/asha~0000000001~deadbeef", {"status": "won"}, admin)[0] == 404
status, data, _, _ = call("GET", "/api/admin/leads", session=admin, query={"status": "contacted"})
assert [lead["id"] for lead in data["leads"]] == [riya["id"]]
status, data, _, _ = call("GET", "/api/admin/leads", session=admin, query={"q": "hot"})
assert [lead["id"] for lead in data["leads"]] == [riya["id"]]
assert call("GET", "/api/admin/leads", session=None)[0] == 401
assert call("GET", "/api/admin/leads", session=student)[0] == 401
print("  ok  the teacher lists, filters, sets status, tags and notes; nobody else can")

# ---- export: a spreadsheet must not run a cell ----
leads._store.put({**leads._store.get(leads.pk_for(riya["id"])), "notes": "=HYPERLINK(1)"})
status, data, _, logs = call("GET", "/api/admin/leads/export", session=admin)
assert status == 200 and data["rows"] == count()
lines = data["csv"].splitlines()
assert lines[0].startswith("created,site,name,phone,email") and any("'=HYPERLINK(1)" in line for line in lines)
assert any(",+919876543210," in line for line in lines), "a phone number is not mistaken for a formula"
assert "leads_export" in logs and "Riya" not in logs
assert data["total"] == count() and data["next"] is None, "everything fits in one page"
# more leads than one page: the next pages carry on without a second heading, and nothing is missed or repeated
page, leads.LIST_MAX = leads.LIST_MAX, 2
rows, offset, pages = [], 0, 0
while offset is not None:
    status, part, _, _ = call("GET", "/api/admin/leads/export", session=admin, query={"offset": str(offset)})
    assert status == 200 and part["total"] == count() and part["rows"] <= 2
    assert part["csv"].startswith("created,site,name") == (offset == 0)
    rows += part["csv"].splitlines()
    offset, pages = part["next"], pages + 1
leads.LIST_MAX = page
assert rows == lines and pages == -(-count() // 2), (pages, len(rows))
assert call("GET", "/api/admin/leads/export", session=admin, query={"offset": "x"})[0] == 400
print("  ok  CSV export, formula cells defused, all leads in pages, the export is logged without contents")

# ---- the student's view: numbers and masked contacts unless the teacher unmasks ----
status, mine, _, _ = call("GET", "/api/student/leads", session=student)
assert status == 200 and mine["enabled"] and mine["total"] == count() and mine["unmasked"] is False
masked = next(lead for lead in mine["leads"] if lead["id"] == riya["id"])
assert masked["name"] == "Ri***" and masked["phone"] == "+9198xxxxxx10" and masked["notes"] == "" and masked["note"] == ""
assert sum(mine["last14"]) == count() and mine["statuses"]["contacted"] == 1
assert mine["overview"]["total"] == count() and sum(mine["channels"].values()) == count() and len(mine["overview"]["created"]) == count()
assert masked["level"] and masked["channel"] == "form"
call("POST", f"/api/admin/tokens/{pid}/leads", {"unmask": True}, admin)
status, mine, _, _ = call("GET", "/api/student/leads", session=student)
assert next(lead for lead in mine["leads"] if lead["id"] == riya["id"])["phone"] == "+919876543210"
assert leads.mask_email(f"riya{AT}mail.example.com") == f"r***{AT}mail.example.com"
print("  ok  the student sees their own numbers, contacts masked unless the teacher allows")

# ---- delete one, forget a person everywhere ----
assert call("DELETE", f"/api/admin/leads/{riya['id']}", session=admin)[1] == {"deleted": 1}
assert call("DELETE", f"/api/admin/leads/{riya['id']}", session=admin)[0] == 404
remaining = count()
status, body, _, _ = call("POST", "/api/admin/leads/forget", {"phone": "9000000000"}, admin)
assert status == 200 and body["deleted"] == 1 and count() == remaining - 1
assert call("POST", "/api/admin/leads/forget", {}, admin)[0] == 400
print("  ok  delete a lead; forget a person by phone or e-mail on every site")

# ---- a visitor deleted their account in the student's app (EU3): only that site, by e-mail, a "deleted on request" row ----
mail = f"leela{AT}mail.example.com"
for n, (where, address) in enumerate([("asha", mail), ("asha", mail.upper()), ("asha", f"other{AT}mail.example.com"), ("bina", mail)]):
    leads._store.put({"pk": f"lead#{where}#{T0 + n:010d}#cafe{n:04d}", "kind": "lead", "slug": where, "email": address.lower(), "phone": "",
                      "name": "Leela", "created_at": T0 + n, "status": "new", "ttl": T0 + 86400})
leads._store.put({"pk": f"dup#asha#{leads.contact_hash(None, mail)}", "kind": "dup", "ttl": T0 + 86400})
before = count()
try:
    leads.forget_visitor("asha", "not an address", T0)
    raise AssertionError("a bad e-mail is refused")
except portal.PortalError as error:
    assert error.status == 400
status_out = io.StringIO()
with contextlib.redirect_stdout(status_out):
    result = leads.forget_visitor("asha", f"  {mail.upper()} ", T0 + 50)
assert result == {"deleted": 2, "available": True} and count() == before - 2, result
assert "leela" not in status_out.getvalue().lower(), "the e-mail is never logged"
assert leads._store.get(f"person#asha#{leads.person_key(None, mail)}") is None, "the same person can send the form again"
assert any(i.get("email") == mail for i in leads._store.list_prefix("lead#bina#")), "another site's leads are not touched"
with contextlib.redirect_stdout(io.StringIO()):
    assert leads.forget_visitor("asha", mail, T0 + 60) == {"deleted": 0, "available": True}
assert leads.removed_on_request("asha", T0 + 70) == [{"slug": "asha", "at": T0 + 50, "count": 2}], "nothing removed: no new row"
status, data, _, _ = call("GET", "/api/admin/leads", session=admin, now=T0 + 70)
assert data["removed"] == [{"slug": "asha", "at": T0 + 50, "count": 2}] and "leela" not in json.dumps(data["removed"]).lower()
assert leads.removed_on_request("asha", T0 + 51 + leads.GONE_KEEP_DAYS * leads.DAY) == [], "the row expires after 180 days"
for i in leads._store.list_prefix("lead#bina#"):
    leads._store.delete(i["pk"])
print("  ok  a visitor's account delete removes that site's leads with their e-mail, logs no address, and the teacher sees 'deleted on request'")

# ---- off again: the pages lose the line, the card says off ----
status, body, _, _ = call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": False}, admin)
assert applied[-1] == ("asha", False)
assert public("GET", "/v1/config", query={"site": slug})[1] == {"enabled": False}
assert public("POST", "/v1/lead", {**form, "phone": "9811111111"}, ip="7.7.7.7")[0] == 404
assert call("GET", "/api/student/leads", session=student)[1] == {"enabled": False}
print("  ok  switching off stops the card and the form at once")

# ---- the script line in pages ----
tag = leads.script_tag("asha")
page = b"<html><body><h1>Hi</h1></body></html>"
once = leads.inject(page, tag)
assert once == b"<html><body><h1>Hi</h1>" + leads.MARK_START + tag + leads.MARK_END + b"</body></html>"
assert leads.inject(once, tag) == once, "adding twice keeps one line"
assert leads.inject(once, None) == page, "off removes exactly what was added"
assert leads.inject(b"<p>no body", tag).endswith(leads.MARK_END)
opt_out = b'<html><head><meta name="lead-widget" content="off"></head><body></body></html>'
assert leads.inject(opt_out, tag) == opt_out
assert leads.inject(b"<BODY>x</BODY>", tag).startswith(b"<BODY>x<!--")
# the kit's security policy (EU16): the card's address joins script-src while it is on, and leaves when it is off
policy = b"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self'; object-src 'none'\" />"
strict = b"<html><head><meta charset=\"UTF-8\" />" + policy + b"</head><body><h1>Hi</h1></body></html>"
strict_on = leads.inject(strict, tag)
assert b"script-src 'self' https://leads.example.com; object-src" in strict_on and strict_on.count(b"https://leads.example.com") == 2
assert leads.inject(strict_on, tag) == strict_on, "on twice names the address once"
assert leads.inject(strict_on, None) == strict, "off takes the address out of the policy again"
strict_opt_out = strict.replace(b"</head>", b'<meta name="lead-widget" content="off"></head>')
assert leads.inject(strict_opt_out, tag) == strict_opt_out
no_script_src = b"<html><head><meta http-equiv='content-security-policy' content=\"img-src 'self'\"></head><body></body></html>"
assert leads.inject(no_script_src, None) == no_script_src and b"img-src 'self'\"" in leads.inject(no_script_src, tag)
assert leads.script_tag("../evil") == b""
import app  # noqa: E402
assert app.page_bytes("a/index.html", page, tag) == once and app.page_bytes("app.js", b"</body>", tag) == b"</body>"
assert app.page_bytes("old.htm", once, None) == page
print("  ok  the script line: added before </body>, once, removed cleanly, a page can opt out")

# ---- the script itself ----
status, text, headers, _ = public("GET", "/v1/lead.js")
assert status == 200 and headers["content-type"].startswith("text/javascript") and "data-lead" in text and "document.cookie" not in text
assert headers["cache-control"] == "public, max-age=300"  # five minutes, so a new release reaches returning visitors quickly
assert public("GET", "/nothing")[0] == 404


# ---- app.apply_leads rewrites only the site's HTML pages, then clears the cache ----
class FakeS3:
    def __init__(self, files):
        self.files, self.puts = dict(files), []

    def get_object(self, Bucket, Key):
        return {"Body": io.BytesIO(self.files[Key])}

    def put_object(self, Bucket, Key, Body, ContentType, CacheControl):
        self.files[Key] = Body
        self.puts.append((Key, ContentType))


fake = FakeS3({"sites/asha/index.html": page, "sites/asha/about/index.htm": page, "sites/asha/app.js": b"</body>", "sites/asha/off.html": opt_out})
app.s3 = fake
app.list_keys = lambda prefix: sorted(k for k in fake.files if k.startswith(prefix))
cleared = []
app.invalidate = lambda name, tenant_id=None: cleared.append(name) or ""
assert app.apply_leads("asha", None, True) == 2 and cleared == ["asha"]
assert fake.files["sites/asha/index.html"] == once and fake.files["sites/asha/app.js"] == b"</body>" and fake.files["sites/asha/off.html"] == opt_out
assert all(ct.startswith("text/html") for _, ct in fake.puts)
assert app.apply_leads("asha", None, True) == 0 and cleared == ["asha"], "nothing to change, no cache clear"
assert app.apply_leads("asha", None, False) == 2 and fake.files["sites/asha/index.html"] == page
print("  ok  switching rewrites the live pages (HTML only) and clears the cache once")
# ---- every message stays in the history; the chat's lead form keeps the page's campaign and shows chat as the channel; one export ----
when = T0 + 3 * 86400
assert call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True}, admin)[0] == 200
version = public("GET", "/v1/config", query={"site": slug})[1]["version"]
person = {**form, "version": version, "phone": "91111 22222", "name": "Meena", "note": "Morning batch?", "utm_source": "instagram", "utm_campaign": "diwali"}
assert public("POST", "/v1/lead", person, ip="7.7.7.1", now=when)[0] == 201
assert public("POST", "/v1/lead", {**person, "note": "What are the fees?", "via": "chat"}, ip="7.7.7.2", now=when + 60)[0] == 200
meena = next(lead for lead in call("GET", "/api/admin/leads", session=admin, now=T0 + 90)[1]["leads"] if lead["name"] == "Meena")
assert [(m["note"], m["channel"], m["at"]) for m in meena["history"]] == [("Morning batch?", "form", when), ("What are the fees?", "web_chat", when + 60)]
assert meena["note"] == "What are the fees?" and meena["channels"] == ["form", "web_chat"] and meena["visits"] == 2 and meena["utm"]["utm_campaign"] == "diwali"
assert public("POST", "/v1/lead", {**person, "phone": "91111 33333", "name": "Ravi", "via": "chat", "note": ""}, ip="7.7.7.3", now=when + 70)[0] == 201
ravi = next(lead for lead in call("GET", "/api/admin/leads", session=admin, now=T0 + 90)[1]["leads"] if lead["name"] == "Ravi")
assert ravi["channel"] == "web_chat" and ravi["utm"] == {"utm_source": "instagram", "utm_campaign": "diwali"} and ravi["history"] == []
old = {"created_at": T0, "note": "An old message", "channel": "meta_ad"}
assert leads.history_of(old) == [{"at": T0, "note": "An old message", "channel": "meta_ad"}] and leads.history_of({}) == [], "leads kept before the history stay readable"
import csv as _csv  # noqa: E402
sheet = call("GET", "/api/admin/leads/export", session=admin, now=T0 + 90)[1]["csv"]
rows = list(_csv.DictReader(io.StringIO(sheet)))
assert list(rows[0]) == list(leads.CSV_COLUMNS)
row = next(r for r in rows if r["name"] == "Meena")
assert row["message"] == "What are the fees?" and row["utm_campaign"] == "diwali" and row["level"] and row["created"].endswith(" IST")
assert leads.india_time(T0) == __import__("time").strftime("%Y-%m-%d %H:%M IST", __import__("time").gmtime(T0 + 19800)) and leads.india_time(0) == ""
print("  ok  message history, chat lead form (channel and campaign) and the export columns in India time")
print("test_leads.py: lead analytics (switch, notice, form checks, teacher tab, student view, publish hook) behaves as documented")
