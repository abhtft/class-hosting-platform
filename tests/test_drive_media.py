"""Drive media: a file is sent only if it is in the catalog, inside the folder, a photo, and within the size limit.
Google and the token are fakes; each refusal is checked to stop before the download (where the guard is before it).
Spec: docs/notes/DRIVE-MEDIA-SPIKE.md."""
import io
import json
import logging
import os
import sys
import urllib.parse

os.environ.setdefault("GOOGLE_WIF_AUDIENCE", "fake-audience")  # the token is faked below; nothing is sent to Google
os.environ.setdefault("GOOGLE_SA_EMAIL", "fake-reader@fake-project")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda")]
import drive_media as dm  # noqa: E402
import platform_settings  # noqa: E402

FOLDER = "FOLDER_SHARED_0001"
OTHER_FOLDER = "FOLDER_NOT_SHARED"
FAKE_TOKEN = "ya29.fake-drive-token-never-logged"
LIMIT = platform_settings.mb("drive.maxMediaMB")
SMALL = b"\x89PNG-fake-bytes"


class Drive:
    """A tiny Drive: files and folders with parents, answered by URL the way the real API is called."""

    def __init__(self):
        self.items = {}  # id -> {"mimeType", "size", "parents", "body"}
        self.calls = []  # the URLs asked, in order

    def add(self, item_id, parents, mime="image/jpeg", size=None, body=SMALL):
        self.items[item_id] = {"mimeType": mime, "size": str(len(body) if size is None else size),
                               "parents": parents, "body": body}

    def add_folder(self, item_id, parents):
        self.items[item_id] = {"mimeType": "application/vnd.google-apps.folder", "size": None, "parents": parents,
                               "body": b""}

    def __call__(self, url, headers):
        self.calls.append(url)
        assert headers == {"Authorization": f"Bearer {FAKE_TOKEN}"}, "the Drive call must carry the Drive token"
        item_id = urllib.parse.urlsplit(url).path.split("/files/")[1]
        query = urllib.parse.urlsplit(url).query
        item = self.items.get(item_id)
        if item is None:
            return 404, b'{"error": {"status": "NOT_FOUND"}}'
        if query == "alt=media":
            return 200, item["body"]
        if query == "fields=parents":
            return 200, json.dumps({"parents": item["parents"]}).encode()
        meta = {"id": item_id, "mimeType": item["mimeType"], "parents": item["parents"]}
        if item["size"] is not None:
            meta["size"] = item["size"]
        return 200, json.dumps(meta).encode()

    def downloads(self):
        return [url for url in self.calls if url.endswith("alt=media")]


token_calls = []


def fake_token():
    token_calls.append(1)
    return FAKE_TOKEN


def setup(drive):
    dm.transport = drive
    dm.access_token = fake_token
    token_calls.clear()


def refused(kind, fn):
    try:
        fn()
    except dm.MediaRefused as error:
        assert error.kind == kind, f"expected refusal {kind}, got {error.kind}"
        assert error.message == dm.CUSTOMER_MESSAGES.get(kind, error.message), "the customer message is the plain one"
        return error
    raise AssertionError(f"expected refusal {kind}, but the file was sent")


def world():
    drive = Drive()
    drive.add_folder(FOLDER, ["MY_DRIVE_ROOT"])
    drive.add_folder(OTHER_FOLDER, ["MY_DRIVE_ROOT"])
    drive.add("PHOTO_IN_FOLDER_1", [FOLDER])
    return drive


CATALOG = {"PHOTO_IN_FOLDER_1"}


def check_sent_when_all_guards_pass():
    drive = world()
    setup(drive)
    body, mime = dm.fetch_media("PHOTO_IN_FOLDER_1", FOLDER, CATALOG)
    assert body == SMALL and mime == "image/jpeg"
    assert len(drive.calls) == 2, "a file directly in the folder: metadata and download only, no parent walk"
    print("  ok  a catalog photo directly in the folder is sent (metadata, then download)")


def check_nested_folder_inside_limit():
    drive = world()
    drive.add_folder("SUB_1", [FOLDER])
    drive.add_folder("SUB_2", ["SUB_1"])
    drive.add("PHOTO_DEEP_1", ["SUB_2"])
    setup(drive)
    body, mime = dm.fetch_media("PHOTO_DEEP_1", FOLDER, {"PHOTO_DEEP_1"})
    assert mime == "image/jpeg" and body == SMALL
    assert len(drive.calls) == 4, "meta, two parent lookups, download"
    print("  ok  a photo in a sub-sub-folder is sent after walking the parents")


def check_depth_limit_edges():
    for levels, should_send in ((dm.MAX_PARENT_DEPTH, True), (dm.MAX_PARENT_DEPTH + 1, False)):
        drive = world()
        previous = FOLDER
        for level in range(levels):
            folder_id = f"CHAIN_{level:02d}_FOLDER"
            drive.add_folder(folder_id, [previous])
            previous = folder_id
        drive.add("PHOTO_DEEP_CHAIN", [previous])
        setup(drive)
        # the file's parent chain runs up to the shared folder in `levels` steps
        if should_send:
            dm.fetch_media("PHOTO_DEEP_CHAIN", FOLDER, {"PHOTO_DEEP_CHAIN"})
        else:
            refused("outside_folder", lambda: dm.fetch_media("PHOTO_DEEP_CHAIN", FOLDER, {"PHOTO_DEEP_CHAIN"}))
            assert not drive.downloads(), "a file outside the depth limit is never downloaded"
    print(f"  ok  the folder is found up to {dm.MAX_PARENT_DEPTH} levels, and no deeper")


def check_parent_loop_ends():
    drive = world()
    drive.add_folder("LOOP_A", ["LOOP_B"])
    drive.add_folder("LOOP_B", ["LOOP_A"])
    drive.add("PHOTO_LOOP_FILE", ["LOOP_A"])
    setup(drive)
    refused("outside_folder", lambda: dm.fetch_media("PHOTO_LOOP_FILE", FOLDER, {"PHOTO_LOOP_FILE"}))
    assert len(drive.calls) <= 4, "a loop of parents is visited once each, then the walk stops"
    print("  ok  a loop of parents ends the walk and is refused as outside the folder")


def check_outside_folder_refused_before_download():
    drive = world()
    drive.add("PHOTO_OTHER_FOLDER", [OTHER_FOLDER])
    setup(drive)
    refused("outside_folder", lambda: dm.fetch_media("PHOTO_OTHER_FOLDER", FOLDER, {"PHOTO_OTHER_FOLDER"}))
    assert not drive.downloads(), "a file outside the folder is never downloaded"
    print("  ok  a catalog file in another folder is refused, and never downloaded")


def check_not_in_catalog_costs_nothing():
    drive = world()
    setup(drive)
    refused("not_in_catalog", lambda: dm.fetch_media("PHOTO_IN_FOLDER_1", FOLDER, {"SOMETHING_ELSE_1"}))
    assert drive.calls == [] and token_calls == [], "a file not in the catalog causes no Google call, not even a token"
    print("  ok  a file not in the catalog is refused before any Google call")


def check_bad_id_refused():
    drive = world()
    setup(drive)
    for bad in ("../../etc/passwd", "https://drive.google.com/file/d/PHOTO_IN_FOLDER_1/view", "", None, "short"):
        refused("bad_id", lambda value=bad: dm.fetch_media(value, FOLDER, {bad} if isinstance(bad, str) else set()))
    assert drive.calls == [], "a malformed id causes no Google call"
    print("  ok  a link, a path or a short id is refused as a bad id, with no Google call")


def check_google_native_type_refused():
    drive = world()
    drive.add("DOC_IN_FOLDER_1", [FOLDER], mime="application/vnd.google-apps.document", body=b"")
    setup(drive)
    refused("not_media", lambda: dm.fetch_media("DOC_IN_FOLDER_1", FOLDER, {"DOC_IN_FOLDER_1"}))
    assert not drive.downloads(), "a Google Doc is never downloaded as media"
    print("  ok  a Google-native file (Doc, Sheet) is refused as not media, and never downloaded")


def check_non_media_refused():
    drive = world()
    drive.add("PDF_IN_FOLDER_1", [FOLDER], mime="application/pdf")
    setup(drive)
    refused("not_media", lambda: dm.fetch_media("PDF_IN_FOLDER_1", FOLDER, {"PDF_IN_FOLDER_1"}))
    print("  ok  a PDF in the folder is refused as not a photo")

def check_video_refused_photos_only():
    drive = world()
    drive.add("VIDEO_IN_FOLDER_1", [FOLDER], mime="video/mp4")
    setup(drive)
    refused("not_media", lambda: dm.fetch_media("VIDEO_IN_FOLDER_1", FOLDER, {"VIDEO_IN_FOLDER_1"}))
    assert not drive.downloads(), "a video is never downloaded: photos only for now"
    print("  ok  a video in the folder is refused (photos only), and never downloaded")


def check_too_big_refused_before_download():
    drive = world()
    drive.add("PHOTO_HUGE_1", [FOLDER], size=LIMIT + 1)
    setup(drive)
    refused("too_big", lambda: dm.fetch_media("PHOTO_HUGE_1", FOLDER, {"PHOTO_HUGE_1"}))
    assert not drive.downloads(), "a file over the limit is refused on its size, before the download"
    print("  ok  a file over the size limit is refused before the download")


def check_unknown_size_refused():
    drive = world()
    drive.add("PHOTO_NO_SIZE_1", [FOLDER])
    drive.items["PHOTO_NO_SIZE_1"]["size"] = None
    setup(drive)
    refused("unknown_size", lambda: dm.fetch_media("PHOTO_NO_SIZE_1", FOLDER, {"PHOTO_NO_SIZE_1"}))
    print("  ok  a file with no known size is refused, not sent blind")


def check_download_larger_than_metadata_refused():
    drive = world()
    drive.add("PHOTO_LIED_SIZE", [FOLDER], size=1000, body=b"x" * (LIMIT + 1))
    setup(drive)
    refused("too_big", lambda: dm.fetch_media("PHOTO_LIED_SIZE", FOLDER, {"PHOTO_LIED_SIZE"}))
    print("  ok  the bytes are checked again after download, so a wrong size in metadata does not get through")


def check_missing_or_unshared_file_refused():
    drive = world()
    setup(drive)
    refused("not_found", lambda: dm.fetch_media("PHOTO_NEVER_SHARED", FOLDER, {"PHOTO_NEVER_SHARED"}))
    print("  ok  a file the service account cannot see is refused as not found")


def check_missing_folder_config_refused():
    drive = world()
    setup(drive)
    refused("not_configured", lambda: dm.fetch_media("PHOTO_IN_FOLDER_1", "", CATALOG))
    assert drive.calls == []
    print("  ok  no folder configured means nothing is sent")


def check_logs_hold_no_ids_or_tokens():
    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    dm.log.addHandler(handler)
    dm.log.setLevel(logging.INFO)
    try:
        drive = world()
        drive.add("PHOTO_SECRET_NAME_1", [FOLDER], size=LIMIT + 1)
        setup(drive)
        dm.fetch_media("PHOTO_IN_FOLDER_1", FOLDER, CATALOG)
        refused("too_big", lambda: dm.fetch_media("PHOTO_SECRET_NAME_1", FOLDER, {"PHOTO_SECRET_NAME_1"}))
        refused("not_in_catalog", lambda: dm.fetch_media("PHOTO_OTHER_FOLDER", FOLDER, {"X"}))
    finally:
        dm.log.removeHandler(handler)
    logged = buffer.getvalue()
    for secret in ("PHOTO_IN_FOLDER_1", "PHOTO_SECRET_NAME_1", FOLDER, FAKE_TOKEN):
        assert secret not in logged, "logs never hold a file ID, a folder ID or a token"
    assert "refused kind=too_big" in logged and "refused kind=not_in_catalog" in logged, "refusals are logged by kind"
    print("  ok  the log holds kinds and steps, never a file ID, a folder ID, a name or the token")


def check_google_error_is_refused_not_crashed():
    drive = world()
    setup(drive)

    def broken(url, headers):
        return 500, b"{}"

    dm.transport = broken
    refused("drive_refused", lambda: dm.fetch_media("PHOTO_IN_FOLDER_1", FOLDER, CATALOG))
    print("  ok  a Drive server error is a plain refusal, not a crash")


def main():
    for check in (check_sent_when_all_guards_pass, check_nested_folder_inside_limit, check_depth_limit_edges,
                  check_parent_loop_ends, check_outside_folder_refused_before_download,
                  check_not_in_catalog_costs_nothing, check_bad_id_refused, check_google_native_type_refused,
                  check_non_media_refused, check_video_refused_photos_only, check_too_big_refused_before_download, check_unknown_size_refused,
                  check_download_larger_than_metadata_refused, check_missing_or_unshared_file_refused,
                  check_missing_folder_config_refused, check_logs_hold_no_ids_or_tokens,
                  check_google_error_is_refused_not_crashed):
        check()
    print("drive_media: all checks passed")


main()
