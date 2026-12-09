"""The master token of a project, shown to the teacher again (docs/future/MASTER_TOKEN_PLAN.md).

A master token (`mds_…`, made by New project) is derived, like the card token in access.py:

    token = "mds_" + b64url(HMAC-SHA256(K, nonce)[:16])      K = portal.signing_key("master-token"), its own key

The project item keeps the random `token_nonce` and `token_v` next to the hash (the hash is still the project's id). The token text is never
written anywhere. To show it, the server derives it again and checks that its SHA-256 is the project's id. A project made before this has no
nonce: its token was never kept and cannot be shown.

Route (teacher session only, wired in portal.py):
  POST /api/admin/tokens/{id}/token   -> {token, shown_at}   404 not stored, 409 revoked or no longer showable, 429 over the hourly cap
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


def reveal(item, teacher, now, request_id=None):
    """The token of one project, for the teacher. Every reveal is logged and counted against the hourly cap."""
    slug = item.get("slug")
    if not item.get("token_nonce"):
        raise PortalError(404, "This token was not stored: the project was made before tokens were kept. If it is lost, revoke the project and make a new one.")
    if item.get("revoked"):
        raise PortalError(409, "This project is revoked. Its token no longer signs in, so it is not shown.")
    hour = now // HOUR
    if db().counter_add(f"reveal#{teacher}#{hour}", limit=REVEALS_PER_HOUR, ttl=(hour + 2) * HOUR, now=now) is None:
        log("master_token_capped", level="warning", teacher=teacher, slug=slug, request_id=request_id)
        raise PortalError(429, f"Tokens were shown {REVEALS_PER_HOUR} times in the last hour. Try again later.")
    token = derive(item["token_nonce"])
    if portal.token_hash(token) != item["id"]:  # the platform's signing secret changed since this token was made
        log("master_token_unshowable", level="warning", teacher=teacher, slug=slug, request_id=request_id)
        raise PortalError(409, "This token still works but can no longer be shown (the platform's signing secret changed).")
    db().update(item["pk"], {"token_shown_at": now, "token_shown_count": int(item.get("token_shown_count") or 0) + 1})
    log("master_token_shown", teacher=teacher, slug=slug, request_id=request_id)
    return {"token": token, "shown_at": now}
