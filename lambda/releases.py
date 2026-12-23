"""Make live and Undo: the only ways a project's code reaches its live address once the platform has preview sites on (docs/PREVIEW.md).

A preview publish (app.publish with preview=True, preview_backend.publish) also keeps a private copy of what it published, the candidate:

  releases/<slug>/candidate/site.zip       the website zip the preview shows
  releases/<slug>/candidate/backend.zip    the backend zip the preview backend runs

Make live copies the candidate into a numbered release (releases/<slug>/<id>/) and publishes that release to the live side through the usual
live publish, so the live site gets its lead card, chat bubble, public name and share tags as before, and the preview's markers never reach it.
The last KEEP releases are kept; Undo publishes the one before the newest and drops the newest. releases/ is private: the CDN never reads it.

Who may press it: the student signed in with Google in the portal (a member of the project), or the teacher. Never the portal token: with preview
sites on, the token's live publishes (website and backend) are refused for every project, so an editor's AI that holds the token can publish
previews but can never change the live site. "Preview first" used to be a switch per project; it is now a rule of the platform (PreviewEnabled),
and nobody can turn it off for one project. With preview sites off, nothing here applies and the token publishes live as it always did.

Teacher approval (step 4, per project, off by default): when the teacher switches it on, a member's Make live does not publish. It keeps a copy of
the candidate as the request (releases/<slug>/request/) and the request waits in the teacher's Inbox. The teacher's Approve publishes exactly that
copy, even if the student published more previews since; Decline drops it with an optional note. The teacher's own Make live and a member's Undo
(which only puts back a version that was live before) do not wait.
"""
import json
import os

import portal
import preview as preview_mod
from portal import PortalError, db

KEEP = 5
PREFIX = "releases/"
PARTS = ("site", "backend")
ALWAYS_ON = "Preview first can't be turned off: on this platform a live site changes only with Make live in the portal."
# What a kit older than 2.23.0 (or an old copy of the upload page) prints when it tries to publish live: what happened, then what to do.
LIVE_REFUSED = ("Nothing was published, and the live site did not change. On this platform a live site changes only with Make live in the portal. "
                "Update your kit (npm run kit update) and deploy again, or upload on the portal's Publish page: both go to your preview. "
                "Then press Make live on your project card (signed in with Google), or ask an admin.")
LIVE_BACKEND_STAYS = ("The live backend can't be removed from here: on this platform the live site changes only with Make live in the portal. "
                      "To stop it, ask an admin to switch Backend off.")
KEY_REFUSED = ("Nothing was published. Deploy keys no longer work on this platform: a live site changes only with Make live in the portal. "
               "Ask an admin for a project with a token.")


def _s3():
    import backends
    return backends.client("s3")


def _bucket():
    return os.environ["BUCKET"]


def candidate_key(slug, part):
    return f"{PREFIX}{slug}/candidate/{part}.zip"


def release_key(slug, rid, part):
    return f"{PREFIX}{slug}/{rid}/{part}.zip"


def request_key(slug, part):
    return f"{PREFIX}{slug}/request/{part}.zip"


def state(item):
    return dict(item.get("release") or {})


def preview_first(item):
    """True when this project goes live only through Make live: every project, as soon as the platform has preview sites on."""
    return preview_mod.enabled()


def view(item):
    if not preview_mod.enabled():
        return {"available": False}
    r = state(item)
    cand = r.get("candidate") or {}
    history = r.get("history") or []
    newer = bool(r.get("fresh"))
    return {"available": True, "preview_first": True, "preview_url": preview_mod.site_url(item["slug"]),
            "candidate": {p: cand.get(p) for p in PARTS if cand.get(p)}, "preview_is_newer": newer,
            "can_make_live": bool(cand) and newer, "can_undo": len(history) > 1,
            "history": [{"id": h["id"], "at": h["at"], "by": h.get("by", ""), "parts": h.get("parts", [])} for h in history],
            "approval_required": bool(r.get("approval")),
            "request": ({k: r["request"].get(k) for k in ("at", "by", "parts")} if r.get("request") else None),
            "declined": ({k: r["declined"].get(k) for k in ("at", "note")} if r.get("declined") else None)}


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
    extra = {}
    if r.get("request") and part in (r["request"].get("same") or []):  # previewed again after asking: stays new after Approve
        extra["request"] = {**r["request"], "same": [p for p in r["request"]["same"] if p != part]}
    return _save(item, candidate=cand, fresh=sorted(set(r.get("fresh") or []) | {part}), **extra)


# ---------- "preview first" ----------
def set_preview_first(item, body, now, by):
    """Kept for kits from 2.23.0 on, which ask for it on a project's first preview deploy: asking for true is always fine and changes nothing.
    Nobody can turn it off. by: "token", "user" (Google sign-in) or "teacher"."""
    if not preview_mod.enabled():
        raise PortalError(404, "Preview sites are not switched on for this platform. Ask an admin.")
    wanted = (body or {}).get("preview_first")
    if not isinstance(wanted, bool):
        raise PortalError(400, "Send preview_first: true or false.")
    if not wanted:
        portal.log("release_preview_first_off_refused", slug=item["slug"], by=by)
        raise PortalError(403, ALWAYS_ON)
    return item


def refuse_live_publish(item, message=LIVE_REFUSED):
    """The token's live publishes (website and backend, whichever tool sends them) while the platform has preview sites on."""
    if preview_first(item):
        portal.log("release_live_publish_refused", slug=item["slug"])
        raise PortalError(403, message)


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
        raise PortalError(404, "Preview sites are not switched on for this platform. Ask an admin.")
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
    """Publish the preview's candidate to the live side as a new release. by: "user:<account id>" or "teacher:<name>".
    With teacher approval on, a member's press keeps the candidate as a request instead and returns ({...}, {"requested": True})."""
    _require(item, now, body)
    slug, r = item["slug"], state(item)
    fresh = set(r.get("fresh") or [])
    changed = [p for p in PARTS if p in fresh and _exists(candidate_key(slug, p))]
    if not changed:
        raise PortalError(409, "Nothing new to make live. Publish to the preview first.")
    if r.get("approval") and not by.startswith("teacher:"):
        return _ask(item, changed, now, by), {"requested": True}
    item, out = _release(item, changed, lambda p: candidate_key(slug, p), now, by, fresh)
    if state(item).get("request"):  # the teacher made the preview live themselves: an older request is answered by it
        _drop_request(slug)
        item = _save(item, request=None)
    return item, out


def _ask(item, changed, now, by):
    slug = item["slug"]
    for p in PARTS:  # the request is a copy, so Approve publishes what the student saw even if they publish more previews meanwhile
        if p in changed:
            _copy(candidate_key(slug, p), request_key(slug, p))
    item = _save(item, request={"at": now, "by": by, "parts": changed, "same": changed}, declined=None)
    portal.log("release_requested", slug=slug, parts=changed, by=by.split(":", 1)[0])
    return db().get(item["pk"]) or item


def _drop_request(slug):
    for p in PARTS:
        try:
            _s3().delete_object(Bucket=_bucket(), Key=request_key(slug, p))
        except Exception:
            pass


def set_approval(item, body, now, teacher):
    """Teacher: whether a member's Make live waits for the teacher's Approve. A waiting request stays until it is approved or declined."""
    if not preview_mod.enabled():
        raise PortalError(404, "Preview sites are not switched on for this platform.")
    wanted = (body or {}).get("required")
    if not isinstance(wanted, bool):
        raise PortalError(400, "Send required: true or false.")
    item = _save(item, approval=wanted)
    portal.log("release_approval_set", slug=item["slug"], required=wanted, by="teacher")
    return db().get(item["pk"]) or item


def approve(item, body, now, by):
    """Teacher: publish the waiting request (the copy kept when the student pressed Make live) as a new release."""
    _require(item, now, body)
    slug, r = item["slug"], state(item)
    request = r.get("request")
    if not request:
        raise PortalError(409, "There is no request waiting for this project.")
    parts = [p for p in request.get("parts", []) if _exists(request_key(slug, p))]
    if not parts:
        item = _save(item, request=None)
        raise PortalError(409, "The request's files are gone. Ask the user to press Make live again.")
    fresh = set(r.get("fresh") or [])
    same = set(request.get("same") or [])
    still_fresh = {p for p in fresh if p not in parts or p not in same}  # a preview published after the request stays new
    item, out = _release(item, parts, lambda p: request_key(slug, p), now, f"{by} for {request['by']}", fresh, keep_fresh=still_fresh)
    _drop_request(slug)
    item = _save(item, request=None, declined=None)
    portal.log("release_approved", slug=slug, parts=parts, by="teacher")
    return db().get(item["pk"]) or item, out


def decline(item, body, now, by):
    """Teacher: drop the waiting request, with an optional short note the student sees on their card."""
    if not state(item).get("request"):
        raise PortalError(409, "There is no request waiting for this project.")
    note = (body or {}).get("note") or ""
    if not isinstance(note, str):
        raise PortalError(400, "The note must be text.")
    _drop_request(item["slug"])
    item = _save(item, request=None, declined={"at": now, "note": note.strip()[:300]})
    portal.log("release_declined", slug=item["slug"], by="teacher")
    return db().get(item["pk"]) or item


def _release(item, changed, source, now, by, fresh, keep_fresh=None):
    """Copy the changed parts (from source(part)) and the rest of the previous release into a new release, publish it and record it."""
    slug, r = item["slug"], state(item)
    history = list(r.get("history") or [])
    seq = int(r.get("seq") or 0) + 1
    rid = f"{now}-{seq}"
    stored = []
    for p in PARTS:  # every release holds a full set, so Undo can go back to it alone
        if p in changed:
            _copy(source(p), release_key(slug, rid, p))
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
    left = keep_fresh if keep_fresh is not None else fresh - set(changed)
    item = _save(item, history=history[:KEEP], last_live_at=now, seq=seq, fresh=sorted(left))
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

