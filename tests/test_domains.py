"""Custom domains: teacher switch, student setup state machine, removal, uniqueness, cache invalidation, sweeper."""
import json
import os
import sys
import time

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", TENANT_DISTRIBUTION_ID="EMT",
                  ROUTING_ENDPOINT="route.cloudfront.net")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import app  # noqa: E402
import domains  # noqa: E402
import portal  # noqa: E402
from fakes import FakeS3, FakeTenantCloudFront  # noqa: E402

site_url = app.site_url
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"2" * 32)})
cf = domains._client = FakeTenantCloudFront()
dns_answer = {"value": ""}  # what the student's DNS shows; the real lookup (DNS over HTTPS) is replaced so tests never use the network
domains.lookup_cname = lambda domain: dns_answer["value"]
app.cloudfront = cf
app.s3 = FakeS3()
now = int(time.time())


def call(method, path, body=None, session=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]


def new_student(name, days=30):
    _, made = call("POST", "/api/admin/tokens", {"days": days, "student_name": name}, admin)
    session = call("POST", "/api/student/login", {"token": made["token"]})[1]["session"]
    return made["item"]["id"], session


def domain_of(session):
    return call("GET", "/api/student/me", session=session)[1]["token"]["custom_domain"]


def switch(token_id, enabled):
    return call("POST", f"/api/admin/tokens/{token_id}/domain-access", {"enabled": enabled}, admin)


alice_id, alice = new_student("alice")
bob_id, bob = new_student("bob")

# ---- switch off by default: the server refuses and the UI shows the owner message ----
status, body = call("PUT", "/api/student/domain", {"domain": "www.alice.com"}, alice)
assert status == 403 and body["error"] == domains.NOT_ENABLED == "Owner not enabled for you. Please contact site owner.", (status, body)
assert domain_of(alice) == {"available": True, "enabled": False, "domain": "", "state": "none", "message": "",
                            "cname_target": "route.cloudfront.net", "site_url": "",
                            "bare": {"possible": False, "domain": "", "state": "none", "message": "", "error": ""}}

# ---- only the teacher can flip the switch ----
assert call("POST", f"/api/admin/tokens/{alice_id}/domain-access", {"enabled": True}, alice)[0] == 401
assert call("POST", f"/api/admin/tokens/{alice_id}/domain-access", {"enabled": "yes"}, admin)[0] == 400
status, body = switch(alice_id, True)
assert status == 200 and body["token"]["custom_domain"]["enabled"] is True
listed = {t["slug"]: t for t in call("GET", "/api/admin/tokens", session=admin)[1]["tokens"]}
assert listed["alice"]["custom_domain"]["enabled"] is True and listed["bob"]["custom_domain"]["enabled"] is False

# ---- validation ----
for bad in ["", "nodots", "a b.com", "d1.cloudfront.net", "-x.foo.com", "foo.example.com", "example.com"]:
    assert call("PUT", "/api/student/domain", {"domain": bad}, alice)[0] == 400, bad
assert domains.validate_domain(" WWW.Alice.COM. ") == "www.alice.com"
assert domains.validate_domain("Alice.com") == "www.alice.com", "a bare name means the www site (the bare name is added beside it)"
assert domains.validate_domain("shop.alice.com") == "shop.alice.com", "any other subdomain is kept as typed"
assert [domains.bare_of(d) for d in ("www.alice.com", "www.alice.co.in", "shop.alice.com", "www.com", "")] == ["alice.com", "alice.co.in", "", "", ""]

# ---- DNS not visible yet -> waiting_dns, then one domain per student ----
status, body = call("PUT", "/api/student/domain", {"domain": "alice.com"}, alice)  # typed bare: the site is www, the bare name is reserved too
c = body["token"]["custom_domain"]
assert status == 200 and c["state"] == "waiting_dns" and c["domain"] == "www.alice.com" and "DNS" in c["message"], body
assert c["bare"] == {"possible": True, "domain": "alice.com", "state": "waiting_dns", "message": c["bare"]["message"], "error": ""} and c["bare"]["message"], c
assert portal.db().get("domain#alice.com")["token"] == alice_id, "the bare name is locked to alice as well"
assert call("PUT", "/api/student/domain", {"domain": "www.other.com"}, alice)[0] == 409
assert call("GET", "/api/student/domain/status", session=alice)[1]["token"]["custom_domain"]["state"] == "waiting_dns"

# ---- the DNS hint: say what the CNAME points at and what it must point at ----
hint = lambda: call("GET", "/api/student/domain/status", session=alice)[1]["dns"]  # noqa: E731
dns_answer["value"] = ""
assert hint()["state"] == "missing" and "www.alice.com" in hint()["message"]
dns_answer["value"] = "d.cloudfront.net."  # the platform's SITE address (DISTRIBUTION_DOMAIN="d" here is not a cloudfront name, so use the generic wording)assert hint()["state"] == "wrong" and hint()["found"] == "d.cloudfront.net" and "route.cloudfront.net" in hint()["message"] and "CloudFront address" in hint()["message"]
dns_answer["value"] = "d"
assert hint()["state"] == "wrong" and "site address" in hint()["message"]
dns_answer["value"] = "elsewhere.example.net"
assert hint()["state"] == "wrong" and "elsewhere.example.net" in hint()["message"] and "CloudFront" not in hint()["message"]
dns_answer["value"] = "Route.CloudFront.net."
assert hint()["state"] == "ok"
dns_answer["value"] = None  # the lookup could not say: no hint, nothing invented
assert hint() is None
dns_answer["value"] = ""
# the hint belongs to the waiting step only, and a student's removal answer carries none
assert "dns" not in call("DELETE", "/api/student/domain", session=bob)[1]

# ---- the same domain cannot be claimed twice ----
switch(bob_id, True)
status, body = call("PUT", "/api/student/domain", {"domain": "www.alice.com"}, bob)
assert status == 409 and "already used" in body["error"]
assert call("PUT", "/api/student/domain", {"domain": "alice.com"}, bob)[0] == 409, "nor its bare form"

# ---- CNAME appears -> tenant -> certificate -> applied -> live ----
cf.dns_ok = True
state = lambda: call("GET", "/api/student/domain/status", session=alice)[1]["token"]["custom_domain"]  # noqa: E731
assert state()["state"] == "issuing_certificate"
tenant = cf.tenants["dt_1"]
assert tenant["Parameters"] == [{"Name": "student", "Value": "alice"}] and tenant["Name"] == "student-alice"
assert state()["state"] == "issuing_certificate", "certificate still pending"
cf.cert_status = "issued"
assert state()["state"] == "finishing"
cf.deployed = False
assert state()["state"] == "finishing", "applied but still deploying"
cf.deployed = True
c = state()
assert c["state"] == "live" and c["site_url"] == "https://www.alice.com/", c
assert portal.db().get(f"tok#{alice_id}")["tenant_id"] == "dt_1"
assert tenant["Domains"] == [{"Domain": "www.alice.com", "Status": "active"}], "the www name goes live first, alone"

# ---- then the bare name: added to the same tenant once its record points at CloudFront, never touching the live www name ----
cf.dns_ok = lambda d: d != "alice.com"
cf.cert_status = "pending-validation"
www_cert = tenant["Customizations"]["Certificate"]["Arn"]
bare = lambda: state()["bare"]  # noqa: E731
b = bare()
assert b["state"] == "waiting_dns" and "ownership" in b["error"] and state()["state"] == "live", b
assert [d["Domain"] for d in tenant["Domains"]] == ["www.alice.com"] and tenant["Customizations"]["Certificate"]["Arn"] == www_cert
cf.dns_ok = True
cf.updates.clear()
b = bare()
assert b["state"] == "issuing_certificate" and b["error"] == "", b
asked = cf.updates[-1]
assert asked["Domains"] == [{"Domain": "www.alice.com"}, {"Domain": "alice.com"}]
assert asked["ManagedCertificateRequest"] == {"ValidationTokenHost": "cloudfront", "PrimaryDomainName": "www.alice.com"}
assert asked["Customizations"]["Certificate"]["Arn"] == www_cert, "the www name keeps its certificate while the new one is issued"
assert asked["Parameters"] == [{"Name": "student", "Value": "alice"}, {"Name": "canonical", "Value": "www.alice.com"}], "the bare name redirects to www"
assert bare()["state"] == "issuing_certificate" and state()["state"] == "live"
cf.cert_status = "issued"
cf.deployed = False
assert bare()["state"] == "finishing" and tenant["Customizations"]["Certificate"]["Arn"] != www_cert, "the new certificate (both names) is applied"
assert bare()["state"] == "finishing", "still deploying"
cf.deployed = True
b = bare()
assert b["state"] == "live" and "Both names" in b["message"] and state()["state"] == "live", b
calls = len(cf.updates)
assert bare()["state"] == "live" and len(cf.updates) == calls, "a live pair is left alone"

# ---- switching the teacher switch off later does not break a live domain ----
switch(alice_id, False)
assert state()["state"] == "live"
switch(alice_id, True)

# ---- publishing clears the custom domain's own cache; a failure there never fails the deploy ----
app.invalidate("alice", "dt_1")
assert cf.invalidations == [("dt_1", ["/*"])] and cf.main_invalidations[-1] == ["/sites/alice/*", "/alice/*"]
app.invalidate("alice")
assert len(cf.invalidations) == 1, "no tenant, no tenant invalidation"
real = cf.create_invalidation_for_distribution_tenant
cf.create_invalidation_for_distribution_tenant = lambda **kw: (_ for _ in ()).throw(RuntimeError("throttled"))
note = app.invalidate("alice", "dt_1")
assert "own domain may show the previous version for up to a day" in note, "the student is told, the deploy still succeeds"
cf.create_invalidation_for_distribution_tenant = real
assert app.invalidate("alice", "dt_1") == "", "nothing to say when everything was cleared"
real_main = cf.create_invalidation
cf.create_invalidation = lambda **kw: (_ for _ in ()).throw(RuntimeError("TooManyInvalidationsInProgress"))
note = app.invalidate("alice")
assert "old version may still show for up to a day" in note, "a failed main invalidation is a warning, not a failed publish"
cf.create_invalidation = real_main
assert "s-maxage=86400" in app.cache_control("index.html") and "s-maxage=86400" in app.cache_control("a.js"), "a stale copy can never outlive a day, even when an invalidation fails"

# ---- removal: disable first, delete once deployed, then the name is free again ----
cf.deployed = False
status, body = call("DELETE", "/api/student/domain", session=alice)
assert body["token"]["custom_domain"]["state"] == "removing" and cf.tenants["dt_1"]["Enabled"] is False
assert state()["state"] == "removing"
cf.deployed = True
assert state()["state"] == "none" and "dt_1" not in cf.tenants
assert cf.updates[-1]["Domains"] == [{"Domain": "www.alice.com"}, {"Domain": "alice.com"}] and cf.updates[-1]["Enabled"] is False, "both names are disabled"
assert domain_of(alice)["domain"] == "" and portal.db().get("domain#www.alice.com") is None and portal.db().get("domain#alice.com") is None
assert domain_of(alice)["bare"]["domain"] == ""
assert call("PUT", "/api/student/domain", {"domain": "www.alice.com"}, bob)[1]["token"]["custom_domain"]["state"] == "issuing_certificate", "freed name can be claimed"

# ---- removing before DNS ever worked just clears it ----
cf.dns_ok = False
carol_id, carol = new_student("carol")
switch(carol_id, True)
assert call("PUT", "/api/student/domain", {"domain": "www.carol.com"}, carol)[1]["token"]["custom_domain"]["state"] == "waiting_dns"
assert call("DELETE", "/api/student/domain", session=carol)[1]["token"]["custom_domain"]["state"] == "none"

# ---- CloudFront refusing a domain for another reason is reported (not hidden as "waiting") and nothing is left saved ----
cf.refuse_with = ("InvalidArgument", "The domain is already associated with another distribution")
status, body = call("PUT", "/api/student/domain", {"domain": "www.carol.com"}, carol)
assert status == 400 and "already associated" in body["error"], body
assert domain_of(carol)["domain"] == "" and portal.db().get("domain#www.carol.com") is None, "rolled back, free to try another name"
cf.refuse_with = None

# ---- a token that is not active cannot start a domain ----
portal.db().update(f"tok#{carol_id}", {"expires_at": now - 60})
assert call("PUT", "/api/student/domain", {"domain": "www.carol.com"}, carol)[0] == 403

# ---- the sweeper finishes removals the student never came back to complete ----
cf.dns_ok = True
bob_tenant_id = portal.db().get(f"tok#{bob_id}")["tenant_id"]  # created when bob claimed the freed name above
cf.deployed = False
assert call("DELETE", "/api/student/domain", session=bob)[1]["token"]["custom_domain"]["state"] == "removing"
assert portal.sweep(now)["domains_removed"] == []
cf.deployed = True
assert portal.sweep(now)["domains_removed"] == ["bob"] and bob_tenant_id not in cf.tenants

# ---- a www domain made before bare names existed: the student asks for the bare name later; an old distribution without the
#      "canonical" parameter still gets both names, just without the redirect ----
cf.dns_ok, cf.cert_status, cf.deployed = True, "issued", True
dave_id, dave = new_student("dave")
switch(dave_id, True)
portal.db().put({"pk": "domain#dave.com", "token": "someone-else"})  # make it look like the old setup: no bare name reserved
call("PUT", "/api/student/domain", {"domain": "www.dave.com"}, dave)
for _ in range(3):
    call("GET", "/api/student/domain/status", session=dave)
dave_item = portal.db().get(f"tok#{dave_id}")
assert not dave_item.get("domain_alt")
portal.db().delete("domain#dave.com")
d = domain_of(dave)
assert d["state"] == "live" and d["bare"] == {"possible": True, "domain": "", "state": "none", "message": "", "error": ""}, d
cf.no_canonical_parameter = True
cf.cert_status = "pending-validation"
status, body = call("PUT", "/api/student/domain/bare", session=dave)
assert status == 200 and body["token"]["custom_domain"]["bare"]["state"] == "issuing_certificate", body
dave_tenant = cf.tenants[dave_item["tenant_id"]]
assert [d["Domain"] for d in dave_tenant["Domains"]] == ["www.dave.com", "dave.com"] and "Parameters" not in cf.updates[-1], "added without the redirect"
assert call("PUT", "/api/student/domain/bare", session=dave)[0] == 200, "asking again is harmless"
cf.no_canonical_parameter = False
# a domain that is not www has no bare partner
erin_id, erin = new_student("erin")
switch(erin_id, True)
call("PUT", "/api/student/domain", {"domain": "shop.erin.com"}, erin)
assert domain_of(erin)["bare"]["possible"] is False and domain_of(erin)["bare"]["domain"] == ""
assert call("PUT", "/api/student/domain/bare", session=erin)[0] == 400
# no domain yet: nothing to add a bare name to
frank_id, frank = new_student("frank")
assert call("PUT", "/api/student/domain/bare", session=frank)[0] == 409
# the bare name held by someone else is refused with a clear message
gina_id, gina = new_student("gina")
switch(gina_id, True)
call("PUT", "/api/student/domain", {"domain": "dave.com"}, gina)  # gina tries the bare name: it means www.dave.com, which dave holds
assert domain_of(gina)["domain"] == ""

# ---- feature not configured on the server ----
os.environ["TENANT_DISTRIBUTION_ID"] = ""
assert domain_of(alice)["available"] is False
assert call("PUT", "/api/student/domain", {"domain": "www.alice.com"}, alice)[0] == 503
os.environ["TENANT_DISTRIBUTION_ID"] = "EMT"

# ---- a revoked token's session is dead for domain routes too ----
call("POST", f"/api/admin/tokens/{alice_id}/revoke", {}, admin)
assert call("GET", "/api/student/domain/status", session=alice)[0] == 401

print("test_domains.py: all passed")


# ---------- the tenant joins the platform's own connection group when there is one ----------
os.environ.pop("CONNECTION_GROUP_ID", None)
plain = domains.tenant_arguments("alice", "www.alice.example")
assert "ConnectionGroupId" not in plain and plain["DistributionId"] == "EMT" and plain["Parameters"] == [{"Name": "student", "Value": "alice"}], plain
os.environ["CONNECTION_GROUP_ID"] = "cg_123"
grouped = domains.tenant_arguments("alice", "www.alice.example")
assert grouped["ConnectionGroupId"] == "cg_123" and {k: v for k, v in grouped.items() if k != "ConnectionGroupId"} == plain
os.environ.pop("CONNECTION_GROUP_ID")
print("  ok  a tenant joins the platform's own connection group when one is set, and uses CloudFront's default otherwise")
