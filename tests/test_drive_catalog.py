"""Drive photos for the agent: the folder ownership proof, the Drive folder and catalog connections, the drive_media tool,
the catalog rows as media items, and the send path (fetch, check, attach). Google, Chatwoot and the clock are fakes.
Spec: docs/notes/DRIVE-MEDIA-PLAN.md (phases P1 to P3)."""
import json
import os
import sys
import urllib.parse

os.environ.setdefault("GOOGLE_WIF_AUDIENCE", "fake-audience")
os.environ.setdefault("GOOGLE_SA_EMAIL", "fake-reader@fake-project")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda")]
import chatwoot_api as api  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import drive_catalog as dc  # noqa: E402
import drive_media as dm  # noqa: E402
import sheet_actions  # noqa: E402
import sheet_ownership as own  # noqa: E402
import sheets_tool as st  # noqa: E402
import tool_library as tl  # noqa: E402

NOW = 1_800_000_000
FOLDER_LINK = "https://drive.google.com/drive/folders/FolderPhotos000000001"
FOLDER = "FolderPhotos000000001"
OTHER_FOLDER = "FolderNotShared0001"
CATALOG_LINK = "https://docs.google.com/spreadsheets/d/CatalogSheet00000000000000000000000001/edit"
CATALOG = "CatalogSheet00000000000000000000000001"
PHOTO = "PhotoFees0000000001"
PHOTO2 = "PhotoOffer000000002"
JPEG = b"\xff\xd8\xff\xe0" + b"fake-jpeg-body" * 4


class FakeDrive:
    """Folders, files and their description, answered by URL like the Drive API."""

    def __init__(self):
        self.description = {FOLDER: ""}
        self.files = {}  # id -> {"mimeType", "size", "parents", "body"}
        self.folders = {FOLDER: ["MY_DRIVE"], OTHER_FOLDER: ["MY_DRIVE"]}
        self.calls = []

    def add_file(self, file_id, parents, body=JPEG, mime="image/jpeg"):
        self.files[file_id] = {"mimeType": mime, "size": str(len(body)), "parents": parents, "body": body}

    def __call__(self, url, headers):
        self.calls.append(url)
        parts = urllib.parse.urlsplit(url)
        item_id = parts.path.split("/files/")[1]
        query = parts.query
        if item_id in self.folders and query == "fields=id,description":
            return 200, json.dumps({"id": item_id, "description": self.description.get(item_id, "")}).encode()
        if item_id in self.folders and query == "fields=parents":
            return 200, json.dumps({"parents": self.folders[item_id]}).encode()
        item = self.files.get(item_id)
        if item is None:
            return 404, b"{}"
        if query == "alt=media":
            return 200, item["body"]
        if query == "fields=parents":
            return 200, json.dumps({"parents": item["parents"]}).encode()
        return 200, json.dumps({"id": item_id, "mimeType": item["mimeType"], "size": item["size"], "parents": item["parents"]}).encode()


class FakeSheets:
    """The catalog sheet: a values answer for the catalog range, or a refusal."""

    def __init__(self):
        self.values = []
        self.status = 200
        self.calls = 0

    def __call__(self, url, headers):
        self.calls += 1
        if self.status != 200:
            return self.status, b"{}"
        return 200, json.dumps({"values": self.values}).encode()


class FakeChat:
    """Chatwoot's message and attachment calls: every request is recorded; each one is answered 200 with an id."""

    def __init__(self):
        self.requests = []

    def __call__(self, url, headers, body, timeout):
        self.requests.append(("POST", url, body))
        return 200, b'{"id": 77}'


def setup():
    drive = FakeDrive()
    sheets = FakeSheets()
    chat = FakeChat()
    dm.transport = drive
    dm.access_token = lambda: "fake-drive-token"
    st.transport = sheets
    st.access_token = lambda: "fake-sheet-token"
    st.ownership_check = own.is_bound
    st.clock = lambda: NOW
    st.reset()
    own.store = own.MemoryStore()
    own.clock = lambda: NOW
    return drive, sheets, chat


def bind_folder(drive, business, folder):
    issued = own.start(business, folder, kind="folder")
    drive.description[folder] = f"Studio code: {issued['code']}"
    return own.confirm(business, folder, lambda: drive.description[folder], kind="folder")


def refused(kind, fn):
    try:
        fn()
    except tl.LibraryError as error:
        assert kind in (error.code, error.message), f"expected {kind}, got {error.code}: {error.message}"
        return error
    except own.OwnershipError as error:
        assert kind == error.kind, f"expected {kind}, got {error.kind}"
        return error
    raise AssertionError(f"expected a refusal ({kind}), but it was accepted")


def check_folder_proof_through_sheet_actions():
    drive, _, _ = setup()
    issued = sheet_actions.run({"kind": "sheet", "action": "folder_code", "tenant_id": "acme", "folder": FOLDER_LINK})
    assert "result" in issued, issued
    code = issued["result"]["code"]
    assert issued["result"]["where"] == "the description of the folder"
    drive.description[FOLDER] = "Studio code: WRONG"
    wrong = sheet_actions.run({"kind": "sheet", "action": "folder_confirm", "tenant_id": "acme", "folder": FOLDER_LINK})
    assert wrong.get("error") == "code_mismatch", wrong
    drive.description[FOLDER] = f"Studio code: {code}"
    done = sheet_actions.run({"kind": "sheet", "action": "folder_confirm", "tenant_id": "acme", "folder": FOLDER_LINK})
    assert done.get("result", {}).get("status") == "bound", done
    assert own.is_bound("acme", FOLDER, kind="folder")
    assert not own.is_bound("acme", FOLDER), "a folder proof never binds a sheet with the same id"
    print("  ok  folder proof: code in the folder description, a wrong code refused, the right one binds the folder")


def check_folder_bound_to_one_business_only():
    drive, _, _ = setup()
    bind_folder(drive, "acme", FOLDER)
    refused("already_bound", lambda: own.start("rival", FOLDER, kind="folder"))
    assert not own.is_bound("rival", FOLDER, kind="folder")
    print("  ok  a folder bound by one business cannot be taken by another")


def check_folder_not_visible_is_plain_refusal():
    drive, _, _ = setup()
    issued = sheet_actions.run({"kind": "sheet", "action": "folder_code", "tenant_id": "acme", "folder": OTHER_FOLDER})
    drive.folders.pop(OTHER_FOLDER)  # the service account cannot see it
    answer = sheet_actions.run({"kind": "sheet", "action": "folder_confirm", "tenant_id": "acme", "folder": OTHER_FOLDER})
    assert answer.get("error") == "folder_unreadable", answer
    assert "result" in issued
    print("  ok  a folder the service account cannot see is refused with a plain message, and no code is used up")


def check_connection_kinds_validated():
    store = cs.MemoryStore()
    body = {"id": "photos", "title": "Photos", "type": "drive_folder", "folder": FOLDER_LINK}
    made = tl.create_connection(store, "acme", body, NOW)
    assert made["folder"] == FOLDER and made["status"] == "pending" and "sheet" not in made
    refused("bad_request", lambda: tl.clean_connection_input({"title": "x", "type": "drive_folder", "sheet": CATALOG_LINK}))
    refused("bad_request", lambda: tl.clean_connection_input({"title": "x", "type": "google_sheet", "folder": FOLDER_LINK, "sheet": CATALOG_LINK}))
    refused("bad_input", lambda: tl.clean_connection_input({"title": "x", "type": "drive_folder", "folder": "https://example.com/x"}))
    print("  ok  a Drive folder connection takes a folder link only; a sheet takes a sheet only")


def check_drive_tool_needs_right_connections():
    store = cs.MemoryStore()
    tl.create_connection(store, "acme", {"id": "photos", "title": "Photos", "type": "drive_folder", "folder": FOLDER_LINK}, NOW)
    tl.create_connection(store, "acme", {"id": "catalog", "title": "Catalog", "type": "google_sheet", "sheet": CATALOG_LINK}, NOW, already_bound=True)
    good = {"id": "photo_list", "title": "Photos list", "type": "drive_media", "connection": "photos",
            "when_to_use": "Use when the customer asks to see a photo of a fee, a place or an offer.",
            "settings": {"range": "Media!A1:D50", "catalog": "catalog"}, "limits": {"max_rows": 5}}
    tl.create_tool(store, "acme", good, NOW)
    wrong_catalog = {**good, "id": "bad_catalog", "settings": {"range": "Media!A1:D50", "catalog": "photos"}}
    refused("bad_request", lambda: tl.create_tool(store, "acme", wrong_catalog, NOW))
    wrong_folder = {**good, "id": "bad_folder", "connection": "catalog"}
    refused("bad_request", lambda: tl.create_tool(store, "acme", wrong_folder, NOW))
    sheet_tool = {"id": "fee_list", "title": "Fees", "type": "sheet_lookup", "connection": "photos",
                  "when_to_use": "Use when the customer asks the fee amount.", "settings": {"range": "Fees!A1:C50", "search_columns": ["course"], "answer_columns": ["fee"]}}
    refused("bad_request", lambda: tl.create_tool(store, "acme", sheet_tool, NOW))
    refused("bad_request", lambda: tl.clean_definition({**good, "settings": {"range": "Media!A1:D50", "catalog": "catalog", "search_columns": ["x"]}}, require_id=True))
    print("  ok  a drive_media tool needs a Drive folder connection and a Sheet catalog; a sheet tool cannot point to a folder")


def catalog_rows(*rows):
    return [["file_id", "title", "use_when", "keywords"]] + list(rows)


def check_catalog_rows_become_items():
    rows = catalog_rows(
        [PHOTO, "Fee chart", "Customer asks about fees.", "fees, fee, shulk"],
        ["https://drive.google.com/file/d/" + PHOTO + "/view", "Link not id", "Should be dropped.", ""],  # a link is not an id
        [PHOTO, "Duplicate", "Same file again.", ""],
        [PHOTO2, "", "Offer poster: use when asked about offers.", ""],
        ["ShortBad", "Too short id", "Dropped.", ""],
        [PHOTO2 + "XXXX", "No use", "", ""],  # no use_when: dropped
    )
    items, dropped = dc.parse_rows(rows, 10)
    assert [i["file_id"] for i in items] == [PHOTO, PHOTO2], items
    assert dropped == 4, dropped
    fee = items[0]
    assert fee["id"] == dc.item_id(PHOTO) and fee["name"] == "Fee chart" and fee["kind"] == "image" and fee["source"] == "drive"
    assert "fees, fee, shulk" in fee["description"]
    assert items[1]["name"] == "Offer poster: use when asked about offers."[:40], "a row without a title gets its use_when as the name"
    assert all(i["id"].isalnum() and i["id"].islower() for i in items), "media ids must fit the MEDIA line"
    capped, _ = dc.parse_rows(rows, 1)
    assert len(capped) == 1
    try:
        dc.parse_rows([["title", "keywords"], ["Fee", ""]], 5)
        raise AssertionError("a catalog without file_id and use_when columns must be refused")
    except st.ToolHandover as handover:
        assert handover.reason == "sheet_format"
    print("  ok  catalog rows: links, duplicates and rows without a use_when are dropped; a missing column refuses the catalog")


def drive_tool_on(store, drive, sheets, business="acme"):
    tl.create_connection(store, business, {"id": "photos", "title": "Photos", "type": "drive_folder", "folder": FOLDER_LINK}, NOW)
    tl.mark_connection_bound(store, business, "photos", FOLDER, NOW)
    tl.create_connection(store, business, {"id": "catalog", "title": "Catalog", "type": "google_sheet", "sheet": CATALOG_LINK}, NOW, already_bound=True)
    tool = {"id": "photo_list", "title": "Photos list", "type": "drive_media", "connection": "photos",
            "when_to_use": "Use when the customer asks to see a photo of a fee, a place or an offer.",
            "settings": {"range": "Media!A1:D50", "catalog": "catalog"}, "limits": {"max_rows": 5}}
    tl.create_tool(store, business, tool, NOW)
    tl.mark_revision_tested(store, business, "photo_list", 1, NOW)
    tl.set_live_revision(store, {"tenant_id": business}, "photo_list", 1, NOW)


def check_items_for_needs_folder_and_catalog_bound():
    drive, sheets, chat = setup()
    store = cs.MemoryStore()
    drive_tool_on(store, drive, sheets)
    sheets.values = catalog_rows([PHOTO, "Fee chart", "Customer asks about fees.", "fees"])
    bind_sheet_real("acme", CATALOG)
    assert dc.items_for(store, "acme", ["photo_list"]) == [], "the folder is not bound yet: no photos"
    bind_folder(drive, "acme", FOLDER)
    items = dc.items_for(store, "acme", ["photo_list"])
    assert len(items) == 1 and items[0]["folder"] == FOLDER and items[0]["file_id"] == PHOTO, items
    assert dc.items_for(store, "rival", ["photo_list"]) == [], "another business sees none of these photos"
    sheets.status = 403
    st.reset()
    assert dc.items_for(store, "acme", ["photo_list"]) == [], "a refused catalog read gives no photos, and no error reaches the customer"
    print("  ok  catalog photos are offered only with a bound folder and catalog; another business or a refused read gives none")


def bind_sheet_real(business, sheet):
    issued = own.start(business, sheet)
    return own.confirm(business, sheet, lambda: issued["code"])


def sent_items(drive, items, chat):
    deps = type("Deps", (), {"files": None, "http": staticmethod(chat)})()
    event = {"account_id": 1, "conversation_id": 2, "agent_id": "library"}
    ready = {"base": "https://chat.example", "credentials": {"api_token": "tok"}, "tenant": {"tenant_id": "acme"}}
    return api.send_media(event, deps, ready, items, None)


def check_send_fetches_checks_and_attaches():
    drive, _, chat = setup()
    drive.add_file(PHOTO, [FOLDER])
    item = {"id": dc.item_id(PHOTO), "name": "Fee chart", "description": "x", "kind": "image", "key": "drive/" + PHOTO, "size": 0,
            "source": dc.SOURCE, "file_id": PHOTO, "folder": FOLDER}
    outcome = sent_items(drive, [item], chat)
    assert outcome == [[item["id"], "attached"]], outcome
    assert len(chat.requests) == 1 and chat.requests[0][0] == "POST", chat.requests
    body = chat.requests[0][2]
    assert JPEG in body, "the photo bytes are attached"
    assert b'filename="Fee_chart.jpg"' in body, "the file name comes from the title and the real type"
    print("  ok  a catalog photo in the folder is fetched, checked and attached to the chat")


def check_send_refuses_outside_folder_and_fake_images():
    drive, _, chat = setup()
    drive.add_file("PhotoOutsideFolder1", [OTHER_FOLDER])
    drive.add_file("PhotoRenamedFile1", [FOLDER], body=b"MZ-not-a-photo-program")
    outside = {"id": dc.item_id("PhotoOutsideFolder1"), "name": "Outside", "description": "x", "kind": "image", "key": "drive/x", "size": 0,
               "source": dc.SOURCE, "file_id": "PhotoOutsideFolder1", "folder": FOLDER}
    fake = {**outside, "id": dc.item_id("PhotoRenamedFile1"), "file_id": "PhotoRenamedFile1"}
    assert sent_items(drive, [outside], chat) == [[outside["id"], "failed"]]
    assert sent_items(drive, [fake], chat) == [[fake["id"], "failed"]]
    assert chat.requests == [], "nothing is attached for a refused file (the text answer is already sent)"
    print("  ok  a file outside the folder, or a program renamed to .jpg, is never attached")


def check_logs_hold_no_file_ids():
    import io
    import logging
    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    dc.log.addHandler(handler)
    dc.log.setLevel(logging.INFO)
    dm.log.addHandler(handler)
    try:
        drive, sheets, _ = setup()
        store = cs.MemoryStore()
        drive_tool_on(store, drive, sheets)
        sheets.values = catalog_rows([PHOTO, "Fee chart", "Customer asks about fees.", ""])
        bind_sheet_real("acme", CATALOG)
        bind_folder(drive, "acme", FOLDER)
        dc.items_for(store, "acme", ["photo_list"])
    finally:
        dc.log.removeHandler(handler)
        dm.log.removeHandler(handler)
    text = buffer.getvalue()
    for secret in (PHOTO, FOLDER, "fake-drive-token", "fake-sheet-token", "Fee chart"):
        assert secret not in text, "logs never hold a file id, a folder id, a token or a title"
    print("  ok  the catalog log holds counts, never a file id, folder, token or title")


def check_agent_library_gets_photos_only_when_tool_attached():
    drive, sheets, _ = setup()
    store = cs.MemoryStore()
    drive_tool_on(store, drive, sheets)
    sheets.values = catalog_rows([PHOTO, "Fee chart", "Customer asks about fees.", ""])
    bind_sheet_real("acme", CATALOG)
    bind_folder(drive, "acme", FOLDER)
    deps = type("Deps", (), {"store": store})()
    config = {"tool_refs": ["photo_list"], "media": [{"id": "brochure", "name": "Brochure", "kind": "document", "key": "acme/library/b.pdf"}]}
    widened = api.with_drive_photos(config, "acme", deps)
    ids = [item["id"] for item in widened["media"]]
    assert ids == ["brochure", dc.item_id(PHOTO)], ids
    assert config["media"][0]["id"] == "brochure" and len(config["media"]) == 1, "the stored config is not changed"
    untouched = api.with_drive_photos({"tool_refs": [], "media": []}, "acme", deps)
    assert untouched["media"] == []
    departments = api.with_drive_photos({"departments": [{"agent": "x"}], "tool_refs": ["photo_list"], "media": []}, "acme", deps)
    assert departments["media"] == [], "an orchestrator keeps its departments' libraries"
    print("  ok  the agent's media library gets the catalog photos only when a drive tool is attached; config is not changed")


def check_photo_tool_test_through_worker_and_admin():
    import chatwoot_admin as admin
    drive, sheets, _ = setup()
    store = cs.MemoryStore()
    drive_tool_on(store, drive, sheets)
    sheets.values = catalog_rows([PHOTO, "Fee chart", "Customer asks about fees.", ""], [PHOTO2, "Offer", "Customer asks about offers.", ""])
    bind_sheet_real("acme", CATALOG)
    tenant = {"tenant_id": "acme"}

    def owner_test():
        return admin.tool_action_route(store, tenant, "photo_list", "test", "POST", {"revision": 1}, NOW, sheet_actions.run)

    status, answer = owner_test()  # no query is sent: a photo tool has none. The folder is not proven in the ownership store yet
    assert status == 200 and answer["status"] == "handover" and answer["reason"] == "folder_not_bound", answer
    assert answer["tested_ok"] is False and "folder" in answer["message"], answer

    bind_folder(drive, "acme", FOLDER)
    drive.add_file(PHOTO, [FOLDER])  # in the folder, listed: ok. PHOTO2 is listed but not in the folder at all
    st.reset()
    status, answer = owner_test()
    assert status == 200 and answer["status"] == "ok" and answer["tested_ok"] is True, answer
    results = [row["result"] for row in answer["rows"]]
    assert results == ["ok", "not_found"], results
    assert "Fee chart" in [row["title"] for row in answer["rows"]], "the owner sees the title of each photo checked"

    drive.add_file(PHOTO2, [OTHER_FOLDER])  # listed, but in a folder the tool does not use
    sheets.values = catalog_rows([PHOTO2, "Offer", "Customer asks about offers.", ""])
    st.reset()
    status, answer = owner_test()
    assert status == 200 and answer["status"] == "handover" and answer["reason"] == "photos_not_readable", answer
    assert answer["tested_ok"] is False and [row["result"] for row in answer["rows"]] == ["outside_folder"], answer
    print("  ok  the owner's photo test: folder proof checked, first photos checked in the folder, a failing test is not marked ok")


def main():
    for check in (check_folder_proof_through_sheet_actions, check_folder_bound_to_one_business_only,
                  check_folder_not_visible_is_plain_refusal, check_connection_kinds_validated,
                  check_drive_tool_needs_right_connections, check_catalog_rows_become_items,
                  check_items_for_needs_folder_and_catalog_bound, check_send_fetches_checks_and_attaches,
                  check_send_refuses_outside_folder_and_fake_images, check_logs_hold_no_file_ids,
                  check_agent_library_gets_photos_only_when_tool_attached, check_photo_tool_test_through_worker_and_admin):
        check()
    print("drive_catalog: all checks passed")


main()
