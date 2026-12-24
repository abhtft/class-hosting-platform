"""Lead clients: a business that sees its own leads, and only those (docs/LEADS.md, "Client access"). Phase 2 of the client Leads plan.

The platform owner makes a client record that groups the business's sites and names its one owner; that owner adds and removes the business's
staff in the client app. A site belongs to one business only. Admins see the records and may change a business's sites, nothing else. A named person is a CLIENT: a role
of its own, apart from the portal's owner, admin and user. They sign in with Google on the client app (web/leads.html, served at clients.<domain>),
get a "client" session that opens /api/client/* and nothing else, and never become a portal user. Records in the leads table:

  leadbiz#<id>         the client: id, name, sites (site names), members {e-mail: owner | staff}, created_at, updated_at
  leadmember#<e-mail>  which clients a person belongs to: {"clients": [<id>, ...]} (so a request reads two items, never scans for clients)

Who sees what:
  owner  the client's leads with full contacts; set status and notes; export a CSV
  staff  the same leads; set status and notes; no export; no list of people

The business is taken from the signed-in person's own record on every request, never from the address or the request body, and every lead
a client route touches is checked against the client's sites. Each view, change and export is logged with the client id and the person's
account id (never names, phone numbers or e-mail addresses).
"""
import hashlib
import os
import re
import secrets
import urllib.parse

import lead_taps
import leads
import portal
import preview
import site_feedback
from portal import PortalError

ROLES = ("owner", "staff")
MAX_SITES = 20
MAX_MEMBERS = 20
MAX_CLIENTS_PER_PERSON = 10
NAME_MAX = 80
MAX_LINKS = 10  # links shown to a business on the client app's Home
URL_MAX = 500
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
    if not item or item.get("deleted_at"):
        raise PortalError(404, "No such client.")
    return item


def client_view(item):
    return {"id": item["id"], "name": item.get("name", ""), "sites": list(item.get("sites") or []),
            "members": [{"email": e, "role": r} for e, r in sorted((item.get("members") or {}).items())],
            "links": list(item.get("links") or []),
            "created_at": item.get("created_at"), "updated_at": item.get("updated_at")}


def list_clients():
    return sorted((client_view(i) for i in leads.store().list_prefix(CLIENT_PREFIX)), key=lambda c: c["name"].lower())


def _links(value):
    """The links we send a business: a title and an https address each. Only the platform owner sets them (admin_route)."""
    if not isinstance(value, list) or len(value) > MAX_LINKS:
        raise PortalError(400, f"links is a list of at most {MAX_LINKS} links.")
    out = []
    for link in value:
        link = link if isinstance(link, dict) else {}
        title = " ".join(str(link.get("title", "")).split())
        url = str(link.get("url", "")).strip()
        parsed = urllib.parse.urlsplit(url) if len(url) <= URL_MAX else None
        if not title or len(title) > NAME_MAX:
            raise PortalError(400, f"Each link needs a title of at most {NAME_MAX} characters.")
        if not parsed or parsed.scheme != "https" or not parsed.hostname or "@" in parsed.netloc or any(c.isspace() or c < " " for c in url):
            raise PortalError(400, f"The address of {title[:40]!r} must be a full https:// address of at most {URL_MAX} characters.")
        out.append({"title": title, "url": url})
    return out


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
        address = _email(member.get("email"))
        if address in clean_members:
            raise PortalError(400, "Name each person once.")
        clean_members[address] = member["role"]
    # Checked when the people are given, so a record made before this rule can still have its sites changed
    if ("members" in body or not existing) and list(clean_members.values()).count("owner") != 1:
        raise PortalError(400, "A business has exactly one owner. Name one person as owner and the rest as staff.")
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


def _check_sites_free(client_id, added):
    """A site belongs to one business only: refuse a newly added site that another business has."""
    if not added:
        return
    for other in list_clients():
        if other["id"] != client_id:
            taken = [s for s in added if s in other["sites"]]
            if taken:
                raise PortalError(409, f"The site {taken[0]} already belongs to {other['name']}. Remove it there first.")


def _write(item, previous):
    """Store a client record only if nobody changed it since it was read, so one change never silently undoes another."""
    item["rev"] = secrets.token_hex(8)
    if previous is None:
        done = leads.store().put(item, if_absent=True)
    else:
        field = "rev" if previous.get("rev") else "updated_at"  # records made before "rev"
        done = leads.store().replace_if(item, field, previous.get(field))
    if not done:
        raise PortalError(409, "This business was just changed by someone else. Reload and try again.")


def _follow_members(client_id, before, after, now):
    for email in set(after) - set(before):
        _set_membership(email, client_id, True, now)
    for email in set(before) - set(after):
        _set_membership(email, client_id, False, now)


def save_client(client_id, body, now):
    """Make or change a client. Membership records follow the member list."""
    key = _key(client_id)
    stored = leads.store().get(key)
    existing = None if (stored or {}).get("deleted_at") else stored
    name, sites, members = _clean(body, existing)
    links = _links(body.get("links", (existing or {}).get("links") or []))
    before = (existing or {}).get("members") or {}
    _check_sites_free(client_id, [s for s in sites if s not in ((existing or {}).get("sites") or [])])
    for email in set(members) - set(before):  # checked before anything is written
        if len((leads.store().get(_member_key(email)) or {}).get("clients") or []) >= MAX_CLIENTS_PER_PERSON:
            raise PortalError(409, f"{email} already belongs to {MAX_CLIENTS_PER_PERSON} clients.")
    item = {"pk": key, "id": client_id, "name": name, "sites": sites, "members": members, "links": links,
            "created_at": (existing or {}).get("created_at", now), "updated_at": now}
    _write(item, stored)
    _follow_members(client_id, before, members, now)
    portal.log("lead_client_saved", client=client_id, sites=len(sites), members=len(members))
    return client_view(item)


def delete_client(client_id, now):
    item = get_client(client_id)
    _write({"pk": _key(client_id), "id": client_id, "deleted_at": now, "updated_at": now, "ttl": now + 30 * leads.DAY, "sites": [],
            "members": {}, "name": item.get("name", "")}, item)
    _follow_members(client_id, item.get("members") or {}, {}, now)
    portal.log("lead_client_deleted", client=client_id)
    return {"deleted": client_id}


def _platform_owner(role):
    if role != "owner":
        raise PortalError(403, "Only the platform owner can do this.")


def admin_route(method, path, body, now, role="admin"):
    """/api/admin/leads/clients (GET, POST) and /api/admin/leads/clients/<id> (GET, POST, DELETE). Returns (status, data) or None.
    role is "owner" (the platform owner) or "admin". Making and deleting a business is the owner's (staff.OWNER_ONLY as well); an admin may
    change a business's sites only."""
    if not leads.available():
        raise PortalError(409, "Lead analytics is not installed on this platform. Update it with  plan --enable leads  and  apply <id>.")
    if path == "/api/admin/leads/clients":
        if method == "GET":
            return 200, {"clients": [c for c in list_clients() if c["sites"] or c["members"]], "app_url": app_origin()}
        if method == "POST":
            _platform_owner(role)
            return 201, {"client": save_client(str((body or {}).get("id") or ""), body, now)}
        return None
    one = re.fullmatch(r"/api/admin/leads/clients/([a-z0-9-]{2,40})", path)
    if not one:
        return None
    if method == "GET":
        return 200, {"client": client_view(get_client(one.group(1)))}
    if method == "POST":
        get_client(one.group(1))
        if role != "owner" and (not isinstance(body, dict) or set(body) - {"sites"}):
            raise PortalError(403, "Only the platform owner can change a business's name or people. You can change its sites.")
        return 200, {"client": save_client(one.group(1), body, now)}
    if method == "DELETE":
        _platform_owner(role)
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


def login(body, event, now, post=None, fetch=None, ask=None):
    """Google's one-time code (and the PKCE verifier) for a client session. Only an address named on a client, or on a bot it may try
    (client_chat.py), gets one; the portal's own admission rules do not apply and no portal user is made."""
    import auth
    import client_chat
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
    if not found and not client_chat.bots(email, ask):  # someone who only tries a bot has no business record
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


# Cross-site calls: only the client app's own addresses may call /api/client/* from another origin. clients.<domain> is where
# portal-publish puts the app; leads.<domain> is where owners published it by hand before. Both names are reserved (portal.RESERVED).
def app_origin():
    root = os.environ.get("ROOT_DOMAIN", "")
    return f"https://clients.{root}" if root else ""


def app_origins():
    root = os.environ.get("ROOT_DOMAIN", "")
    return {f"https://{name}.{root}" for name in ("clients", "leads")} if root else set()


def cors_headers(event):
    origin = str({str(k).lower(): v for k, v in (event.get("headers") or {}).items()}.get("origin") or "")
    if origin not in app_origins():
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


PAGE = 100  # leads in one page of the client app; "Show more" asks for the next
OVERDUE = 2 * leads.DAY  # a new lead nobody has called for this long


def _business_rows(client, slug):
    sites = list(client.get("sites") or [])
    rows = []
    for site in ([slug] if slug else sites):
        rows.extend(leads._all(site))
    return [r for r in rows if r.get("slug") in sites]  # belt and braces: only this business's sites


def _last(lead):
    return lead.get("last_at") or lead.get("updated_at") or lead.get("created_at") or 0


def _todo(lead, now):
    """Why this lead is on the Follow up now list: (priority, word), or None. Every new lead is on it."""
    status, level = lead.get("status", "new"), leads.level_of(lead)
    if status == "spam":
        return None
    waiting = status == "new" or bool(lead.get("returned_at"))  # not contacted yet, or won or lost and back again
    if level == "hot" and waiting:
        return 0, "hot"
    if lead.get("needs_reply"):
        return 1, "reply"
    if status == "new" and now - _last(lead) > OVERDUE:
        return 2, "overdue"
    if waiting:
        return 3, "new"
    return None


def _count(rows, key):
    out = {}
    for row in rows:
        value = key(row)
        if value:
            out[value] = out.get(value, 0) + 1
    return out


def _filtered(client, user, query, now):
    """(all this business's rows for the chosen site, the rows the filters leave, newest activity first)."""
    import lead_intent
    sites = list(client.get("sites") or [])
    slug = query.get("site") or None
    if slug and slug not in sites:
        raise PortalError(404, "That site is not part of this business.")
    status = query.get("status") or None
    if status and status not in leads.STATUSES:
        raise PortalError(400, f"status is one of {', '.join(leads.STATUSES)}.")
    level = query.get("level") or None
    if level and level not in lead_intent.LEVELS:
        raise PortalError(400, f"level is one of {', '.join(lead_intent.LEVELS)}.")
    via = leads._clean(query.get("via"), 20)
    interest = leads._clean(query.get("interest"), leads.TEXT_MAX["interest"])
    q = leads._clean(query.get("q"), leads.FIELD_MAX["name"])
    rows = _business_rows(client, slug)
    shown = [r for r in rows if leads._matches({**r, "tags": None}, status, q)
             and (not level or leads.level_of(r) == level)
             and (not via or via in (r.get("channels") or [r.get("channel") or "form"]))
             and (not interest or interest in (r.get("interests") or []))]
    if query.get("view") == "today":
        shown = [r for r in shown if _todo(r, now)]
        shown.sort(key=lambda r: (_todo(r, now)[0], -_last(r)))
    else:
        shown.sort(key=lambda r: -_last(r))
    return rows, shown


def _site_urls(item):
    """Where the business's website is, and its preview when one has been published: the addresses anyone can open."""
    name, root = portal.public_slug(item), os.environ.get("ROOT_DOMAIN", "")
    urls = {"url": f"https://{name}.{root}/" if root else f"https://{os.environ.get('DISTRIBUTION_DOMAIN', '')}/{name}/"}
    if preview.enabled() and item.get("last_preview_at"):
        urls["preview_url"] = preview.site_url(item["slug"])
    return urls


def _sites_info(sites):
    out = []
    for slug in sites:
        item = leads.site_item(slug)
        info = {"slug": slug, "name": leads.business_name(item) if item else slug, "interests": leads.settings(item)["interests"] if item else []}
        out.append({**info, **_site_urls(item)} if item else info)
    return out


def _overview(rows, now):
    """The numbers on top of the client app and its per-day graph, over every lead of the chosen project, not one page. Spam is left out."""
    real = [r.get("created_at", 0) for r in rows if r.get("status") != "spam"]
    return {"total": len(real), "week": sum(1 for t in real if t >= now - 7 * leads.DAY),
            "week_before": sum(1 for t in real if now - 14 * leads.DAY <= t < now - 7 * leads.DAY),
            "created": [t for t in real if t >= now - 31 * leads.DAY]}  # times only: the browser groups them by the viewer's own days


def client_list(user, query, now):
    client, role = _pick(user, query.get("client"))
    sites = list(client.get("sites") or [])
    offset = str(query.get("offset") or "0")
    if not offset.isdigit() or len(offset) > 6:
        raise PortalError(400, "offset is a number.")
    offset = int(offset)
    rows, shown = _filtered(client, user, query, now)
    page = shown[offset:offset + PAGE]
    todo = [_todo(r, now) for r in rows]
    portal.log("lead_client_list", client=client["id"], user=user.get("sub", ""), rows=len(page))
    return {"client": {"id": client["id"], "name": client.get("name", ""), "sites": sites, "role": role, "site_info": _sites_info(sites),
                       "links": list(client.get("links") or [])},
            "clients": [{"id": c["id"], "name": c.get("name", "")} for c, _ in memberships(user)],
            "leads": [dict(_client_lead(r), todo=(_todo(r, now) or (None, ""))[1]) for r in page], "total": len(shown), "offset": offset,
            "cut": offset + len(page) < len(shown), "statuses": list(leads.STATUSES),
            "counts": {**{s: 0 for s in leads.STATUSES}, **_count(rows, lambda r: r.get("status", "new"))},
            "channels": _count(rows, lambda r: r.get("channel") or "form"), "levels": _count(rows, leads.level_of),
            "todo": {word: sum(1 for t in todo if t and t[1] == word) for word in ("hot", "reply", "overdue", "new")},
            "today": sum(1 for r in rows if r.get("created_at", 0) >= now - leads.DAY), "overview": _overview(rows, now),
            "retention_days": leads.RETENTION_DAYS, "taps": lead_taps.summary([query["site"]] if query.get("site") else sites, now)}


def _client_lead(lead):
    view = leads._lead_view(lead)
    view.pop("click", None)  # ad click ids say nothing a business needs; the source and channel stay
    view.pop("tags", None)  # the platform team's own labels; notes are shared and both sides say so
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
    allowed = {k: v for k, v in (body or {}).items() if k in ("status", "notes", "level", "needs_reply")}
    if not allowed:
        raise PortalError(400, "A client can change status, level, notes and the Needs reply mark.")
    view = leads.update_lead(lid, allowed, now)
    portal.log("lead_client_update", client=client["id"], user=user.get("sub", ""), lead=lid, fields=sorted(allowed))
    view.pop("click", None)
    view.pop("tags", None)
    return view


HOW = {"call": "phone call", "email": "e-mail", "walk_in": "walk-in", "other": "other"}  # how they got in touch, for a lead added by hand


PERIODS = (7, 30, leads.RETENTION_DAYS)  # the choices on the Insights view


def client_insights(user, query, now):
    """Which sources, interests and projects bring people, and how many of them turn hot or are won. Spam is left out."""
    client, _ = _pick(user, query.get("client"))
    days = str(query.get("days") or "30")
    if not days.isdigit() or int(days) not in PERIODS:
        raise PortalError(400, f"days is one of {', '.join(map(str, PERIODS))}.")
    slug = query.get("site") or None
    if slug and slug not in (client.get("sites") or []):
        raise PortalError(404, "That site is not part of this business.")
    since = now - int(days) * leads.DAY
    rows = [r for r in _business_rows(client, slug) if r.get("status") != "spam" and _last(r) >= since]

    def split(keys):
        groups = {}
        for row in rows:
            for key in keys(row):
                group = groups.setdefault(key, {"key": key, "leads": 0, "hot": 0, "won": 0})
                group["leads"] += 1
                group["hot"] += leads.level_of(row) == "hot"
                group["won"] += row.get("status") == "won"
        return sorted(groups.values(), key=lambda g: (-g["leads"], g["key"]))

    missed = [r for r in rows if r.get("unanswered")]
    portal.log("lead_client_insights", client=client["id"], user=user.get("sub", ""), rows=len(rows))
    return {"days": int(days), "periods": list(PERIODS), "leads": len(rows), "hot": sum(leads.level_of(r) == "hot" for r in rows),
            "won": sum(r.get("status") == "won" for r in rows), "waiting": sum(r.get("status", "new") == "new" for r in rows),
            "by_source": split(lambda r: [r.get("channel") or "form"]),  # where each person first came from, so the parts add up
            "by_interest": split(lambda r: r.get("interests") or [""]), "by_site": split(lambda r: [r["slug"]]),
            "unanswered": {"people": len(missed), "messages": sum(int(r["unanswered"]) for r in missed),
                           "interests": split_count(missed)}}


def split_count(rows):
    """What the people the bot could not answer were interested in, most first."""
    out = _count([{"i": i} for r in rows for i in (r.get("interests") or [""])], lambda x: x["i"] or "Not known")
    return [{"key": k, "people": v} for k, v in sorted(out.items(), key=lambda kv: (-kv[1], kv[0]))]


def client_add(user, query_client, body, now):
    """A call, e-mail or visit the platform cannot see, typed in by the team. The same person on the same project joins their lead."""
    import lead_intent
    client, _ = _pick(user, query_client)
    body = body or {}
    sites = list(client.get("sites") or [])
    slug = body.get("site") or (sites[0] if len(sites) == 1 else "")
    if slug not in sites:
        raise PortalError(400 if not slug else 404, "Choose the project." if not slug else "That site is not part of this business.")
    item = leads.site_item(slug)
    if not item:
        raise PortalError(404, "That project was not found.")
    text = {}
    for key, limit in (("name", leads.FIELD_MAX["name"]), ("email", leads.FIELD_MAX["email"]), ("interest", leads.TEXT_MAX["interest"]),
                       ("note", leads.FIELD_MAX["note"])):
        value = leads._clean(body.get(key), limit + 1)
        if len(value) > limit or leads.LINK_RE.search(value):
            raise PortalError(400, f"{key} has at most {limit} characters and no links.")
        text[key] = value
    raw = str(body.get("phone") or "").strip()
    phone = leads.normalise_phone(raw) if raw else ""
    if raw and not phone:
        raise PortalError(400, "That phone number is not valid.")
    email = text["email"].lower()
    if email and not leads.EMAIL_RE.match(email):
        raise PortalError(400, "That e-mail address is not valid.")
    if not (phone or email):
        raise PortalError(400, "Give a phone number or an e-mail address.")
    level = body.get("level") or "interested"
    if level not in lead_intent.LEVELS:
        raise PortalError(400, f"level is one of {', '.join(lead_intent.LEVELS)}.")
    how = body.get("how") or "call"
    if how not in HOW:
        raise PortalError(400, f"how is one of {', '.join(HOW)}.")
    who = leads.person_key(phone, email)
    existing = leads.find_person(slug, who, now)
    if existing:
        leads.merge_lead(existing, now, channel="manual", level=level, interest=text["interest"], note=text["note"], name=text["name"],
                         email=email, how=how)
        lid, outcome = leads.lead_id(existing["pk"]), "merged"
    else:
        source = {"page": "", "ref": "", "utm": {}, "click": {}, "vid": "", "lang": ""}
        lead = leads.new_lead(item, who, now, name=text["name"], phone=phone, email=email, interest=text["interest"], note=text["note"],
                              source=source, consent={"version": "added_by_business", "adult": None, "marketing": False, "at": now},
                              channel="manual", level=level, how=how)  # no alert e-mail: the business typed it in itself
        lid, outcome = leads.lead_id(lead["pk"]), "new"
    portal.log("lead_client_add", client=client["id"], user=user.get("sub", ""), lead=lid, outcome=outcome)
    return {"id": lid, "outcome": outcome}


def client_export(user, query, now):
    client, role = _pick(user, query.get("client"))
    if role != "owner":
        raise PortalError(403, "Only the business's owner can export leads.")
    _, shown = _filtered(client, user, query, now)
    rows = [_client_lead(r) for r in shown]  # every matching lead, not one page
    import csv
    import io
    out = io.StringIO()
    writer = csv.writer(out)
    columns = ("created", "site", "name", "phone", "email", "interest", "status", "channel", "source", "notes", "level", "last_message")
    writer.writerow(columns)
    import datetime
    for lead in rows:
        when = datetime.datetime.fromtimestamp(lead["created_at"], datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        last = datetime.datetime.fromtimestamp(lead["last_at"], datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        source = (lead.get("utm") or {}).get("utm_source") or lead.get("ref") or "direct"
        writer.writerow([leads._cell(v) for v in (when, lead["slug"], lead["name"], lead["phone"], lead["email"], lead["interest"], lead["status"],
                                                   lead["channel"], source, lead["notes"], lead["level"], last)])
    portal.log("lead_client_export", client=client["id"], user=user.get("sub", ""), rows=len(rows))
    return {"csv": out.getvalue(), "rows": len(rows)}


def _own_business(user, query_client):
    """The business whose people this person may manage: only its owner."""
    client, role = _pick(user, query_client)
    if role != "owner":
        raise PortalError(403, "Only the business's owner can manage its people.")
    return client


def team_list(user, query_client):
    return {"members": client_view(_own_business(user, query_client))["members"], "max": MAX_MEMBERS}


def team_change(user, query_client, body, remove, now):
    """The business's owner adds or removes a staff member. The owner themselves is changed by the platform owner only."""
    client = _own_business(user, query_client)
    body = body if isinstance(body, dict) else {}
    email = _email(body.get("email"))
    members = dict(client.get("members") or {})
    if members.get(email) == "owner":
        raise PortalError(409, "That person is the business's owner. Ask Margdarshak to change the owner.")
    if remove:
        if email not in members:
            raise PortalError(404, "That person is not on your team.")
        del members[email]
    elif email not in members:
        if len(members) >= MAX_MEMBERS:
            raise PortalError(409, f"A business has at most {MAX_MEMBERS} people.")
        if len((leads.store().get(_member_key(email)) or {}).get("clients") or []) >= MAX_CLIENTS_PER_PERSON:
            raise PortalError(409, "This person cannot be added. Ask Margdarshak.")
        members[email] = "staff"
    before = client.get("members") or {}
    if members != before:
        item = {**client, "members": members, "updated_at": now}
        _write(item, client)
        _follow_members(client["id"], before, members, now)
        portal.log("lead_client_staff_removed" if remove else "lead_client_staff_added", client=client["id"],
                   user=user.get("sub", ""), person=person_id(email))
        client = item
    return {"members": client_view(client)["members"], "max": MAX_MEMBERS}


def client_messages(user, query_client, now):
    """What visitors wrote with the Feedback form on this business's sites (site_feedback.py): this business's sites only."""
    client, _ = _pick(user, query_client)
    out = []
    for slug in client.get("sites") or []:
        item = leads.site_item(slug)
        for row in site_feedback.student_list(item, now)["items"] if item else []:
            out.append({k: row[k] for k in ("id", "type", "area", "summary", "details", "created_at", "done")} | {"site": slug})
    out.sort(key=lambda m: (m["done"], -m["created_at"]))
    return {"messages": out[:PAGE], "total": len(out)}


def client_message_done(user, query_client, mid, body, now):
    client, _ = _pick(user, query_client)
    slug = (body or {}).get("site") if isinstance(body, dict) else None
    if slug not in (client.get("sites") or []) or not isinstance((body or {}).get("done"), bool):
        raise PortalError(400, "Say which site, and done true or false.")
    site_feedback.mark_done(mid, now, slug=slug, done=body["done"])
    portal.log("lead_client_message_done", client=client["id"], user=user.get("sub", ""), done=body["done"])
    return {"id": mid, "done": body["done"]}


def client_route(method, path, body, query, event, now):
    """/api/client/login/config (GET), /api/client/login (POST), /api/client/leads (GET, POST), /api/client/insights (GET), /api/client/leads/export (GET),
    /api/client/leads/<lead id> (POST), /api/client/members (GET, POST), /api/client/members/remove (POST), /api/client/messages (GET, and POST <id>), /api/client/bots (GET), /api/client/chat (POST: try a bot, client_chat.py). Everything but the two login routes needs a client session. Returns (status, data) or None."""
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
    if (method, path) == ("GET", "/api/client/bots"):
        import client_chat
        mine = memberships(user)
        member = bool(mine)
        try:
            found = client_chat.bots(user["email"])
        except PortalError:
            if not member:
                raise
            found = []  # the leads screen must open even when the chat worker does not answer
        return 200, {"email": user["email"], "bots": found, "leads": member, "website": any(c.get("sites") for c, _ in mine)}
    if (method, path) == ("POST", "/api/client/chat"):
        import client_chat
        return 200, client_chat.chat(user, body, now)
    if (method, path) == ("GET", "/api/client/messages"):
        return 200, client_messages(user, query.get("client"), now)
    message = re.fullmatch(r"/api/client/messages/([0-9a-f]{16})", path)
    if message and method == "POST":
        return 200, client_message_done(user, query.get("client"), message.group(1), body, now)
    if (method, path) == ("GET", "/api/client/members"):
        return 200, team_list(user, query.get("client"))
    if method == "POST" and path in ("/api/client/members", "/api/client/members/remove"):
        return 200, team_change(user, query.get("client"), body, path.endswith("/remove"), now)
    if (method, path) == ("GET", "/api/client/leads"):
        return 200, client_list(user, query, now)
    if (method, path) == ("POST", "/api/client/leads"):
        out = client_add(user, query.get("client"), body, now)
        return (201 if out["outcome"] == "new" else 200), out
    if (method, path) == ("GET", "/api/client/insights"):
        return 200, client_insights(user, query, now)
    if (method, path) == ("GET", "/api/client/leads/export"):
        return 200, client_export(user, query, now)
    one = re.fullmatch(r"/api/client/leads/([a-z0-9~-]{1,60})", path)
    if one and method == "POST" and one.group(1) != "export":
        return 200, {"lead": client_update(user, query, one.group(1), body, now)}
    return None
