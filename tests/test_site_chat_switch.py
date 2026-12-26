"""Studio chat on client sites, the portal's side (lambda/site_chat_switch.py, the route in lambda/portal.py, the publish hook in lambda/app.py; guide
docs/SITE_CHAT.md): the teacher's switch is refused when the chat is not installed, when no bot answers the site, and when the site says people under 18
may use it; the drawer sees the linked bot and the audience; the bubble's script line goes in before </body> once, a page can opt out, the page's
security policy names the chat's address only while the line is there, and the lead card's line and address are left alone."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("SITE_CHAT_URL", "LEADS_TABLE", "LEADS_URL", "CHATWOOT_TABLE"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import leads  # noqa: E402
import portal  # noqa: E402
import site_chat_switch as chat  # noqa: E402

T0 = 1_800_000_000
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})
applied = []
portal.apply_site_chat = lambda slug, tenant_id, on: applied.append((slug, on)) or 2
LINKS, SITE_JSON = {}, {}
chat.read_link = lambda slug: LINKS.get(slug)
chat.read_site_json = lambda slug: SITE_JSON.get(slug)


def call(method, path, body=None, session=None, now=T0):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"]), out.getvalue()


_, body, _ = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin = body["session"]
status, made, _ = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha"}, admin)
pid, slug = made["item"]["id"], made["item"]["slug"]
assert made["item"]["site_chat"] == {"available": False, "enabled": False}, made["item"]["site_chat"]
status, body, _ = call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": True}, admin)
assert status == 409 and "plan --enable chatwoot" in body["error"] and applied == [], body
print("  ok  not installed: the view says so and the switch is refused")

os.environ["SITE_CHAT_URL"] = "https://chat.example.com/"
status, body, _ = call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": True}, admin)
assert status == 409 and "Show on websites" in body["error"] and applied == [], "no bot linked yet"
status, body, _ = call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": "yes"}, admin)
assert status == 400
assert call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": True})[0] == 401, "teacher only"
LINKS[slug] = {"tenant_id": "acme", "agent_id": "shop", "display_name": "Shop helper"}
SITE_JSON[slug] = json.dumps({"name": "x", "audience": {"under18": True}}).encode()
status, body, _ = call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": True}, admin)
assert status == 409 and "under 18" in body["error"] and applied == [], body
status, body, _ = call("GET", f"/api/admin/tokens/{pid}/studio-chat", None, admin)
assert status == 200 and body["bot"] == {"name": "Shop helper", "business": "acme"} and body["under18"] is True and body["enabled"] is False, body
SITE_JSON.pop(slug)
status, body, _ = call("GET", f"/api/admin/tokens/{pid}/studio-chat", None, admin)
assert body["under18"] is None and body["audience_note"] == chat.NO_AUDIENCE, "no site.json: allowed, and the teacher is told"
status, body, logs = call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": True}, admin)
assert status == 200 and body["token"]["site_chat"]["enabled"] is True and body["pages"] == 2 and applied == [(slug, True)], body
status, body, _ = call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": True}, admin)
assert applied == [(slug, True)] and body["pages"] == 0, "no change, no rewrite"
SITE_JSON[slug] = json.dumps({"audience": {"under18": True}}).encode()
status, body, _ = call("POST", f"/api/admin/tokens/{pid}/studio-chat", {"enabled": False}, admin)
assert status == 200 and applied[-1] == (slug, False), "off is always allowed"
SITE_JSON[slug] = b"not json"
assert chat.audience(slug)[0] is None
chat.read_link = lambda slug: {"tenant_id": "basera-co", "agent_id": "front-desk", "off": True}
assert chat.link_of(slug)["off"] is True and chat.status({"slug": slug, "site_chat": {"enabled": True}})["bot"]["off"] is True, "the drawer can say the bot is switched off"
chat.read_link = lambda slug: (_ for _ in ()).throw(RuntimeError("down"))
assert chat.link_of(slug) is None, "an unreadable table shows as no bot"
chat.read_link = lambda slug: LINKS.get(slug)
assert chat.link_of("../x") is None
print("  ok  on needs a linked bot and a site not marked under 18 (no site.json: allowed and said); off always works; the drawer sees bot and audience")

# ---- the script line and the policy ----
tag = chat.script_tag("asha")
assert tag == b'<script src="https://chat.example.com/v1/chat.js" data-site="asha" defer></script>'
assert chat.script_tag("../evil") == b"" and chat.tag_for({"slug": "asha"}) is None and chat.tag_for({"slug": "asha", "site_chat": {"enabled": True}}) == tag
page = b"<html><head></head><body><p>hi</p></body></html>"
once = chat.inject(page, tag)
assert once.count(b"chat.js") == 1 and once.index(b"chat.js") < once.index(b"</body>") and chat.inject(once, tag) == once and chat.inject(once, None) == page
strict = b"<html><head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'self'; script-src 'self'; object-src 'none'\"></head><body></body></html>"
on = chat.inject(strict, tag)
assert b"script-src 'self' https://chat.example.com; object-src" in on and chat.inject(on, None) == strict
opt_out = strict.replace(b"</head>", b'<meta name="studio-chat" content="off"></head>')
assert chat.inject(opt_out, tag) == opt_out
os.environ.update(LEADS_TABLE="leads", LEADS_URL="https://leads.example.com")
both = chat.inject(leads.inject(strict, leads.script_tag("asha")), tag)
assert b"script-src 'self' https://leads.example.com https://chat.example.com;" in both and both.count(b"lead.js") == 1 and both.count(b"chat.js") == 1
assert chat.inject(both, None) == leads.inject(strict, leads.script_tag("asha")), "switching the chat off leaves the lead card as it was"
assert leads.inject(both, None) == chat.inject(strict, tag), "and the other way round"
import app  # noqa: E402
assert app.page_bytes("index.html", strict, leads.script_tag("asha"), tag) == both and app.page_bytes("app.js", b"</body>", None, tag) == b"</body>"
print("  ok  the bubble's line goes in once before </body>, a page can opt out, the policy names the chat only while it is there, the lead card is untouched")


class FakeS3:
    def __init__(self, files):
        self.files = dict(files)

    def get_object(self, Bucket, Key):
        return {"Body": io.BytesIO(self.files[Key])}

    def put_object(self, Bucket, Key, Body, ContentType, CacheControl):
        self.files[Key] = Body


fake = FakeS3({"sites/asha/index.html": page, "sites/asha/app.js": b"</body>"})
app.s3 = fake
app.list_keys = lambda prefix: sorted(k for k in fake.files if k.startswith(prefix))
cleared = []
app.invalidate = lambda name, tenant_id=None: cleared.append(name) or ""
app.alias_of = lambda name: None
assert app.apply_site_chat("asha", None, True) == 1 and fake.files["sites/asha/index.html"] == once and cleared == ["asha"]
assert app.apply_site_chat("asha", None, False) == 1 and fake.files["sites/asha/index.html"] == page
print("  ok  switching rewrites the live pages at once")
print("test_site_chat_switch.py: the portal's side of Studio chat behaves as documented")
