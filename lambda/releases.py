"""Make live and Undo: the only ways a project with "preview first" switched on reaches its live address (docs/PREVIEW.md, step 2).

A preview publish (app.publish with preview=True, preview_backend.publish) also keeps a private copy of what it published, the candidate:

  releases/<slug>/candidate/site.zip       the website zip the preview shows
  releases/<slug>/candidate/backend.zip    the backend zip the preview backend runs

Make live copies the candidate into a numbered release (releases/<slug>/<id>/) and publishes that release to the live side through the usual
live publish, so the live site gets its lead card, chat bubble, public name and share tags as before, and the preview's markers never reach it.
The last KEEP releases are kept; Undo publishes the one before the newest and drops the newest. releases/ is private: the CDN never reads it.

Who may press it: the student signed in with Google in the portal (a member of the project), or the teacher. Never the portal token: a token
session can switch "preview first" on, never off, and the token's live publishes (website and backend) are refused while it is on, so an editor's
AI that holds the token can publish previews but can never change the live site.
"""
import json
import os

import portal
import preview as preview_mod
from portal import PortalError, db

KEEP = 5
PREFIX = "releases/"
PARTS = ("site", "backend")
TURN_OFF_REFUSED = ("Turning off preview first needs your Google sign-in in the portal (or your teacher), "
                    "so that only a person can change the live site.")
LIVE_REFUSED = ("This project goes live from the portal: publish to the preview, then press Make live on your project card "
                "(signed in with Google), or ask your teacher.")


def _s3():
    import backends
    return backends.client("s3")


def _bucket():
    return os.environ["BUCKET"]


def candidate_key(slug, part):
    return f"{PREFIX}{slug}/candidate/{part}.zip"


def release_key(slug, rid, part):
    return f"{PREFIX}{slug}/{rid}/{part}.zip"


def state(item):
    return dict(item.get("release") or {})


def preview_first(item):
    """True when this project goes live only through Make live. Off unless the platform has preview sites on."""
    return preview_mod.enabled() and bool(state(item).get("preview_first"))


def view(item):
    if not preview_mod.enabled():
        return {"available": False}
    r = state(item)
    cand = r.get("candidate") or {}
    history = r.get("history") or []
    newer = bool(r.get("fresh"))
    return {"available": True, "preview_first": bool(r.get("preview_first")), "preview_url": preview_mod.site_url(item["slug"]),
            "candidate": {p: cand.get(p) for p in PARTS if cand.get(p)}, "preview_is_newer": newer,
            "can_make_live": bool(cand) and newer, "can_undo": len(history) > 1,
            "history": [{"id": h["id"], "at": h["at"], "by": h.get("by", ""), "parts": h.get("parts", [])} for h in history]}


def _save(item, **fields):
    return db().update(item["pk"], {"release": {**state(item), **fields}})


# ---------- the candidate (called by the preview publishes) ----------
def keep_candidate(slug, part, source_key):
    """Copy what a preview publish just used to the candidate. It never fails the preview publish: Make live then says there is nothing new."""
    try:
        _s3().copy_object(Bucket=_bucket(), Key=candidate_key(slug, part), CopySource={"Bucket": _bucket(), "Key": source_key})
        return True
    except Exception as e:  # noqa: BLE001 the preview is already published
        print(f"keeping the preview {part} for {slug} failed: {e}")
        return False


def note_candidate(item, part, now):
    """A new candidate part: `fresh` lists the parts Make live has not published yet."""
    r = state(item)
    cand = {**(r.get("candidate") or {}), part: now}
    return _save(item, candidate=cand, fresh=sorted(set(r.get("fresh") or []) | {part}))


# ---------- "preview first" ----------
def set_preview_first(item, body, now, by):
    """by: "token" (the portal token: may only switch it on), "user" (Google sign-in) or "teacher"."""
    if not preview_mod.enabled():
        raise PortalError(404, "Preview sites are not switched on for this platform. Ask your teacher.")
    wanted = (body or {}).get("preview_first")
    if not isinstance(wanted, bool):
        raise PortalError(400, "Send preview_first: true or false.")
    if not wanted and by == "token":
        raise PortalError(403, TURN_OFF_REFUSED)
    portal.log("release_preview_first", slug=item["slug"], on=wanted, by=by)
    return _save(item, preview_first=wanted, preview_first_at=now)


def refuse_live_publish(item):
    """The token's live publishes (website and backend) while "preview first" is on."""
    if preview_first(item):
        raise PortalError(403, LIVE_REFUSED)


# ---------- Make live and Undo ----------
def _exists(key):
    try:
        _s3().head_object(Bucket=_bucket(), Key=key)
        return True
    except Exception:  # noqa: BLE001 a missing object (or no access) both mean "not there"
        return False


def _copy(src, dst):
    _s3().copy_object(Bucket=_bucket(), Key=dst, CopySource={"Bucket": _bucket(), "Key": src})


def _drop_release(slug, rid):
    keys = [release_key(slug, rid, p) for p in PARTS]
    _s3().delete_objects(Bucket=_bucket(), Delete={"Objects": [{"Key": k} for k in keys], "Quiet": True})


def _require(item, now, body):
    if not preview_mod.enabled():
        raise PortalError(404, "Preview sites are not switched on for this platform. Ask your teacher.")
    if portal.status_of(item, now) != "active":
        raise PortalError(403, "You can make a project live while its token is active.")
    if (body or {}).get("confirm") is not True:
        raise PortalError(400, "Confirm first: this changes the live site that visitors see.")


def _publish_release(item, rid, parts, now):
    """Publish the release's parts to the live side: the backend first (a refused backend leaves the live site as it was), then the website."""
    slug, out = item["slug"], {}
    if "backend" in parts:
        import backends
        backends._require_can_deploy(item, now)
        _copy(release_key(slug, rid, "backend"), f"uploads/{slug}-backend.zip")
        item = backends.publish(item, now)
        out["backend"] = (item.get("backend") or {}).get("state", "creating")
    if "site" in parts:
        _copy(release_key(slug, rid, "site"), f"uploads/{slug}.zip")
        result = portal.publish_live(item)
        data = json.loads(result.get("body") or "{}")
        if result.get("statusCode") != 200:
            raise PortalError(result.get("statusCode") or 502, data.get("error") or "The live publish failed. Try again.")
        out["site"] = {k: data[k] for k in ("url", "files", "note") if k in data}
    return db().get(item["pk"]) or item, out


def make_live(item, body, now, by):
    """Publish the preview's candidate to the live side as a new release. by: "user:<account id>" or "teacher:<name>"."""
    _require(item, now, body)
    slug, r = item["slug"], state(item)
    history, fresh = list(r.get("history") or []), set(r.get("fresh") or [])
    changed = [p for p in PARTS if p in fresh and _exists(candidate_key(slug, p))]
    if not changed:
        raise PortalError(409, "Nothing new to make live. Publish to the preview first.")
    seq = int(r.get("seq") or 0) + 1
    rid = f"{now}-{seq}"
    stored = []
    for p in PARTS:  # every release holds a full set, so Undo can go back to it alone
        if p in changed:
            _copy(candidate_key(slug, p), release_key(slug, rid, p))
            stored.append(p)
        elif history and p in history[0].get("stored", []):
            _copy(release_key(slug, history[0]["id"], p), release_key(slug, rid, p))
            stored.append(p)
    try:
        item, out = _publish_release(item, rid, changed, now)
    except Exception:
        _drop_release(slug, rid)  # nothing was recorded; the live side is as it was (or, for a failed website step, has the new backend)
        raise
    history.insert(0, {"id": rid, "at": now, "by": by, "parts": changed, "stored": stored})
    for old in history[KEEP:]:
        _drop_release(slug, old["id"])
    item = _save(item, history=history[:KEEP], last_live_at=now, seq=seq, fresh=sorted(fresh - set(changed)))
    db().update(item["pk"], {"last_deploy_at": now})
    portal.log("release_made_live", slug=slug, release=rid, parts=changed, by=by.split(":", 1)[0])
    return db().get(item["pk"]) or item, out


def undo(item, body, now, by):
    """Publish the release before the newest one again and forget the newest."""
    _require(item, now, body)
    slug, history = item["slug"], list(state(item).get("history") or [])
    if len(history) < 2:
        raise PortalError(409, "There is no earlier version to go back to.")
    newest, previous = history[0], history[1]
    parts = [p for p in newest.get("parts", []) if p in previous.get("stored", [])]
    if not parts:
        raise PortalError(409, "The earlier version has nothing to put back.")
    item, out = _publish_release(item, previous["id"], parts, now)
    _drop_release(slug, newest["id"])
    fresh = sorted(set(state(item).get("fresh") or []) | set(parts))  # the undone preview can go live again
    item = _save(item, history=history[1:], last_live_at=now, fresh=fresh)
    portal.log("release_undone", slug=slug, back_to=previous["id"], parts=parts, by=by.split(":", 1)[0])
    return db().get(item["pk"]) or item, out

