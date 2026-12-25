"""Contact taps and Coverage (lambda/lead_taps.py; docs/LEADS.md "Taps on Call, WhatsApp and e-mail"): what is counted and what is not, the rate limits, that
nothing about the person is kept, a lead that says what was tapped, the numbers for the owner, the user and the client, the contact links in published
files, and the Coverage list with its warning."""
import contextlib
import io
import json
import os
import sys
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", LEADS_TABLE="leads", LEADS_URL="https://leads.example.com")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import app  # noqa: E402
import lead_taps as taps  # noqa: E402
import leads  # noqa: E402
import leads_api  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
say = lambda m: print(f"  ok  {m}")  # noqa: E731
portal._store, leads._store = portal.MemoryStore(), portal.MemoryStore()
SITE = "https://asha.example.com"
NUMBER = "98" + "7654" + "3210"


def project(slug, now=T0, tag=None, **lead):
    tid = (slug.encode().hex() + "0" * 64)[:64]
    portal.db().put({"pk": f"slug#{slug}", "token": tid})
    portal.db().put({"pk": f"tok#{tid}", "slug": slug, "student_name": slug.title(), "expires_at": now + 90 * leads.DAY, "created_at": now,
                     **({"store": {"tag": tag}} if tag else {}), **({"leads": lead} if lead else {})})
    return portal.db().get(f"tok#{tid}")


def post(path, body, origin=SITE, ip="2.2.2.2", now=T0):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        r = leads_api.handler({"rawPath": path, "requestContext": {"http": {"method": "POST", "sourceIp": ip}}, "headers": {"origin": origin},
                               "body": body if isinstance(body, str) else json.dumps(body)}, now=now)
    return r["statusCode"], r["body"], out.getvalue()


def counted():
    return taps.summary(["asha"], T0)["kinds"]


asha = project("asha", enabled=True)
tap = {"site": "asha", "kind": "call", "page": "/fees", "utm_campaign": "lead1", "utm_source": "test", "vid": "a1b2", "name": "Riya", "phone": NUMBER}

# ---- what is counted, and what is not ----
status, body, logs = post("/v1/tap", tap)
assert (status, body) == (204, "") and '"counted"' in logs
answers = [post("/v1/tap", bad, origin=origin)[:2] for bad, origin in (
    ({**tap, "kind": "sms"}, SITE), ({**tap, "kind": ["call"]}, SITE), ({**tap, "site": "nobody"}, SITE), (tap, "https://evil.example.org"), ("not json", SITE), ("[1]", SITE), ("x" * 9000, SITE))]
assert set(answers) == {(204, "")}, "a refused tap is answered like a counted one"
assert counted() == {"call": 1, "whatsapp": 0, "email": 0}
kept = json.dumps(leads._store.items)
assert "Riya" not in kept and NUMBER not in kept and "2.2.2.2" not in kept and "Riya" not in logs, "nothing about the person is kept or logged"
assert not leads._all(), "a tap is never a lead"
post("/v1/tap", {**tap, "kind": "whatsapp"})
post("/v1/tap", {**tap, "kind": "email", "page": "/", "utm_campaign": ""})
found = taps.summary(["asha"], T0)
assert found["total"] == 3 and found["pages"] == [{"name": "/fees", "count": 2}, {"name": "/", "count": 1}] and found["campaigns"] == [{"name": "lead1", "count": 2}]
assert taps.summary(["asha"], T0 + 31 * leads.DAY)["total"] == 0 and taps.summary([], T0)["total"] == 0
assert all(i["ttl"] <= T0 + 30 * leads.DAY for k, i in leads._store.items.items() if k.startswith("tap"))
say("a tap is a number per site, kind, page and campaign, kept 30 days; a refused one gets the same answer")

for n in range(taps.PER_IP_HOUR + 5):
    post("/v1/tap", tap, ip="3.3.3.3")
assert counted()["call"] == 1 + taps.PER_IP_HOUR
off = project("off", enabled=False)
post("/v1/tap", {**tap, "site": "off"}, origin="https://off.example.com")
assert taps.summary(["off"], T0)["total"] == 0
real, leads._store.put = leads._store.put, None
assert post("/v1/tap", tap, ip="4.4.4.4")[0] == 204, "a broken table never shows to the visitor"
leads._store.put = real
say("a flood from one connection stops at the limit; with the card off nothing is counted")

# ---- the lead says what the visitor tapped ----
cfg = leads.public_config(asha, T0)
assert cfg["followup"] is True and cfg["numbers"] == []
form = {"site": "asha", "version": cfg["version"], "name": "Riya", "phone": NUMBER, "adult": True, "ms": 9000, "vid": "a1b2", "page": "/fees"}
assert post("/v1/lead", form, now=T0 + 60)[0] == 201
lead = leads._lead_view(leads._all("asha")[0])
assert lead["tapped"] == ["call", "whatsapp", "email"]
assert post("/v1/lead", {**form, "phone": NUMBER[:-1] + "1", "vid": "ffff"}, now=T0 + 60)[0] == 201
assert [x.get("tapped") for x in leads._all("asha") if x["vid"] == "ffff"] == [None], "a visitor who tapped nothing"
post("/v1/tap", {**tap, "vid": "ffff", "kind": "email"}, ip="5.5.5.5", now=T0 + 90)
post("/v1/lead", {**form, "phone": NUMBER[:-1] + "1", "vid": "ffff"}, now=T0 + 120)
assert [x.get("tapped") for x in leads._all("asha") if x["vid"] == "ffff"] == [["email"]]
say("a form joins the taps of the same random visitor id, also when the person is already a lead")

# ---- the settings ----
clean = leads.validate_settings({"numbers": f"{NUMBER}, 0{NUMBER}, ", "followup": False})
assert clean == {"numbers": ["+91" + NUMBER], "followup": False}
for bad in ({"numbers": ["12"]}, {"numbers": 5}, {"numbers": [NUMBER[:-1] + str(i) for i in range(6)]}, {"followup": "yes"}):
    try:
        leads.validate_settings(bad)
        raise AssertionError(bad)
    except portal.PortalError as e:
        assert e.status == 400
assert leads.follow_up({**leads.DEFAULTS, "trigger": "button"}) is False and leads.follow_up({**leads.DEFAULTS, "trigger": "button", "followup": True}) is True
say("the site's own numbers and the follow-up choice are checked; a button-only card asks nobody unless told to")

# ---- contact links in the published files ----
html = f'<a href="tel:+91{NUMBER}">Call</a> <a href="https://wa.me/91{NUMBER}">Chat</a> <input type="tel"> <a href="mailto:hello@localhost">Mail</a>'.encode()
script = b'x({href:`tel:${a}`}),y("mailto:"+b),z({tel:"12"}),"https://api.whatsapp.com/send?phone="+c'
assert taps.count_links([html, script]) == {"call": 2, "whatsapp": 2, "email": 2}
assert taps.count_links([b"tel: 99 mailto: us <input inputmode=tel>"]) == {"call": 0, "whatsapp": 0, "email": 0}
# a built kit page with no contact e-mail: the template's `mailto:${...}` is in the script, and no visitor can ever see such a link
kit = [b'<!doctype html><div id="root"></div><script type="module" src="/assets/index.js"></script>',
       b'const s={name:"My app",contactEmail:""},h="";function f(){return s.contactEmail?a.jsx("a",{href:`mailto:${s.contactEmail}`}):h?a.jsx("a",{href:`mailto:${h}`}):null}'
       b'/* react' + b'@' + b'18.3.1 */const p="you' + b'@' + b'example.com";const d=`mailto:${s.contactEmail}?subject=${encodeURIComponent("x")}`']
assert taps.count_links(kit) == {"call": 0, "whatsapp": 0, "email": 0}
with_address = [kit[0], kit[1].replace(b'contactEmail:""', b'contactEmail:"owner' + b'@' + b'school.in"')]
assert taps.count_links(with_address)["email"] == 3, "the same page with a real address: its links count"


class S3:
    def __init__(self):
        self.files = {}

    def head_object(self, Bucket, Key):
        return {"ContentLength": len(self.files[Key])}

    def get_object(self, Bucket, Key):
        return {"Body": io.BytesIO(self.files[Key])}

    def put_object(self, Bucket, Key, Body, **more):
        self.files[Key] = Body

    def delete_object(self, Bucket, Key):
        self.files.pop(Key, None)

    def delete_objects(self, Bucket, Delete):
        return {}


s3 = app.s3 = S3()
app.list_keys = lambda prefix: sorted(k for k in s3.files if k.startswith(prefix))
app.invalidate = lambda name, tenant_id=None: ""
packed = io.BytesIO()
with zipfile.ZipFile(packed, "w") as z:
    z.writestr("index.html", b"<html><body>" + html + b"</body></html>")
    z.writestr("assets/app.js", script)
    z.writestr("photo.txt", html)
plan = project("clinic", tag="client")
s3.files["uploads/clinic.zip"] = packed.getvalue()
with contextlib.redirect_stdout(io.StringIO()):
    assert app.live_publish(plan)["statusCode"] == 200
row = portal.db().get(plan["pk"])
assert row["contact_links"] == {"call": 2, "whatsapp": 2, "email": 2, "at": row["contact_links"]["at"]}
assert app.contact_links("clinic") == {"call": 2, "whatsapp": 2, "email": 2} and app.contact_links("empty") is None
say("contact links are counted at publish in pages and built scripts, and nowhere else")

with contextlib.redirect_stdout(io.StringIO()):
    item, pages = leads.set_settings(row, {"enabled": True}, T0, apply_site=lambda *a: 1, links_of=lambda slug: {"call": 5})
    assert item["contact_links"] == {"call": 5, "whatsapp": 0, "email": 0, "at": T0} and pages == 1

    def broken(slug):
        raise RuntimeError("s3")
    item, _ = leads.set_settings(item, {"enabled": False}, T0, apply_site=lambda *a: 1, links_of=broken)
    assert item["leads"]["enabled"] is False and item["contact_links"]["call"] == 5
say("and again when the switch changes; a failed count never stops the switch")

# ---- Coverage ----
project("sandbox")  # a test project without links or a card is not listed
project("inside", tag="internal")
taps.chat_seen("asha", T0 + 500)
view = taps.coverage(T0 + 600)
rows = {r["slug"]: r for r in view["sites"]}
assert set(rows) == {"asha", "clinic", "inside"} and view["warnings"] == 2 and view["sites"][0]["slug"] == "clinic"
assert rows["clinic"]["warn"] and not rows["clinic"]["enabled"] and rows["clinic"]["links"]["call"] == 5
assert rows["inside"]["links"] is None and rows["inside"]["warn"], "not counted yet and the card off: warned, never shown as covered"
assert rows["asha"]["enabled"] and rows["asha"]["leads"] == 2 and rows["asha"]["last_lead"] == T0 + 60 and rows["asha"]["chat_at"] == T0 + 500
assert rows["asha"]["taps"]["call"] == 1 + taps.PER_IP_HOUR
assert NUMBER not in json.dumps(view) and "Riya" not in json.dumps(view)
status, data = leads.admin_route("GET", "/api/admin/leads/coverage", {}, {}, T0 + 600)
assert status == 200 and data == view
assert leads.teacher_list({}, T0)["taps"]["total"] >= 3 and leads.student_view(portal.db().get(asha["pk"]), T0)["taps"]["kinds"]["whatsapp"] == 1
say("Coverage lists every site that matters, warns about contact links nobody captures or nobody counted, and holds no contact details")
print("test_lead_taps.py: contact taps and Coverage behave as documented")
