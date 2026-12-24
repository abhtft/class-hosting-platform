"""Copy to dev (docs/COPY_TO_DEV.md): make a copy of one project on another platform, usually the dev one, without any customer data, so a bug on a
live project can be seen, fixed and tested there.

Two platforms take part, and each changes only itself, when an owner or admin presses a button while signed in there:

  the platform that has the project (COPY_TO_PORTAL is the other one's portal address)
    offer, start        pack the live code and make a one-time code that works for CODE_SECONDS
  the platform that gets the copy (COPY_FROM_PORTALS lists the portal addresses it takes copies from)
    look, bring, publish    the Bring it in page: show what is in the package, make the zz- project, publish its code
  between the two servers, with the code and nothing else
    public_route        /api/copy/look (what is inside), /files (once: two short download addresses), /keys (once: the ticked keys' values)

What goes: the website and backend code that is live now, the feature switches and limits, and the NAMES of the backend's own keys. A key's value goes
only when it was ticked, is read from the live backend at the moment the other server asks, and is never stored, shown or logged on the way.
What never goes: stored data, uploaded files, books, leads, visitors' accounts, the domain, the public name, Studio chat, AWS extras, tokens, people.

A copy's name always starts with zz-, because both platforms may live in one AWS account, where a backend is called sd-<name>: a copy under the
project's own name would replace the live backend. Copying again replaces the earlier copy of the same project and nothing else.
"""
import hashlib
import json
import os
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request

from botocore.exceptions import ClientError

import platform_settings
import portal
from portal import DAY, PortalError, db

CODE_SECONDS = platform_settings.value("tokens.copyCodeMinutes") * 60
COPY_DAYS = platform_settings.value("tokens.copyDays")
FORMAT = 1
FOLDER = "uploads/copy/"  # the packed files wait here; everything under uploads/ is deleted after a day at the latest
PARTS = ("site", "backend")
CODE_RE = re.compile(r"[A-Za-z0-9_-]{40,64}")
PORTAL_RE = re.compile(r"https://[a-z0-9][a-z0-9.-]{2,120}[a-z0-9]")
OUTSIDE_RE = re.compile(r"SUPABASE|DATABASE|POSTGRES|MYSQL|MONGO|REDIS|FIREBASE|FIRESTORE|DYNAMO|(^|_)(DB|PG|SQL)(_|$)", re.I)
EXPIRED = "This code does not work any more. Press Copy to dev on the live project again."
MAX_ANSWER_BYTES = 512 * 1024


# ---------- settings and views ----------
def target():
    """The portal address this platform sends copies to, or ""."""
    address = (os.environ.get("COPY_TO_PORTAL") or "").strip().rstrip("/")
    return address if PORTAL_RE.fullmatch(address) else ""


def sources():
    """The portal addresses this platform takes copies from."""
    listed = [a.strip().rstrip("/") for a in (os.environ.get("COPY_FROM_PORTALS") or "").split(",")]
    return [a for a in listed if PORTAL_RE.fullmatch(a)]


def view(item):
    """In every project's view: whether Copy to dev is offered here, and, on a copy, where it came from. Names only."""
    out = {"can_send": bool(target())}
    of = item.get("copy_of")
    if of:
        out["of"] = {"slug": of["slug"], "at": of["at"], "missing": _missing(item)}
    return out


def _missing(item):
    have = set((item.get("backend") or {}).get("env_names") or [])
    return [n for n in (item.get("copy_of") or {}).get("keys", []) if n not in have]


def copy_name(slug):
    """zz-<slug>, within the 30 characters a name may have; a long name keeps its start and gets four characters that tell two long names apart."""
    if len(slug) <= 27:
        return "zz-" + slug
    return f"zz-{slug[:22].rstrip('-')}-{hashlib.sha256(slug.encode()).hexdigest()[:4]}"


# ---------- the platform that has the project ----------
def _own_env(item):
    """The backend's own variables: everything on the live function that the platform did not put there."""
    import ai
    import auth
    import backends
    import capabilities
    import knowledge
    import storage
    name = backends.settings(item).get("function_name")
    if not name:
        return {}
    try:
        current = backends._current_env(name)
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceNotFoundException":
            return {}
        raise PortalError(502, "Could not read the live backend's keys. Try again in a minute.")
    platform = set(ai.env_for(item)) | set(auth.ENV_NAMES) | set(capabilities.ENV_NAMES) | set(storage.ENV_NAMES) | set(knowledge.ENV_NAMES)
    return {k: v for k, v in current.items() if k not in platform}


def _require_target(item):
    if not target():
        raise PortalError(404, "Copy to dev is not set up on this platform.")
    if item.get("revoked"):
        raise PortalError(409, "This project is revoked, so it can't be copied.")


def offer(item):
    """What the dialog shows before anything is packed: where it goes and the backend's own keys, by name."""
    _require_target(item)
    return {"to": target(), "keys": [{"name": n, "outside": bool(OUTSIDE_RE.search(n))} for n in sorted(_own_env(item))], "minutes": CODE_SECONDS // 60}


def _settings(item):
    """The project's switches and limits, without ids, secrets, people or addresses."""
    import ai
    import backends
    import jobs
    import knowledge
    import leads
    import site_feedback
    import storage
    import traces
    b, j, a, trace, lead = backends.settings(item), jobs.limits(item), ai.settings(item), traces.settings(item), leads.settings(item)
    return {
        "backend": {"enabled": bool(b.get("enabled")), "runs_limit": b.get("runs_limit", backends.DEFAULT_RUNS), "runs_period": b.get("runs_period", "month"),
                    "inflight_per_student": int(b.get("inflight_per_student") or 0),
                    "jobs_enabled": bool(j["enabled"]), "jobs_per_day": j["per_day"], "jobs_concurrent": j["concurrent"], "jobs_minutes": j["minutes"]},
        "storage": {"enabled": bool(storage.settings(item).get("enabled")), **storage.limits(item)},
        "knowledge": {"enabled": bool(knowledge.settings(item).get("enabled")), **knowledge.limits(item)},
        "ai": {"enabled": bool(a.get("enabled")), "provider": ai.provider(item), "model": a.get("model") or ""},  # no cap: the copy spends the other platform's money
        "signin": {"enabled": bool((item.get("auth") or {}).get("enabled"))},
        "traces": {} if not traces.available() else {k: trace[k] for k in ("enabled", "level", "retention_days", "student_view", "daily_limit") if k in trace},
        "leads": {k: lead[k] for k in ("enabled", "business", "heading", "intro", "interests", "trigger", "delay", "button", "lift", "followup") if k in lead},
        "site_feedback": {"enabled": site_feedback.enabled(item)},
        "build_levels": {"floor": item.get("build_floor") or "", "ceiling": item.get("build_ceiling") or ""},
    }


def _record_key(code):
    return "copy#" + hashlib.sha256(code.encode()).hexdigest()


def _file_key(record, part):
    return f"{FOLDER}{record['pk'][5:37]}/{part}.zip"


def start(item, body, now, who):
    """Pack the project's live code and make the one-time code. The live project is only read."""
    import releases
    _require_target(item)
    asked = (body or {}).get("keys") or []
    names = sorted(_own_env(item))
    if not isinstance(asked, list) or any(n not in names for n in asked):
        raise PortalError(400, "A ticked key is not on the live backend any more. Close this and press Copy to dev again.")
    item = releases.settle_backend(item, now)
    code = secrets.token_urlsafe(32)
    record = {"pk": _record_key(code), "slug": item["slug"], "token": item["id"], "keys": sorted(set(asked)), "by": who,
              "expires_at": now + CODE_SECONDS, "ttl": now + DAY}
    try:
        parts = releases.copy_live(item, lambda p: _file_key(record, p))
    except PortalError:
        raise
    except Exception as e:  # noqa: BLE001 said in plain words; the live project was only read
        portal.log("copy_pack_failed", slug=item["slug"], error=type(e).__name__)
        raise PortalError(502, "The live code could not be packed. Nothing changed. Try again in a minute.")
    if "site" not in parts:
        raise PortalError(409, "This project has nothing published yet, so there is nothing to copy.")
    b = item.get("backend") or {}
    record["manifest"] = {
        "format": FORMAT, "slug": item["slug"], "parts": parts, "runtime": b.get("runtime", "") if "backend" in parts else "",
        "keys": [{"name": n, "value": n in asked, "outside": bool(OUTSIDE_RE.search(n))} for n in names],
        "settings": _settings(item), "kit": (item.get("kit") or {}).get("version", ""), "expires_at": record["expires_at"]}
    db().put(record)
    portal.log("copy_code_made", slug=item["slug"], parts=parts, keys=len(record["keys"]), by=who)
    return {"code": code, "to": target(), "expires_at": record["expires_at"]}


def _record(body, now):
    code = (body or {}).get("code")
    record = db().get(_record_key(code)) if isinstance(code, str) and CODE_RE.fullmatch(code) else None
    if not record or now >= record["expires_at"] or not target():
        raise PortalError(404, EXPIRED)
    return record


def _once(record, what, now):
    """True for the first caller only, also when two ask at the same moment."""
    return db().counter_add(f"{record['pk']}#{what}", limit=1, ttl=now + DAY) is not None


def public_route(method, path, body, now):
    """The other platform's server asks, with the code. Nothing here needs, or gives, a session."""
    step = path.rsplit("/", 1)[1]
    if method != "POST" or path != f"/api/copy/{step}" or step not in ("look", "files", "keys"):
        raise PortalError(404, "Unknown route.")
    record = _record(body, now)
    manifest = record["manifest"]
    if step == "look":
        if db().get(f"{record['pk']}#files"):
            raise PortalError(404, EXPIRED)
        return {"manifest": manifest}
    import backends
    s3, bucket = backends.client("s3"), os.environ["BUCKET"]
    if step == "files":
        if not _once(record, "files", now):
            raise PortalError(404, EXPIRED)
        portal.log("copy_files_given", slug=record["slug"])
        return {"manifest": manifest, "files": {p: s3.generate_presigned_url("get_object", Params={"Bucket": bucket, "Key": _file_key(record, p)}, ExpiresIn=300) for p in manifest["parts"]}}
    if not db().get(f"{record['pk']}#files") or not _once(record, "keys", now):
        raise PortalError(404, EXPIRED)
    item = db().get(f"tok#{record['token']}")
    values = {k: v for k, v in _own_env(item).items() if k in record["keys"]} if item and record["keys"] else {}
    s3.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": _file_key(record, p)} for p in PARTS], "Quiet": True})
    portal.log("copy_keys_given", slug=record["slug"], keys=len(values))
    return {"values": values}


# ---------- the platform that gets the copy ----------
class _NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kw):
        return None


_open = urllib.request.build_opener(_NoRedirects).open  # tests plug in a fake here


def _ask(body, step):
    """Ask the platform the package comes from. Only the addresses in this platform's own settings are ever called."""
    source, code = str((body or {}).get("from") or "").rstrip("/"), (body or {}).get("code")
    if not sources():
        raise PortalError(404, "Bringing in a copy is not set up on this platform.")
    if source not in sources():
        raise PortalError(403, "This platform does not take copies from that address. The owner can add it with  node setup.mjs plan --copy-from <address>.")
    if not isinstance(code, str) or not CODE_RE.fullmatch(code):
        raise PortalError(400, EXPIRED)
    ask = urllib.request.Request(f"{source}/api/copy/{step}", data=json.dumps({"code": code}).encode(), method="POST",
                                 headers={"content-type": "application/json", "user-agent": "copy-to-dev"})
    try:
        with _open(ask, timeout=20) as answer:
            data = json.loads(answer.read(MAX_ANSWER_BYTES))
    except urllib.error.HTTPError as e:
        raise PortalError(409, EXPIRED if e.code == 404 else "The other platform refused the request. Press Copy to dev there again.")
    except (OSError, ValueError):
        raise PortalError(502, "The other platform did not answer. Try again in a minute.")
    if not isinstance(data, dict):
        raise PortalError(502, "The other platform sent an answer this platform can't read.")
    return data


def _manifest(data):
    """The package's description, checked: it comes from another server, so nothing in it is used as it is."""
    m = data.get("manifest")
    ok = isinstance(m, dict) and m.get("format") == FORMAT and isinstance(m.get("slug"), str) and portal.SLUG_RE.match(m["slug"]) and isinstance(m.get("settings"), dict)
    ok = ok and isinstance(m.get("parts"), list) and "site" in m["parts"] and all(p in PARTS for p in m["parts"]) and isinstance(m.get("keys"), list)
    import backends
    ok = ok and all(isinstance(k, dict) and isinstance(k.get("name"), str) and backends.ENV_NAME_RE.match(k["name"]) for k in m["keys"])
    if not ok:
        raise PortalError(409, "This package comes from a platform with another version. Update both platforms, then press Copy to dev again.")
    return m


def _earlier(slug, name):
    """The project that has the copy's name now: None, or an earlier copy of the same project. Anything else is refused."""
    lock = db().get(f"slug#{name}")
    item = db().get(f"tok#{lock['token']}") if lock else None
    if lock and (not item or (item.get("copy_of") or {}).get("slug") != slug):
        raise PortalError(409, f"There is already a project called {name} here that is not a copy of {slug}. Nothing changed. Rename or remove it first.")
    return item


def _foreign_backend(name, item):
    """Both platforms may be in one AWS account, where a backend's name is shared. A function that this copy does not own is never touched."""
    import backends
    if not backends.available() or (item and (item.get("backend") or {}).get("function_name")):
        return
    try:
        backends.client("lambda").get_function_configuration(FunctionName=backends.function_name(name))
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceNotFoundException":
            return
        raise PortalError(502, "Could not check the copy's backend name. Try again in a minute.")
    raise PortalError(409, f"Another platform in this AWS account already has a backend for {name}, so the copy could not have its own. Nothing changed.")


def look(body, now):
    m = _manifest(_ask(body, "look"))
    name = copy_name(m["slug"])
    earlier = _earlier(m["slug"], name)
    on = sorted(k for k, v in m["settings"].items() if isinstance(v, dict) and v.get("enabled"))
    return {"slug": m["slug"], "name": name, "parts": m["parts"], "keys": [{"name": k["name"], "value": k.get("value") is True, "outside": k.get("outside") is True} for k in m["keys"]],
            "features": on, "days": COPY_DAYS, "expires_at": m.get("expires_at"), "replaces": {"id": earlier["id"], "at": earlier["copy_of"]["at"]} if earlier else None}


def _download(address, limit):
    """One packed file from S3. Only an https address of S3 itself is opened."""
    parts = urllib.parse.urlsplit(address if isinstance(address, str) else "")
    if parts.scheme != "https" or not (parts.hostname or "").endswith(".amazonaws.com"):
        raise PortalError(502, "The other platform sent an address this platform does not open.")
    try:
        with _open(address, timeout=20) as answer:
            data = answer.read(limit + 1)
    except OSError:
        raise PortalError(502, "The packed files could not be fetched. Press Copy to dev again.")
    if len(data) > limit:
        raise PortalError(400, "The packed project is larger than this platform allows.")
    return data


def bring(body, now, who, site_url):
    """Step 1: make (or renew) the zz- project, set its switches and fetch the code. Nothing is published yet."""
    import backends
    import releases
    m = _manifest(_ask(body, "look"))
    slug, name = m["slug"], copy_name(m["slug"])
    item = _earlier(slug, name)
    _foreign_backend(name, item)
    data = _ask(body, "files")
    m, files = _manifest(data), data.get("files") or {}
    if m["slug"] != slug:
        raise PortalError(409, EXPIRED)
    fetched = {p: _download(files.get(p), platform_settings.mb("frontend.maxZipMB") if p == "site" else backends.MAX_ZIP_BYTES) for p in m["parts"]}
    replaced = bool(item)
    if item and item.get("revoked"):  # the old copy's token was withdrawn: the new copy gets its own
        _drop(item)
        item = None
    if item:
        item = _empty(item, now)
        item = db().update(item["pk"], {"expires_at": now + COPY_DAYS * DAY, "archived": False})
    else:
        made = portal.create_token({"days": COPY_DAYS, "student_name": f"Copy of {slug}", "slug": name}, now, site_url)
        item = db().get(f"tok#{made['item']['id']}")
    source = urllib.parse.urlsplit(str(body["from"])).hostname
    item = db().update(item["pk"], {"copy_of": {"slug": slug, "from": source, "at": now, "by": who, "keys": [k["name"] for k in m["keys"]], "parts": m["parts"], "waiting": True}})
    item, notes = _apply(item, m["settings"], now)
    if "backend" in m["parts"] and not (item.get("backend") or {}).get("enabled"):
        fetched.pop("backend", None)
    for part, packed in fetched.items():
        backends.client("s3").put_object(Bucket=os.environ["BUCKET"], Key=releases.release_key(name, "incoming", part), Body=packed, ContentType="application/zip")
    if m.get("kit"):
        portal.record_kit(item, {"version": m["kit"]}, now)
    item = db().get(item["pk"])
    portal.log("copy_brought_in", slug=name, source=slug, parts=sorted(fetched), replaced=replaced, by=who)
    return item, {"notes": notes, "parts": sorted(fetched), "replaced": replaced}


def publish(item, body, now, who):
    """Step 2: fetch the ticked keys' values, keep them only on the new backend, and publish the copy."""
    import releases
    of = item.get("copy_of")
    parts = [p for p in PARTS if releases._exists(releases.release_key(item["slug"], "incoming", p))] if of and of.get("waiting") else []
    if "site" not in parts:
        raise PortalError(409, "There is nothing waiting to be published for this project. Press Copy to dev again.")
    import backends
    values = _ask(body, "keys").get("values")
    values = {k: v for k, v in (values if isinstance(values, dict) else {}).items()
              if k in of["keys"] and isinstance(v, str) and backends.ENV_NAME_RE.match(k) and not k.startswith(backends.ENV_RESERVED) and k not in backends.ENV_RESERVED_NAMES}
    item, out = releases.publish_incoming(item, parts, now, f"teacher:{who}", who, own_env=values)
    item = db().update(item["pk"], {"copy_of": {**item["copy_of"], "waiting": False}})
    portal.log("copy_published", slug=item["slug"], source=of["slug"], parts=parts, keys=len(values), by=who)
    return item, {"published": out, "missing": _missing(item) if "backend" in parts else []}


def _empty(item, now):
    """An earlier copy, before the new one replaces it: its backend goes (the new one may be in another language and gets its own keys), and so does its test data."""
    import backends
    import storage
    if (item.get("backend") or {}).get("function_name"):
        item = backends.remove(item, now)
    if storage.available() and storage.settings(item).get("key"):
        storage.clear(item, "all", now)
    return item


def _drop(item):
    import backends
    if (item.get("backend") or {}).get("function_name"):
        backends.remove(item, 0)
    db().delete(item["pk"])
    db().delete(f"slug#{item['slug']}")


def _apply(item, want, now):
    """The project's switches and limits, through the same functions the admin's own switches use. What this platform does not have, or refuses, is
    left off and named, so nobody looks for a bug that is only a missing feature."""
    import ai
    import auth
    import backends
    import build_levels
    import knowledge
    import leads
    import site_feedback
    import storage
    import traces
    notes = []

    def part(key):
        value = want.get(key)
        return dict(value) if isinstance(value, dict) else {}

    def turn(label, wanted, is_on, change):
        nonlocal item
        if not wanted.get("enabled") and not is_on:
            return
        try:
            change(wanted)
        except PortalError as e:
            if wanted.get("enabled"):
                notes.append(f"{label}: {e}")
        item = db().get(item["pk"])

    def use_ai(w):
        for body in ({"enabled": w["enabled"], "provider": w.get("provider"), "model": w.get("model") or ""}, {"enabled": w["enabled"]}):
            try:
                return ai.set_ai(item, body, now)
            except PortalError as e:
                if e.status not in (400, 503) or len(body) == 1:
                    raise
        return None

    turn("Backend", part("backend"), backends.settings(item).get("enabled"), lambda w: backends.set_backend(item, w, now))
    turn("Storage", part("storage"), storage.settings(item).get("enabled"), lambda w: storage.set_storage(item, w, now))
    turn("Books", part("knowledge"), knowledge.settings(item).get("enabled"), lambda w: knowledge.set_knowledge(item, w, now))
    turn("AI", {**part("ai"), "enabled": part("ai").get("enabled") is True}, ai.settings(item).get("enabled"), use_ai)
    turn("Google sign-in", part("signin"), auth.is_on(item), lambda w: auth.enable_app(item) if w.get("enabled") else auth.disable_app(item))
    turn("Traces", part("traces"), traces.settings(item).get("enabled"), lambda w: traces.set_settings(item, w))
    turn("Lead card", part("leads"), leads.settings(item)["enabled"], lambda w: leads.set_settings(item, w, now))
    if isinstance(part("site_feedback").get("enabled"), bool):
        item = site_feedback.set_enabled(item, part("site_feedback"), now)
    levels = part("build_levels")
    if levels:
        try:
            item = build_levels.set_project_limits(item, {"floor": levels.get("floor") or "", "ceiling": levels.get("ceiling") or ""}, now)
        except PortalError as e:
            notes.append(f"Build levels: {e}")
    if part("knowledge").get("enabled"):
        notes.append("Books: the shelves start empty. Add a test book if the bug needs one.")
    return item, notes
