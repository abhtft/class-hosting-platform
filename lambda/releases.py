"""Make live and Bring back: the only ways a project's code reaches its live address once the platform has preview sites on (docs/PREVIEW.md).

A preview publish (app.publish with preview=True, preview_backend.publish) also keeps a private copy of what it published, the candidate:

  releases/<slug>/candidate/site.zip       the website zip the preview shows
  releases/<slug>/candidate/backend.zip    the backend zip the preview backend runs

Make live copies the candidate into a numbered version (releases/<slug>/<id>/) and publishes that version to the live side through the usual
live publish, so the live site gets its lead card, chat bubble, public name and share tags as before, and the preview's markers never reach it.
The last KEEP versions are kept, newest first; the newest is what is live. releases/ is private: the CDN never reads it.

Bring back publishes an older version again. It never deletes the newer ones: bringing back version 3 while version 5 is live makes version 6, a
copy of version 3. Code only: the backend's keys, books, stored data, sign-in and the domain stay as they are.

Live code no version holds (a site published before previews were on, or while they were off) is saved as a version first (save_live): Make live and
Bring back refuse until it is, so the site people have today can always be brought back. The portal does it on the same press, and the owner's
`node setup.mjs save-live` does it for every project at once.

Who may press it: the student signed in with Google in the portal (a member of the project), or the teacher. Never the portal token: with preview
sites on, the token's live publishes (website and backend) are refused for every project, so an editor's AI that holds the token can publish
previews but can never change the live site. "Preview first" used to be a switch per project; it is now a rule of the platform (PreviewEnabled),
and nobody can turn it off for one project. With preview sites off, nothing here applies and the token publishes live as it always did.

Teacher approval (step 4, per project, off by default): when the teacher switches it on, a member's Make live does not publish. It keeps a copy of
the candidate as the request (releases/<slug>/request/) and the request waits in the teacher's Inbox. The teacher's Approve publishes exactly that
copy, even if the student published more previews since; Decline drops it with an optional note. The teacher's own Make live and a member's Bring
back (which only puts back a version that was live before) do not wait.
"""
import json
import os
import time

from botocore.exceptions import ClientError

import portal
import preview as preview_mod
from portal import PortalError, db

KEEP = 10
PREFIX = "releases/"
PARTS = ("site", "backend")
ALWAYS_ON = "Preview first can't be turned off: on this platform a live site changes only with Make live in the portal."
# What a kit older than 2.23.0 (or an old copy of the upload page) prints when it tries to publish live: what happened, then what to do.
LIVE_REFUSED = ("Nothing was published, and the live site did not change. On this platform a live site changes only with Make live in the portal. "
                "Update your kit (npm run kit update) and deploy again, or upload on the portal's Publish page: both go to your preview. "
                "Then press Make live on your project card (signed in with Google), or ask an admin.")
LIVE_BACKEND_STAYS = ("The live backend can't be removed from here: on this platform the live site changes only with Make live in the portal. "
                      "To stop it, ask an admin to switch Backend off.")
SAVE_FIRST = "Nothing changed. The site that is live now is not saved as a version yet. Reload the portal and press again: it saves it first, so you can bring it back."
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


def _backend_mark(item):
    """Names the code the live backend runs: changes with every publish; "" without a live backend."""
    b = item.get("backend") or {}
    return b.get("pending_sha") or b.get("function_name") or ""


def unsaved(item):
    """True when the live side holds code that no version holds: published before previews were on, or while they were off."""
    r = state(item)
    return int(item.get("last_deploy_at") or 0) > int(r.get("last_live_at") or 0) or _backend_mark(item) != r.get("live_mark", "")


def _version(h, live):
    """One line of the version list. Names only: never the account id behind a press."""
    out = {"id": h["id"], "version": h["n"], "at": h["at"], "who": h.get("who", ""), "parts": h.get("stored", []), "live": live}
    for k in ("approved_by", "from", "saved", "copied"):
        if h.get(k):
            out[k] = h[k]
    return out


def view(item):
    if not preview_mod.enabled():
        return {"available": False}
    r = state(item)
    cand = r.get("candidate") or {}
    history = r.get("history") or []
    newer = bool(r.get("fresh"))
    return {"available": True, "preview_first": True, "preview_url": preview_mod.site_url(item["slug"]),
            "has_live": bool(item.get("last_deploy_at") or history),
            "has_preview": bool(item.get("last_preview_at") or cand),
            "candidate": {p: cand.get(p) for p in PARTS if cand.get(p)}, "preview_is_newer": newer,
            "can_make_live": bool(cand) and newer, "save_first": unsaved(item), "keeps": KEEP,
            "history": [_version(h, i == 0 and not r.get("partial") and not unsaved(item)) for i, h in enumerate(history)],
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


# ---------- Make live and Bring back ----------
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


def _publish_release(item, rid, parts, now, own_env=None):
    """Publish the release's parts to the live side: the backend first (a refused backend leaves the live site as it was), then the website."""
    slug, out = item["slug"], {}
    if "backend" in parts:
        import backends
        backends._require_can_deploy(item, now)
        _copy(release_key(slug, rid, "backend"), f"uploads/{slug}-backend.zip")
        item = backends.publish(item, now, own_env)
        out["backend"] = (item.get("backend") or {}).get("state", "creating")
    if "site" in parts:
        _copy(release_key(slug, rid, "site"), f"uploads/{slug}.zip")
        result = portal.publish_live(item)
        data = json.loads(result.get("body") or "{}")
        if result.get("statusCode") != 200:
            raise PortalError(result.get("statusCode") or 502, data.get("error") or "The live publish failed. Try again.")
        out["site"] = {k: data[k] for k in ("url", "files", "note") if k in data}
    return db().get(item["pk"]) or item, out


def make_live(item, body, now, by, who=""):
    """Publish the preview's candidate to the live side as a new release. by: "user:<account id>" or "teacher:<name>"; who: the
    name the version list shows.
    With teacher approval on, a member's press keeps the candidate as a request instead and returns ({...}, {"requested": True})."""
    _require(item, now, body)
    slug, r = item["slug"], state(item)
    fresh = set(r.get("fresh") or [])
    changed = [p for p in PARTS if p in fresh and _exists(candidate_key(slug, p))]
    if not changed:
        raise PortalError(409, "Nothing new to make live. Publish to the preview first.")
    if r.get("approval") and not by.startswith("teacher:"):
        return _ask(item, changed, now, by, who), {"requested": True}
    item, out = _release(item, changed, lambda p: candidate_key(slug, p), now, by, fresh, who=who)
    if state(item).get("request"):  # the teacher made the preview live themselves: an older request is answered by it
        _drop_request(slug)
        item = _save(item, request=None)
    return item, out


def _ask(item, changed, now, by, who=""):
    slug = item["slug"]
    for p in PARTS:  # the request is a copy, so Approve publishes what the student saw even if they publish more previews meanwhile
        if p in changed:
            _copy(candidate_key(slug, p), request_key(slug, p))
    item = _save(item, request={"at": now, "by": by, "who": who, "parts": changed, "same": changed}, declined=None)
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


def approve(item, body, now, by, who=""):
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
    item, out = _release(item, parts, lambda p: request_key(slug, p), now, f"{by} for {request['by']}", fresh, keep_fresh=still_fresh,
                         who=request.get("who", ""), approved_by=who)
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


def _record(item, entry, now, seq, **fields):
    """Put a version on top of the list, drop what is beyond KEEP, and note that the live side is exactly this version."""
    history = [entry] + list(state(item).get("history") or [])
    for old in history[KEEP:]:
        _drop_release(item["slug"], old["id"])
    _save(item, history=history[:KEEP], last_live_at=now, live_mark=_backend_mark(item), seq=seq, partial=False, **fields)
    return db().update(item["pk"], {"last_deploy_at": now})


def _release(item, changed, source, now, by, fresh, keep_fresh=None, own_env=None, replace=False, **notes):
    """Copy the changed parts (from source(part)) and the rest of the version before into a new version, publish it and record it.
    replace: what is live now may be lost (a copy from another platform, brought in again). notes: who, approved_by, from (the version number it copies)."""
    slug, r = item["slug"], state(item)
    if not replace and (unsaved(item) or (not r.get("history") and _site_is_live(slug))):
        raise PortalError(409, SAVE_FIRST)
    history = r.get("history") or []
    seq = int(r.get("seq") or 0) + 1
    rid = f"{now}-{seq}"
    stored = []
    for p in PARTS:  # every version holds a full set, so it can be brought back alone
        if p in changed:
            _copy(source(p), release_key(slug, rid, p))
            stored.append(p)
        elif not replace and history and p in history[0].get("stored", []):
            _copy(release_key(slug, history[0]["id"], p), release_key(slug, rid, p))
            stored.append(p)
    before = _backend_mark(item)
    try:
        item, out = _publish_release(item, rid, changed, now, own_env)
    except Exception:
        _drop_release(slug, rid)
        current = db().get(item["pk"]) or item
        if _backend_mark(current) != before:  # the backend went live and the website didn't: the newest version is not all that is live any more
            _save(current, live_mark=_backend_mark(current), partial=True)
        raise
    left = keep_fresh if keep_fresh is not None else fresh - set(changed)
    entry = {"id": rid, "n": seq, "at": now, "by": by, "parts": changed, "stored": stored, **{k: v for k, v in notes.items() if v}}
    item = _record(item, entry, now, seq, fresh=sorted(left))
    portal.log("release_made_live", slug=slug, release=rid, version=seq, parts=changed, by=by.split(":", 1)[0])
    return item, out


def bring_back(item, body, now, by, who=""):
    """Publish an older version again, as a new version on top; the versions in between stay. A version's backend is skipped while Backend is off
    for the project, and a version without a backend leaves the live backend as it is."""
    _require(item, now, body)
    slug, r = item["slug"], state(item)
    history = r.get("history") or []
    wanted = str((body or {}).get("version") or "")
    found = next((h for h in history if h["id"] == wanted), None)
    if not found:
        raise PortalError(404, "That version is not kept any more. Reload the page and pick another one.")
    if found is history[0] and not r.get("partial") and not unsaved(item):
        raise PortalError(409, "That version is live already.")
    backend_on = bool((item.get("backend") or {}).get("enabled"))
    parts = [p for p in found.get("stored", []) if (p != "backend" or backend_on) and _exists(release_key(slug, found["id"], p))]
    if not parts:
        raise PortalError(409, "That version's files are gone, so it can't be brought back.")
    fresh = set(r.get("fresh") or []) | {p for p in parts if (r.get("candidate") or {}).get(p)}  # the preview now differs from live: it can go live again
    return _release(item, parts, lambda p: release_key(slug, found["id"], p), now, by, fresh, keep_fresh=fresh, who=who, **{"from": found["n"]})


# ---------- saving what is live today ----------
def _site_is_live(slug):
    return bool(_s3().list_objects_v2(Bucket=_bucket(), Prefix=f"sites/{slug}/", MaxKeys=1).get("Contents"))


def _preview_is_live(slug):
    return bool(_s3().list_objects_v2(Bucket=_bucket(), Prefix=preview_mod.folder(slug), MaxKeys=1).get("Contents"))


def _seed_preview(item, zip_key, now):
    """Copy a saved live website zip into previews/<slug>/ when no preview exists yet, without marking Make live as newer."""
    if not preview_mod.enabled() or _preview_is_live(item["slug"]):
        return item
    try:
        portal.seed_preview(item["slug"], zip_key)
        return db().update(item["pk"], {"last_preview_at": now})
    except Exception as e:  # noqa: BLE001 Version 1 is already saved; a preview seed hiccup must not fail save-live
        portal.log("release_seed_preview_failed", slug=item["slug"], error=type(e).__name__)
        return item


def _seed_preview_backend(item, zip_key, now):
    """Seed sd-<slug>_preview from a saved live backend zip when an active project has no preview backend yet."""
    import preview_backend
    b = item.get("backend") or {}
    if not preview_mod.enabled() or portal.status_of(item, now) != "active" or not b.get("enabled") or not b.get("function_name"):
        return item
    if (b.get("preview") or {}).get("function_name"):
        return item
    try:
        _copy(zip_key, preview_backend.upload_key(item["slug"]))
        item = preview_backend.publish(item, now, keep=False)
        for step in range(3):
            if (preview_backend.settings(item).get("state") != "creating"):
                break
            if step:
                time.sleep(1)
            item = preview_backend.advance(item, now)
        return item
    except Exception as e:  # noqa: BLE001 best-effort: Version 1 and frontend preview still succeed
        portal.log("release_seed_preview_backend_failed", slug=item["slug"], error=type(e).__name__)
        return item


def _live_backend_zip(name):
    """The package the live backend runs, from AWS's own short-lived download address (it is never logged)."""
    import backends
    import urllib.request
    try:
        address = backends.client("lambda").get_function(FunctionName=name)["Code"]["Location"]
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceNotFoundException":  # removed by hand in AWS: there is no backend to keep
            return None
        raise
    if not address.startswith("https://"):
        raise PortalError(502, "The live backend's package could not be read. Try again in a minute.")
    with urllib.request.urlopen(address, timeout=20) as answer:  # noqa: S310 https only, checked above
        return answer.read()


def settle_backend(item, now):
    """A live backend that is still being updated has no package to read yet. Nobody may have looked since it was published, so ask AWS first."""
    if (item.get("backend") or {}).get("state") == "creating":
        import backends
        item = backends.advance(item, now)
        if (item.get("backend") or {}).get("state") == "creating":
            raise PortalError(409, "The live backend is still being updated. Try again in a minute.")
    return item


def pack_live(item, key_for):
    """Write the code that is live now to key_for("site") and key_for("backend"); returns the parts there were."""
    stored = []
    site = portal.pack_site(item["slug"], item.get("alias"))
    if site:
        _s3().put_object(Bucket=_bucket(), Key=key_for("site"), Body=site, ContentType="application/zip")
        stored.append("site")
    name = (item.get("backend") or {}).get("function_name")
    package = _live_backend_zip(name) if name else None
    if package:
        _s3().put_object(Bucket=_bucket(), Key=key_for("backend"), Body=package, ContentType="application/zip")
        stored.append("backend")
    return stored


def copy_live(item, key_for):
    """Like pack_live, from the version marked Live now when there is one (a plain copy, so also fast for a big site)."""
    r = state(item)
    history = r.get("history") or []
    if not history or r.get("partial") or unsaved(item):
        return pack_live(item, key_for)
    parts = [p for p in PARTS if p in history[0].get("stored", [])]
    for p in parts:
        _copy(release_key(item["slug"], history[0]["id"], p), key_for(p))
    return parts


def publish_incoming(item, parts, now, by, who, own_env=None):
    """Publish what copies.py put at releases/<slug>/incoming/ to the live side: a version like any other with previews on, a plain publish without."""
    slug = item["slug"]
    if preview_mod.enabled():
        fresh = set(state(item).get("fresh") or [])
        item, out = _release(item, parts, lambda p: release_key(slug, "incoming", p), now, by, fresh, own_env=own_env, replace=True, who=who, copied=True)
    else:
        item, out = _publish_release(item, "incoming", parts, now, own_env)
        item = db().update(item["pk"], {"last_deploy_at": now})
    _drop_release(slug, "incoming")
    return item, out


def save_live(item, now, by, who=""):
    """Keep what is live now as a version, without publishing anything, and seed an empty preview from it.
    Returns (item, the version's number or None when nothing needed saving)."""
    slug, r = item["slug"], state(item)
    if not unsaved(item) and (r.get("history") or not _site_is_live(slug)):
        if preview_mod.enabled() and r.get("history") and not _preview_is_live(slug):
            head = r["history"][0]
            if "site" in head.get("stored", []) and _exists(release_key(slug, head["id"], "site")):
                item = _seed_preview(item, release_key(slug, head["id"], "site"), now)
            if "backend" in head.get("stored", []) and _exists(release_key(slug, head["id"], "backend")):
                item = _seed_preview_backend(item, release_key(slug, head["id"], "backend"), now)
        return item, None
    item = settle_backend(item, now)
    seq = int(r.get("seq") or 0) + 1
    rid = f"{now}-{seq}"
    try:
        stored = pack_live(item, lambda p: release_key(slug, rid, p))
    except Exception as e:
        _drop_release(slug, rid)
        portal.log("release_save_live_failed", slug=slug, error=type(e).__name__)
        if isinstance(e, PortalError):
            raise
        raise PortalError(502, "The site that is live now could not be saved, so nothing changed. Try again in a minute.")
    at = max(now, int(item.get("last_deploy_at") or 0))
    if not stored:  # the site was removed since: nothing to keep, and nothing to lose
        return _save(item, last_live_at=at, live_mark=_backend_mark(item)), None
    history = [{"id": rid, "n": seq, "at": now, "by": by, "who": who, "saved": True, "parts": stored, "stored": stored}] + list(r.get("history") or [])
    for old in history[KEEP:]:
        _drop_release(slug, old["id"])
    item = _save(item, history=history[:KEEP], last_live_at=at, live_mark=_backend_mark(item), seq=seq, partial=False)
    portal.log("release_live_saved", slug=slug, release=rid, version=seq, parts=stored, by=by.split(":", 1)[0])
    if "site" in stored:
        item = _seed_preview(item, release_key(slug, rid, "site"), now)
    if "backend" in stored:
        item = _seed_preview_backend(item, release_key(slug, rid, "backend"), now)
    return item, seq


def save_live_press(item, now, by, who=""):
    """The portal's call right before Make live or Bring back."""
    _require(item, now, {"confirm": True})
    return save_live(item, now, by, who)


def owner_command(ask, now):
    """`node setup.mjs save-live` (a direct call with AWS credentials, app.handler): list the projects whose live site no version holds, or save one."""
    if not preview_mod.enabled():
        return {"ok": False, "error": "Preview sites are off on this platform. Switch them on first; then no live site changes between saving it and the first Make live."}
    projects = [i for i in db().list_prefix("tok#") if not i.get("revoked")]
    if ask.get("action") == "list":
        waiting = [i["slug"] for i in projects if unsaved(i)
                   or (not state(i).get("history") and _site_is_live(i["slug"]))
                   or (state(i).get("history") and "site" in state(i)["history"][0].get("stored", []) and not _preview_is_live(i["slug"]))]
        return {"ok": True, "projects": len(projects), "waiting": sorted(waiting)}
    item = next((i for i in projects if i["slug"] == ask.get("slug")), None)
    if ask.get("action") != "save" or not item:
        return {"ok": False, "error": "Unknown request."}
    try:
        item, version = save_live(item, now, "teacher:setup", "Saved by the owner")
    except PortalError as e:
        return {"ok": False, "error": str(e)}
    return {"ok": True, "slug": item["slug"], "version": version}
