"""Student frontend deploy API.

POST /upload-url  -> presigned S3 PUT URL for uploads/<student>.zip
POST /publish     -> unzip into sites/<student>/, remove stale files, invalidate CloudFront

Auth: header `x-deploy-key: <student>.<secret>`, checked against the
{"student": "secret"} JSON map stored in SSM Parameter Store. With preview sites on (PreviewEnabled) these keys are refused (docs/PREVIEW.md).
"""
import hmac
import io
import json
import mimetypes
import os
import posixpath
import re
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
import platform_settings
import preview as preview_mod

BUCKET = os.environ["BUCKET"]
DISTRIBUTION_ID = os.environ["DISTRIBUTION_ID"]
DISTRIBUTION_DOMAIN = os.environ["DISTRIBUTION_DOMAIN"]
ROOT_DOMAIN = os.environ.get("ROOT_DOMAIN", "")
KEYS_PARAM = os.environ["KEYS_PARAM"]

MAX_ZIP_BYTES = platform_settings.mb("frontend.maxZipMB")
MAX_UNZIPPED_BYTES = platform_settings.mb("frontend.maxUnzippedMB")
MAX_FILES = platform_settings.value("frontend.maxFiles")
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
JUNK = ("__MACOSX/", ".DS_Store", "Thumbs.db")

EXTRA_TYPES = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".json": "application/json",
    ".map": "application/json",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".wasm": "application/wasm",
    ".txt": "text/plain",
}

s3 = boto3.client(
    "s3",
    region_name=os.environ.get("AWS_REGION"),
    config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}, max_pool_connections=32),
)
ssm = boto3.client("ssm")
cloudfront = boto3.client("cloudfront")

_keys = {"loaded_at": 0.0, "value": {}}


class DeployError(Exception):
    pass


def handler(event, context):
    if isinstance(event.get("ai_routes"), dict) and "rawPath" not in event and "requestContext" not in event:
        import ai_routes  # the terminal's direct call (node setup.mjs ai-routes): only an invoke with AWS credentials has this shape
        return ai_routes.admin_command(event)
    if isinstance(event.get("releases"), dict) and "rawPath" not in event and "requestContext" not in event:
        import portal  # the same kind of direct call: node setup.mjs save-live
        import releases
        portal.pack_site = pack_site
        portal.seed_preview = seed_preview
        return releases.owner_command(event["releases"], int(time.time()))
    path = event.get("rawPath", "")
    if path.startswith("/api/"):
        import portal
        portal.legacy_names = lambda: set(load_keys())
        portal.restore_site, portal.archive_site = restore_site, archive_site
        portal.apply_leads, portal.contact_links = apply_leads, contact_links
        portal.apply_site_chat = apply_site_chat
        portal.mirror_alias, portal.drop_alias = mirror_site, drop_alias_files
        portal.publish_live = live_publish  # Make live (releases.py) publishes through the same live path as a token publish
        portal.pack_site = pack_site
        portal.seed_preview = seed_preview
        if path in ("/api/student/upload-url", "/api/student/publish") and event["requestContext"]["http"]["method"] == "POST":
            return portal_deploy(portal, event, publish_now=path.endswith("/publish"))
        if path in ("/api/student/preview/upload-url", "/api/student/preview/publish") and event["requestContext"]["http"]["method"] == "POST":
            return portal_deploy(portal, event, publish_now=path.endswith("/publish"), side="preview")
        return portal.handle(event, site_url)
    import connector
    if connector.is_connector_path(path):  # the Claude connector: sign-in and MCP (connector.py)
        import connector_site
        connector_site.publish_preview = connector_preview
        connector_site.publish_live = connector_live
        return connector.handle(event, site_url)

    name = authenticate(event)
    if not name:
        return reply(401, error="Invalid or missing x-deploy-key. Ask an admin for your deploy key.")
    if preview_mod.enabled():  # a deploy key from before tokens has no project, so no preview and no Make live: it can't publish at all
        import releases
        print(json.dumps({"deploy_key_refused": name}))
        return reply(403, error=releases.KEY_REFUSED)

    route = event.get("routeKey", "")
    try:
        if route == "POST /upload-url":
            return upload_url(name)
        if route == "POST /publish":
            return publish(name)
    except DeployError as e:
        return reply(400, error=str(e))
    return reply(404, error=f"Unknown route {route}")


def portal_deploy(portal, event, publish_now, side="live"):
    """Deploy for a web-portal student: the session decides the site folder, so a student can only touch their own.
    With side="preview" the same upload and publish go to the project's preview address (preview.py) and never to the live site."""
    now = int(time.time())
    try:
        if side == "preview" and not preview_mod.enabled():
            raise portal.PortalError(404, "Preview sites are not switched on for this platform. Ask an admin.")
        item = portal.student_token(event, now)
        if portal.status_of(item, now) != "active":
            raise portal.PortalError(403, "Your token has expired, so you can't deploy. Request regeneration from your dashboard.")
        if side == "preview":
            if not publish_now:
                return upload_url(item["slug"], preview=True)
            result = publish(item["slug"], preview=True)
            if result["statusCode"] == 200:
                import releases
                item = portal.db().update(item["pk"], {"last_preview_at": now})
                if result.get("kept"):
                    releases.note_candidate(item, "site", now)
            result.pop("kept", None)
            return result
        import releases
        releases.refuse_live_publish(item)  # with preview sites on, the token publishes previews only; Make live is in the portal
        if not publish_now:
            return upload_url(item["slug"])
        result = live_publish(item)
        if result["statusCode"] == 200:
            portal.db().update(item["pk"], {"last_deploy_at": now})
        return result
    except portal.PortalError as e:
        return reply(e.status, error=str(e))
    except DeployError as e:
        return reply(400, error=str(e))


def connector_preview(slug):
    """The preview publish of a chat-built site (connector_site.py): the zip is already at the preview upload key."""
    import portal
    try:
        return publish(slug, preview=True)
    except DeployError as e:
        raise portal.PortalError(400, str(e))


def connector_live(item):
    """Direct live publish from a chat when previews are switched off (connector_site.py)."""
    import portal
    try:
        return live_publish(item)
    except DeployError as e:
        raise portal.PortalError(400, str(e))


def live_publish(item):
    """The live publish of a project: its lead card, chat bubble and public name, from uploads/<slug>.zip. Used by a token publish and by Make live."""
    import leads
    import site_chat_switch
    links = {}
    result = publish(item["slug"], tenant_id=item.get("tenant_id"), leads_tag=leads.tag_for(item), alias=item.get("alias"), chat_tag=site_chat_switch.tag_for(item), links=links,
                     numbers=leads.settings(item)["numbers"])
    if links and leads.available():  # how many call, WhatsApp and e-mail links the site has now, for the Coverage list (never fails the publish)
        import lead_taps
        lead_taps.save_links(item, links, int(time.time()))
    return _move_signin(item, result)


def _move_signin(item, result):
    """After a live publish (a token publish, Make live, Bring back, an Approve, a chat publish), Google sign-in moves to the public name when it
    is not there yet: a site that had its public name before docs/plans/F-alias-signin.md heals here. A failure is a warning, never a failed publish."""
    import auth
    if result.get("statusCode") != 200 or not auth.needs_signin_move(item):
        return result
    try:
        auth.sync_signin_address(item)
    except Exception as e:  # noqa: BLE001 the site is already published
        print(f"sign-in move failed for {item['slug']}: {e}")
        body = json.loads(result.get("body") or "{}")
        note = "Google sign-in could not move to your public name this time, so it stays on your real name. Publish again in a few minutes."
        body["warning"] = f"{body['warning']} {note}" if body.get("warning") else note
        result = {**result, "body": json.dumps(body)}
    return result


def authenticate(event):
    key = (event.get("headers") or {}).get("x-deploy-key", "")
    name, _, _ = key.partition(".")
    if not NAME_RE.match(name) or name in ("sites", "uploads"):
        return None
    secret = load_keys().get(name)
    if not secret or not hmac.compare_digest(key.encode(), f"{name}.{secret}".encode()):
        return None
    return name


def load_keys():
    # Cache briefly so adding/removing a student takes effect within a minute.
    if time.time() - _keys["loaded_at"] > 60:
        value = ssm.get_parameter(Name=KEYS_PARAM)["Parameter"]["Value"]
        _keys["value"] = json.loads(value or "{}")
        _keys["loaded_at"] = time.time()
    return _keys["value"]


def upload_url(name, preview=False):
    url = s3.generate_presigned_url(
        "put_object",
        Params={"Bucket": BUCKET, "Key": preview_mod.upload_key(name) if preview else f"uploads/{name}.zip"},
        ExpiresIn=600,
    )
    return reply(200, uploadUrl=url, maxBytes=MAX_ZIP_BYTES)


def seed_preview(name, site_zip_key):
    """Copy a saved live website zip into previews/<name>/ without touching releases/<name>/candidate/."""
    s3.copy_object(Bucket=BUCKET, Key=preview_mod.upload_key(name), CopySource={"Bucket": BUCKET, "Key": site_zip_key})
    return publish(name, preview=True, keep=False)


def publish(name, tenant_id=None, leads_tag=None, alias=None, chat_tag=None, preview=False, keep=True, links=None, numbers=()):
    """Unzip the upload into sites/<name>/. With `leads_tag` (lead analytics switched on for the project, leads.tag_for), every HTML page gets
    the one script line of the lead card (leads.inject); without it, a line left from an earlier publish is removed. `chat_tag` does the same for
    the Studio chat bubble (site_chat_switch.tag_for and .inject).
    With `alias` (the project's public name, alias.py) the finished folder is also copied to sites/<alias>/, and the share tags and the answer
    carry the public address.
    With `preview` the zip comes from uploads/preview/<name>.zip and goes to previews/<name>/ (preview.py): no lead card, no chat bubble, no
    public-name copy, no share tags or sitemap; every page gets the noindex line and the Preview label, and the live site is never touched.
    `links`, when given, is filled with the number of contact links in the published files (lead_taps.count_links); `numbers` are the site's own
    phone numbers, so links to other numbers are left out."""
    if preview:
        tenant_id = leads_tag = alias = chat_tag = None
    public = alias or name
    zip_key = preview_mod.upload_key(name) if preview else f"uploads/{name}.zip"
    try:
        size = s3.head_object(Bucket=BUCKET, Key=zip_key)["ContentLength"]
    except ClientError as e:
        if e.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
            raise DeployError("No upload found. Call /upload-url and PUT your zip first.")
        raise
    if size > MAX_ZIP_BYTES:
        s3.delete_object(Bucket=BUCKET, Key=zip_key)
        raise DeployError(f"Zip is {size // 1024 // 1024} MB; the limit is {MAX_ZIP_BYTES // 1024 // 1024} MB.")

    body = s3.get_object(Bucket=BUCKET, Key=zip_key)["Body"].read()
    try:
        archive = zipfile.ZipFile(io.BytesIO(body))
    except zipfile.BadZipFile:
        raise DeployError("Upload is not a valid zip file.")

    entries = site_entries(archive)
    if links is not None and not preview:
        import lead_taps
        pages = [i for p, i in entries.items() if lead_taps.has_links(p)][:lead_taps.MAX_LINK_FILES]
        links.update(lead_taps.count_links((archive.read(info) for info in pages), numbers))
    prefix = preview_mod.folder(name) if preview else f"sites/{name}/"
    # share tags, robots.txt, sitemap.xml for apps that asked for the baseline (never on a preview); never fails a publish
    overrides, added = ({}, {}) if preview else baseline_touches(public, archive, entries)

    with ThreadPoolExecutor(max_workers=16) as pool:
        futures = [pool.submit(put_file, prefix + path, page_bytes(path, overrides.get(path) or archive.read(info), leads_tag, chat_tag, preview), path) for path, info in entries.items()]
        futures += [pool.submit(put_file, prefix + path, data, path) for path, data in added.items()]
        for future in futures:
            future.result()

    stale = [key for key in list_keys(prefix) if key[len(prefix):] not in entries and key[len(prefix):] not in added]
    delete_keys(stale)

    cache_note = invalidate_preview(name) if preview else invalidate(name, tenant_id)
    alias_note = ""
    if alias:  # the public name's folder is a copy; a failed copy never fails the publish (the real address is already live)
        try:
            mirror_site(name, alias)
        except Exception as e:
            print(f"public name copy failed for {name} -> {alias}: {e}")
            alias_note = f"Your site is published at {site_url(name)}, but the copy for {site_url(alias)} could not be refreshed. Publish again in a few minutes."
    kept = False
    if preview and keep:  # keep what the preview shows, so Make live publishes exactly this (releases.py); never fails the preview publish
        import releases
        kept = releases.keep_candidate(name, "site", zip_key)
    s3.delete_object(Bucket=BUCKET, Key=zip_key)

    result = {"url": preview_mod.site_url(name) if preview else site_url(public), "files": len(entries), "removed": len(stale)}
    if preview:
        result["side"] = "preview"
    warning = " ".join(w for w in (base_path_warning(public, archive.read(entries["index.html"])), cache_note, alias_note) if w)
    if warning:
        result["warning"] = warning
    response = reply(200, **result)
    if preview:
        response["kept"] = kept  # read (and removed) by portal_deploy; never part of the answer's body
    return response


def pack_site(name, alias=None):
    """The opposite of publish: the site's live files (or, for a site taken offline, its archived ones) as a zip that publish takes again. The lines
    the platform added to the pages (lead card, chat bubble) and the robots.txt and sitemap.xml it made are left out: publishing adds today's again.
    None when there is no site."""
    import leads
    import site_baseline
    import site_chat_switch
    prefix, keys = "", []
    for prefix in (f"sites/{name}/", f"archive/{name}/"):
        keys = list_keys(prefix)
        if keys:
            break
    if not keys:
        return None

    def read(key):
        path = key[len(prefix):]
        data = s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()
        if path.lower().endswith((".html", ".htm")):
            data = site_chat_switch.inject(leads.inject(data, None), None)
        return path, data

    made, buffer = {}, io.BytesIO()
    with ThreadPoolExecutor(max_workers=16) as pool, zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for start in range(0, len(keys), 64):  # in groups, so a big site is never in memory twice
            for path, data in pool.map(read, keys[start:start + 64]):
                if path in ("robots.txt", "sitemap.xml", "index.html", "_routes.json"):
                    made[path] = data
                if path not in ("robots.txt", "sitemap.xml"):
                    archive.writestr(path, data)
        added = site_baseline.extra_files(site_url(alias or name), made.get("index.html", b""), site_baseline.parse_routes(made.get("_routes.json")), set())
        for path in ("robots.txt", "sitemap.xml"):
            if path in made and made[path] != added.get(path):
                archive.writestr(path, made[path])
    if buffer.tell() > MAX_ZIP_BYTES:
        import portal
        raise portal.PortalError(400, f"The live site is {buffer.tell() // 1048576} MB as a zip, over the limit of {MAX_ZIP_BYTES // 1048576} MB, so it can't be saved as a version. Ask an admin.")
    return buffer.getvalue()


def page_bytes(path, data, leads_tag, chat_tag=None, preview=False):
    if not path.lower().endswith((".html", ".htm")):
        return data
    if preview:
        return preview_mod.mark(data)
    import leads
    import site_chat_switch
    return site_chat_switch.inject(leads.inject(data, leads_tag), chat_tag)


def apply_leads(name, tenant_id, on):
    """The teacher switched lead analytics on or off: add or remove the script line in the live pages at once (no new publish needed).
    Returns how many pages changed. Never touches anything but sites/<name>/*.html."""
    import leads
    tag = leads.script_tag(name) if on else None
    return rewrite_pages(name, tenant_id, lambda data: leads.inject(data, tag))


def apply_site_chat(name, tenant_id, on):
    """The teacher switched Studio chat on or off for a project: add or remove the bubble's script line in the live pages at once (no new publish
    needed). Returns how many pages changed. Never touches anything but sites/<name>/*.html."""
    import site_chat_switch
    return rewrite_pages(name, tenant_id, lambda data: site_chat_switch.inject(data, site_chat_switch.script_tag(name) if on else None))


def contact_links(name, numbers=()):
    """How many call, WhatsApp and e-mail links the live files of sites/<name>/ hold (HTML and built scripts), or None when nothing is published.
    With the site's own `numbers`, links to other numbers are left out."""
    import lead_taps
    keys = [key for key in list_keys(f"sites/{name}/") if lead_taps.has_links(key)][:lead_taps.MAX_LINK_FILES]
    if not keys:
        return None
    with ThreadPoolExecutor(max_workers=16) as pool:
        return lead_taps.count_links(pool.map(lambda key: s3.get_object(Bucket=BUCKET, Key=key)["Body"].read(), keys), numbers)


def rewrite_pages(name, tenant_id, change):
    """Run `change(bytes) -> bytes` over the live HTML pages of sites/<name>/, write the ones that changed, clear the cache and refresh the public
    name's copy. Returns how many pages changed."""
    prefix, changed = f"sites/{name}/", 0
    for key in list_keys(prefix):
        if not key.lower().endswith((".html", ".htm")):
            continue
        data = s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()
        updated = change(data)
        if updated != data:
            put_file(key, updated, key[len(prefix):])
            changed += 1
    if changed:
        invalidate(name, tenant_id)
        alias = alias_of(name)
        if alias:
            mirror_site(name, alias)
    return changed


def baseline_touches(name, archive, entries):
    """({path: new bytes} for files to replace, {path: bytes} for files to add) for an app that carries the kit's share tags (site_baseline.py)."""
    try:
        import site_baseline
        url = site_url(name)
        index = archive.read(entries["index.html"])
        routes = site_baseline.parse_routes(archive.read(entries["_routes.json"]) if "_routes.json" in entries else None)
        patched = site_baseline.patch_index(index, url)
        overrides = {"index.html": patched} if patched != index else {}
        return overrides, site_baseline.extra_files(url, index, routes, set(entries))
    except Exception as error:
        print(f"baseline touches skipped for {name}: {type(error).__name__}")
        return {}, {}


def invalidate(name, tenant_id=None):
    """Clear the CDN copies of a site after a publish. Never fails the publish (the files are already live in S3): returns a sentence for the student
    when something could not be cleared, and the copies then expire by themselves within CDN_SECONDS."""
    notes = []
    # Cache entries are keyed by the rewritten URI (/sites/<name>/...); /<name>/* covers the viewer path in path mode.
    paths = [f"/sites/{name}/*", f"/{name}/*"]
    try:
        cloudfront.create_invalidation(
            DistributionId=DISTRIBUTION_ID,
            InvalidationBatch={"Paths": {"Quantity": len(paths), "Items": paths}, "CallerReference": f"{name}-{time.time_ns()}"},
        )
    except Exception as e:
        print(f"cache invalidation failed for {name}: {e}")
        notes.append("Your site is published, but the old version may still show for up to a day. Publish again in a few minutes to refresh it.")
    if tenant_id:
        # The student's custom domain is a separate CloudFront tenant with its own cache.
        try:
            cloudfront.create_invalidation_for_distribution_tenant(
                Id=tenant_id,
                InvalidationBatch={"Paths": {"Quantity": 1, "Items": ["/*"]}, "CallerReference": f"{name}-{time.time_ns()}"},
            )
        except Exception as e:
            print(f"custom-domain cache invalidation failed for {name}: {e}")
            notes.append("Your own domain may show the previous version for up to a day. Publishing again refreshes it.")
    return " ".join(notes)


def invalidate_preview(name):
    """Clear the CDN copies of a preview. Like invalidate, it never fails the publish."""
    paths = preview_mod.cdn_paths(name)
    try:
        cloudfront.create_invalidation(
            DistributionId=DISTRIBUTION_ID,
            InvalidationBatch={"Paths": {"Quantity": len(paths), "Items": paths}, "CallerReference": f"{name}-preview-{time.time_ns()}"},
        )
    except Exception as e:
        print(f"preview cache invalidation failed for {name}: {e}")
        return "Your preview is published, but the old version may still show for up to a day. Publish again in a few minutes to refresh it."
    return ""


def move_folder(src, dst):
    """Move every file under src to dst. Returns how many files moved. Safe to run again after a run that stopped halfway.

    Files of an older move that src no longer has are removed from dst only on a fresh move: one whose source still has its index.html (every
    published site has one). index.html leaves the source first, in its own call, so what is left of a half-done move never looks fresh, and the
    next run only adds to dst."""
    keys = list_keys(src)
    if not keys:  # nothing to move: dst is left exactly as it is
        return 0
    for key in keys:
        s3.copy_object(Bucket=BUCKET, Key=dst + key[len(src):], CopySource={"Bucket": BUCKET, "Key": key})
    index = src + "index.html"
    if index in keys:
        moved = set(keys)
        delete_keys([k for k in list_keys(dst) if src + k[len(dst):] not in moved])
        delete_keys([index])
    delete_keys([k for k in keys if k != index])
    return len(keys)


def delete_keys(keys):
    for i in range(0, len(keys), 1000):
        s3.delete_objects(Bucket=BUCKET, Delete={"Objects": [{"Key": k} for k in keys[i:i + 1000]], "Quiet": True})


def restore_site(name, tenant_id=None):
    """Move a site taken offline (archive/<name>/) back to sites/<name>/."""
    src, dst = f"archive/{name}/", f"sites/{name}/"
    keys = list_keys(src)
    for key in keys:
        s3.copy_object(Bucket=BUCKET, Key=dst + key[len(src):], CopySource={"Bucket": BUCKET, "Key": key})
    delete_keys(keys)
    invalidate(name, tenant_id)
    if move_folder(preview_mod.archive_folder(name), preview_mod.folder(name)):  # the preview comes back with the site
        invalidate_preview(name)
    alias = alias_of(name)
    if alias:
        mirror_site(name, alias)


def archive_site(name, tenant_id=None):
    """Take a site offline by moving sites/<name>/ to archive/<name>/ (CloudFront only serves sites/*)."""
    move_folder(f"sites/{name}/", f"archive/{name}/")
    invalidate(name, tenant_id)
    if move_folder(preview_mod.folder(name), preview_mod.archive_folder(name)):  # the preview goes offline with the site
        invalidate_preview(name)
    alias = alias_of(name)
    if alias:  # the public name's copy goes offline with the site (it is made again when the site comes back)
        drop_alias_files(alias)


def alias_of(name):
    """The public name of the project whose real name is `name`, or None. The alias's own lock never matches (its project's name differs)."""
    import portal
    lock = portal.db().get(f"slug#{name}")
    item = portal.db().get(f"tok#{lock['token']}") if lock else None
    return (item.get("alias") or None) if item and item.get("slug") == name else None


def mirror_site(name, alias, fresh=False):
    """Make sites/<alias>/ an exact copy of sites/<name>/ (copy, then remove what the real folder no longer has) and clear the CDN copies.
    With `fresh` a folder that already holds files is refused: the name may belong to something else. Returns how many files were copied."""
    src, dst = f"sites/{name}/", f"sites/{alias}/"
    existing = list_keys(dst)
    if fresh and existing:
        raise DeployError(f"A site folder named {alias} already exists on the platform. Choose another public name.")
    keys = list_keys(src)

    def copy(key):
        s3.copy_object(Bucket=BUCKET, Key=dst + key[len(src):], CopySource={"Bucket": BUCKET, "Key": key})

    with ThreadPoolExecutor(max_workers=16) as pool:
        for future in [pool.submit(copy, key) for key in keys]:
            future.result()
    wanted = {dst + key[len(src):] for key in keys}
    delete_keys([key for key in existing if key not in wanted])
    invalidate(alias)
    return len(keys)


def drop_alias_files(alias):
    """Delete sites/<alias>/ (a public name was removed, or its site went offline) and clear the CDN copies."""
    delete_keys(list_keys(f"sites/{alias}/"))
    invalidate(alias)


def sweep(event, context):
    import portal
    portal.archive_site = archive_site
    result = portal.sweep()
    print(json.dumps(result))
    remind_about_traces()
    import platform_logs
    platform_logs.daily()
    if result["failed"]:
        raise RuntimeError(f"{len(result['failed'])} daily task(s) failed (sites, domains, AI keys or AWS extras): {result['failed']}")
    return result


def remind_about_traces():
    """The daily trace jobs: write yesterday's numbers (always, when traces are on), and, with the alert email, once a month remind about expiry and warn when answers changed.
    Never fails the sweep."""
    try:
        import traces
        if not traces.available():
            return
        topic = os.environ.get("ALERTS_TOPIC_ARN")
        if topic:
            import boto3
            sns = boto3.client("sns")
            publish = lambda subject, message: sns.publish(TopicArn=topic, Subject=subject[:99], Message=message)  # noqa: E731
        else:
            publish = lambda subject, message: None  # noqa: E731
        made = traces.daily(time.time(), publish)
        sent = traces.remind(time.time(), publish) if topic else None
        print(json.dumps({"traces_days_summarised": made, "traces_reminder_sent": sent}))
    except Exception as error:
        print(json.dumps({"traces_daily_failed": type(error).__name__}))


def site_entries(archive):
    """Return {relative/path: ZipInfo} for the site, validated and rooted at index.html."""
    entries = {}
    total = 0
    for info in archive.infolist():
        if info.is_dir() or any(j in info.filename for j in JUNK):
            continue
        raw = info.filename.replace("\\", "/")
        path = posixpath.normpath(raw)
        if raw.startswith("/") or path == "." or path.startswith("../") or path == "..":
            raise DeployError(f"Unsafe path in zip: {info.filename}")
        entries[path] = info
        total += info.file_size

    if len(entries) > MAX_FILES:
        raise DeployError(f"Too many files ({len(entries)}); the limit is {MAX_FILES}.")
    if total > MAX_UNZIPPED_BYTES:
        raise DeployError(f"Site is {total // 1024 // 1024} MB unzipped; the limit is {MAX_UNZIPPED_BYTES // 1024 // 1024} MB.")

    # Accept a zip of the build folder itself (dist/index.html) as well as of its contents.
    if "index.html" not in entries and entries and all("/" in p for p in entries):
        tops = {p.split("/", 1)[0] for p in entries}
        if len(tops) == 1:
            cut = len(tops.pop()) + 1
            entries = {p[cut:]: info for p, info in entries.items()}

    if "index.html" not in entries:
        raise DeployError("index.html not found at the top of the zip. Zip the contents of your build folder (e.g. dist/).")
    return entries


def put_file(key, data, path):
    s3.put_object(Bucket=BUCKET, Key=key, Body=data, ContentType=content_type(path), CacheControl=cache_control(path))


def content_type(path):
    ext = posixpath.splitext(path)[1].lower()
    guessed = EXTRA_TYPES.get(ext) or mimetypes.guess_type(path)[0] or "application/octet-stream"
    if guessed.startswith("text/") or guessed in ("application/json", "application/manifest+json"):
        guessed += "; charset=utf-8"
    return guessed


CDN_SECONDS = platform_settings.value("frontend.cdnCacheSeconds")  # CloudFront keeps a file for a day at most; a publish clears it at once (invalidate), and if that ever fails the old copy still expires


def cache_control(path):
    # browsers always revalidate HTML and keep other files for 5 minutes. version.json (the "new version" bar's check) is never kept anywhere.
    if path.rsplit("/", 1)[-1] == "version.json":
        return "no-store"
    if path.endswith(".html"):
        return f"public, max-age=0, must-revalidate, s-maxage={CDN_SECONDS}"
    return f"public, max-age=300, s-maxage={CDN_SECONDS}"


def list_keys(prefix):
    keys = []
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET, Prefix=prefix):
        keys.extend(obj["Key"] for obj in page.get("Contents", []))
    return keys


def site_url(name):
    if ROOT_DOMAIN:
        return f"https://{name}.{ROOT_DOMAIN}/"
    return f"https://{DISTRIBUTION_DOMAIN}/{name}/"


def base_path_warning(name, index_html):
    """In path mode, root-absolute asset URLs (/assets/x.js) miss the /<name>/ prefix and 404."""
    if ROOT_DOMAIN:
        return None
    if re.search(rb'(?:src|href)="/(?!/)', index_html) and f'"/{name}/'.encode() not in index_html:
        return f"Your index.html loads files from '/...'. Set base: '/{name}/' in vite.config to make them load from your folder."
    return None


def reply(status, **body):
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}
