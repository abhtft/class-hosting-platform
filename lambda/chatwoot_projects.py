"""Projects for Studio, on the Chatwoot admin API (standard library only; the stores are the adapter's own table, see chatwoot_store.py).

A project is a business (a tenant). Its people live on the tenant item itself (`members`: [{email, role}], `name`, and their own revision `members_rev`), so there is one source of truth. The people have a
revision of their own because the tenant's `rev` also moves when an agent is added, which must not make a screen of people stale. Studio reaches
every project with ONE key, the **gateway key** (a tenant item with `gateway: true`, made by `tools/chatwoot_ctl.py create-gateway`), and tells the platform who is asking with three headers:

  X-Studio-User      the Google-verified e-mail of the signed-in person (Studio checked it; the platform trusts the gateway key as it trusts a service key)
  X-Studio-Operator  "1" when that person runs Studio (OWNER_EMAILS)
  X-Studio-Project   the tenant id the call is for

The platform enforces MEMBERSHIP on every call (a stranger and a missing project are the same 404), so a removed person is out at once and a bug in Studio cannot open one project to a
person of another. Roles (viewer, editor, owner) are Studio's policy; the platform checks only that the people routes are used by an owner (or an operator).

Routes (gateway key only; everything else under /admin works for the gateway too, as the target tenant, after the membership check):
  GET  /admin/projects                       the projects of the caller (an operator: every managed project)
  POST /admin/projects                       operator: {"id", "name", "members"} makes a tenant with no key of its own
  GET  /admin/projects/{id}                  the caller's role there; the people and revision, for owners and operators
  PUT  /admin/projects/{id}/members          owner or operator: {"members", "expected_rev", "name"?}; 20 changes an hour, 50 people
  PUT  /admin/projects/{id}/cap              operator: {"cap_usd"}: the most the business may spend a month on answers
  POST /admin/notify/request                 any signed-in person: {"business"}: e-mail the operators (the alert topic) that a request waits; at most 20 a day
Under any key (the tenant's own or the gateway's):
  GET  /admin/usage                          this month's spend, the cap, the percent, a warning from 80 percent
  GET  /admin/audit                          the last changes made through Studio (who, what, which agent), newest first

The admin function may not scan or query, so two small index items list projects: `projidx#all` and `userproj#<hash of the e-mail>`. The tenant item is the truth; an index entry that is stale
is re-checked against it. Audit items (`audit#<tenant>#<yyyymm>`) hold the last 200 changes of a month and expire after 400 days; reads, tests and runs are not recorded. E-mails are kept in the
audit item and the members, never in a log line.
"""
import hashlib
import os
import re
import time

import chatwoot_registry as reg

ROLES = ("viewer", "editor", "owner")
EMAIL = re.compile(r"[^@\s]{1,64}@[^@\s]{1,120}\.[^@\s]{2,20}")
MAX_MEMBERS = 50
MAX_NAME = 60
CHANGES_PER_HOUR = 20
MAX_EVENTS = 200
AUDIT_DAYS = 400
WARN_PERCENT = 80
LIST_LIMIT = 100
INDEX_MAX = 500
NOTIFY_PER_DAY = 20
ALL_INDEX = "projidx#all"
_ID = reg.TENANT_ID.pattern
LIST = re.compile(r"/admin/projects")
ONE = re.compile(rf"/admin/projects/({_ID})")
MEMBERS = re.compile(rf"/admin/projects/({_ID})/members")
CAP = re.compile(rf"/admin/projects/({_ID})/cap")
NOTIFY = re.compile(r"/admin/notify/request")


def problem(status, code, message):
    return status, {"error": code, "message": message}


def log(what, **details):
    import json
    print(json.dumps({"chatwoot_projects": what, **details}))


# ---------- who is asking ----------

def actor_from(headers):
    """{"email", "operator", "role_hint"} from the Studio headers, or None when the e-mail is missing or not an e-mail. `role_hint` is Studio's word for the audit only."""
    email = (headers.get("x-studio-user") or "").strip().lower()
    if not EMAIL.fullmatch(email):
        return None
    hint = (headers.get("x-studio-role") or "").strip().lower()
    return {"email": email, "operator": (headers.get("x-studio-operator") or "").strip() == "1", "role_hint": hint if hint in ROLES else None}


def role_of(tenant, email):
    for member in tenant.get("members") or []:
        if isinstance(member, dict) and member.get("email") == email and member.get("role") in ROLES:
            return member["role"]
    return None


def access(tenant, actor):
    """(role, via) the caller holds in this tenant, or None. via: member, or support (an operator opening a project they are not listed in). A gateway or a disabled tenant is nobody's project."""
    if not isinstance(tenant, dict) or tenant.get("enabled") is not True or tenant.get("gateway") is True:
        return None
    role = role_of(tenant, actor["email"])
    if role:
        return role, "member"
    return ("owner", "support") if actor["operator"] else None


def user_index_key(email):
    return "userproj#" + hashlib.sha256(email.lower().encode()).hexdigest()[:24]


def view(tenant, acc):
    role, via = acc
    out = {"id": tenant["tenant_id"], "name": tenant.get("name") or tenant["tenant_id"], "rev": tenant.get("members_rev", 0), "you": {"role": role, "via": via}, "managed": bool(tenant.get("managed"))}
    if role == "owner":  # owners and operators see the people; everyone else sees only their own role
        out["members"] = [m for m in tenant.get("members") or [] if isinstance(m, dict)]
    return out


# ---------- validation ----------

def clean_members(members, needs_owner=True):
    if not isinstance(members, list):
        raise reg.Invalid("Members must be a list of e-mail and role.")
    if len(members) > MAX_MEMBERS:
        raise reg.Invalid(f"A project can have up to {MAX_MEMBERS} people.")
    out, seen = [], set()
    for item in members:
        email = str(item.get("email") or "").strip().lower() if isinstance(item, dict) else ""
        role = item.get("role") if isinstance(item, dict) else None
        if not EMAIL.fullmatch(email):
            raise reg.Invalid("One of the e-mail addresses is not valid.")
        if role not in ROLES:
            raise reg.Invalid("Each person needs a role: viewer, editor or owner.")
        if email in seen:
            raise reg.Invalid("The same e-mail address is listed twice.")
        seen.add(email)
        out.append({"email": email, "role": role})
    if needs_owner and not any(item["role"] == "owner" for item in out):
        raise reg.Invalid("A project needs at least one owner.")
    return out


def clean_name(name):
    name = str(name or "").strip()
    if not name or len(name) > MAX_NAME:
        raise reg.Invalid(f"Give the project a name of up to {MAX_NAME} characters.")
    return name


def unknown_fields(body, allowed):
    extra = sorted(set(body) - set(allowed))
    if extra:
        raise reg.Invalid(f"Unknown field: {extra[0]}.")


# ---------- the indexes (the function cannot scan) ----------

def index_set(store, key, tenant_id, present, now):
    """Add or remove one id in an index item. Optimistic: a few tries, then False (logged by the caller; the tenant item stays the truth)."""
    for _ in range(4):
        item = store.get(key)
        ids = [i for i in (item or {}).get("ids", []) if isinstance(i, str)]
        if (tenant_id in ids) == present:
            return True
        ids = sorted(set(ids) | {tenant_id})[:INDEX_MAX] if present else [i for i in ids if i != tenant_id]
        fresh = {"ids": ids, "rev": (item["rev"] + 1) if item else 1, "updated_at": now}
        if (store.replace_if(key, fresh, "rev", item["rev"]) if item else store.claim(key, fresh)):
            return True
    return False


def index_members(store, tenant_id, added, removed, now):
    stale = 0
    if not index_set(store, ALL_INDEX, tenant_id, True, now):
        stale += 1
    for email in added:
        stale += 0 if index_set(store, user_index_key(email), tenant_id, True, now) else 1
    for email in removed:
        stale += 0 if index_set(store, user_index_key(email), tenant_id, False, now) else 1
    if stale:
        log("index_stale", tenant=tenant_id, entries=stale)


# ---------- the audit trail ----------

def audit_key(tenant_id, now):
    return f"audit#{tenant_id}#{time.strftime('%Y%m', time.gmtime(now))}"


def classify(method, path):
    """(what, target agent or None) for a change worth recording, else None. Reads, tests, runs and the like are not recorded."""
    parts = [p for p in path.split("/") if p][1:]  # drop "admin"
    if not parts:
        return None
    head = parts[0]
    if head == "agents" and len(parts) >= 2:
        name, rest = parts[1], parts[2:]
        if not rest:
            return {"PUT": ("agent.update", name), "DELETE": ("agent.switch_off", name)}.get(method)
        if rest[0] == "versions" and len(rest) == 2:
            return {"PUT": ("version.publish", name), "DELETE": ("version.retire", name)}.get(method)
        table = {("POST", "live"): "version.make_live", ("PUT", "suite"): "tests.save", ("PUT", "routing-tests"): "routing.save", ("PUT", "connection"): "connection.change",
                 ("POST", "teach"): "teach.open"}
        if rest == ["sheet", "confirm"] and method == "POST":
            return "sheet.link", name
        if len(rest) == 1 and (method, rest[0]) in table:
            return table[(method, rest[0])], name
        if rest[0] == "media" and rest[1:] == ["upload-url"] and method == "POST":
            return "media.upload", name
        if rest[0] == "teach" and len(rest) == 3 and method == "POST" and rest[2] == "revoke":
            return "teach.revoke", name
        if rest[0] == "teach" and len(rest) == 3 and method == "PUT" and rest[2] == "proposal":
            return "teach.decide", name
        if rest[0] == "leads" and len(rest) == 2 and method == "DELETE":
            return "lead.delete", name
        return None
    if head == "books":
        if method == "POST" and parts[1:] == ["upload-url"]:
            return "book.upload", None
        if method == "POST" and len(parts) == 3 and parts[2] == "start":
            return "book.read", None
        if method == "DELETE" and len(parts) == 3 and parts[1] == "shelves":
            return "shelf.remove", None
        if method == "DELETE" and len(parts) == 3 and parts[1] not in ("shelves", "pending"):
            return "book.remove", None
    if head == "connections":
        if method == "POST" and len(parts) == 1:
            return "connection.create", None
        if method == "POST" and len(parts) == 3 and parts[2] == "confirm":
            return "connection.link", parts[1]
        return None
    if head == "tools":
        if method == "POST" and len(parts) == 1:
            return "tool.create", None
        if method == "DELETE" and len(parts) == 2:
            return "tool.delete", parts[1]
        if method == "POST" and len(parts) == 3:
            act = {"revisions": "tool.revise", "live": "tool.make_live", "pause": "tool.pause"}.get(parts[2])
            if act:
                return act, parts[1]
    if head == "media":
        if method == "POST" and parts[1:] == ["upload-url"]:
            return "media.upload", None
        if method == "PUT" and len(parts) == 1:
            return "media.save", None
    if head == "jobs" and method == "POST" and len(parts) == 1:  # a workflow engine job (workflow_engine.py)
        return "job.create", None
    return None


def record(store, tenant_id, actor, role, what, target, now):
    """Append one change to the month's audit item. Best effort: a trail that cannot be written is logged and never fails the change."""
    event = {"at": now, "who": actor["email"], "role": role or actor.get("role_hint") or "key", "what": what}
    if target:
        event["target"] = target
    key = audit_key(tenant_id, now)
    try:
        for _ in range(3):
            item = store.get(key)
            events = (list((item or {}).get("events") or []) + [event])[-MAX_EVENTS:]
            fresh = {"events": events, "rev": (item["rev"] + 1) if item else 1, "ttl": now + AUDIT_DAYS * 86400}
            if (store.replace_if(key, fresh, "rev", item["rev"]) if item else store.claim(key, fresh)):
                return True
    except Exception as error:  # never fail the change because the trail could not be written
        log("audit_failed", tenant=tenant_id, error=type(error).__name__)
        return False
    log("audit_busy", tenant=tenant_id)
    return False


def audit_view(store, tenant_id, now, limit=100):
    """The recent changes, newest first: this month and the one before."""
    month = time.gmtime(now)
    previous = time.gmtime(now - 31 * 86400)
    events = []
    for stamp in (previous, month):
        item = store.get(f"audit#{tenant_id}#{time.strftime('%Y%m', stamp)}")
        events.extend(e for e in (item or {}).get("events", []) if isinstance(e, dict))
    events.sort(key=lambda e: e.get("at", 0), reverse=True)
    return 200, {"events": events[:limit]}


# ---------- spending ----------

def usage_view(store, tenant, now):
    import chatwoot_api as api  # the cap and the counter are the ones the bot enforces
    spent = store.usage(api.usage_key(tenant["tenant_id"], now))
    cap = api.monthly_cap_micro(tenant)
    percent = (100 if spent > 0 else 0) if cap == 0 else min(999, int(spent * 100 / cap))
    return 200, {"month": time.strftime("%Y%m", time.gmtime(now)), "spent_micro": spent, "cap_micro": cap, "percent": percent, "warn": percent >= WARN_PERCENT, "stopped": spent >= cap}


# ---------- telling the operators that a request waits ----------

def publish(subject, message):
    """Send to the alert topic the operators already receive. False when the stack has none (no alert e-mail set)."""
    topic = os.environ.get("ALERTS_TOPIC_ARN", "")
    if not topic:
        return False
    import boto3
    boto3.client("sns").publish(TopicArn=topic, Subject=subject, Message=message)
    return True


def notify_request(store, actor, body, now):
    """A person who has no project yet asked Studio for an agent: e-mail the operators. Best effort and capped a day, so a flood of new accounts cannot flood a mailbox."""
    unknown_fields(body, ("business",))
    business = " ".join(str(body.get("business") or "").split())[:MAX_NAME]  # one line: the text comes from a stranger
    if not business:
        raise reg.Invalid("business is required.")
    key = f"projidx#notify#{time.strftime('%Y%m%d', time.gmtime(now))}"  # under the index prefix: the same narrow permission
    item = store.get(key)
    count = (item or {}).get("count", 0)
    if count >= NOTIFY_PER_DAY:
        return 200, {"sent": False, "why": "daily_limit"}
    fresh = {"count": count + 1, "rev": (item["rev"] + 1) if item else 1, "ttl": now + 3 * 86400}
    if not (store.replace_if(key, fresh, "rev", item["rev"]) if item else store.claim(key, fresh)):
        return 200, {"sent": False, "why": "busy"}
    text = ("A new agent request is waiting in Agent Studio.\n\n"
            f"From: {actor['email']}\nBusiness: {business}\n\n"
            "Open Studio, then Requests, to approve or reject it.")
    try:
        sent = publish("Agent Studio: new agent request", text)
    except Exception as error:  # the request is saved in Studio whatever happens here
        log("notify_failed", error=type(error).__name__)
        return 200, {"sent": False, "why": "failed"}
    log("notified", sent=bool(sent))
    return 200, {"sent": bool(sent)}


# ---------- the routes ----------

def _tenant(store, tenant_id):
    tenant = store.get(reg.tenant_key(tenant_id)) if reg.TENANT_ID.fullmatch(tenant_id or "") else None
    return tenant if isinstance(tenant, dict) and tenant.get("tenant_id") == tenant_id else None


def list_projects(store, actor):
    if actor["operator"]:
        ids = (store.get(ALL_INDEX) or {}).get("ids", [])
    else:
        ids = (store.get(user_index_key(actor["email"])) or {}).get("ids", [])
    out = []
    for tenant_id in [i for i in ids if isinstance(i, str)][:LIST_LIMIT]:
        tenant = _tenant(store, tenant_id)
        acc = access(tenant, actor)
        if acc:
            out.append(view(tenant, acc))
    return 200, {"projects": out}


def create_project(store, actor, body, now):
    if not actor["operator"]:
        return problem(403, "not_allowed", "Only the people who run Studio may create a project.")
    unknown_fields(body, ("id", "name", "members"))
    tenant_id = str(body.get("id") or "").strip().lower()
    if not reg.TENANT_ID.fullmatch(tenant_id):
        raise reg.Invalid("A project id is 1 to 30 lowercase letters, digits or '-', starting with a letter or a digit.")
    item = {"tenant_id": tenant_id, "name": clean_name(body.get("name")), "enabled": True, "agents": [], "rev": 1, "members_rev": 1, "created_at": now, "managed": True,
            "members": clean_members(body.get("members")), "created_by": actor["email"]}  # no key_hash: only the gateway reaches it
    if not store.claim(reg.tenant_key(tenant_id), item):
        return problem(409, "exists", "A project with this id already exists.")
    index_members(store, tenant_id, [m["email"] for m in item["members"]], [], now)
    record(store, tenant_id, actor, "owner", "project.create", None, now)
    log("created", tenant=tenant_id, members=len(item["members"]))
    return 201, {"project": view(item, ("owner", "support"))}


def get_project(store, actor, tenant_id):
    tenant = _tenant(store, tenant_id)
    acc = access(tenant, actor)
    if acc is None:
        return problem(404, "not_found", "No such project.")
    return 200, {"project": view(tenant, acc)}


def set_members(store, actor, tenant_id, body, now):
    tenant = _tenant(store, tenant_id)
    acc = access(tenant, actor)
    if acc is None:
        return problem(404, "not_found", "No such project.")
    if acc[0] != "owner":
        return problem(403, "not_allowed", "Only an owner of this project may change its people.")
    unknown_fields(body, ("members", "expected_rev", "name"))
    expected = body.get("expected_rev")
    if not isinstance(expected, int) or isinstance(expected, bool):
        raise reg.Invalid("Send expected_rev, the revision you read.")
    if expected != tenant.get("members_rev", 0):
        return problem(409, "changed", "The project was changed since you read it. Reload and try again.")
    recent = [t for t in tenant.get("member_changes") or [] if isinstance(t, int) and t > now - 3600]
    if len(recent) >= CHANGES_PER_HOUR:
        return problem(429, "too_many_changes", f"The people of a project can be changed {CHANGES_PER_HOUR} times an hour. Try again later.")
    members = clean_members(body.get("members"))
    name = tenant.get("name") if body.get("name") is None else clean_name(body.get("name"))
    fresh = {**tenant, "members": members, "name": name, "member_changes": recent + [now], "managed": True, "members_rev": tenant.get("members_rev", 0) + 1, "rev": tenant["rev"] + 1, "updated_at": now}
    if not store.replace_if(reg.tenant_key(tenant_id), fresh, "rev", tenant["rev"]):
        return problem(409, "changed", "The project was changed since you read it. Reload and try again.")
    before = {m["email"] for m in tenant.get("members") or [] if isinstance(m, dict) and m.get("email")}
    after = {m["email"] for m in members}
    index_members(store, tenant_id, sorted(after - before), sorted(before - after), now)
    record(store, tenant_id, actor, acc[0], "members.change", None, now)
    log("members_changed", tenant=tenant_id, members=len(members), rev=fresh["members_rev"])
    return 200, {"project": view(fresh, acc)}


def set_cap(store, actor, tenant_id, body, now):
    if not actor["operator"]:
        return problem(403, "not_allowed", "Only the people who run Studio may set a spending cap.")
    tenant = _tenant(store, tenant_id)
    if tenant is None or tenant.get("gateway") is True:
        return problem(404, "not_found", "No such project.")
    unknown_fields(body, ("cap_usd",))
    usd = body.get("cap_usd")
    if isinstance(usd, bool) or not isinstance(usd, (int, float)) or not 0 <= usd <= 100000:
        raise reg.Invalid("The cap is a number of US dollars a month, from 0 to 100000 (0 stops all answers).")
    fresh = {**tenant, "monthly_cap_micro": int(round(usd * 1000000)), "rev": tenant.get("rev", 0) + 1, "updated_at": now}
    if not store.replace_if(reg.tenant_key(tenant_id), fresh, "rev", tenant.get("rev", 0)):
        return problem(409, "changed", "The project was changed at the same moment. Try again.")
    record(store, tenant_id, actor, "owner", "cap.set", None, now)
    return 200, {"cap_micro": fresh["monthly_cap_micro"]}


def route(store, actor, method, path, read_body, now):
    """The gateway's own routes, or None when the path is not one of them. `read_body` gives the parsed JSON body when a route needs it."""
    if NOTIFY.fullmatch(path):
        return notify_request(store, actor, read_body(), now) if method == "POST" else problem(405, "method_not_allowed", "Use POST.")
    if LIST.fullmatch(path):
        if method == "GET":
            return list_projects(store, actor)
        if method == "POST":
            return create_project(store, actor, read_body(), now)
        return problem(405, "method_not_allowed", "Use GET or POST.")
    found = ONE.fullmatch(path)
    if found:
        return get_project(store, actor, found.group(1)) if method == "GET" else problem(405, "method_not_allowed", "Use GET.")
    found = MEMBERS.fullmatch(path)
    if found:
        return set_members(store, actor, found.group(1), read_body(), now) if method == "PUT" else problem(405, "method_not_allowed", "Use PUT.")
    found = CAP.fullmatch(path)
    if found:
        return set_cap(store, actor, found.group(1), read_body(), now) if method == "PUT" else problem(405, "method_not_allowed", "Use PUT.")
    return None
