"""Lead clients: a business that sees its own leads, and only those (docs/LEADS.md, "Client access"). Phase 2 of the client Leads plan.

The owner (or an admin) makes a client record that groups the business's sites and names who may see them. A named person is a CLIENT: a role
of its own, apart from the portal's owner, admin and user. They sign in with Google on the client app (web/leads.html, served at leads.<domain>),
get a "client" session that opens /api/client/* and nothing else, and never become a portal user. Records in the leads table:

  leadbiz#<id>         the client: id, name, sites (site names), members {e-mail: owner | staff}, created_at, updated_at
  leadmember#<e-mail>  which clients a person belongs to: {"clients": [<id>, ...]} (so a request reads two items, never scans for clients)

Who sees what:
  owner  the client's leads with full contacts; set status and notes; export a CSV
  staff  the same leads; set status and notes; no export

The business is taken from the signed-in person's own record on every request, never from the address or the request body, and every lead
a client route touches is checked against the client's sites. Each view, change and export is logged with the client id and the person's
account id (never names, phone numbers or e-mail addresses).
"""
import hashlib
import os
import re

import leads
import portal
from portal import PortalError

ROLES = ("owner", "staff")
MAX_SITES = 20
MAX_MEMBERS = 20
MAX_CLIENTS_PER_PERSON = 10
NAME_MAX = 80
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,39}$")
EMAIL_RE = re.compile(r"^[^@\s,;<>\"']{1,64}@[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,63}$")
CLIENT_SESSION_SECONDS = 12 * 3600  # a client signs in again after half a day (fixed: a shared office computer should not stay signed in for days)
CODE_RE = re.compile(r"^[A-Za-z0-9_-]{8,200}$")
VERIFIER_RE = re.compile(r"^[A-Za-z0-9._~-]{43,128}$")
CLIENT_PREFIX = "leadbiz#"
MEMBER_PREFIX = "leadmember#"


def _key(client_id):
    if not isinstance(client_id, str) or not ID_RE.match(client_id):
        raise PortalError(400, "A client id is 2 to 40 lowercase letters, digits or hyphens.")
    return CLIENT_PREFIX + client_id


def _member_key(email):
    return MEMBER_PREFIX + email


def _email(value):
    address = str(value or "").strip().lower()
    if not EMAIL_RE.match(address):
        raise PortalError(400, "Each member is a full e-mail address.")
    return address


def get_client(client_id):
    item = leads.store().get(_key(client_id))
    if not item:
        raise PortalError(404, "No such client.")
    return item


def client_view(item):
    return {"id": item["id"], "name": item.get("name", ""), "sites": list(item.get("sites") or []),
            "members": [{"email": e, "role": r} for e, r in sorted((item.get("members") or {}).items())],
            "created_at": item.get("created_at"), "updated_at": item.get("updated_at")}


def list_clients():
    return sorted((client_view(i) for i in leads.store().list_prefix(CLIENT_PREFIX)), key=lambda c: c["name"].lower())


def _clean(body, existing=None):
    if not isinstance(body, dict):
        raise PortalError(400, "Send the client as JSON.")
    name = " ".join(str(body.get("name", (existing or {}).get("name", ""))).split())
    if not name or len(name) > NAME_MAX or leads.LINK_RE.search(name):
        raise PortalError(400, f"name is the business's name, at most {NAME_MAX} characters, no links.")
    sites = body.get("sites", (existing or {}).get("sites") or [])
    if not isinstance(sites, list) or len(sites) > MAX_SITES:
        raise PortalError(400, f"sites is a list of at most {MAX_SITES} site names.")
    clean_sites = []
    for slug in sites:
        if not leads.site_item(slug):
            raise PortalError(400, f"There is no site called {str(slug)[:40]!r}.")
        if slug not in clean_sites:
            clean_sites.append(slug)
    members = body.get("members", [{"email": e, "role": r} for e, r in ((existing or {}).get("members") or {}).items()])
    if not isinstance(members, list) or len(members) > MAX_MEMBERS:
        raise PortalError(400, f"members is a list of at most {MAX_MEMBERS} people.")
    clean_members = {}
    for member in members:
        if not isinstance(member, dict) or member.get("role") not in ROLES:
            raise PortalError(400, f"Each member has an e-mail and a role ({' or '.join(ROLES)}).")
        clean_members[_email(member.get("email"))] = member["role"]
    return name, clean_sites, clean_members


def _set_membership(email, client_id, on, now):
    key = _member_key(email)
    current = leads.store().get(key) or {}
    ids = [i for i in current.get("clients") or [] if i != client_id]
    if on:
        if len(ids) >= MAX_CLIENTS_PER_PERSON:
            raise PortalError(409, f"{email} already belongs to {MAX_CLIENTS_PER_PERSON} clients.")
        ids.append(client_id)
    leads.store().put({"pk": key, "clients": ids, "updated_at": now})


def save_client(client_id, body, now):
    """Make or change a client. Membership records follow the member list."""
    key = _key(client_id)
    existing = leads.store().get(key)
    name, sites, members = _clean(body, existing)
    before = set((existing or {}).get("members") or {})
    for email in set(members) - before:
        _set_membership(email, client_id, True, now)
    for email in before - set(members):
        _set_membership(email, client_id, False, now)
    item = {"pk": key, "id": client_id, "name": name, "sites": sites, "members": members,
            "created_at": (existing or {}).get("created_at", now), "updated_at": now}
    leads.store().put(item)
    portal.log("lead_client_saved", client=client_id, sites=len(sites), members=len(members))
    return client_view(item)


def delete_client(client_id, now):
    item = get_client(client_id)
    for email in item.get("members") or {}:
        _set_membership(email, client_id, False, now)
    leads.store().put({"pk": _key(client_id), "id": client_id, "deleted_at": now, "ttl": now + 30 * leads.DAY, "sites": [], "members": {},
                       "name": item.get("name", "")})
    portal.log("lead_client_deleted", client=client_id)
    return {"deleted": client_id}


def admin_route(method, path, body, now):
    """/api/admin/leads/clients (GET, POST) and /api/admin/leads/clients/<id> (GET, POST, DELETE). Returns (status, data) or None."""
    if not leads.available():
        raise PortalError(409, "Lead analytics is not installed on this platform. Update it with  plan --enable leads  and  apply <id>.")
    if path == "/api/admin/leads/clients":
        if method == "GET":
            return 200, {"clients": [c for c in list_clients() if c["sites"] or c["members"]], "app_url": app_origin()}
        if method == "POST":
            return 201, {"client": save_client(str((body or {}).get("id") or ""), body, now)}
        return None
    one = re.fullmatch(r"/api/admin/leads/clients/([a-z0-9-]{2,40})", path)
    if not one:
        return None
    if method == "GET":
        return 200, {"client": client_view(get_client(one.group(1)))}
    if method == "POST":
        get_client(one.group(1))
        return 200, {"client": save_client(one.group(1), body, now)}
    if method == "DELETE":
        return 200, delete_client(one.group(1), now)
    return None


# ---------------------------------------------------------------- the client's sign-in (a role of its own)
def person_id(email):
    """A short stable id for logs: never the address itself."""
    return "c" + hashlib.sha256(email.encode()).hexdigest()[:12]


def login_config():
    """What the client app needs to start Google's sign-in (public: PKCE, no secret). The return address is the portal's own, which hands the
    answer back to the client app (web/portal-switch.js); so no sign-in setting changes."""
    import auth
    info = auth.portal_signin_info()
    if not info or not leads.available():
        return {"enabled": False}
    return {"enabled": True, "host": info["host"], "client_id": info["client_id"], "redirect_uri": info["redirect_uri"], "scopes": auth.SCOPES}


def login(body, event, now, post=None, fetch=None):
    """Google's one-time code (and the PKCE verifier) for a client session. Only an address named on a client gets one; the portal's own
    admission rules do not apply and no portal user is made."""
    import auth
    import identity
    import jwtcheck
    if identity.too_many(event, now):
        raise PortalError(429, "Too many sign-in attempts. Wait a minute and try again.")
    info = auth.portal_signin_info()
    if not info:
        raise PortalError(403, "Sign in with Google is not set up on this platform yet.")
    code, verifier = str(body.get("code") or ""), str(body.get("verifier") or "")
    if not CODE_RE.match(code) or not VERIFIER_RE.match(verifier):
        raise PortalError(400, "The sign-in answer from Google is not valid. Start again.")
    id_token = auth.exchange_code(info, code, verifier, post)
    try:
        claims = jwtcheck.verify_id_token(id_token, info["issuer"], info["client_id"], jwtcheck.fetch_jwks(info["issuer"], now, fetch), now)
    except jwtcheck.TokenError as e:
        raise PortalError(401, str(e))
    if claims.get("email_verified") not in (True, "true"):
        raise PortalError(403, "Google did not confirm this e-mail address.")
    email = str(claims.get("email") or "").strip().lower()
    found = memberships({"email": email})
    if not found:
        portal.log("lead_client_login_refused", person=person_id(email) if email else "")
        raise PortalError(403, "This Google account is not linked to a business yet. Ask Margdarshak to add your e-mail address.")
    portal.log("lead_client_login", person=person_id(email), clients=len(found))
    return {"session": portal.sign_session("client", email, CLIENT_SESSION_SECONDS, now), "expires_at": now + CLIENT_SESSION_SECONDS,
            "email": email, "clients": [{"id": c["id"], "name": c.get("name", ""), "role": role} for c, role in found]}


def current_client(event, now):
    """The client behind a request: a valid "client" session. Their businesses are read again on every request, so a removal works at once."""
    email = portal.verify_session("client", event, now)
    if not isinstance(email, str) or not EMAIL_RE.match(email):
        raise PortalError(401, "Please sign in again.")
    return {"email": email, "sub": person_id(email)}


# Cross-site calls: only the client app's own address (leads.<domain>) may call /api/client/* from another origin.
def app_origin():
    root = os.environ.get("ROOT_DOMAIN", "")
    return f"https://leads.{root}" if root else ""


def cors_headers(event):
    origin = str({str(k).lower(): v for k, v in (event.get("headers") or {}).items()}.get("origin") or "")
    if not origin or origin != app_origin():
        return {}
    return {"access-control-allow-origin": origin, "access-control-allow-headers": "authorization, content-type",
            "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-max-age": "600", "vary": "Origin"}


# ---------------------------------------------------------------- the client's side
def memberships(user):
    """[(client record, role)] for a signed-in person, from their own verified e-mail address."""
    email = str(user.get("email") or "").strip().lower()
    if not EMAIL_RE.match(email):
        return []
    out = []
    for client_id in (leads.store().get(_member_key(email)) or {}).get("clients") or []:
        item = leads.store().get(CLIENT_PREFIX + client_id) if ID_RE.match(str(client_id)) else None
        role = ((item or {}).get("members") or {}).get(email)
        if item and role in ROLES and not item.get("deleted_at"):
            out.append((item, role))
    return out


def _pick(user, query_client):
    found = memberships(user)
    if not found:
        raise PortalError(403, "This account is not linked to any business's leads. Ask Margdarshak to add your e-mail address.")
    if query_client:
        match = [m for m in found if m[0]["id"] == query_client]
        if not match:
            raise PortalError(404, "No such business for this account.")
        return match[0]
    return found[0]


def client_list(user, query, now):
    client, role = _pick(user, query.get("client"))
    sites = list(client.get("sites") or [])
    slug = query.get("site") or None
    if slug and slug not in sites:
        raise PortalError(404, "That site is not part of this business.")
    status = query.get("status") or None
    if status and status not in leads.STATUSES:
        raise PortalError(400, f"status is one of {', '.join(leads.STATUSES)}.")
    q = leads._clean(query.get("q"), leads.FIELD_MAX["name"])
    rows = []
    for site in ([slug] if slug else sites):
        rows.extend(leads._all(site))
    rows = [r for r in rows if r.get("slug") in sites]  # belt and braces: only this business's sites
    counts = {s: 0 for s in leads.STATUSES}
    channels = {}
    for lead in rows:
        counts[lead.get("status", "new")] = counts.get(lead.get("status", "new"), 0) + 1
        channel = lead.get("channel") or "form"
        channels[channel] = channels.get(channel, 0) + 1
    shown = sorted((r for r in rows if leads._matches(r, status, q)), key=lambda r: -r.get("created_at", 0))
    portal.log("lead_client_list", client=client["id"], user=user.get("sub", ""), rows=min(len(shown), leads.LIST_MAX))
    return {"client": {"id": client["id"], "name": client.get("name", ""), "sites": sites, "role": role},
            "clients": [{"id": c["id"], "name": c.get("name", "")} for c, _ in memberships(user)],
            "leads": [_client_lead(r) for r in shown[:leads.LIST_MAX]], "total": len(shown), "cut": len(shown) > leads.LIST_MAX,
            "statuses": list(leads.STATUSES), "counts": counts, "channels": channels,
            "today": sum(1 for r in rows if r.get("created_at", 0) >= now - leads.DAY), "retention_days": leads.RETENTION_DAYS}


def _client_lead(lead):
    view = leads._lead_view(lead)
    view.pop("click", None)  # ad click ids say nothing a business needs; the source and channel stay
    return view


def _own_lead(user, query_client, lid):
    client, role = _pick(user, query_client)
    pk = leads.pk_for(lid)
    current = leads.store().get(pk)
    if not current or current.get("kind") != "lead" or current.get("slug") not in (client.get("sites") or []):
        raise PortalError(404, "Lead not found.")
    return client, role


def client_update(user, query, lid, body, now):
    client, _ = _own_lead(user, query.get("client"), lid)
    allowed = {k: v for k, v in (body or {}).items() if k in ("status", "notes")}
    if not allowed:
        raise PortalError(400, "A client can change status and notes.")
    view = leads.update_lead(lid, allowed, now)
    portal.log("lead_client_update", client=client["id"], user=user.get("sub", ""), lead=lid, fields=sorted(allowed))
    view.pop("click", None)
    return view


def client_export(user, query, now):
    client, role = _pick(user, query.get("client"))
    if role != "owner":
        raise PortalError(403, "Only the business's owner can export leads.")
    data = client_list(user, {**query, "client": client["id"]}, now)
    import csv
    import io
    out = io.StringIO()
    writer = csv.writer(out)
    columns = ("created", "site", "name", "phone", "email", "interest", "status", "channel", "source", "notes")
    writer.writerow(columns)
    import datetime
    for lead in data["leads"]:
        when = datetime.datetime.fromtimestamp(lead["created_at"], datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        source = (lead.get("utm") or {}).get("utm_source") or lead.get("ref") or "direct"
        writer.writerow([leads._cell(v) for v in (when, lead["slug"], lead["name"], lead["phone"], lead["email"], lead["interest"], lead["status"],
                                                   lead["channel"], source, lead["notes"])])
    portal.log("lead_client_export", client=client["id"], user=user.get("sub", ""), rows=len(data["leads"]))
    return {"csv": out.getvalue(), "rows": len(data["leads"])}


def client_route(method, path, body, query, event, now):
    """/api/client/login/config (GET), /api/client/login (POST), /api/client/leads (GET), /api/client/leads/export (GET),
    /api/client/leads/<lead id> (POST). Everything but the two login routes needs a client session. Returns (status, data) or None."""
    if not leads.available():
        raise PortalError(404, "Not found.")
    if (method, path) == ("GET", "/api/client/login/config"):
        return 200, login_config()
    if (method, path) == ("POST", "/api/client/login"):
        return 200, login(body or {}, event, now)
    user = current_client(event, now)  # a client session only: a portal user's or the owner's session does not open these routes
    query = query or {}
    if query.get("client") and not ID_RE.match(str(query["client"])):
        raise PortalError(400, "That business id is not valid.")
    if (method, path) == ("GET", "/api/client/leads"):
        return 200, client_list(user, query, now)
    if (method, path) == ("GET", "/api/client/leads/export"):
        return 200, client_export(user, query, now)
    one = re.fullmatch(r"/api/client/leads/([a-z0-9~-]{1,60})", path)
    if one and method == "POST" and one.group(1) != "export":
        return 200, {"lead": client_update(user, query, one.group(1), body, now)}
    return None
