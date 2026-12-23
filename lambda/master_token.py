"""The master token of a project, shown to the teacher again (docs/future/MASTER_TOKEN_PLAN.md).

A master token (`mds_…`, made by New project) is derived, like the card token in access.py:

    token = "mds_" + b64url(HMAC-SHA256(K, nonce)[:16])      K = portal.signing_key("master-token"), its own key

The project item keeps the random `token_nonce` and `token_v` next to the hash (the hash is still the project's id). The token text is never
written anywhere. To show it, the server derives it again and checks that its SHA-256 is the project's id (or its token_hash, below). A
project made before this has no nonce: its token was never kept and cannot be shown.

New token (renew): the project's id is the hash of its FIRST token and never changes, because everything hangs on it. A renewed project keeps
token_hash, the hash of its token now, and one more record says which project that token opens: mtok#<hash[:32]> {hash, site_id}. From then on the
first token opens nothing (current()), and every session and connector sign-in made with an older token ends at its next request, because a
session's subject carries a short mark of the token it came from (mark()).

Routes (owner only, wired in portal.py):
  POST /api/admin/tokens/{id}/token       -> {token, shown_at}   404 not stored, 409 revoked or no longer showable, 429 over the hourly cap
  POST /api/admin/tokens/{id}/token/new   the old token stops at once; the new one is shown by the route above. 409 revoked or a project of Google sign-ins
"""
import hashlib
import hmac
import json
import secrets

import platform_settings
import portal
from portal import PortalError, db

VERSION = 1
PREFIX = "mds_"
RENEWED = "mtok#"
MARK = "m"  # starts the mark in a session's subject; a personal token's id is hex and a Playground deploy starts with g
REVEALS_PER_HOUR = platform_settings.value("tokens.revealsPerHour")
HOUR = 3600


def log(what, **details):
    """One structured line per event. Never pass a token or a nonce."""
    print(json.dumps({"portal": what, **details}))


def derive(nonce):
    mac = hmac.new(portal.signing_key("master-token"), bytes.fromhex(nonce), hashlib.sha256).digest()
    return PREFIX + portal.b64(mac[:16])


def new_token():
    """A fresh master token and the nonce it is derived from. Same shape as before: mds_ and 22 characters."""
    nonce = secrets.token_hex(16)
    return derive(nonce), nonce


def stored_fields(nonce):
    """What create_token() adds to the project item."""
    return {"token_nonce": nonce, "token_v": VERSION}


def viewable(item):
    """True when the teacher can show this project's token: it was made with a nonce and is not revoked."""
    return bool(item.get("token_nonce")) and not item.get("revoked")


def view_fields(item):
    return {"token_viewable": viewable(item), "token_stored": bool(item.get("token_nonce")), "token_shown_at": item.get("token_shown_at")}


def current(item):
    """The hash of the token that opens this project now: the project's id until the token is renewed."""
    return item.get("token_hash") or item["id"]


def mark(item):
    """What a session made with the project's token carries after the id: nothing for the first token (so sessions from before this keep working)."""
    return MARK + item["token_hash"][:12] if item.get("token_hash") else ""


def subject(item):
    return f"{item['id']}.{mark(item)}" if mark(item) else item["id"]


def site_of(digest):
    """The project the token with this SHA-256 opens, or None: its first token until it is renewed, then only the newest one."""
    item = db().get(f"tok#{digest}")
    if not item:
        record = db().get(RENEWED + digest[:32])
        item = db().get(f"tok#{record['site_id']}") if record and record.get("hash") == digest else None
    return item if item and current(item) == digest else None


def renew(item, teacher, now, request_id=None):
    """Give the project a new token. The old one, and everything signed in with it, stops at once; the site and its settings are not touched."""
    if item.get("revoked"):
        raise PortalError(409, "This project is revoked, so it cannot get a new token.")
    if item.get("kind") == "personal":
        raise PortalError(409, "People open this project with Google, and each person has their own token. There is no shared token to renew.")
    token, nonce = new_token()
    digest, old = portal.token_hash(token), item.get("token_hash")
    db().put({"pk": RENEWED + digest[:32], "hash": digest, "site_id": item["id"], "created_at": now})  # first, so the new token opens the project the moment it is the current one
    item = db().update(item["pk"], {**stored_fields(nonce), "token_hash": digest, "token_renewed_at": now, "hint": token[-4:]}, remove=("token_shown_at",))
    if old:
        db().delete(RENEWED + old[:32])
    log("master_token_renewed", teacher=teacher, slug=item.get("slug"), request_id=request_id)
    return item


def reveal(item, teacher, now, request_id=None):
    """The token of one project, for the teacher. Every reveal is logged and counted against the hourly cap."""
    slug = item.get("slug")
    if not item.get("token_nonce"):
        raise PortalError(404, "This token was not stored: the project was made before tokens were kept. If it is lost, make a new token.")
    if item.get("revoked"):
        raise PortalError(409, "This project is revoked. Its token no longer signs in, so it is not shown.")
    hour = now // HOUR
    if db().counter_add(f"reveal#{teacher}#{hour}", limit=REVEALS_PER_HOUR, ttl=(hour + 2) * HOUR, now=now) is None:
        log("master_token_capped", level="warning", teacher=teacher, slug=slug, request_id=request_id)
        raise PortalError(429, f"Tokens were shown {REVEALS_PER_HOUR} times in the last hour. Try again later.")
    token = derive(item["token_nonce"])
    if portal.token_hash(token) != current(item):  # the platform's signing secret changed since this token was made
        log("master_token_unshowable", level="warning", teacher=teacher, slug=slug, request_id=request_id)
        raise PortalError(409, "This token still works but can no longer be shown (the platform's signing secret changed). Make a new token to have one that can.")
    db().update(item["pk"], {"token_shown_at": now, "token_shown_count": int(item.get("token_shown_count") or 0) + 1})
    log("master_token_shown", teacher=teacher, slug=slug, request_id=request_id)
    return {"token": token, "shown_at": now}
