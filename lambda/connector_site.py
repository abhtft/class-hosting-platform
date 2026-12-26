"""Claude connector phases P2 & P3 (docs/CLAUDE_CONNECTOR.md): read, save, publish, undo and inspect backend logs for a site from a chat.

  - The saved draft is the student's PERSONAL project in project sync (projects.py): the same manifest, blobs and history the kit uses, so nothing
    new is stored and the teacher sees every save in the project's history. A save from a chat is a commit by "connector".
  - Plain pages (HTML, CSS, JS and other text files) plus optional backend/app.py (and backend/schemas/*.json) when Backend is switched on,
    up to connector.maxFiles files of connector.maxFileKB each. A personal project with computer-kit files (package.json, images, etc.)
    can be read here but not changed or published from a chat.
  - When preview sites are on (preview.py), publish/undo go to the project's PREVIEW address (and Make live stays in the portal). When preview
    sites are switched off, publish/undo update the live site (and live backend) directly after student_said_yes: true.
  - backend_logs reads recent masked CloudWatch log lines for the student's backend function (backends.logs).
"""
import datetime
import glob
import hashlib
import io
import json
import os
import time
import urllib.request
import zipfile

import backends
import platform_settings
import portal
import preview as preview_mod
import projects
from portal import PortalError, db

MAX_FILES = platform_settings.value("connector.maxFiles")
MAX_FILE_BYTES = platform_settings.kb("connector.maxFileKB")
TEXT_TYPES = (".html", ".htm", ".css", ".js", ".mjs", ".json", ".txt", ".md", ".svg", ".xml", ".csv", ".webmanifest")
BACKEND_ENTRY = "backend/app.py"
SCHEMA_PREFIX = "backend/schemas/"
KIT_MARKERS = ("package.json", "vite.config.ts", "vite.config.js", "backend/index.mjs")
AUTHOR = "connector"
BACKEND_WAIT_SECONDS = 8  # how long a publish or undo waits for the backend to be ready
PUBLISH_BUDGET_SECONDS = 20  # no waiting past this point of a publish: the function stops at 29 and still has the undo record to save

publish_preview = None  # set by app.handler: slug -> preview publish reply
publish_live = None  # set by app.handler: item -> live publish reply
portal_base = ""  # set by connector.call_tool: https://<portal host> for fetching /starter-kit.zip
_HELPER_CACHE = {}


def snapshot_key(slug):
    return f"conn#{slug}"


def _draft(item, now, create=False):
    return projects.for_student(item, "personal", now, create=create)


def _is_backend_path(path):
    if path == BACKEND_ENTRY:
        return True
    if path.startswith(SCHEMA_PREFIX) and path.endswith(".json"):
        rest = path[len(SCHEMA_PREFIX):]
        return bool(rest) and "/" not in rest
    return False


def _is_plain_path(path):
    if path in KIT_MARKERS:
        return False
    if path.startswith("backend/"):
        return _is_backend_path(path)
    return path.lower().endswith(TEXT_TYPES)


def _not_plain(files):
    """The paths that make a project something these tools do not build (a kit project, Node backend, pictures)."""
    return sorted(p for p in files if not _is_plain_path(p))


def _check_plain(files):
    odd = _not_plain(files)
    if odd:
        shown = ", ".join(odd[:5]) + (" and more" if len(odd) > 5 else "")
        raise PortalError(409, f"This site is built on a computer (it holds {shown}), so a chat can't change or publish it. "
                               "Keep working on it with the kit, or ask the teacher to start a fresh project.")


def _text_path(item, value):
    path = projects.clean_path(value)
    if path.startswith("backend/"):
        if not _is_backend_path(path):
            raise PortalError(400, f"{path}: put Python backend code in backend/app.py (or schemas in backend/schemas/<name>.json). "
                                   "Platform helpers (class_*.py) are bundled automatically when publishing.")
        if not backends.settings(item).get("enabled"):
            raise PortalError(403, "Backend is not switched on for this project. Ask your teacher to enable Backend first.")
        return path
    if path in KIT_MARKERS or not path.lower().endswith(TEXT_TYPES):
        raise PortalError(400, f"{path}: only text files can be saved from a chat ({', '.join(TEXT_TYPES)}, plus backend/app.py when Backend is on). Pictures go through the portal's upload.")
    return path


def _blob(project, sha):
    try:
        body = projects._s3().get_object(Bucket=projects._bucket(), Key=projects.blob_key(project["kind"], project["name"], sha))["Body"].read()
    except Exception as e:  # a missing blob: the teacher cleared the project
        if getattr(e, "response", {}).get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            raise PortalError(410, "A saved file is no longer kept (the project was cleared). Save it again.")
        raise
    if hashlib.sha256(body).hexdigest() != sha:
        raise PortalError(500, "A saved file does not match its record. Ask the teacher.")
    return body


def _helper_files():
    """Platform Python helpers (class_*.py) bundled alongside backend/app.py on publish.
    Reads student/class_*.py in local tests, or fetches <portal_base>/starter-kit.zip in AWS Lambda (cached per warm container)."""
    if _HELPER_CACHE:
        return dict(_HELPER_CACHE)
    helpers = {}
    student_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "student")
    for path in sorted(glob.glob(os.path.join(student_dir, "class_*.py"))):
        with open(path, "rb") as f:
            helpers[os.path.basename(path)] = f.read()
    if helpers:
        _HELPER_CACHE.update(helpers)
        return helpers
    if portal_base:
        try:
            with urllib.request.urlopen(f"{portal_base.rstrip('/')}/starter-kit.zip", timeout=10) as resp:
                raw = resp.read()
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                for name in archive.namelist():
                    if name.startswith("backend/class_") and name.endswith(".py") and "/" not in name[len("backend/"):]:
                        helpers[name[len("backend/"):]] = archive.read(name)
        except Exception as e:
            portal.log("connector_helper_error", error=type(e).__name__)
            raise PortalError(503, "Platform Python helpers could not be loaded right now. Try publishing again in a moment.")
    if not helpers:
        raise PortalError(503, "Platform Python helpers are not available yet. Ask your teacher to run portal publish first.")
    _HELPER_CACHE.update(helpers)
    return helpers


# ---------- tools ----------
def list_files(item, now):
    project = _draft(item, now)
    files = project.get("files") or {}
    if not files:
        return "The site has no saved files yet. Save an index.html first."
    lines = [f"{len(files)} saved files (draft version {project['rev']}):"]
    lines += [f"- {path} ({entry['size']} bytes, saved by {entry.get('by') or 'unknown'})" for path, entry in sorted(files.items())]
    odd = _not_plain(files)
    if odd:
        lines.append("This site holds files a chat can't build (it was made on a computer), so it can be read here but not changed or published.")
    return "\n".join(lines)


def read_file(item, now, args):
    path = projects.clean_path(args.get("path"))
    project = _draft(item, now)
    entry = (project.get("files") or {}).get(path)
    if not entry:
        raise PortalError(404, f"{path} is not saved. Call list_files to see what is.")
    is_readable_text = path.lower().endswith(TEXT_TYPES) or _is_backend_path(path)
    if not is_readable_text or entry["size"] > MAX_FILE_BYTES:
        raise PortalError(400, f"{path} is not a text file a chat can read.")
    try:
        return _blob(project, entry["sha"]).decode("utf-8")
    except UnicodeDecodeError:
        raise PortalError(400, f"{path} is not UTF-8 text.")


def _changes(item, project, args):
    """Turn save_files arguments into project sync changes. Writes nothing."""
    puts, deletes = args.get("files") or [], args.get("delete") or []
    if not isinstance(puts, list) or not isinstance(deletes, list) or not (puts or deletes):
        raise PortalError(400, "Send files (a list of {path, content}) and/or delete (a list of paths).")
    if len(puts) + len(deletes) > min(MAX_FILES, projects.MAX_CHANGES):
        raise PortalError(400, f"Save at most {min(MAX_FILES, projects.MAX_CHANGES)} files in one call.")
    current, seen, changes, blobs = project.get("files") or {}, set(), [], {}
    for entry in puts:
        if not isinstance(entry, dict) or not isinstance(entry.get("content"), str):
            raise PortalError(400, "Each file is {path, content} with the content as text.")
        path = _text_path(item, entry.get("path"))
        data = entry["content"].encode("utf-8")
        if len(data) > MAX_FILE_BYTES:
            raise PortalError(413, f"{path} is {len(data) // 1024} KB; a file can be up to {MAX_FILE_BYTES // 1024} KB. Split it into smaller files.")
        sha = hashlib.sha256(data).hexdigest()
        blobs[sha] = data
        changes.append({"path": path, "op": "put", "base": (current.get(path) or {}).get("sha"), "sha256": sha, "size": len(data)})
        seen.add(path)
    for value in deletes:
        path = projects.clean_path(value, deleting=True)
        if path not in current:
            raise PortalError(404, f"{path} is not saved, so it can't be deleted.")
        changes.append({"path": path, "op": "delete", "base": current[path]["sha"]})
        seen.add(path)
    if len(seen) != len(changes):
        raise PortalError(400, "A path appears twice.")
    after = {p for p in current if p not in seen} | {c["path"] for c in changes if c["op"] == "put"}
    if len(after) > MAX_FILES:
        raise PortalError(413, f"A site built in a chat can hold {MAX_FILES} files; this would make it {len(after)}.")
    return changes, blobs


def _commit(project, changes, blobs, now, label):
    s3 = projects._s3()
    for sha, data in blobs.items():  # content-addressed: the same bytes always land at the same key, so a repeat is harmless
        s3.put_object(Bucket=projects._bucket(), Key=projects.blob_key(project["kind"], project["name"], sha), Body=data)
    status, body = projects.commit(project, {"changes": changes}, AUTHOR, now, label=label)
    if status != 200:  # a conflict: someone pushed the same files from a computer a moment ago
        raise PortalError(409, "These files changed on a computer just now. Call list_files and read them again, then save.")
    return body


def save_files(item, now, args):
    project = _draft(item, now, create=True)
    _check_plain(project.get("files") or {})
    changes, blobs = _changes(item, project, args)
    body = _commit(project, changes, blobs, now, label="Saved from Claude")
    portal.log("connector_saved", slug=item["slug"], files=len(changes), rev=body["rev"])
    saved = [c["path"] for c in changes if c["op"] == "put"]
    gone = [c["path"] for c in changes if c["op"] == "delete"]
    words = []
    if saved:
        words.append(f"Saved {', '.join(saved)}.")
    if gone:
        words.append(f"Deleted {', '.join(gone)}.")
    words.append(f"The draft now holds {body['files']} files. Nothing is published yet.")
    return " ".join(words)


def _zip(project, files, prefix="", extra=None):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, entry in sorted(files.items()):
            arcname = path[len(prefix):] if prefix and path.startswith(prefix) else path
            archive.writestr(arcname, _blob(project, entry["sha"]))
        for name, data in sorted((extra or {}).items()):
            archive.writestr(name, data)
    return buffer.getvalue()


def _wait_for_backend(item, side, now, started, clock=time.monotonic, sleep=time.sleep):
    """After a publish: ask AWS once a second whether the backend is done, so the saved state is right without anyone opening the status.
    At most BACKEND_WAIT_SECONDS, and never past PUBLISH_BUDGET_SECONDS since `started` (this function stops at 29). Returns the backend's record on
    that side. An error here never fails the publish: it is already done, and the next look tries again."""
    import preview_backend
    step, read = (preview_backend.advance, preview_backend.settings) if side == "preview" else (backends.advance, backends.settings)
    begun = clock()
    deadline = min(begun + BACKEND_WAIT_SECONDS, started + PUBLISH_BUDGET_SECONDS)
    record, error = read(item), ""
    while True:
        try:
            # read again each time: a step saves the whole backend record, and a switch the teacher flips meanwhile must stay flipped.
            # A consistent read: an ordinary one may still show the record from before this publish, which says "ready"
            record = read(step(db().get(item["pk"], consistent=True) or item, now))
            error = ""
        except Exception as e:  # noqa: BLE001 see above
            error = type(e).__name__
        if record.get("state") != "creating" or clock() + 1 > deadline:
            break
        sleep(1)
    portal.log("connector_backend", slug=item["slug"], side=side, state=record.get("state", "none"), ms=int((clock() - begun) * 1000),
               **({"error": error} if error else {}))
    return record


def _backend_note(record):
    """What the chat says about the backend after a publish or an undo."""
    if record.get("state") == "ready":
        return "The backend is ready."
    if record.get("state") == "failed":
        return f"The backend could not start: {record.get('error') or 'the deployment failed.'}"
    if record.get("env_pending"):  # a preview whose variables are not in place: only a status check puts them there, so this one can't promise more
        return "The preview backend is still starting. Call site_status in a few seconds to finish it, then test /api/..."
    return "The backend is still starting; it will answer by itself in a moment."


def _publish(item, project, files, now):
    """Put `files` (path -> {sha, size}) on preview (when PreviewEnabled) or live (when previews are off), including backend/app.py if present."""
    started = time.monotonic()
    frontend = {p: e for p, e in files.items() if not p.startswith("backend/")}
    backend_files = {p: e for p, e in files.items() if p.startswith("backend/")}
    if "index.html" not in frontend:
        raise PortalError(400, "Save an index.html first: it is the site's front page.")
    if backend_files and BACKEND_ENTRY not in backend_files:
        raise PortalError(400, "Save backend/app.py first (handler or class_app.App) before publishing a backend.")

    preview_on = preview_mod.enabled()
    s3, bucket, slug = projects._s3(), projects._bucket(), item["slug"]
    upload_key = preview_mod.upload_key(slug) if preview_on else f"uploads/{slug}.zip"
    s3.put_object(Bucket=bucket, Key=upload_key, Body=_zip(project, frontend))
    reply = publish_preview(slug) if preview_on else publish_live(item)
    if reply["statusCode"] != 200:
        raise PortalError(reply["statusCode"], json.loads(reply["body"]).get("error", "The publish failed."))

    if preview_on:
        import releases
        fresh = db().update(item["pk"], {"last_preview_at": now})
        if reply.get("kept"):
            releases.note_candidate(fresh, "site", now)
    else:
        fresh = db().update(item["pk"], {"last_deploy_at": now})

    backend_note = ""
    if backend_files:
        if backends.settings(fresh).get("enabled"):
            bzip = _zip(project, backend_files, prefix="backend/", extra=_helper_files())
            if preview_on:
                import preview_backend
                s3.put_object(Bucket=bucket, Key=preview_backend.upload_key(slug), Body=bzip)
                fresh = preview_backend.publish(fresh, now)
            else:
                s3.put_object(Bucket=bucket, Key=f"uploads/{slug}-backend.zip", Body=bzip)
                fresh = backends.publish(fresh, now)
            backend_note = "Backend code uploaded. " + _backend_note(_wait_for_backend(fresh, "preview" if preview_on else "live", now, started))
        else:
            backend_note = "Backend is switched off by the teacher, so backend/app.py was not deployed."
    result = json.loads(reply["body"])
    if backend_note:
        result["backend_note"] = backend_note
    return result


def _ready_to_publish(args):
    if args.get("student_said_yes") is not True:
        raise PortalError(400, "Ask the student first, then call this again with student_said_yes: true.")
    handler = publish_preview if preview_mod.enabled() else publish_live
    if handler is None:
        raise PortalError(503, "Publishing is not available right now. Try again in a minute.")


def publish(item, now, args):
    _ready_to_publish(args)
    project = _draft(item, now)
    files = {path: {"sha": e["sha"], "size": e["size"]} for path, e in (project.get("files") or {}).items()}
    if "index.html" not in files:
        raise PortalError(400, "Save an index.html first: it is the site's front page.")
    _check_plain(files)
    preview_on = preview_mod.enabled()
    snapshot = db().get(snapshot_key(item["slug"])) or {}
    stamp = item.get("last_preview_at") if preview_on else item.get("last_deploy_at")
    other = bool(stamp and stamp != snapshot.get("at"))
    where = "preview" if preview_on else "live site"
    if other and args.get("replace_other") is not True:
        day = time.strftime("%Y-%m-%d", time.gmtime(stamp))
        raise PortalError(409, f"The {where} was last published from somewhere else (a computer or the portal) on {day} (UTC). Publishing "
                               "replaces all of it. Tell the student, and call publish again with replace_other: true only if they agree.")
    result = _publish(item, project, files, now)
    side = "preview" if preview_on else "live"
    db().put({"pk": snapshot_key(item["slug"]), "current": files, "previous": snapshot.get("current") if not other else None, "at": now, "side": side})
    portal.log("connector_published", slug=item["slug"], files=len(files), side=side)
    default_url = preview_mod.site_url(item["slug"]) if preview_on else ""
    url = result.get("url") or default_url
    lines = [f"Published {result.get('files', len(files))} files to the {where}: {url}"]
    if preview_on:
        lines.append("Only the student can see it there. To put it on the live site, the student opens the portal and presses Make live.")
    else:
        lines.append("It is live now (preview sites are switched off on this platform).")
    if result.get("backend_note"):
        lines.append(result["backend_note"])
    if result.get("warning"):
        lines.append(result["warning"])
    return "\n".join(lines)


def undo(item, now, args):
    _ready_to_publish(args)
    preview_on = preview_mod.enabled()
    snapshot = db().get(snapshot_key(item["slug"])) or {}
    stamp = item.get("last_preview_at") if preview_on else item.get("last_deploy_at")
    where = "preview" if preview_on else "live site"
    if stamp and stamp != snapshot.get("at"):
        raise PortalError(409, f"The {where} was published from somewhere else after the last chat publish, so undo would replace that. "
                               "Tell the student; they can publish again from where they work.")
    previous = snapshot.get("previous")
    if not previous:
        raise PortalError(404, "There is no earlier chat publish to go back to.")
    project = _draft(item, now, create=True)
    _check_plain(project.get("files") or {})
    result = _publish(item, project, previous, now)
    current = project.get("files") or {}
    changes = [{"path": p, "op": "delete", "base": current[p]["sha"]} for p in sorted(current) if p not in previous]
    changes += [{"path": p, "op": "put", "base": (current.get(p) or {}).get("sha"), "sha256": e["sha"], "size": e["size"]}
                for p, e in sorted(previous.items()) if (current.get(p) or {}).get("sha") != e["sha"]]
    if changes:
        _commit(project, changes, {}, now, label="Undo from Claude")
    db().put({"pk": snapshot_key(item["slug"]), "current": previous, "previous": None, "at": now, "side": "preview" if preview_on else "live"})
    portal.log("connector_undone", slug=item["slug"], files=len(previous))
    url = result.get("url") or (preview_mod.site_url(item["slug"]) if preview_on else "")
    lines = [f"Brought back the previous version on the {where} ({url}) and in the saved draft. One step back is all undo keeps."]
    if result.get("backend_note"):
        lines.append(result["backend_note"])
    return "\n".join(lines)


def backend_logs(item, now, args):
    b = backends.settings(item)
    preview_fn = (b.get("preview") or {}).get("function_name")
    if not b.get("enabled") and not b.get("function_name") and not preview_fn:
        raise PortalError(409, "Backend is not switched on or deployed yet for this project.")
    out = backends.logs(
        item, now,
        minutes=args.get("minutes", backends.LOG_MINUTES_DEFAULT),
        limit=args.get("limit", backends.LOG_LIMIT_DEFAULT),
        errors=bool(args.get("errors_only")),
        include_preview=preview_mod.enabled(),
    )
    lines = out.get("lines") or []
    if not lines:
        return f"No backend log lines in the last {out['minutes']} minutes."
    formatted = []
    for row in lines:
        ts = datetime.datetime.fromtimestamp(row["t"], tz=datetime.timezone.utc).strftime("%H:%M:%S UTC")
        formatted.append(f"[{ts}] {row['message']}")
    header = f"Last {len(formatted)} backend log line(s) from the past {out['minutes']} minutes"
    if out.get("truncated"):
        header += " (older lines truncated)"
    return header + ":\n" + "\n".join(formatted)


def status_lines(item, now):
    """Extra lines for site_status."""
    project = _draft(item, now)
    files = project.get("files") or {}
    snapshot = db().get(snapshot_key(item["slug"])) or {}
    lines = [f"Saved draft: {len(files)} files" + (" (built on a computer: a chat can read it but not change it)" if _not_plain(files) else "")]
    b = backends.settings(item)
    if b.get("enabled"):
        try:
            item = backends.advance(item, now)
            b = backends.settings(item)
            if preview_mod.enabled():
                import preview_backend
                item = preview_backend.advance(item, now)
                b = backends.settings(item)
        except PortalError:
            pass
        view = (b.get("preview") or {}) if (preview_mod.enabled() and (b.get("preview") or {}).get("state", "none") != "none") else b
        state = view.get("state") or "none"
        msg = f"Backend status: {state}"
        if view.get("error"):
            msg += f" ({view['error']})"
        lines.append(msg)
    preview_on = preview_mod.enabled()
    if preview_on:
        lines.append(f"Preview address: {preview_mod.site_url(item['slug'])}")
        lines.append("Publishing from a chat goes to the preview. Make live is in the portal, by the student.")
    else:
        lines.append("Publishing from a chat: updates the live site directly (preview sites are switched off). Always ask the student first.")
    last = snapshot.get("at")
    lines.append("Last chat publish: " + (time.strftime("%Y-%m-%d", time.gmtime(last)) + " (UTC)" if last else "never"))
    lines.append(f"Limits: plain pages (plus backend/app.py when Backend is on), {MAX_FILES} files, {MAX_FILE_BYTES // 1024} KB each.")
    return lines


TOOLS = {
    "list_files": lambda item, now, args: list_files(item, now),
    "read_file": read_file,
    "save_files": save_files,
    "publish": publish,
    "undo": undo,
    "backend_logs": backend_logs,
}
