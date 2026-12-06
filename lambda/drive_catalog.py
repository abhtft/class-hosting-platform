"""Photos from a Drive catalog, offered to the agent through its media library.

A drive_media tool names a Drive folder (the photos) and a catalog range on a bound Sheet (one row per photo:
file_id | title | use_when | keywords). Each valid row becomes a media item of the agent, so the model picks it the same
way it picks a photo the owner uploaded (the MEDIA line). The bytes are fetched only when the reply is sent
(chatwoot_api.send_media, via drive_media.fetch_media), which repeats the folder and type checks.

Nothing here is stored. A failed read drops the photos for that message only: the text answer still goes out.
Logs hold counts and reasons, never a file id, a title or a cell.
"""

import hashlib
import logging

import drive_media
import sheet_ownership
import sheets_tool
import tool_library

log = logging.getLogger("drive_catalog")

SOURCE = "drive"  # media items with this source are fetched from Drive, not from the business's file store


def item_id(file_id):
    """A stable id for a catalog photo: short, lowercase, and within the words the MEDIA line accepts."""
    return "d" + hashlib.sha256(file_id.encode("utf-8")).hexdigest()[:8]


def _header_index(values):
    header = [str(cell).strip().lower() for cell in values[0]]
    if "file_id" not in header or "use_when" not in header:
        raise sheets_tool.ToolHandover("sheet_format")
    return {name: header.index(name) for name in tool_library.DRIVE_CATALOG_COLUMNS if name in header}


def parse_rows(values, max_rows):
    """(items, dropped): the catalog rows that can be offered, at most max_rows. A row without a Drive file id, or without
    a use_when (when to send it), is dropped. The first row holds the column names."""
    if not values:
        return [], 0
    columns = _header_index(values)
    items, seen, dropped = [], set(), 0
    for row in values[1:]:
        def cell(name):
            index = columns.get(name)
            return str(row[index]).strip() if index is not None and index < len(row) else ""

        file_id, use_when = cell("file_id"), cell("use_when")
        if not drive_media.DRIVE_ID.fullmatch(file_id) or not use_when or file_id in seen:
            dropped += 1
            continue
        if len(items) >= max_rows:
            break
        seen.add(file_id)
        title = cell("title") or use_when[:40]
        keywords = cell("keywords")
        items.append({
            "id": item_id(file_id),
            "name": title[:60],
            "description": use_when + (f" Keywords: {keywords}." if keywords else ""),
            "kind": "image",
            "key": "drive/" + file_id,  # never a file-store key: the source says where the bytes come from
            "size": 0,
            "source": SOURCE,
            "file_id": file_id,
        })
    return items, dropped


def items_for(store, tenant_id, tool_refs):
    """Photo items for the agent's live drive_media tools. [] when there are none or a read fails (logged, not raised)."""
    items = []
    for tool_rec, folder_conn in tool_library.load_agent_tools(store, tenant_id, tool_refs or []):
        definition = tool_rec["live"]
        if definition.get("type") != "drive_media":
            continue
        tid = tool_rec["id"]
        catalog = tool_library.get_connection(store, tenant_id, definition["settings"]["catalog"])
        if not catalog or catalog.get("type") != "google_sheet" or catalog.get("status") != "bound":
            log.error("drive_catalog tool=%s status=catalog_not_bound", tid)
            continue
        folder = folder_conn["folder"]
        if not sheet_ownership.is_bound(tenant_id, folder, kind="folder"):
            log.error("drive_catalog tool=%s status=folder_not_bound", tid)
            continue
        try:
            values = sheets_tool.read_catalog(tenant_id, catalog["sheet"], definition["settings"]["range"])
            rows, dropped = parse_rows(values, definition["limits"]["max_rows"])
        except sheets_tool.ToolHandover as handover:
            log.error("drive_catalog tool=%s handover=%s", tid, handover.reason)
            continue
        log.info("drive_catalog tool=%s items=%d dropped=%d", tid, len(rows), dropped)
        for row in rows:
            items.append({**row, "folder": folder})
    return items
