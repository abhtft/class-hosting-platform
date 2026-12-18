"""Claude connector, phase P2 (docs/CLAUDE_CONNECTOR.md): the tools that read, save, publish and undo a plain-pages site from a chat.

  - The saved draft is the student's PERSONAL project in project sync (projects.py): the same manifest, blobs and history the kit uses, so nothing
    new is stored and the teacher sees every save in the project's history. A save from a chat is a commit by "connector".
  - Plain pages only: HTML, CSS, JavaScript and other text files, up to connector.maxFiles files of connector.maxFileKB each. A personal project
    that holds anything else (the kit's package.json, pictures) is built on a computer, and these tools leave it alone.
  - Publish goes to the project's PREVIEW address only (preview.py), through the same preview publish as a token, and is refused while previews
    are switched off. Only a person makes it live, with Make live in the portal (releases.py).
  - Undo puts back the version the previous chat publish showed: on the preview and in the draft. One step back.

What each chat publish showed is kept as one small item, conn#<slug> {current, previous}: path -> SHA-256 of a blob that already exists in the
project, so no file is copied. Compacting the project keeps those blobs (projects.compact).
No tool takes a site name: the connector's sign-in decides the site (connector.py).
"""
import hashlib
import io
import json
import time
import zipfile

import platform_settings
import portal
import preview as preview_mod
import projects
from portal import PortalError, db

MAX_FILES = platform_settings.value("connector.maxFiles")
MAX_FILE_BYTES = platform_settings.kb("connector.maxFileKB")
TEXT_TYPES = (".html", ".htm", ".css", ".js", ".mjs", ".json", ".txt", ".md", ".svg", ".xml", ".csv", ".webmanifest")
AUTHOR = "connector"

publish_preview = None  # set by app.handler: slug -> the preview publish's reply (app.publish(slug, preview=True)); a PortalError on a bad upload


def snapshot_key(slug):
    return f"conn#{slug}"


def _draft(item, now, create=False):
    return projects.for_student(item, "personal", now, create=create)


def _not_plain(files):
    """The paths that make a project something these tools do not build (a kit project, pictures, a backend)."""
    return sorted(p for p in files if not p.lower().endswith(TEXT_TYPES))


def _check_plain(files):
    odd = _not_plain(files)
    if odd:
        shown = ", ".join(odd[:5]) + (" and more" if len(odd) > 5 else "")
        raise PortalError(409, f"This site is built on a computer (it holds {shown}), so a chat can't change or publish it. "
                               "Keep working on it with the kit, or ask the teacher to start a fresh project.")


def _text_path(value):
    path = projects.clean_path(value)
    if not path.lower().endswith(TEXT_TYPES):
        raise PortalError(400, f"{path}: only text files can be saved from a chat ({', '.join(TEXT_TYPES)}). Pictures go through the portal's upload.")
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
    if not path.lower().endswith(TEXT_TYPES) or entry["size"] > MAX_FILE_BYTES:
        raise PortalError(400, f"{path} is not a text file a chat can read.")
    try:
        return _blob(project, entry["sha"]).decode("utf-8")
    except UnicodeDecodeError:
        raise PortalError(400, f"{path} is not UTF-8 text.")


def _changes(project, args):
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
        path = _text_path(entry.get("path"))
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
    changes, blobs = _changes(project, args)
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


def _zip(project, files):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, entry in sorted(files.items()):
            archive.writestr(path, _blob(project, entry["sha"]))
    return buffer.getvalue()


def _publish(item, project, files, now):
    """Put `files` (path -> {sha, size}) on the preview through the preview publish. Returns the preview address."""
    projects._s3().put_object(Bucket=projects._bucket(), Key=preview_mod.upload_key(item["slug"]), Body=_zip(project, files))
    reply = publish_preview(item["slug"])
    if reply["statusCode"] != 200:
        raise PortalError(reply["statusCode"], json.loads(reply["body"]).get("error", "The publish failed."))
    import releases
    fresh = db().update(item["pk"], {"last_preview_at": now})
    if reply.get("kept"):
        releases.note_candidate(fresh, "site", now)
    return json.loads(reply["body"])


def _ready_to_publish(item, args):
    if args.get("student_said_yes") is not True:
        raise PortalError(400, "Ask the student first, then call this again with student_said_yes: true.")
    if not preview_mod.enabled():
        raise PortalError(404, "Preview sites are not switched on for this platform, so a chat can't publish. Ask the teacher.")
    if publish_preview is None:
        raise PortalError(503, "Publishing is not available right now. Try again in a minute.")


def publish(item, now, args):
    _ready_to_publish(item, args)
    project = _draft(item, now)
    files = {path: {"sha": e["sha"], "size": e["size"]} for path, e in (project.get("files") or {}).items()}
    if "index.html" not in files:
        raise PortalError(400, "Save an index.html first: it is the site's front page.")
    _check_plain(files)
    snapshot = db().get(snapshot_key(item["slug"])) or {}
    other = item.get("last_preview_at") and item["last_preview_at"] != snapshot.get("at")
    if other and args.get("replace_other") is not True:
        day = time.strftime("%Y-%m-%d", time.gmtime(item["last_preview_at"]))
        raise PortalError(409, f"The preview was last published from somewhere else (a computer or the portal) on {day} (UTC). Publishing "
                               "replaces all of it. Tell the student, and call publish again with replace_other: true only if they agree.")
    result = _publish(item, project, files, now)
    db().put({"pk": snapshot_key(item["slug"]), "current": files, "previous": snapshot.get("current") if not other else None, "at": now})
    portal.log("connector_published", slug=item["slug"], files=len(files), side="preview")
    lines = [f"Published {result.get('files', len(files))} files to the preview: {result.get('url', preview_mod.site_url(item['slug']))}",
             "Only the student can see it there. To put it on the live site, the student opens the portal and presses Make live."]
    if result.get("warning"):
        lines.append(result["warning"])
    return "\n".join(lines)


def undo(item, now, args):
    _ready_to_publish(item, args)
    snapshot = db().get(snapshot_key(item["slug"])) or {}
    if item.get("last_preview_at") and item["last_preview_at"] != snapshot.get("at"):
        raise PortalError(409, "The preview was published from somewhere else after the last chat publish, so undo would replace that. "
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
    db().put({"pk": snapshot_key(item["slug"]), "current": previous, "previous": None, "at": now})
    portal.log("connector_undone", slug=item["slug"], files=len(previous))
    return (f"Brought back the previous version on the preview ({result.get('url', preview_mod.site_url(item['slug']))}) and in the saved draft. "
            "One step back is all undo keeps.")


def status_lines(item, now):
    """Extra lines for site_status."""
    project = _draft(item, now)
    files = project.get("files") or {}
    snapshot = db().get(snapshot_key(item["slug"])) or {}
    lines = [f"Saved draft: {len(files)} files" + (" (built on a computer: a chat can read it but not change it)" if _not_plain(files) else "")]
    if not preview_mod.enabled():
        lines.append("Publishing from a chat: not available, because preview sites are switched off. Ask the teacher.")
        return lines
    lines.append(f"Preview address: {preview_mod.site_url(item['slug'])}")
    last = snapshot.get("at")
    lines.append("Last chat publish: " + (time.strftime("%Y-%m-%d", time.gmtime(last)) + " (UTC)" if last else "never"))
    lines.append(f"Limits: plain pages, text files only, {MAX_FILES} files, {MAX_FILE_BYTES // 1024} KB each.")
    lines.append("Publishing from a chat goes to the preview. Make live is in the portal, by the student.")
    return lines


TOOLS = {"list_files": lambda item, now, args: list_files(item, now), "read_file": read_file, "save_files": save_files,
         "publish": publish, "undo": undo}
