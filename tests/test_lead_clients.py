"""Unit tests for lead clients (lambda/lead_clients.py; guide docs/LEADS.md, "The client app"): the owner groups a business's sites and names who may
see them; a client (a role of its own) signs in with Google, sees only their business's leads, owners export, staff do not, no route reaches
another business's lead, no portal session opens the client routes, and only the client app's own address may call them from another site."""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("LEADS_TABLE", "LEADS_URL", "META_SECRET_NAME", "ALERTS_TOPIC_ARN"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import auth  # noqa: E402
import identity  # noqa: E402
import jwtcheck  # noqa: E402
import lead_clients  # noqa: E402
import leads  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
AT = "@"  # addresses are built from parts: no e-mail address is committed (tests/test_template_ops.py)
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})
portal.apply_leads = lambda slug, tenant_id, on: 1
ips = [0]


def call(method, path, body=None, session=None, now=T0, query=None, origin=None):
    ips[0] += 1
    headers = {"authorization": f"Bearer {session}"} if session else {}
    if origin:
        headers["origin"] = origin
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": f"10.3.{ips[0] // 250}.{ips[0] % 250}"}},
             "headers": headers, "body": json.dumps(body or {}), "queryStringParameters": query or {}}
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"] or "{}"), result["headers"], out.getvalue()


def addr(local, domain):
    return local + AT + domain


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})[1]["session"]
identity.set_rules({"mode": "request", "domains": [], "portal_url": "https://abc.cloudfront.net"}, T0)


def person(sub, email):
    """A client session, as /api/client/login gives one (sub is only a label here: a client has no portal account)."""
    return portal.sign_session("client", email, lead_clients.CLIENT_SESSION_SECONDS, T0)


slugs = {}
for student_name in ("Asha", "Bina", "Chai"):
    _, made, _, _ = call("POST", "/api/admin/tokens", {"days": 30, "student_name": student_name}, admin)
    slugs[student_name] = (made["item"]["id"], made["item"]["slug"])

def refused(method, path, body, session, status=403):
    got = call(method, path, body, session)
    assert got[0] == status, (method, path, body, got[0], got[1])
    return got[1]


# ---- not installed: refused ----
status, body, _, _ = call("GET", "/api/admin/leads/clients", session=admin)
assert status == 409, body
os.environ["LEADS_TABLE"] = "leads"
os.environ["LEADS_URL"] = "https://leads.example.com"
leads._store = portal.MemoryStore()
for pid, slug in slugs.values():
    call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True}, admin)

# three leads on each of three sites
for _, slug in slugs.values():
    item = leads.site_item(slug)
    for n in range(3):
        status, _, _ = leads.keep_lead(item, name=f"{slug} person {n}", phone=f"+9198765{slug[:1] == 'a' and 1 or 2}{n}{len(slug)}111"[:13], email="",
                                       interest="", note="", source={"page": "/", "ref": "", "utm": {}, "click": {"fbclid": "x"}, "vid": "", "lang": ""},
                                       consent={"version": "v", "adult": True, "marketing": False, "at": T0}, channel="form", now=T0 + n)
        assert status == 201
asha, bina, chai = (slugs[n][1] for n in ("Asha", "Bina", "Chai"))

# ---- the owner makes clients ----
owner_mail, staff_mail, other_mail = addr("owner", "shop.example.org"), addr("staff", "shop.example.org"), addr("someone", "other.example.org")
for bad in ({"id": "A", "name": "x", "sites": [], "members": []}, {"id": "shop", "name": "", "sites": [], "members": []},
            {"id": "shop", "name": "Shop", "sites": ["nope"], "members": []}, {"id": "shop", "name": "Shop", "sites": [asha], "members": [{"email": "x", "role": "owner"}]},
            {"id": "shop", "name": "Shop", "sites": [asha], "members": [{"email": owner_mail, "role": "boss"}]}, {"id": "shop", "name": "see http://x", "sites": []}):
    assert call("POST", "/api/admin/leads/clients", bad, admin)[0] == 400, bad
status, body, _, _ = call("POST", "/api/admin/leads/clients", {"id": "shop", "name": "Asha Shop", "sites": [asha, bina],
                                                               "members": [{"email": owner_mail.upper(), "role": "owner"}, {"email": staff_mail, "role": "staff"}]}, admin)
assert status == 201 and body["client"]["sites"] == [asha, bina] and body["client"]["members"] == [{"email": owner_mail, "role": "owner"}, {"email": staff_mail, "role": "staff"}], body
call("POST", "/api/admin/leads/clients", {"id": "chai", "name": "Chai Corner", "sites": [chai], "members": [{"email": other_mail, "role": "owner"}]}, admin)
status, body, _, _ = call("GET", "/api/admin/leads/clients", session=admin)
assert ([c["id"] for c in body["clients"]] == ["shop", "chai"] or [c["id"] for c in body["clients"]] == ["chai", "shop"]) and body["app_url"] == "https://clients.example.com"
assert call("GET", "/api/admin/leads/clients", session=None)[0] == 401
print("  ok  the owner makes clients from existing sites and named people; bad input is refused; only the owner's session may")

# ---- a client's view ----
owner, staff, other, stranger = person("sub-own", owner_mail), person("sub-staff", staff_mail), person("sub-oth", other_mail), person("sub-x", addr("x", "nowhere.org"))
status, body, headers, logs = call("GET", "/api/client/leads", session=owner)
assert status == 200, body
assert headers["cache-control"] == "no-store"
assert {k: body["client"][k] for k in ("id", "name", "sites", "role")} == {"id": "shop", "name": "Asha Shop", "sites": [asha, bina], "role": "owner"}
assert [x["slug"] for x in body["client"]["site_info"]] == [asha, bina]
assert {lead["slug"] for lead in body["leads"]} == {asha, bina} and body["total"] == 6
assert all("click" not in lead for lead in body["leads"]) and body["leads"][0]["phone"].startswith("+91"), "full contacts, no ad click ids"
assert body["counts"]["new"] == 6 and body["channels"] == {"form": 6}
assert "person" not in logs and "+91" not in logs and owner_mail not in logs and lead_clients.person_id(owner_mail) in logs, "the log has a hash of the address, never contacts"
status, body, _, _ = call("GET", "/api/client/leads", session=other)
assert {lead["slug"] for lead in body["leads"]} == {chai}
status, body, _, _ = call("GET", "/api/client/leads", session=stranger)
assert status == 403, body
assert call("GET", "/api/client/leads")[0] == 401
print("  ok  each person sees only their business's sites, with full contacts; strangers and anonymous calls are refused")

# ---- filters, and no way to reach another business ----
status, body, _, _ = call("GET", "/api/client/leads", session=owner, query={"site": asha})
assert {lead["slug"] for lead in body["leads"]} == {asha} and body["total"] == 3
assert call("GET", "/api/client/leads", session=owner, query={"site": chai})[0] == 404
assert call("GET", "/api/client/leads", session=owner, query={"client": "chai"})[0] == 404
assert call("GET", "/api/client/leads", session=owner, query={"client": "../x"})[0] == 400
chai_lead = call("GET", "/api/client/leads", session=other)[1]["leads"][0]["id"]
asha_lead = call("GET", "/api/client/leads", session=owner, query={"site": asha})[1]["leads"][0]["id"]
status, body, _, _ = call("POST", f"/api/client/leads/{chai_lead}", {"status": "won"}, owner)
assert status == 404, "another business's lead cannot be changed"
assert leads._store.get(leads.pk_for(chai_lead))["status"] == "new"
print("  ok  a site or business outside the person's own gives 404, and their leads cannot be changed")

# ---- status and notes; nothing else ----
status, body, _, logs = call("POST", f"/api/client/leads/{asha_lead}", {"status": "contacted", "notes": "Called, will visit Monday"}, staff)
assert status == 200 and body["lead"]["status"] == "contacted" and body["lead"]["notes"] == "Called, will visit Monday"
assert "Called" not in logs and lead_clients.person_id(staff_mail) in logs
assert call("POST", f"/api/client/leads/{asha_lead}", {"tags": ["vip"]}, staff)[0] == 400
# tags are the platform team's own: the business never sees one, in the list or in the answer to a change
leads._store.put({**leads._store.get(leads.pk_for(asha_lead)), "tags": ["slow-payer"]})
status, listed, _, _ = call("GET", "/api/client/leads", session=owner, query={"site": asha})
assert status == 200 and "slow-payer" not in json.dumps(listed) and not any("tags" in lead for lead in listed["leads"])
status, body, _, _ = call("POST", f"/api/client/leads/{asha_lead}", {"notes": "Called, will visit Monday"}, staff)
assert call("GET", "/api/client/leads", session=owner, query={"q": "slow-payer"})[1]["total"] == 0, "a search does not find one either"
assert status == 200 and "tags" not in body["lead"] and leads._store.get(leads.pk_for(asha_lead))["tags"] == ["slow-payer"], "kept, not shown"
assert call("POST", f"/api/client/leads/{asha_lead}", {"status": "nope"}, staff)[0] == 400
print("  ok  owners and staff set status and notes; other fields are refused; the platform team's tags are never shown to them")

# ---- export: owners only ----
assert call("GET", "/api/client/leads/export", session=staff)[0] == 403
status, body, _, logs = call("GET", "/api/client/leads/export", session=owner)
assert status == 200 and body["rows"] == 6 and body["csv"].splitlines()[0] == "created,site,name,phone,email,interest,status,level,message,channel,source,utm_source,utm_medium,utm_campaign,page,ref,visits,last_contact,marketing_ok,notes,tags"
assert "lead_client_export" in logs and "+91" not in logs
print("  ok  only the business's owner exports, and the export is logged without contents")

# ---- levels, Needs reply, the Today list, filters and pages ----
body = call("GET", "/api/client/leads", session=owner)[1]
assert body["levels"] == {"interested": 6}, body["levels"]  # a form is Interested unless its message asks for a call or to buy
assert body["todo"] == {"missed": 0, "hot": 0, "reply": 0, "overdue": 0, "new": 5}, body["todo"]  # every new lead is listed; one is already contacted
status, got, _, _ = call("POST", f"/api/client/leads/{asha_lead}", {"level": "interested", "needs_reply": True}, staff)
assert status == 200 and got["lead"]["level"] == "interested" and got["lead"]["needs_reply"] is True
body = call("GET", "/api/client/leads", session=owner, query={"view": "today"})[1]
assert body["total"] == 6 and body["leads"][0]["id"] == asha_lead and body["leads"][0]["todo"] == "reply", "replies before other new leads"
assert call("GET", "/api/client/leads", session=owner, query={"level": "interested"})[1]["total"] == 6
assert call("GET", "/api/client/leads", session=owner, query={"via": "form"})[1]["total"] == 6
assert call("GET", "/api/client/leads", session=owner, query={"via": "whatsapp"})[1]["total"] == 0
assert call("GET", "/api/client/leads", session=owner, query={"interest": "Nothing"})[1]["total"] == 0
assert call("GET", "/api/client/leads", session=owner, query={"level": "warm"})[0] == 400
assert call("GET", "/api/client/leads", session=owner, query={"offset": "x"})[0] == 400
kept, lead_clients.PAGE = lead_clients.PAGE, 4
first = call("GET", "/api/client/leads", session=owner)[1]
second = call("GET", "/api/client/leads", session=owner, query={"offset": "4"})[1]
assert (len(first["leads"]), first["cut"], len(second["leads"]), second["cut"]) == (4, True, 2, False)
assert not {x["id"] for x in first["leads"]} & {x["id"] for x in second["leads"]}
assert call("GET", "/api/client/leads/export", session=owner)[1]["rows"] == 6, "the export is every lead, not one page"
lead_clients.PAGE = kept
# an interested lead still New after two days is on the Today list; calling it takes it off
call("POST", f"/api/client/leads/{asha_lead}", {"status": "new", "needs_reply": False}, staff)
later = T0 + 3 * leads.DAY
assert lead_clients._todo(leads._store.get(leads.pk_for(asha_lead)), later) == (2, "overdue")
call("POST", f"/api/client/leads/{asha_lead}", {"status": "contacted"}, staff)
assert lead_clients._todo(leads._store.get(leads.pk_for(asha_lead)), later) is None
# a form whose message asks for a call or to buy is Hot
for words, level in (("please call me in the evening", "hot"), ("I want to visit on Sunday", "hot"), ("", "interested"), ("Asked about timings", "interested")):
    import lead_intent
    assert ("hot" if lead_intent.read(words)["level"] == "hot" else "interested") == level, words
print("  ok  level and Needs reply, the Today list, filters and pages")

# ---- a lead added by hand ----
add = {"site": asha, "name": "Walk In", "phone": "98111 22233", "how": "walk_in", "note": "Asked about May"}
status, got, _, logs = call("POST", "/api/client/leads", add, staff)
assert status == 201 and got["outcome"] == "new" and "9811" not in logs, got
made = call("GET", "/api/client/leads", session=owner, query={"via": "manual"})[1]["leads"]
assert [(x["name"], x["level"], x["how"], x["channel"]) for x in made] == [("Walk In", "interested", "walk_in", "manual")]
status, got, _, _ = call("POST", "/api/client/leads", {**add, "how": "call", "level": "hot"}, staff)
assert status == 200 and got["outcome"] == "merged" and got["id"] == made[0]["id"]
assert call("GET", "/api/client/leads", session=owner, query={"via": "manual"})[1]["leads"][0]["level"] == "hot"
for bad in ({"phone": ""}, {"phone": "12"}, {"phone": "", "email": "x"}, {"level": "warm"}, {"how": "pigeon"}, {"name": "see http://x"}, {"site": ""}):
    assert call("POST", "/api/client/leads", {**add, **bad}, staff)[0] == 400, bad
assert call("POST", "/api/client/leads", {**add, "site": chai}, staff)[0] == 404, "another business's project"
assert call("POST", "/api/client/leads", add, stranger)[0] == 403
print("  ok  the team adds a call or visit by hand, once per person per project, only to their own projects")

# ---- insights ----
status, got, _, logs = call("GET", "/api/client/insights", session=staff)
assert status == 200 and got["leads"] == 7 and got["periods"] == [7, 30, leads.RETENTION_DAYS], got
assert sum(g["leads"] for g in got["by_source"]) == 7 and sum(g["leads"] for g in got["by_site"]) == 7
assert "+91" not in json.dumps(got) and "Walk In" not in json.dumps(got), "numbers only"
pk = leads.pk_for(made[0]["id"])
leads._store.update(pk, {"unanswered": 2, "status": "spam"})
assert call("GET", "/api/client/insights", session=owner)[1]["leads"] == 6, "spam is left out"
leads._store.update(pk, {"status": "won"})
got = call("GET", "/api/client/insights", session=owner, query={"site": asha, "days": "7"})[1]
assert got["won"] == 1 and got["unanswered"] == {"people": 1, "messages": 2, "interests": [{"key": "Not known", "people": 1}]}, got
assert call("GET", "/api/client/insights", session=owner, query={"days": "9"})[0] == 400
assert call("GET", "/api/client/insights", session=owner, query={"site": chai})[0] == 404
assert call("GET", "/api/client/insights", session=stranger)[0] == 403
print("  ok  insights count by source, interest and project, for the person's own business only")

# ---- the numbers on top and the per-day graph ----
body = call("GET", "/api/client/leads", session=owner)[1]
over = body["overview"]
assert over["total"] == len(over["created"]) == over["week"] == 7 and over["week_before"] == 0 and all(isinstance(t, int) for t in over["created"]), over
assert lead_clients._overview([{"created_at": T0 - 8 * leads.DAY}, {"created_at": T0, "status": "spam"}], T0) == {"total": 1, "week": 0, "week_before": 1, "created": [T0 - 8 * leads.DAY]}
print("  ok  totals, this week, the week before and the days cover every lead, without spam or contacts")

# ---- members change; a disabled account is out at once; a deleted client is gone ----
call("POST", "/api/admin/leads/clients/shop", {"members": [{"email": owner_mail, "role": "owner"}]}, admin)
status, body, _, _ = call("GET", "/api/client/leads", session=staff)
assert status == 403, "removed from the business"
assert "The Google account " + lead_clients.current_client({"headers": {"authorization": "Bearer " + staff}}, T0)["email"] in body["error"], "the refusal names the account"
assert call("GET", "/api/client/leads", session=owner, now=T0 + lead_clients.CLIENT_SESSION_SECONDS + 1)[0] == 401, "a client session lasts 12 hours"
status, body, _, _ = call("DELETE", "/api/admin/leads/clients/shop", session=admin)
assert status == 200 and call("GET", "/api/client/leads", session=owner)[0] == 403
assert [c["id"] for c in call("GET", "/api/admin/leads/clients", session=admin)[1]["clients"]] == ["chai"]
assert len(leads._all()) == 10, "deleting a client deletes no lead"
print("  ok  removing a member, an old session or deleting a client takes access away at once; leads stay")

# ---- the admin's lead routes still work beside the new ones ----
status, body, _, _ = call("GET", "/api/admin/leads", session=admin)
assert status == 200 and len(body["leads"]) == 10
print("  ok  the admin's Leads tab is unchanged")

# ---- a client is a role of its own: portal sessions do not open the client routes, and a client session opens nothing else ----
identity.upsert_user("sub-chai", other_mail, "Chai owner", T0)
portal_user = portal.sign_session("user", "sub-chai", 12 * 3600, T0)
assert call("GET", "/api/client/leads", session=portal_user)[0] == 401, "a portal user's session is not a client session"
assert call("GET", "/api/client/leads", session=admin)[0] == 401, "nor is the owner's"
chai_client = person("x", other_mail)
assert call("GET", "/api/client/leads", session=chai_client)[0] == 200
for path in ("/api/student/me", "/api/admin/leads", "/api/admin/tokens"):
    assert call("GET", path, session=chai_client)[0] in (401, 403), path
print("  ok  a client session opens the client routes only, and no portal session opens them")

# ---- sign-in with Google: only addresses named on a client; no portal user is made ----
assert call("GET", "/api/client/login/config")[1] == {"enabled": False}, "no sign-in set up yet"
INFO = {"host": "https://login.example.com", "client_id": "cid", "redirect_uri": "https://deploy.example.com/student.html", "issuer": "https://issuer"}
auth.portal_signin_info = lambda: INFO
claims = {}
auth.exchange_code = lambda info, code, verifier, post=None: "id-token"
jwtcheck.fetch_jwks = lambda issuer, now, fetch=None: {}
jwtcheck.verify_id_token = lambda token, issuer, client_id, keys, now: dict(claims)
status, cfg, _, _ = call("GET", "/api/client/login/config")
assert status == 200 and cfg["enabled"] and cfg["redirect_uri"].endswith("/student.html") and "secret" not in json.dumps(cfg)
good = {"code": "abcdefgh1234", "verifier": "v" * 50}
claims.update(email=other_mail.upper(), email_verified=True, sub="g-1")
status, body, _, logs = call("POST", "/api/client/login", good)
assert status == 200 and body["clients"] == [{"id": "chai", "name": "Chai Corner", "role": "owner"}] and body["email"] == other_mail, body
assert other_mail not in logs and lead_clients.person_id(other_mail) in logs
assert call("GET", "/api/client/leads", session=body["session"])[0] == 200
assert identity.get_user("g-1") is None, "no portal user is made for a client"
claims.update(email=addr("stranger", "nowhere.org"))
status, body, _, logs = call("POST", "/api/client/login", good)
assert status == 403, "an address on no client is refused"
assert claims["email"] in body["error"] and claims["email"] not in logs, "the refusal names the Google account that was used, and the log does not"
claims.update(email=other_mail, email_verified=False)
assert call("POST", "/api/client/login", good)[0] == 403, "an unconfirmed address is refused"
assert call("POST", "/api/client/login", {"code": "x", "verifier": "short"})[0] == 400
print("  ok  Google sign-in gives a client session only to an address named on a client, and makes no portal user")

# ---- one owner per business, one business per site ----
boss, second = addr("boss", "a.example.org"), addr("second", "a.example.org")
clients_url = "/api/admin/leads/clients"
for members in ([], [{"email": boss, "role": "staff"}], [{"email": boss, "role": "owner"}, {"email": second, "role": "owner"}],
                [{"email": boss, "role": "owner"}, {"email": boss, "role": "staff"}]):
    refused("POST", clients_url, {"id": "asha", "name": "Asha", "sites": [asha], "members": members}, admin, 400)
assert call("POST", clients_url, {"id": "asha", "name": "Asha", "sites": [asha], "members": [{"email": boss, "role": "owner"}]}, admin)[0] == 201
assert "already belongs" in refused("POST", clients_url, {"id": "two", "name": "Two", "sites": [asha], "members": [{"email": second, "role": "owner"}]}, admin, 409)["error"]
refused("POST", clients_url + "/chai", {"sites": [chai, asha]}, admin, 409)
print("  ok  a business has exactly one owner, and a site belongs to one business")

# ---- the business owner manages staff, and only staff, and only their own ----
boss_in = person("b", boss)
helper = addr("helper", "a.example.org")
status, body, _, logs = call("POST", "/api/client/members", {"email": helper.upper(), "role": "owner"}, boss_in)
assert status == 200 and {"email": helper, "role": "staff"} in body["members"], "always added as staff"
assert helper not in logs and "lead_client_staff_added" in logs
helper_in = person("h", helper)
assert call("GET", "/api/client/leads", session=helper_in)[0] == 200
refused("GET", "/api/client/members", None, helper_in)
refused("POST", "/api/client/members", {"email": second}, helper_in)
refused("POST", "/api/client/members/remove", {"email": boss}, helper_in)
refused("POST", "/api/client/members", {"email": boss}, boss_in, 409)
refused("POST", "/api/client/members/remove", {"email": boss}, boss_in, 409)
refused("POST", "/api/client/members", {"email": "nope"}, boss_in, 400)
refused("POST", "/api/client/members/remove", {"email": second}, boss_in, 404)
assert call("POST", "/api/client/members", {"email": second}, boss_in, query={"client": "chai"})[0] == 404, "not another business"
refused("GET", "/api/client/members", None, admin, 401)
assert call("POST", "/api/client/members/remove", {"email": helper}, boss_in)[0] == 200
refused("GET", "/api/client/leads", None, helper_in)
for n in range(lead_clients.MAX_MEMBERS - 1):
    assert call("POST", "/api/client/members", {"email": addr(f"p{n}", "a.example.org")}, boss_in)[0] == 200
refused("POST", "/api/client/members", {"email": helper}, boss_in, 409)
print("  ok  the business owner adds and removes staff of their own business only, up to the limit")

# ---- an admin sees businesses and changes their sites, nothing else ----
lead_clients_admin = lambda method, path, body=None: lead_clients.admin_route(method, path, body, T0)  # role defaults to "admin"
for args in (("POST", clients_url, {"id": "n", "name": "N"}), ("POST", clients_url + "/asha", {"members": []}),
             ("POST", clients_url + "/asha", {"name": "Other"}), ("POST", clients_url + "/asha", {"sites": [asha], "members": []}),
             ("DELETE", clients_url + "/asha")):
    try:
        lead_clients_admin(*args)
        raise AssertionError(args)
    except portal.PortalError as error:
        assert error.status == 403, (args, error.status)
assert lead_clients_admin("GET", clients_url)[0] == 200
assert lead_clients_admin("POST", clients_url + "/asha", {"sites": [asha]})[0] == 200
import staff as staff_module  # noqa: E402
assert staff_module.owner_only("POST", clients_url) and staff_module.owner_only("DELETE", clients_url + "/asha")
assert not staff_module.owner_only("POST", clients_url + "/asha") and not staff_module.owner_only("GET", clients_url)
print("  ok  an admin changes sites only; people, names, new and deleted businesses are the platform owner's")

# ---- a change never silently undoes another; a deleted business stays deleted ----
stale = leads._store.get("leadbiz#asha")
call("POST", clients_url + "/asha", {"members": [{"email": second, "role": "owner"}]}, admin)
try:
    lead_clients._write({**stale, "updated_at": T0}, stale)
    raise AssertionError("an old copy was written")
except portal.PortalError as error:
    assert error.status == 409
refused("GET", "/api/client/leads", None, boss_in)
assert call("DELETE", clients_url + "/asha", session=admin)[0] == 200
refused("POST", clients_url + "/asha", {"sites": [asha]}, admin, 404)
assert call("POST", clients_url, {"id": "two", "name": "Two", "sites": [asha], "members": [{"email": second, "role": "owner"}]}, admin)[0] == 201, "the site is free again"
print("  ok  an outdated write is refused, the old owner is out at once, and a deleted business cannot be revived by a site change")

# ---- cross-site calls: only the client app's own address ----
app = "https://clients.example.com"
assert call("OPTIONS", "/api/client/leads", origin="https://leads.example.com")[0] == 204, "a leads.<domain> published by hand keeps working"
assert {"clients", "leads", "chat"} <= portal.RESERVED, "nobody can make a project at an address the client sign-in trusts"
status, _, headers, _ = call("OPTIONS", "/api/client/leads", origin=app)
assert status == 204 and headers["access-control-allow-origin"] == app and "authorization" in headers["access-control-allow-headers"]
status, _, headers, _ = call("OPTIONS", "/api/client/leads", origin="https://evil.example.com")
assert status == 403 and "access-control-allow-origin" not in headers
status, _, headers, _ = call("GET", "/api/client/leads", session=chai_client, origin=app)
assert status == 200 and headers["access-control-allow-origin"] == app and headers["cache-control"] == "no-store"
status, _, headers, _ = call("GET", "/api/client/leads", session=chai_client, origin="https://evil.example.com")
assert "access-control-allow-origin" not in headers
status, _, headers, _ = call("GET", "/api/client/leads", origin=app)
assert status == 401 and headers["access-control-allow-origin"] == app, "an error reaches the app too, so it can ask to sign in again"
print("  ok  only the client app's own addresses may call the client routes from another site")

# ---- links we send a business, and its website addresses ----
good = [{"title": " Approve  your bot plan ", "url": "https://studio.example.com/plan/abc"}]
assert call("POST", clients_url + "/chai", {"links": good}, admin)[0] == 200
for bad in ([{"title": "", "url": "https://a.example.com"}], [{"title": "x", "url": "http://a.example.com"}],
            [{"title": "x", "url": "javascript:alert(1)"}], [{"title": "x", "url": "https://user" + "@a.example.com"}],
            [{"title": "x", "url": "https://a.example.com/a b"}], good * 11, "https://a.example.com"):
    refused("POST", clients_url + "/chai", {"links": bad}, admin, 400)
try:
    lead_clients_admin("POST", clients_url + "/chai", {"links": []})
    raise AssertionError("an admin changed the links")
except portal.PortalError as error:
    assert error.status == 403
seen = call("GET", "/api/client/leads", session=chai_client)[1]["client"]
assert seen["links"] == [{"title": "Approve your bot plan", "url": "https://studio.example.com/plan/abc"}], seen["links"]
info = seen["site_info"][0]
assert info["url"].startswith("https://") and info["slug"] in info["url"] and "preview_url" not in info, info
assert call("POST", clients_url + "/chai", {"name": "Chai"}, admin)[1]["client"]["links"], "a change to something else keeps the links"
print("  ok  the owner's links reach the business, only as https addresses, with the website's address")

# ---- visitor messages: only this business's sites ----
import site_feedback  # noqa: E402
row = {"pk": f"afb#{chai}#{T0}#x", "id": "ab" * 8, "slug": chai, "type": "idea", "summary": "Evening batch please", "details": "", "created_at": T0, "ttl": T0 + 1000}
portal.db().put(row)
portal.db().put({**row, "pk": f"afb#{asha}#{T0}#y", "id": "cd" * 8, "slug": asha, "summary": "For another business"})
listed = call("GET", "/api/client/messages", session=chai_client)[1]["messages"]
assert [(m["site"], m["summary"]) for m in listed] == [(chai, "Evening batch please")], listed
done = "/api/client/messages/" + "ab" * 8
assert call("POST", done, {"site": chai, "done": True}, chai_client)[0] == 200
assert call("GET", "/api/client/messages", session=chai_client)[1]["messages"][0]["done"] is True
assert call("POST", "/api/client/messages/" + "cd" * 8, {"site": asha, "done": True}, chai_client)[0] == 400, "not another business's site"
assert call("POST", "/api/client/messages/" + "cd" * 8, {"site": chai, "done": True}, chai_client)[0] == 404, "nor another site's message"
refused("GET", "/api/client/messages", None, None, 401)
print("  ok  a business reads and closes only its own visitors' messages")

# ---- add lead: saved once, and a refused write reaches the app as an answer it can read ----
chai_owner = person("sub-chai", other_mail)
number = "+91" + "9000012345"


def chai_leads():
    return [x for x in leads._all(chai) if x.get("phone") == number]


status, body, _, _ = call("POST", "/api/client/leads", {"phone": number, "interest": "Morning"}, chai_owner, origin=app)
assert status == 201 and body["outcome"] == "new" and len(chai_leads()) == 1, body
status, body, _, _ = call("POST", "/api/client/leads", {"phone": number, "interest": "Evening"}, chai_owner, origin=app)
assert status == 200 and body["outcome"] == "merged" and len(chai_leads()) == 1, body
assert chai_leads()[0]["interests"] == ["Morning", "Evening"]


class Refused(Exception):
    """Stands for the AccessDeniedException DynamoDB raises; its message quotes the item."""


def refuse(item, if_absent=False):
    raise Refused(f"not allowed to put {item}")


real_put, leads._store.put = leads._store.put, refuse
body_in = {"phone": "+91" + "9000054321", "name": "Private Person"}
status, body, headers, logs = call("POST", "/api/client/leads", body_in, chai_owner, origin=app)
assert status == 500 and body == {"error": "Something went wrong. Please try again."}, (status, body)
assert headers["access-control-allow-origin"] == app and headers["cache-control"] == "no-store"
assert "client_route_error" in logs and "Refused" in logs and "POST /api/client/leads" in logs, logs
assert "9000054321" not in logs and "Private" not in logs, "no details of the person in the log"
status, body, headers, _ = call("POST", "/api/client/leads", body_in, chai_owner, origin="https://evil.example.com")
assert status == 500 and "access-control-allow-origin" not in headers
leads._store.put = real_put
assert not [x for x in leads._all(chai) if x.get("phone") == body_in["phone"]]
print("  ok  add lead saves a new and a known person once; a refused write is a 500 the client app can read, with no details in the log")
