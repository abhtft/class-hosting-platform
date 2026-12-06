"""Send one photo from a Google Drive folder that the business shared with the platform's service account.

Two guards come before any download. The file ID must be in the business's catalog (the allowlist, read by the caller
from a Google Sheet). The file must sit inside the configured folder: the parents are walked on the server, and the
client's word is never trusted. Only then are the bytes read, checked for type and size, and returned for one customer
message. Nothing is stored. Logs hold step names, refusal kinds, status codes and timings, never a file ID, name or byte.
Spec: docs/notes/DRIVE-MEDIA-SPIKE.md.
"""

import json
import logging
import re
import time
import urllib.error
import urllib.request
from collections import deque

import google_sheets_auth
import platform_settings
import sheet_ownership

log = logging.getLogger("drive_media")

DRIVE_READ_SCOPE = "https://www.googleapis.com/auth/drive.readonly"  # reads bytes; metadata-only would not
FILE_META_URL = "https://www.googleapis.com/drive/v3/files/{file}?fields=id,mimeType,size,parents"
FILE_PARENTS_URL = "https://www.googleapis.com/drive/v3/files/{file}?fields=parents"
FILE_MEDIA_URL = "https://www.googleapis.com/drive/v3/files/{file}?alt=media"
DRIVE_ID = re.compile(r"[A-Za-z0-9_-]{10,100}")
MEDIA_PREFIXES = ("image/",)  # photos only; video is left out for now (the 4 s budget); Google-native types are never media
MAX_MEDIA_BYTES = platform_settings.mb("drive.maxMediaMB")
MAX_PARENT_DEPTH = 10  # folder nesting bound; a fixed code limit, listed as kept in code
FOLDER_META_URL = "https://www.googleapis.com/drive/v3/files/{file}?fields=id,description"
_FOLDER_LINK = re.compile(r"drive\.google\.com/drive/(?:u/\d+/)?folders/([A-Za-z0-9_-]+)")

# What the customer may see. The kind (below) goes to the log; the customer sees one plain line.
CUSTOMER_MESSAGES = {
    "bad_id": "That file cannot be sent.",
    "not_in_catalog": "That file cannot be sent.",
    "not_found": "That file cannot be sent.",
    "outside_folder": "That file cannot be sent.",
    "not_media": "That file is not a photo.",
    "too_big": "That file is too large to send.",
    "unknown_size": "That file is too large to send.",
}

transport = None  # tests replace this: transport(url, headers) -> (status, body_bytes)


class MediaRefused(Exception):
    """The file cannot be sent. `kind` is for the log; `message` is safe to show the customer."""

    def __init__(self, kind, message=None):
        super().__init__(kind)
        self.kind = kind
        self.message = message or CUSTOMER_MESSAGES.get(kind, "That file cannot be sent right now.")


def access_token():
    """A Drive read token. Tests replace this with a fake."""
    return google_sheets_auth.access_token(DRIVE_READ_SCOPE)


def _refuse(kind):
    log.warning("drive_media refused kind=%s", kind)
    raise MediaRefused(kind)


def _urllib_get(url, headers):
    request = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=google_sheets_auth.TIMEOUT_S) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, b""


def _get(step, url, token):
    """One Drive call. Returns the bytes on success; raises MediaRefused otherwise. Never logs the URL."""
    started = time.monotonic()
    try:
        status, body = (transport or _urllib_get)(url, {"Authorization": f"Bearer {token}"})
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        log.error("drive_media step=%s network_error=%s", step, type(error).__name__)
        raise MediaRefused("drive_unreachable", "That file cannot be sent right now.") from error
    log.info("drive_media step=%s status=%s seconds=%.2f", step, status, time.monotonic() - started)
    if status in (401, 403, 404):
        _refuse("not_found")  # the same answer whether the file is missing or not shared with us
    if status >= 400:
        log.error("drive_media step=%s refused status=%s", step, status)
        raise MediaRefused("drive_refused", "That file cannot be sent right now.")
    return body


def _get_json(step, url, token):
    raw = _get(step, url, token)
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        log.error("drive_media step=%s bad_json", step)
        raise MediaRefused("drive_bad_answer", "That file cannot be sent right now.") from error


def _parents_of(parent_id, token):
    """The parents of one folder on the way up. A parent the service account cannot see (such as the owner's
    My Drive root) ends that branch: it cannot be the shared folder, so the walk goes on without it."""
    try:
        return _get_json("parents", FILE_PARENTS_URL.format(file=parent_id), token).get("parents", [])
    except MediaRefused as refusal:
        if refusal.kind == "not_found":
            return []
        raise


def _inside_folder(parents, folder_id, token):
    """True only if the folder is reached by walking up the parents, at most MAX_PARENT_DEPTH levels.

    Breadth first, so a file directly in the folder costs no extra call. Each parent is visited once.
    """
    frontier = list(parents)
    seen = set()
    for _ in range(MAX_PARENT_DEPTH):
        if folder_id in frontier:
            return True
        if not frontier:
            return False
        next_frontier = []
        for parent in frontier:
            if parent not in seen:
                seen.add(parent)
                next_frontier.extend(_parents_of(parent, token))
        frontier = next_frontier
    return folder_id in frontier


def folder_id(text):
    """The folder's id from what the owner pasted: the folder link or the id itself. Raises OwnershipError otherwise."""
    value = text.strip() if isinstance(text, str) else ""
    link = _FOLDER_LINK.search(value)
    if link:
        value = link.group(1)
    if not DRIVE_ID.fullmatch(value):
        raise sheet_ownership.OwnershipError("bad_input", "Paste the link of the Google Drive folder, or its id.")
    return value


def folder_description(folder_id):
    """The description of a shared folder, read with the service account (the owner's ownership code is written there).
    Raises MediaRefused when the folder is not visible to the service account."""
    token = access_token()
    meta = _get_json("folder", FOLDER_META_URL.format(file=folder_id), token)
    return str(meta.get("description") or "")


def check_photo(file_id, folder_id, catalog_ids):
    """Every check of fetch_media except the download: a catalog file, inside the folder, a photo, within the size limit.
    Returns the file's Drive metadata. Raises MediaRefused. Used by fetch_media and by the owner's test of a photo tool."""
    if not folder_id:
        log.error("drive_media config_missing folder")
        raise MediaRefused("not_configured", "That file cannot be sent right now.")
    if not isinstance(file_id, str) or not DRIVE_ID.fullmatch(file_id):
        _refuse("bad_id")
    if file_id not in catalog_ids:
        _refuse("not_in_catalog")

    token = access_token()
    meta = _get_json("metadata", FILE_META_URL.format(file=file_id), token)
    if not _inside_folder(meta.get("parents", []), folder_id, token):
        _refuse("outside_folder")

    mime_type = meta.get("mimeType", "")
    if not mime_type.startswith(MEDIA_PREFIXES):
        _refuse("not_media")
    size = meta.get("size")
    if size is None:
        _refuse("unknown_size")
    if int(size) > MAX_MEDIA_BYTES:
        _refuse("too_big")
    return meta


def fetch_media(file_id, folder_id, catalog_ids):
    """Return (bytes, mime_type) for one catalog file inside the folder, or raise MediaRefused.

    `catalog_ids` is the set of file IDs the business listed in its catalog. Every check that needs no Google call
    runs first, so a file that is not in the catalog costs nothing.
    """
    log.info("drive_media start")
    meta = check_photo(file_id, folder_id, catalog_ids)
    body = _get("download", FILE_MEDIA_URL.format(file=file_id), access_token())
    if len(body) > MAX_MEDIA_BYTES:
        _refuse("too_big")
    mime_type = meta.get("mimeType", "")
    log.info("drive_media ok bytes=%d mime=%s", len(body), mime_type.split("/")[0])
    return body, mime_type
