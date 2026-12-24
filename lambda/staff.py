"""The owner and up to five admins of the teacher portal (docs/ADMINS.md, feature F-admin-emails).

The owner is today's username and password login, with full control of everything. The owner may also set an owner e-mail address: it is shown
at the top of the Admins list and may sign in with Google, straight into the owner view (the password login stays as the backup, and the
password is still needed to add or remove an admin). Admins are e-mail addresses that sign in with Google through the platform's own sign-in
client (the one the student Google sign-in uses). They see and work every project, request, lead and Inbox item; a short list of risky actions
stays the owner's (OWNER_ONLY below).

Everything here is behind the deploy switch staff.enabled (stack parameter StaffEnabled), off by default. While it is off the portal behaves
exactly as before: only the teacher session opens the admin routes, and the routes below answer 404.

Records in the one tokens table:
  staffcfg#owner      the owner's e-mail address: email, set_at.
  staff#<email>       one admin: email, role ("admin"), added_by, added_at, first_signin_at, last_signin_at.
  staffpass#<random>  a one-use pass for one change, made after the owner types the password: action, target, expires_at (5 minutes).
  act#<time>#<rand>   the activity record: at, by ("owner" | "admin"), who, action ("POST /api/admin/tokens/{id}/extend"), target (a site
                      slug when there is one), ttl (staff.activityDays).

Sessions: an admin holds a session of its own role, "admin", whose subject is the address; every request reads the admin's record again, so
removing an admin stops them at their next click. The owner's Google sign-in gives a teacher session marked with a short hash of the owner
address ("g"): it stops working when the owner address changes or the switch is turned off. Logs carry a short hash, never an address.
"""
import hashlib
import os
import re
import secrets

import platform_settings
import portal
from portal import PortalError, db

OWNER_KEY = "staffcfg#owner"
ADMIN_PREFIX = "staff#"
PASS_PREFIX = "staffpass#"
ACTIVITY_PREFIX = "act#"
SEQ_KEY = "staffcfg#seq"
MAX_ADMINS = platform_settings.value("staff.maxAdmins")
ACTIVITY_SECONDS = platform_settings.value("staff.activityDays") * 86400
ADMIN_SESSION_SECONDS = platform_settings.hours("sessions.adminHours")
PASS_SECONDS = 300  # the plan's 5-minute pass for one change (decision 9)
ACTIONS = ("add", "remove", "owner")

# What only the owner may do (the plan's section 2). Everything else under /api/admin/ is open to admins too.
OWNER_ONLY = [
    (r"GET|POST", r"/api/admin/tokens/[0-9a-f]{64}/(revoke|token|token/new|backend/logs|student-session|storage/clear|knowledge/clear|traces/clear|playground/delete|extras-cap|move-to-user)"),
    (r"POST", r"/api/admin/tokens/[0-9a-f]{64}/extras/[^/]+/revoke"),
    (r"POST", r"/api/admin/extras/(class-cap|email-sender)"),
    (r"POST", r"/api/admin/tokens/[0-9a-f]{64}/store"),  # what the public store shows, and which client is named there
    (r"POST", r"/api/admin/leads/forget"),
    (r"GET", r"/api/admin/leads/export"),
    (r"DELETE", r"/api/admin/leads/[A-Za-z0-9_-]+"),  # deleting a lead takes it from the business too
    (r"POST", r"/api/admin/leads/clients"),  # making a business (and naming its owner) and deleting one
    (r"DELETE", r"/api/admin/leads/clients/[a-z0-9-]+"),
    (r"[A-Z]+", r"/api/admin/exports(/.*)?"),
    (r"[A-Z]+", r"/api/admin/identity(/.*)?"),
    (r"GET", r"/api/admin/traces/export"),
    (r"DELETE", r"/api/admin/traces/.*"),
    (r"DELETE", r"/api/admin/knowledge/.*"),
    (r"POST", r"/api/admin/worker/(start|stop|settings)"),
    (r"[A-Z]+", r"/api/admin/staff(/(pass|admins|admins/remove|owner|activity))?"),
]
_OWNER_ONLY = [(re.compile(m), re.compile(p)) for m, p in OWNER_ONLY]
_HEX_ID = re.compile(r"/[0-9a-f]{16,64}(?=/|$)")

# tests replace these: publish(subject, message) sends the alert e-mail; ensure(portal_url) makes the platform's sign-in client
publish = None
ensure = None


def enabled():
    return platform_settings.value("staff.enabled") == "true"


def email_hash(email):
    """The short form used in logs and inside the owner's Google session. Never the address itself."""
    return hashlib.sha256(str(email or "").encode()).hexdigest()[:16]


def clean_email(value):
    import identity
    email = str(value or "").strip().lower()
    if not identity.EMAIL_RE.match(email):
        raise PortalError(400, "Type a full e-mail address, for example name and then your domain.")
    return email


def get_owner():
    return db().get(OWNER_KEY)


def get_admin(email):
    return db().get(ADMIN_PREFIX + email) if email else None


def list_admins():
    return sorted(db().list_prefix(ADMIN_PREFIX), key=lambda a: a.get("added_at", 0))


def owner_only(method, path):
    return any(m.fullmatch(method) and p.fullmatch(path) for m, p in _OWNER_ONLY)


def current(event, now):
    """Who is calling an admin route: {"role": "owner"|"admin", "name", "label"}. Raises 401 when nobody valid is signed in.

    With the switch off this is exactly the old check: a teacher session or nothing."""
    try:
        data = portal.verify_session_data("teacher", event, now)
    except PortalError as first:
        if not enabled():
            raise
        try:
            data = portal.verify_session_data("admin", event, now)
        except PortalError:
            raise first
        record = get_admin(data.get("s"))
        if not record:
            raise PortalError(401, "Your admin access has ended. Ask the owner if this is a mistake.")
        return {"role": "admin", "name": record["email"], "label": record["email"].split("@")[0]}
    marked = data.get("g")
    if marked is not None:  # the owner signed in with Google: only while the switch is on and the owner address is still this one
        owner = get_owner()
        if not enabled() or not owner or email_hash(owner.get("email")) != marked:
            raise PortalError(401, "Please sign in again.")
    return {"role": "owner", "name": data["s"], "label": data["s"]}


def check_route(actor, method, path):
    if actor["role"] != "owner" and owner_only(method, path):
        raise PortalError(403, "Only the owner can do this.")


# ---------- alerts and the activity record ----------
def alert(subject, message):
    """One e-mail through the platform's alerts topic. Never fails the request."""
    try:
        if publish:
            publish(subject, message)
            return True
        topic = os.environ.get("ALERTS_TOPIC_ARN", "")
        if not topic:
            return False
        import boto3
        boto3.client("sns").publish(TopicArn=topic, Subject=subject[:99], Message=message)
        return True
    except Exception as error:  # an e-mail must never stop the change
        portal.log("staff_alert_failed", error=type(error).__name__)
        return False


def action_name(method, path):
    return f"{method} {_HEX_ID.sub('/{id}', path)}"


def record(actor, action, now, target=""):
    """Write one activity entry. who is the owner's username or the admin's address; logs get only the role."""
    # a shared sequence keeps entries of the same second in the order they happened
    seq = db().counter_add(SEQ_KEY, 1, now=now) or 0
    entry = {"pk": f"{ACTIVITY_PREFIX}{int(now):010d}#{int(seq):012d}", "at": int(now), "by": actor["role"], "who": actor["name"],
             "action": str(action)[:160], "target": str(target or "")[:80], "ttl": int(now) + ACTIVITY_SECONDS}
    db().put(entry)
    return entry


def record_route(actor, method, path, now):
    """Called by the portal after a successful change on an admin route (not for reads, and not for this module's own routes)."""
    if path.startswith("/api/admin/staff"):
        return None
    target = ""
    found = re.search(r"/api/admin/tokens/([0-9a-f]{64})", path)
    if found:
        item = db().get("tok#" + found.group(1))
        target = (item or {}).get("slug", "")
    return record(actor, action_name(method, path), now, target)


def record_read(actor, method, path, now):
    """The few reads that are recorded: opening a project's backend keys, because those values can open other services (portal.py)."""
    if enabled():
        record_route(actor, method, path, now)


def activity(params, now):
    entries = [e for e in db().list_prefix(ACTIVITY_PREFIX) if e.get("ttl", now + 1) > now]
    entries.sort(key=lambda e: e["pk"], reverse=True)
    before = str((params or {}).get("before") or "")
    if before:
        entries = [e for e in entries if e["pk"] < before]
    try:
        limit = max(1, min(200, int((params or {}).get("limit") or 50)))
    except ValueError:
        limit = 50
    page = entries[:limit]
    return {"entries": [{"id": e["pk"], "at": e["at"], "by": e["by"], "who": e.get("who", ""), "action": e["action"], "target": e.get("target", "")}
                        for e in page],
            "next": page[-1]["pk"] if len(entries) > limit else None}


# ---------- the owner's password pass ----------
def make_pass(body, event, now):
    """The owner types the password; the answer is a pass for one change (add, remove or owner) to one address, for 5 minutes.
    The password check is the teacher login itself, so a wrong password counts toward the same lockout."""
    action = body.get("action")
    if action not in ACTIONS:
        raise PortalError(400, "action must be add, remove or owner.")
    target = clean_email(body.get("target"))
    cfg = portal.require_teacher_config()
    portal.teacher_login({"username": cfg["username"], "password": str(body.get("password", ""))}, event, now)  # raises on a wrong password
    key = PASS_PREFIX + secrets.token_urlsafe(24)
    db().put({"pk": key, "state": "open", "action": action, "target": target, "expires_at": now + PASS_SECONDS, "ttl": now + PASS_SECONDS + 3600})
    return {"pass": key[len(PASS_PREFIX):], "expires_at": now + PASS_SECONDS}


def use_pass(body, action, target, now):
    value = str(body.get("pass") or "")
    record_ = db().get(PASS_PREFIX + value) if re.fullmatch(r"[A-Za-z0-9_-]{20,64}", value) else None
    if not record_ or record_.get("expires_at", 0) <= now or record_.get("action") != action or record_.get("target") != target:
        raise PortalError(403, "Confirm with your password again. The pass is missing, used, expired or for another change.")
    if not db().replace_if({**record_, "state": "used"}, "state", "open"):  # one use, even for two requests at once
        raise PortalError(403, "Confirm with your password again. The pass is missing, used, expired or for another change.")


# ---------- the owner's changes ----------
def admin_view(a):
    return {"email": a["email"], "role": "admin", "added_at": a.get("added_at"), "added_by": a.get("added_by", ""),
            "first_signin_at": a.get("first_signin_at"), "last_signin_at": a.get("last_signin_at")}


def overview():
    import auth
    owner = get_owner()
    return {"enabled": True, "owner": {"email": owner["email"], "role": "owner", "set_at": owner.get("set_at")} if owner else None,
            "admins": [admin_view(a) for a in list_admins()], "max_admins": MAX_ADMINS, "google_ready": bool(auth.portal_signin_info())}


def add_admin(actor, body, now):
    email = clean_email(body.get("email"))
    use_pass(body, "add", email, now)
    owner = get_owner()
    if owner and owner.get("email") == email:
        raise PortalError(409, "That is the owner address. The owner already has full control.")
    if get_admin(email):
        raise PortalError(409, "That address is already an admin.")
    if len(list_admins()) >= MAX_ADMINS:
        raise PortalError(409, f"There are already {MAX_ADMINS} admins. Remove one first.")
    item = {"pk": ADMIN_PREFIX + email, "email": email, "role": "admin", "added_by": actor["name"], "added_at": now}
    if not db().put(item, if_absent=True):
        raise PortalError(409, "That address is already an admin.")
    record(actor, "admin added", now, email)
    alert("Admin console: an admin was added", f"{email} was added as an admin of your admin console. If you did not do this, sign in, "
          "remove the address and change your password.")
    portal.log("staff_admin_added", who=email_hash(email))
    return admin_view(item)


def remove_admin(actor, body, now):
    email = clean_email(body.get("email"))
    use_pass(body, "remove", email, now)
    if not get_admin(email):
        raise PortalError(404, "That address is not an admin.")
    db().delete(ADMIN_PREFIX + email)
    record(actor, "admin removed", now, email)
    alert("Admin console: an admin was removed", f"{email} is no longer an admin of your admin console. Their access ended at their next click.")
    portal.log("staff_admin_removed", who=email_hash(email))
    return {"removed": email}


def set_owner(actor, body, now):
    email = clean_email(body.get("email"))
    use_pass(body, "owner", email, now)
    if get_admin(email):
        raise PortalError(409, "That address is an admin. Remove it from the admins first.")
    portal_url = body.get("portal_url")
    if portal_url:  # make sure the platform's Google sign-in client exists, so the owner and admins can use it
        import identity
        url = identity.check_portal_url(portal_url)
        if ensure:
            ensure(url)
        else:
            import auth
            auth.ensure_portal_client(url)
    db().put({"pk": OWNER_KEY, "email": email, "set_at": now})
    record(actor, "owner e-mail set", now, email)
    alert("Admin console: the owner e-mail changed", f"The owner e-mail of your admin console is now {email}. It can sign in with Google as the owner.")
    portal.log("staff_owner_set", who=email_hash(email))
    return overview()["owner"]


def admin_route(method, path, body, event, actor, now):
    """/api/admin/staff... Returns (status, data), or None for an unknown route. The portal has already applied the owner-only rule."""
    if (method, path) == ("GET", "/api/admin/staff/me"):
        return 200, {"role": actor["role"], "name": actor["name"], "enabled": enabled(),
                     "owner_only": [p for _, p in OWNER_ONLY] if actor["role"] != "owner" else []}
    if not path.startswith("/api/admin/staff"):
        return None
    if not enabled():
        return 404, {"error": "Admins are not switched on for this platform (stack parameter StaffEnabled)."}
    if (method, path) == ("GET", "/api/admin/staff"):
        return 200, overview()
    if (method, path) == ("GET", "/api/admin/staff/activity"):
        return 200, activity(event.get("queryStringParameters") or {}, now)
    if (method, path) == ("POST", "/api/admin/staff/pass"):
        return 200, make_pass(body, event, now)
    if (method, path) == ("POST", "/api/admin/staff/admins"):
        return 201, {"admin": add_admin(actor, body, now), **overview()}
    if (method, path) == ("POST", "/api/admin/staff/admins/remove"):
        return 200, {**remove_admin(actor, body, now), **overview()}
    if (method, path) == ("POST", "/api/admin/staff/owner"):
        set_owner(actor, body, now)
        return 200, overview()
    return None


# ---------- sign-in with Google for the owner and admins ----------
def google_config():
    """Public: whether the teacher sign-in page shows Sign in with Google (admins), and what it needs to start. Holds no secret."""
    import auth
    info = auth.portal_signin_info() if enabled() else None
    if not info or not (get_owner() or list_admins()):
        return {"enabled": False}
    return {"enabled": True, "host": info["host"], "client_id": info["client_id"], "redirect_uri": info["redirect_uri"], "scopes": auth.SCOPES}


def google_login(body, event, now, post=None, fetch=None):
    import auth
    import identity
    import jwtcheck
    if not enabled():
        raise PortalError(404, "Admin sign-in is not switched on for this platform. Sign in with your password.")
    if identity.too_many(event, now):
        raise PortalError(429, "Too many sign-in attempts. Wait a minute and try again.")
    info = auth.portal_signin_info()
    if not info:
        raise PortalError(403, "Sign in with Google is not set up yet. Sign in with the owner password.")
    code, verifier = str(body.get("code") or ""), str(body.get("verifier") or "")
    if not identity.CODE_RE.match(code) or not identity.VERIFIER_RE.match(verifier):
        raise PortalError(400, "The sign-in answer from Google is not valid. Start again.")
    id_token = auth.exchange_code(info, code, verifier, post)
    try:
        claims = jwtcheck.verify_id_token(id_token, info["issuer"], info["client_id"], jwtcheck.fetch_jwks(info["issuer"], now, fetch), now)
    except jwtcheck.TokenError as e:
        raise PortalError(401, str(e))
    if claims.get("email_verified") not in (True, "true"):
        raise PortalError(403, "Google has not verified this address, so it cannot sign in here.")
    email = str(claims.get("email") or "").strip().lower()
    owner = get_owner()
    if email and owner and email == owner.get("email"):
        cfg = portal.require_teacher_config()
        session = portal.sign_session("teacher", cfg["username"], portal.TEACHER_SESSION_SECONDS, now, extra={"g": email_hash(email)})
        record({"role": "owner", "name": cfg["username"]}, "signed in with Google", now)
        portal.log("staff_signin", role="owner")
        return {"session": session, "expires_at": now + portal.TEACHER_SESSION_SECONDS, "role": "owner"}
    item = get_admin(email)
    if not item:
        portal.log("staff_signin_refused", who=email_hash(email))
        raise PortalError(403, "This Google account is not on the admin list. Ask the owner to add it.")
    first = not item.get("first_signin_at")
    db().update(item["pk"], {"last_signin_at": now, **({"first_signin_at": now} if first else {})})
    actor = {"role": "admin", "name": email}
    if first:
        record(actor, "first sign-in", now)
        alert("Admin console: an admin signed in for the first time", f"{email} signed in to your admin console as an admin for the first time.")
    portal.log("staff_signin", role="admin", who=email_hash(email), first=first)
    return {"session": portal.sign_session("admin", email, ADMIN_SESSION_SECONDS, now), "expires_at": now + ADMIN_SESSION_SECONDS,
            "role": "admin"}


def teacher_route(method, path, body, event, now):
    """/api/teacher/google/config (GET) and /api/teacher/google/login (POST). Returns (status, data) or None."""
    if (method, path) == ("GET", "/api/teacher/google/config"):
        return 200, google_config()
    if (method, path) == ("POST", "/api/teacher/google/login"):
        return 200, google_login(body, event, now)
    return None

