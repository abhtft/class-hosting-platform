"""Custom domains for students, built on CloudFront multi-tenant "distribution tenants".

A teacher switches the feature on per token (item["domain_enabled"]). The student then enters one domain and adds a
CNAME to ROUTING_ENDPOINT at their own DNS host. State lives on the token item:

  domain, domain_state, tenant_id, domain_removing        (domain#<name> lock items keep names unique)

Setup is a state machine advanced by polling (GET /api/student/domain/status), one step per call:
  waiting_dns -> issuing_certificate -> finishing -> live        (removal: removing -> none)
CloudFront refuses to create the tenant until the CNAME is visible, so the first step simply retries.

With and without www (docs/TEACHER_SETUP.md section 7): the main domain is the www name (www.theirshop.com; a student who types the bare
name gets the www name). Its bare name (theirshop.com) is claimed too and, once the main domain is live, added to the same tenant as a
second step, never putting the live www name at risk:

  domain_alt, alt_state: waiting_dns -> issuing_certificate -> finishing -> live,   alt_error (what CloudFront said, while waiting)

A bare name cannot have a CNAME, so the student points it with their DNS host's ALIAS / CNAME flattening (Cloudflare, Route 53, ...).
CloudFront then issues one certificate for both names, and the tenant parameter "canonical" makes the bare name 301 to the www name
(custom-domain/spa-fallback.js).
"""
import os
import re

from botocore.exceptions import ClientError

import portal
from portal import PortalError, db

NOT_ENABLED = "Owner not enabled for you. Please contact site owner."
DOMAIN_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")

_client = None


def cloudfront():
    global _client
    if _client is None:
        import boto3
        _client = boto3.client("cloudfront")
        if not hasattr(_client, "create_distribution_tenant"):
            raise PortalError(503, "This server's AWS library is too old for custom domains.")
    return _client


def tenant_distribution_id():
    return os.environ.get("TENANT_DISTRIBUTION_ID", "")


def bare_of(domain):
    """The bare name served beside a www domain: www.theirshop.com -> theirshop.com. "" for any other domain (shop.example.com keeps
    one name: without a list of public suffixes we cannot tell a bare domain from a subdomain, so only a www name gets a partner)."""
    domain = str(domain or "")
    return domain[4:] if domain.startswith("www.") and domain.count(".") >= 2 else ""


def tenant_parameters(slug, canonical=""):
    """The tenant's parameters: the student (which site), and for a two-name tenant the name the other one redirects to."""
    parameters = [{"Name": "student", "Value": slug}]
    if canonical:
        parameters.append({"Name": "canonical", "Value": canonical})
    return parameters


def tenant_arguments(slug, domain):
    """What CloudFront is asked to create for one student's domain. With CONNECTION_GROUP_ID set (a platform installed by the installer, which makes
    its own connection group) the tenant joins that group, and students point their CNAME at that group's routing endpoint; without it CloudFront's
    default connection group is used (the hand-made setup of an older install)."""
    arguments = dict(
        DistributionId=tenant_distribution_id(),
        Name=f"student-{slug}",
        Domains=[{"Domain": domain}],
        Parameters=tenant_parameters(slug),
        ManagedCertificateRequest={"ValidationTokenHost": "cloudfront", "PrimaryDomainName": domain},
        Enabled=True,
    )
    if os.environ.get("CONNECTION_GROUP_ID"):
        arguments["ConnectionGroupId"] = os.environ["CONNECTION_GROUP_ID"]
    return arguments


def validate_domain(raw):
    domain = str(raw or "").strip().lower().rstrip(".")
    if not DOMAIN_RE.match(domain):
        raise PortalError(400, "That is not a valid domain name. Example: www.example.com")
    root = portal.ROOT_DOMAIN
    if root and (domain == root or domain.endswith("." + root)):
        raise PortalError(400, f"Use your own domain. {root} names are already served for you.")
    if domain.endswith((".cloudfront.net", ".amazonaws.com")):
        raise PortalError(400, "Use your own domain, not an AWS address.")
    if domain.count(".") == 1:
        domain = "www." + domain  # a bare name: the site lives at www, and the bare name is added beside it (see bare_of)
        if root and domain.endswith("." + root):
            raise PortalError(400, f"Use your own domain. {root} names are already served for you.")
    return domain


def _save(item, remove=(), **fields):
    return db().update(item["pk"], fields, remove=remove)


def _state(item, state):
    return item if item.get("domain_state") == state else _save(item, domain_state=state)


# ---------- what the student's CNAME really points at ----------
DOH_URL = "https://cloudflare-dns.com/dns-query"


def _plain(name):
    return str(name or "").strip().lower().rstrip(".")


def lookup_cname(domain):
    """The CNAME target a public resolver sees for `domain`: a lowercase name, "" when there is no CNAME, None when it cannot say.
    Uses DNS over HTTPS (a Lambda has no resolver tool); tests replace this function."""
    import json
    import urllib.parse
    import urllib.request
    try:
        request = urllib.request.Request(f"{DOH_URL}?{urllib.parse.urlencode({'name': domain, 'type': 'CNAME'})}", headers={"accept": "application/dns-json"})
        with urllib.request.urlopen(request, timeout=2) as response:
            answer = json.loads(response.read()).get("Answer") or []
    except Exception:
        return None
    for record in answer:
        if record.get("type") == 5 and _plain(record.get("name")) == _plain(domain):
            return _plain(record.get("data"))
    return ""


def dns_hint(item):
    """For a student still at "waiting_dns": what their DNS shows, and what to change. None when nothing useful can be said.
    The most common mistake is pointing the CNAME at the platform's site address instead of the custom-domain address."""
    domain, target = item.get("domain"), _plain(os.environ.get("ROUTING_ENDPOINT"))
    if not domain or not target:
        return None
    found = lookup_cname(domain)
    if found is None:
        return None
    found = _plain(found)
    if found == target:
        return {"state": "ok", "found": found, "target": target, "message": "Your CNAME is right. AWS checks again every few seconds."}
    if not found:
        return {"state": "missing", "found": "", "target": target,
                "message": f"No CNAME for {domain} is visible yet. DNS can take a few minutes. If you added it, check the name and that it is not proxied (on Cloudflare use DNS only, a grey cloud)."}
    site = _plain(os.environ.get("DISTRIBUTION_DOMAIN"))
    why = " That is the platform's site address; custom domains use a different address." if site and found == site else (
        " That is another CloudFront address of this platform, not the custom-domain one." if found.endswith(".cloudfront.net") else "")
    return {"state": "wrong", "found": found, "target": target,
            "message": f"Your CNAME for {domain} points at {found}, but it must point at {target}.{why} Change the record's target to {target}."}


# ---------- student actions ----------
def set_domain(item, body, now):
    if not tenant_distribution_id():
        raise PortalError(503, "Custom domains are not set up on this server.")
    if not item.get("domain_enabled"):
        raise PortalError(403, NOT_ENABLED)
    if item.get("domain"):
        raise PortalError(409, "You already have a custom domain. Remove it first.")
    if portal.status_of(item, now) != "active":
        raise PortalError(403, "You can set up a custom domain while your token is active.")
    domain = validate_domain(body.get("domain"))
    if not db().put({"pk": f"domain#{domain}", "token": item["id"]}, if_absent=True):
        raise PortalError(409, "That domain is already used by another site.")
    item = _save(item, remove=("tenant_id", "domain_removing", "domain_alt", "alt_state", "alt_error"), domain=domain, domain_state="waiting_dns")
    item = _claim_bare(item)
    try:
        return advance(item)
    except PortalError:
        _release(item)  # refused on the very first attempt: do not leave a saved domain the student must remove by hand
        raise


def _claim_bare(item):
    """Reserve the bare partner of a www domain for this student (best effort: a name someone else holds is simply not offered)."""
    bare = bare_of(item.get("domain"))
    if not bare or item.get("domain_alt"):
        return item
    if not db().put({"pk": f"domain#{bare}", "token": item["id"]}, if_absent=True):
        return item
    return _save(item, domain_alt=bare, alt_state="waiting_dns")


def add_bare(item):
    """A student whose www domain was set up before bare names existed asks for the bare name too."""
    if not item.get("domain") or item.get("domain_removing"):
        raise PortalError(409, "Set up your custom domain first.")
    if not bare_of(item["domain"]):
        raise PortalError(400, "Only a www domain (like www.example.com) can also open without www.")
    if item.get("domain_alt"):
        return advance(item)
    claimed = _claim_bare(item)
    if not claimed.get("domain_alt"):
        raise PortalError(409, f"{bare_of(item['domain'])} is already used by another site.")
    return advance(claimed)


def advance(item):
    """Move setup forward by at most one step and return the updated token item. Safe to call repeatedly."""
    domain = item.get("domain")
    if not domain:
        return item
    if item.get("domain_removing"):
        return finish_removal(item)
    if item.get("tenant_id") and item.get("domain_state") == "live":
        return advance_bare(item)  # the www name is live: from here on only the bare name moves, the live name is never re-checked
    cf = cloudfront()
    tenant_id = item.get("tenant_id")

    if not tenant_id:
        try:
            tenant = cf.create_distribution_tenant(**tenant_arguments(item["slug"], domain))["DistributionTenant"]
        except ClientError as e:
            error = e.response["Error"]
            message = error.get("Message", error.get("Code", ""))
            if error.get("Code") == "InvalidArgument" and "ownership" in message.lower():
                return _state(item, "waiting_dns")  # the CNAME is not visible yet
            raise PortalError(400, f"CloudFront refused this domain: {message}")
        return _save(item, tenant_id=tenant["Id"], domain_state="issuing_certificate")

    found = cf.get_distribution_tenant(Identifier=tenant_id)
    tenant = found["DistributionTenant"]
    cert_arn = ((tenant.get("Customizations") or {}).get("Certificate") or {}).get("Arn")
    active = any(d.get("Domain") == domain and d.get("Status") == "active" for d in tenant.get("Domains", []))
    if cert_arn and active and tenant.get("Status") == "Deployed":
        return _state(item, "live")
    if cert_arn:
        return _state(item, "finishing")

    details = cf.get_managed_certificate_details(Identifier=tenant_id)["ManagedCertificateDetails"]
    if str(details.get("CertificateStatus", "")).lower() == "issued":
        cf.update_distribution_tenant(
            Id=tenant_id, IfMatch=found["ETag"], Domains=[{"Domain": domain}],
            Customizations={"Certificate": {"Arn": details["CertificateArn"]}},
        )
        return _state(item, "finishing")
    return _state(item, "issuing_certificate")


def _bare_state(item, state, **fields):
    if item.get("alt_state") == state and not fields and not item.get("alt_error"):
        return item
    return _save(item, remove=() if "alt_error" in fields else ("alt_error",), alt_state=state, **fields)


def advance_bare(item):
    """Add the bare name to the live tenant, one step per call:
    waiting_dns: ask CloudFront to add it, with one new certificate for both names. CloudFront refuses until the bare name points at it;
                 the refusal is kept (alt_error) for the page and the step is retried on the next poll. The www name keeps its certificate.
    issuing_certificate: once the new certificate is issued, apply it (it covers both names).
    finishing: live when the bare name is active and the tenant is deployed."""
    bare, state = item.get("domain_alt"), item.get("alt_state")
    if not bare or state == "live":
        return item
    cf = cloudfront()
    found = cf.get_distribution_tenant(Identifier=item["tenant_id"])
    tenant = found["DistributionTenant"]
    names = [d.get("Domain") for d in tenant.get("Domains", [])]
    both = [{"Domain": item["domain"]}, {"Domain": bare}]

    if bare not in names:
        request = dict(Id=item["tenant_id"], IfMatch=found["ETag"], Domains=both,
                       Parameters=tenant_parameters(item["slug"], canonical=item["domain"]),
                       ManagedCertificateRequest={"ValidationTokenHost": "cloudfront", "PrimaryDomainName": item["domain"]})
        if tenant.get("Customizations"):
            request["Customizations"] = tenant["Customizations"]  # the www name keeps its certificate until the new one is applied
        try:
            try:
                cf.update_distribution_tenant(**request)
            except ClientError as e:
                if "parameter" not in str(e.response["Error"].get("Message", "")).lower():
                    raise
                # The platform's multi-tenant distribution has no "canonical" parameter yet (custom-domains not re-run since this
                # feature): add the name without the redirect; both names then show the site.
                request.pop("Parameters")
                cf.update_distribution_tenant(**request)
        except ClientError as e:
            error = e.response["Error"]
            return _bare_state(item, "waiting_dns", alt_error=error.get("Message") or error.get("Code", ""))
        return _bare_state(item, "issuing_certificate")

    current = ((tenant.get("Customizations") or {}).get("Certificate") or {}).get("Arn")
    if state == "finishing":
        active = any(d.get("Domain") == bare and d.get("Status") == "active" for d in tenant.get("Domains", []))
        return _bare_state(item, "live") if active and tenant.get("Status") == "Deployed" else item
    details = cf.get_managed_certificate_details(Identifier=item["tenant_id"])["ManagedCertificateDetails"]
    if str(details.get("CertificateStatus", "")).lower() == "issued" and details.get("CertificateArn") and details["CertificateArn"] != current:
        customizations = dict(tenant.get("Customizations") or {}, Certificate={"Arn": details["CertificateArn"]})
        cf.update_distribution_tenant(Id=item["tenant_id"], IfMatch=found["ETag"], Domains=both, Customizations=customizations)
        return _bare_state(item, "finishing")
    return _bare_state(item, "issuing_certificate")


def remove_domain(item):
    if not item.get("domain"):
        return item
    tenant_id = item.get("tenant_id")
    if not tenant_id:
        return _release(item)
    found = cloudfront().get_distribution_tenant(Identifier=tenant_id)
    if found["DistributionTenant"].get("Enabled"):
        domains = [{"Domain": d["Domain"]} for d in found["DistributionTenant"].get("Domains", []) if d.get("Domain")] or [{"Domain": item["domain"]}]
        cloudfront().update_distribution_tenant(Id=tenant_id, IfMatch=found["ETag"], Domains=domains, Enabled=False)
    item = _save(item, domain_removing=True, domain_state="removing")
    return finish_removal(item)


def finish_removal(item):
    """A tenant must be disabled and fully deployed before it can be deleted, so this is retried by polling and the sweeper."""
    cf = cloudfront()
    try:
        found = cf.get_distribution_tenant(Identifier=item["tenant_id"])
    except ClientError as e:
        code = e.response["Error"].get("Code", "")
        if not (code == "EntityNotFound" or code.startswith("NoSuch")):
            raise
        found = None
    if found:
        tenant = found["DistributionTenant"]
        if tenant.get("Enabled") or tenant.get("Status") != "Deployed":
            return item
        cf.delete_distribution_tenant(Id=item["tenant_id"], IfMatch=found["ETag"])
    return _release(item)


def _release(item):
    db().delete(f"domain#{item['domain']}")
    if item.get("domain_alt"):
        db().delete(f"domain#{item['domain_alt']}")
    return _save(item, remove=("domain", "domain_state", "tenant_id", "domain_removing", "domain_alt", "alt_state", "alt_error"))


def finish_pending_removals():
    """Sweeper step: complete removals the student never came back to finish."""
    done, failed = [], []
    for item in db().list_prefix("tok#"):
        if item.get("domain_removing") and item.get("tenant_id"):
            try:
                if not finish_removal(item).get("domain_removing"):
                    done.append(item["slug"])
            except Exception as e:  # retried tomorrow
                failed.append(f"{item['slug']}: {e}")
    return done, failed


# ---------- teacher action ----------
def set_access(item, enabled):
    if not isinstance(enabled, bool):
        raise PortalError(400, "enabled must be true or false.")
    return _save(item, domain_enabled=enabled)
