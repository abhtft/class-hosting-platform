"""Business-scoped tool library and connections (docs/TOOL-LIBRARY-PLAN.md, phase T1).

Four layers:
  1. Tool type (`sheet_lookup`): platform execution code (`sheets_tool.run_lookup`).
  2. Connection (`toolconn#<tenant>#<id>`): which sheet/service the business proved it owns.
  3. Tool (`tool#<tenant>#<id>`, `toolrev#<tenant>#<id>#<n>`): numbered revisions, one live, one pause switch.
  4. Attachment (`tool_refs` on an agent version): up to 5 tool ids per agent, up to 20 tools per business.

All table operations use single-item GetItem/PutItem (no scans, no queries). Logs hold ids, counts and status only.
"""
import re

import chatwoot_registry as reg
import drive_media
import sheet_ownership

MAX_CONNECTIONS = 20
MAX_TOOLS = 20
MAX_TOOLS_PER_AGENT = 5
MAX_TITLE = 60
MIN_WHEN = 10
MAX_WHEN = 300
MAX_RANGE = 100
MAX_SEARCH_COLS = 5
MAX_ANSWER_COLS = 12
MAX_COL_CHARS = 60

TOOL_TYPES = ("sheet_lookup", "drive_media", "business_hours", "save_lead")
NO_CONNECTION_TYPES = ("business_hours", "save_lead")  # built in: they read no Google file, so they need no connection
CONN_TYPES = ("google_sheet", "drive_folder")
# the Drive catalog's columns: a row lists a photo the agent may send (drive_media tools)
DRIVE_CATALOG_COLUMNS = ("file_id", "title", "use_when", "keywords")
ON_ERROR = ("handover", "fallback")
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MAX_SPANS_PER_DAY = 3
MAX_CLOSED_DATES = 30
MAX_ADDRESS = 200
MAX_MAP_LINK = 300
MAX_INTEREST_HINT = 80
TIME_RE = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")
DATE_RE = re.compile(r"20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])")
SITE_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,29}")

TOOL_ID = re.compile(r"[a-z][a-z0-9_]{1,39}")
CONN_ID = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}")


class LibraryError(Exception):
    """A refused request with HTTP status, short error code and owner-safe message."""

    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def conn_key(tenant_id, conn_id):
    return f"toolconn#{tenant_id}#{conn_id}"


def conn_index_key(tenant_id):
    return f"toolconnidx#{tenant_id}"


def tool_key(tenant_id, tool_id):
    return f"tool#{tenant_id}#{tool_id}"


def tool_index_key(tenant_id):
    return f"toolidx#{tenant_id}"


def tool_rev_key(tenant_id, tool_id, revision):
    return f"toolrev#{tenant_id}#{tool_id}#{int(revision)}"


def _slug(text, sep="_"):
    cleaned = re.sub(r"[^a-z0-9]+", sep, str(text or "").strip().lower()).strip(sep)
    if not cleaned or not cleaned[0].isalpha():
        cleaned = ("t" + sep + cleaned).strip(sep)
    return cleaned[:40]


def _add_to_index(store, key, item_id, limit, kind_label):
    for _ in range(4):
        current = store.get(key)
        ids = list((current or {}).get("ids") or [])
        if item_id in ids:
            return
        if len(ids) >= limit:
            raise LibraryError(409, f"{kind_label}_limit", f"A business may have at most {limit} {kind_label}s.")
        updated = {"ids": ids + [item_id], "rev": (current or {}).get("rev", 0) + 1}
        if (store.claim(key, updated) if current is None else store.replace_if(key, updated, "rev", current["rev"])):
            return
    raise LibraryError(409, "changed", "Try again in a moment.")


def _remove_from_index(store, key, item_id):
    for _ in range(4):
        current = store.get(key)
        if not current:
            return
        ids = [i for i in (current.get("ids") or []) if i != item_id]
        updated = {"ids": ids, "rev": current.get("rev", 0) + 1}
        if store.replace_if(key, updated, "rev", current["rev"]):
            return


# ---------- validation ----------

def clean_connection_input(body, existing_ids=()):
    """Validate create-connection input: {id?, title, type, sheet} for a sheet, {id?, title, type, folder} for a Drive folder."""
    if not isinstance(body, dict):
        raise LibraryError(400, "bad_request", "Send a JSON object.")
    unknown = sorted(set(body) - {"id", "title", "type", "sheet", "folder"})
    if unknown:
        raise LibraryError(400, "bad_request", f"Unknown field: {unknown[0]}.")
    ctype = body.get("type", "google_sheet")
    if ctype not in CONN_TYPES:
        raise LibraryError(400, "bad_request", f"Connection type must be {' or '.join(CONN_TYPES)}.")
    field = "folder" if ctype == "drive_folder" else "sheet"
    if field == "sheet" and "folder" in body or field == "folder" and "sheet" in body:
        raise LibraryError(400, "bad_request", f"A {ctype} connection takes {field}, not the other one.")
    title = body.get("title")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= MAX_TITLE or any(ord(c) < 32 for c in title):
        raise LibraryError(400, "bad_request", f"title is required (up to {MAX_TITLE} characters).")
    title = title.strip()
    raw_id = body.get("id")
    if raw_id is not None:
        if not isinstance(raw_id, str) or not CONN_ID.fullmatch(raw_id.strip()):
            raise LibraryError(400, "bad_request", "id must be lowercase letters, digits, - or _ (up to 40 characters).")
        cid = raw_id.strip()
    else:
        base = _slug(title, sep="_")
        cid = base
        suffix = 2
        taken = set(existing_ids)
        while cid in taken:
            tail = f"_{suffix}"
            cid = base[:40 - len(tail)] + tail
            suffix += 1
    try:
        if field == "folder":
            return {"id": cid, "title": title, "type": ctype, "folder": drive_media.folder_id(body.get("folder"))}
        sheet = sheet_ownership.sheet_id(body.get("sheet"))
    except sheet_ownership.OwnershipError as error:
        raise LibraryError(400, "bad_input", error.message) from None
    return {"id": cid, "title": title, "type": ctype, "sheet": sheet}


def _clean_cols(value, label, max_count):
    if not isinstance(value, list) or not 1 <= len(value) <= max_count:
        raise LibraryError(400, "bad_request", f"{label} must list 1 to {max_count} column names.")
    out, seen = [], set()
    for col in value:
        if not isinstance(col, str) or not 1 <= len(col.strip()) <= MAX_COL_CHARS or any(ord(c) < 32 for c in col):
            raise LibraryError(400, "bad_request", f"Each column in {label} must be text up to {MAX_COL_CHARS} characters.")
        clean = col.strip()
        if clean.lower() not in seen:
            seen.add(clean.lower())
            out.append(clean)
    return out


def _clean_drive_definition(body, title, conn, when):
    """A drive_media tool: a Drive folder connection (the photos) and a bound Sheet (the catalog, read from `range`)."""
    settings = body.get("settings")
    if not isinstance(settings, dict):
        raise LibraryError(400, "bad_request", "settings must be a JSON object.")
    s_unknown = sorted(set(settings) - {"range", "catalog"})
    if s_unknown:
        raise LibraryError(400, "bad_request", f"Unknown setting: {s_unknown[0]}.")
    cell_range = settings.get("range")
    if not isinstance(cell_range, str) or "!" not in cell_range.strip() or len(cell_range.strip()) > MAX_RANGE or any(ord(c) < 32 for c in cell_range):
        raise LibraryError(400, "bad_request", "settings.range must name the catalog tab and cells, for example Media!A1:D200.")
    catalog = settings.get("catalog")
    if not isinstance(catalog, str) or not CONN_ID.fullmatch(catalog.strip()):
        raise LibraryError(400, "bad_request", "settings.catalog must name the connection of the catalog sheet.")
    raw_limits = body.get("limits") if body.get("limits") is not None else {}
    if not isinstance(raw_limits, dict) or set(raw_limits) - {"max_rows"}:
        raise LibraryError(400, "bad_request", "limits may only hold max_rows.")
    max_rows = raw_limits.get("max_rows", 10)
    if not isinstance(max_rows, int) or isinstance(max_rows, bool) or not 1 <= max_rows <= 20:
        raise LibraryError(400, "bad_request", "limits.max_rows must be 1 to 20.")
    return {
        "title": title,
        "type": "drive_media",
        "connection": conn,
        "when_to_use": when,
        "settings": {"range": cell_range.strip(), "catalog": catalog.strip()},
        "limits": {"max_rows": max_rows},
    }


def _plain(value, label, limit, required=False):
    if value is None or value == "":
        if required:
            raise LibraryError(400, "bad_request", f"{label} is required.")
        return ""
    if not isinstance(value, str) or len(value.strip()) > limit or any(ord(c) < 32 for c in value):
        raise LibraryError(400, "bad_request", f"{label} must be text of up to {limit} characters.")
    return value.strip()


def _no_connection(body):
    if body.get("connection") not in (None, ""):
        raise LibraryError(400, "bad_request", "This tool is built in and takes no connection.")


def _clean_hours_definition(body, title, when):
    """A business_hours tool: opening hours per weekday, closed dates, the place. Answered by code with the clock: no model guess, no outside call."""
    _no_connection(body)
    settings = body.get("settings")
    if not isinstance(settings, dict):
        raise LibraryError(400, "bad_request", "settings must be a JSON object.")
    unknown = sorted(set(settings) - {"week", "closed_dates", "utc_offset_minutes", "address", "map_link"})
    if unknown:
        raise LibraryError(400, "bad_request", f"Unknown setting: {unknown[0]}.")
    week = settings.get("week")
    if not isinstance(week, dict) or set(week) - set(DAYS):
        raise LibraryError(400, "bad_request", "settings.week maps mon to sun to a list of [opens, closes] times.")
    clean_week = {}
    for day in DAYS:
        spans = week.get(day) or []
        if not isinstance(spans, list) or len(spans) > MAX_SPANS_PER_DAY:
            raise LibraryError(400, "bad_request", f"settings.week.{day} must list up to {MAX_SPANS_PER_DAY} [opens, closes] pairs.")
        out = []
        for span in spans:
            if (not isinstance(span, list) or len(span) != 2 or not all(isinstance(t, str) and TIME_RE.fullmatch(t) for t in span)
                    or span[0] >= span[1]):
                raise LibraryError(400, "bad_request", f"settings.week.{day}: each pair is [\"HH:MM\", \"HH:MM\"], opening before closing, on the same day.")
            out.append([span[0], span[1]])
        out.sort()
        if any(out[i][1] > out[i + 1][0] for i in range(len(out) - 1)):
            raise LibraryError(400, "bad_request", f"settings.week.{day}: the times overlap.")
        clean_week[day] = out
    closed = settings.get("closed_dates") or []
    if not isinstance(closed, list) or len(closed) > MAX_CLOSED_DATES or not all(isinstance(d, str) and DATE_RE.fullmatch(d) for d in closed):
        raise LibraryError(400, "bad_request", f"settings.closed_dates lists up to {MAX_CLOSED_DATES} dates as YYYY-MM-DD.")
    offset = settings.get("utc_offset_minutes", 330)
    if not isinstance(offset, int) or isinstance(offset, bool) or not -720 <= offset <= 840:
        raise LibraryError(400, "bad_request", "settings.utc_offset_minutes must be -720 to 840 (India is 330).")
    map_link = _plain(settings.get("map_link"), "settings.map_link", MAX_MAP_LINK)
    if map_link and not map_link.startswith("https://"):
        raise LibraryError(400, "bad_request", "settings.map_link must start with https://.")
    return {
        "title": title,
        "type": "business_hours",
        "when_to_use": when,
        "settings": {"week": clean_week, "closed_dates": sorted(set(closed)), "utc_offset_minutes": offset,
                     "address": _plain(settings.get("address"), "settings.address", MAX_ADDRESS), "map_link": map_link},
    }


def _clean_lead_definition(body, title, when):
    """A save_lead tool: keeps a customer's name and number as a lead on one site (lead analytics must be on for that site)."""
    _no_connection(body)
    settings = body.get("settings")
    if not isinstance(settings, dict):
        raise LibraryError(400, "bad_request", "settings must be a JSON object.")
    unknown = sorted(set(settings) - {"site", "interest_hint"})
    if unknown:
        raise LibraryError(400, "bad_request", f"Unknown setting: {unknown[0]}.")
    site = settings.get("site")
    if not isinstance(site, str) or not SITE_RE.fullmatch(site.strip()):
        raise LibraryError(400, "bad_request", "settings.site must be the site name whose Leads tab gets the lead (lowercase letters, digits and -).")
    on_error = body.get("on_error", "fallback")
    if on_error not in ON_ERROR:
        raise LibraryError(400, "bad_request", f"on_error must be {' or '.join(ON_ERROR)}.")
    return {
        "title": title,
        "type": "save_lead",
        "when_to_use": when,
        "settings": {"site": site.strip(), "interest_hint": _plain(settings.get("interest_hint"), "settings.interest_hint", MAX_INTEREST_HINT)},
        "on_error": on_error,
    }


def clean_definition(body, require_id=False):
    """Validate tool definition fields (for create, revise or test). Returns (tool_id_or_None, definition_dict)."""
    if not isinstance(body, dict):
        raise LibraryError(400, "bad_request", "Send a JSON object.")
    allowed = {"title", "type", "connection", "when_to_use", "settings", "limits", "on_error"}
    if require_id:
        allowed |= {"id"}
    unknown = sorted(set(body) - allowed)
    if unknown:
        raise LibraryError(400, "bad_request", f"Unknown field: {unknown[0]}.")
    tid = None
    if require_id:
        raw_id = body.get("id")
        if not isinstance(raw_id, str) or not TOOL_ID.fullmatch(raw_id.strip()):
            raise LibraryError(400, "bad_request", "Tool id must start with a letter and use lowercase letters, digits and _ (2 to 40 characters).")
        tid = raw_id.strip()
    title = body.get("title")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= MAX_TITLE or any(ord(c) < 32 for c in title):
        raise LibraryError(400, "bad_request", f"title is required (up to {MAX_TITLE} characters).")
    ttype = body.get("type", "sheet_lookup")
    if ttype not in TOOL_TYPES:
        raise LibraryError(400, "bad_request", f"Tool type must be {' or '.join(TOOL_TYPES)}.")
    when = body.get("when_to_use")
    if not isinstance(when, str) or not MIN_WHEN <= len(when.strip()) <= MAX_WHEN or any(ord(c) < 32 for c in when):
        raise LibraryError(400, "bad_request", f"when_to_use must be {MIN_WHEN} to {MAX_WHEN} characters explaining when an agent calls this tool.")
    if ttype == "business_hours":
        return tid, _clean_hours_definition(body, title.strip(), when.strip())
    if ttype == "save_lead":
        return tid, _clean_lead_definition(body, title.strip(), when.strip())
    conn = body.get("connection")
    if not isinstance(conn, str) or not CONN_ID.fullmatch(conn.strip()):
        raise LibraryError(400, "bad_request", "connection must name a valid connection id.")
    if ttype == "drive_media":
        return tid, _clean_drive_definition(body, title.strip(), conn.strip(), when.strip())
    settings = body.get("settings")
    if not isinstance(settings, dict):
        raise LibraryError(400, "bad_request", "settings must be a JSON object.")
    s_unknown = sorted(set(settings) - {"range", "search_columns", "answer_columns"})
    if s_unknown:
        raise LibraryError(400, "bad_request", f"Unknown setting: {s_unknown[0]}.")
    cell_range = settings.get("range")
    if not isinstance(cell_range, str) or "!" not in cell_range.strip() or len(cell_range.strip()) > MAX_RANGE or any(ord(c) < 32 for c in cell_range):
        raise LibraryError(400, "bad_request", "settings.range must name the tab and cells, for example Fees!A1:E200.")
    search_cols = _clean_cols(settings.get("search_columns"), "settings.search_columns", MAX_SEARCH_COLS)
    answer_cols = _clean_cols(settings.get("answer_columns"), "settings.answer_columns", MAX_ANSWER_COLS)
    raw_limits = body.get("limits") if body.get("limits") is not None else {}
    if not isinstance(raw_limits, dict):
        raise LibraryError(400, "bad_request", "limits must be a JSON object.")
    l_unknown = sorted(set(raw_limits) - {"max_rows", "max_chars", "cache_s"})
    if l_unknown:
        raise LibraryError(400, "bad_request", f"Unknown limit: {l_unknown[0]}.")
    max_rows = raw_limits.get("max_rows", 10)
    max_chars = raw_limits.get("max_chars", 1500)
    cache_s = raw_limits.get("cache_s", 60)
    if not isinstance(max_rows, int) or isinstance(max_rows, bool) or not 1 <= max_rows <= 20:
        raise LibraryError(400, "bad_request", "limits.max_rows must be 1 to 20.")
    if not isinstance(max_chars, int) or isinstance(max_chars, bool) or not 200 <= max_chars <= 3000:
        raise LibraryError(400, "bad_request", "limits.max_chars must be 200 to 3000.")
    if not isinstance(cache_s, int) or isinstance(cache_s, bool) or not 0 <= cache_s <= 300:
        raise LibraryError(400, "bad_request", "limits.cache_s must be 0 to 300.")
    on_error = body.get("on_error", "handover")
    if on_error not in ON_ERROR:
        raise LibraryError(400, "bad_request", f"on_error must be {' or '.join(ON_ERROR)}.")
    definition = {
        "title": title.strip(),
        "type": ttype,
        "connection": conn.strip(),
        "when_to_use": when.strip(),
        "settings": {"range": cell_range.strip(), "search_columns": search_cols, "answer_columns": answer_cols},
        "limits": {"max_rows": max_rows, "max_chars": max_chars, "cache_s": cache_s},
        "on_error": on_error,
    }
    return tid, definition


# ---------- connections ----------

def _conn_view(item):
    return {k: item[k] for k in ("id", "title", "type", "sheet", "folder", "status", "bound_at", "created_at", "updated_at") if k in item}


def list_connections(store, tenant_id):
    ids = (store.get(conn_index_key(tenant_id)) or {}).get("ids") or []
    out = []
    for cid in ids:
        item = store.get(conn_key(tenant_id, cid))
        if isinstance(item, dict) and item.get("tenant_id") == tenant_id:
            out.append(_conn_view(item))
    return out


def get_connection(store, tenant_id, conn_id):
    if not isinstance(conn_id, str) or not CONN_ID.fullmatch(conn_id):
        return None
    item = store.get(conn_key(tenant_id, conn_id))
    if not isinstance(item, dict) or item.get("tenant_id") != tenant_id:
        return None
    return item


def create_connection(store, tenant_id, body, now, already_bound=False):
    existing_ids = (store.get(conn_index_key(tenant_id)) or {}).get("ids") or []
    clean = clean_connection_input(body, existing_ids)
    cid = clean["id"]
    key = conn_key(tenant_id, cid)
    if store.get(key) is not None:
        raise LibraryError(409, "exists", f"A connection named {cid} already exists.")
    item = {
        "tenant_id": tenant_id,
        "id": cid,
        "title": clean["title"],
        "type": clean["type"],
        **{key: clean[key] for key in ("sheet", "folder") if key in clean},  # only the kind this connection uses
        "status": "bound" if already_bound else "pending",
        "bound_at": now if already_bound else None,
        "rev": 1,
        "created_at": now,
        "updated_at": now,
    }
    if not store.claim(key, item):
        raise LibraryError(409, "exists", f"A connection named {cid} already exists.")
    _add_to_index(store, conn_index_key(tenant_id), cid, MAX_CONNECTIONS, "connection")
    return _conn_view(item)


def mark_connection_bound(store, tenant_id, conn_id, resource, now):
    """Mark a connection bound to its sheet (or Drive folder, for a drive_folder connection) after the owner's proof."""
    item = get_connection(store, tenant_id, conn_id)
    if item is None:
        raise LibraryError(404, "not_found", "No such connection.")
    field = "folder" if item.get("type") == "drive_folder" else "sheet"
    updated = {**item, field: resource, "status": "bound", "bound_at": item.get("bound_at") or now, "rev": item["rev"] + 1, "updated_at": now}
    if not store.replace_if(conn_key(tenant_id, conn_id), updated, "rev", item["rev"]):
        raise LibraryError(409, "changed", "The connection was changed by another call. Try again.")
    return _conn_view(updated)


# ---------- tools & revisions ----------

def _used_by_map(store, tenant):
    """Map tool_id -> {"live": [...], "latest": [...]} for every agent of this business."""
    usage = {}
    for agent_name in tenant.get("agents") or []:
        agent = store.get(reg.agent_key(agent_name))
        if not isinstance(agent, dict) or agent.get("tenant_id") != tenant["tenant_id"] or agent.get("archived_at"):
            continue
        display = agent.get("display_name") or agent_name
        live_v = agent.get("live_version") or 0
        latest_v = agent.get("versions") or 0
        if live_v:
            cfg = (store.get(reg.version_key(agent_name, live_v)) or {}).get("config") or {}
            for tid in cfg.get("tool_refs") or []:
                usage.setdefault(tid, {"live": [], "latest": []})["live"].append({"agent": agent_name, "display_name": display, "version": live_v})
        if latest_v:
            cfg = (store.get(reg.version_key(agent_name, latest_v)) or {}).get("config") or {}
            for tid in cfg.get("tool_refs") or []:
                usage.setdefault(tid, {"live": [], "latest": []})["latest"].append({"agent": agent_name, "display_name": display, "version": latest_v})
    return usage


def used_by(store, tenant, tool_id):
    return _used_by_map(store, tenant).get(tool_id, {"live": [], "latest": []})


def _tool_summary(item, usage):
    u = usage.get(item["id"], {"live": [], "latest": []})
    return {
        "id": item["id"],
        "title": item["title"],
        "type": item["type"],
        "revisions": item["revisions"],
        "live_revision": item["live_revision"],
        "paused": bool(item.get("paused")),
        "live": item.get("live"),
        "used_by": u,
        "used_by_count": len(u["live"]),
        "created_at": item.get("created_at"),
        "updated_at": item.get("updated_at"),
    }


def list_tools(store, tenant):
    tenant_id = tenant["tenant_id"]
    ids = (store.get(tool_index_key(tenant_id)) or {}).get("ids") or []
    usage = _used_by_map(store, tenant)
    out = []
    for tid in ids:
        item = store.get(tool_key(tenant_id, tid))
        if isinstance(item, dict) and item.get("tenant_id") == tenant_id and not item.get("deleted_at"):
            out.append(_tool_summary(item, usage))
    return out


def get_tool(store, tenant, tool_id):
    tenant_id = tenant["tenant_id"]
    if not isinstance(tool_id, str) or not TOOL_ID.fullmatch(tool_id):
        raise LibraryError(404, "not_found", "No such tool.")
    item = store.get(tool_key(tenant_id, tool_id))
    if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("deleted_at"):
        raise LibraryError(404, "not_found", "No such tool.")
    revs = []
    for n in range(1, int(item.get("revisions") or 0) + 1):
        rev_item = store.get(tool_rev_key(tenant_id, tool_id, n))
        if isinstance(rev_item, dict):
            revs.append({k: rev_item[k] for k in ("revision", "definition", "tested_ok", "tested_at", "was_live", "created_at") if k in rev_item})
    return {**_tool_summary(item, _used_by_map(store, tenant)), "revision_list": revs}


def _require_connection(store, tenant_id, conn_id):
    conn = get_connection(store, tenant_id, conn_id)
    if conn is None:
        raise LibraryError(400, "unknown_connection", f"No connection called {conn_id} in this business.")
    return conn


def _check_links(store, tenant_id, definition):
    """A tool must use the connection kind it needs: a sheet tool a sheet, a drive_media tool a Drive folder plus a sheet."""
    if definition["type"] in NO_CONNECTION_TYPES:
        return
    want = "drive_folder" if definition["type"] == "drive_media" else "google_sheet"
    conn = _require_connection(store, tenant_id, definition["connection"])
    if conn.get("type") != want:
        raise LibraryError(400, "bad_request", f"This tool needs a {want.replace('_', ' ')} connection.")
    if definition["type"] == "drive_media":
        catalog = _require_connection(store, tenant_id, definition["settings"]["catalog"])
        if catalog.get("type") != "google_sheet":
            raise LibraryError(400, "bad_request", "The catalog must be a Google Sheet connection.")


def create_tool(store, tenant_id, body, now):
    tid, definition = clean_definition(body, require_id=True)
    _check_links(store, tenant_id, definition)
    tkey = tool_key(tenant_id, tid)
    existing = store.get(tkey)
    if existing is not None:
        raise LibraryError(409, "exists", f"A tool called {tid} already exists (ids cannot be reused).")
    rev_item = {
        "tenant_id": tenant_id,
        "tool_id": tid,
        "revision": 1,
        "definition": definition,
        "tested_ok": False,
        "tested_at": None,
        "was_live": False,
        "created_at": now,
    }
    tool_item = {
        "tenant_id": tenant_id,
        "id": tid,
        "title": definition["title"],
        "type": definition["type"],
        "revisions": 1,
        "live_revision": 0,
        "paused": False,
        "live": None,
        "rev": 1,
        "created_at": now,
        "updated_at": now,
    }
    _add_to_index(store, tool_index_key(tenant_id), tid, MAX_TOOLS, "tool")
    if not store.claim(tool_rev_key(tenant_id, tid, 1), rev_item) or not store.claim(tkey, tool_item):
        raise LibraryError(409, "exists", f"A tool called {tid} already exists.")
    return {**_tool_summary(tool_item, {}), "revision_list": [{k: rev_item[k] for k in ("revision", "definition", "tested_ok", "tested_at", "was_live", "created_at")}]}


def add_revision(store, tenant_id, tool_id, body, now):
    if not isinstance(tool_id, str) or not TOOL_ID.fullmatch(tool_id):
        raise LibraryError(404, "not_found", "No such tool.")
    item = store.get(tool_key(tenant_id, tool_id))
    if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("deleted_at"):
        raise LibraryError(404, "not_found", "No such tool.")
    _, definition = clean_definition(body, require_id=False)
    if definition["type"] != item["type"]:
        raise LibraryError(400, "bad_request", f"Tool type cannot change from {item['type']}.")
    _check_links(store, tenant_id, definition)
    number = int(item.get("revisions") or 0) + 1
    rev_item = {
        "tenant_id": tenant_id,
        "tool_id": tool_id,
        "revision": number,
        "definition": definition,
        "tested_ok": False,
        "tested_at": None,
        "was_live": False,
        "created_at": now,
    }
    if not store.claim(tool_rev_key(tenant_id, tool_id, number), rev_item):
        raise LibraryError(409, "changed", "Another revision was saved at the same moment. Read the tool and try again.")
    updated = {**item, "revisions": number, "title": definition["title"], "rev": item["rev"] + 1, "updated_at": now}
    if not store.replace_if(tool_key(tenant_id, tool_id), updated, "rev", item["rev"]):
        raise LibraryError(409, "changed", "The tool was changed by another call at the same moment. Read it and try again.")
    return {"revision": number, "definition": definition, "tested_ok": False, "created_at": now}


def get_revision(store, tenant_id, tool_id, revision):
    if not isinstance(tool_id, str) or not TOOL_ID.fullmatch(tool_id) or not isinstance(revision, int) or isinstance(revision, bool) or revision < 1:
        raise LibraryError(404, "not_found", "No such tool revision.")
    item = store.get(tool_rev_key(tenant_id, tool_id, revision))
    if not isinstance(item, dict) or item.get("tenant_id") != tenant_id:
        raise LibraryError(404, "not_found", "No such tool revision.")
    return item


def mark_revision_tested(store, tenant_id, tool_id, revision, now, ok=True):
    item = get_revision(store, tenant_id, tool_id, revision)
    updated = {**item, "tested_ok": bool(ok), "tested_at": now}
    store.put(tool_rev_key(tenant_id, tool_id, revision), updated)
    return updated


def set_live_revision(store, tenant, tool_id, revision, now):
    tenant_id = tenant["tenant_id"]
    if not isinstance(tool_id, str) or not TOOL_ID.fullmatch(tool_id):
        raise LibraryError(404, "not_found", "No such tool.")
    item = store.get(tool_key(tenant_id, tool_id))
    if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("deleted_at"):
        raise LibraryError(404, "not_found", "No such tool.")
    if not isinstance(revision, int) or isinstance(revision, bool) or revision < 0:
        raise LibraryError(400, "bad_request", 'Send {"revision": n} (1 or more, or 0 to clear).')
    if revision == 0:
        live_users = used_by(store, tenant, tool_id)["live"]
        if live_users:
            raise LibraryError(409, "in_use", "A tool used by live agents cannot be cleared; pause it instead.")
        updated = {**item, "live_revision": 0, "live": None, "rev": item["rev"] + 1, "updated_at": now}
    else:
        rev_item = get_revision(store, tenant_id, tool_id, revision)
        if not rev_item.get("tested_ok") and not rev_item.get("was_live"):
            raise LibraryError(409, "test_required", f"Run a test lookup on revision {revision} that finds at least one row before making it live.")
        if rev_item["definition"].get("type") not in NO_CONNECTION_TYPES:
            conn = _require_connection(store, tenant_id, rev_item["definition"]["connection"])
            if conn.get("status") != "bound":
                raise LibraryError(409, "connection_not_bound", f"Connection {conn['id']} is not verified yet. Confirm ownership first.")
        if not rev_item.get("was_live"):
            store.put(tool_rev_key(tenant_id, tool_id, revision), {**rev_item, "was_live": True})
        defn = rev_item["definition"]
        updated = {**item, "title": defn["title"], "live_revision": revision, "live": defn, "rev": item["rev"] + 1, "updated_at": now}
    if not store.replace_if(tool_key(tenant_id, tool_id), updated, "rev", item["rev"]):
        raise LibraryError(409, "changed", "The tool was changed by another call at the same moment. Read it and try again.")
    return _tool_summary(updated, _used_by_map(store, tenant))


def set_paused(store, tenant, tool_id, paused, now):
    tenant_id = tenant["tenant_id"]
    if not isinstance(tool_id, str) or not TOOL_ID.fullmatch(tool_id):
        raise LibraryError(404, "not_found", "No such tool.")
    if not isinstance(paused, bool):
        raise LibraryError(400, "bad_request", 'Send {"paused": true} or {"paused": false}.')
    item = store.get(tool_key(tenant_id, tool_id))
    if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("deleted_at"):
        raise LibraryError(404, "not_found", "No such tool.")
    updated = {**item, "paused": paused, "rev": item["rev"] + 1, "updated_at": now}
    if not store.replace_if(tool_key(tenant_id, tool_id), updated, "rev", item["rev"]):
        raise LibraryError(409, "changed", "The tool was changed by another call at the same moment. Read it and try again.")
    return _tool_summary(updated, _used_by_map(store, tenant))


def delete_tool(store, tenant, tool_id, now):
    tenant_id = tenant["tenant_id"]
    if not isinstance(tool_id, str) or not TOOL_ID.fullmatch(tool_id):
        raise LibraryError(404, "not_found", "No such tool.")
    item = store.get(tool_key(tenant_id, tool_id))
    if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("deleted_at"):
        raise LibraryError(404, "not_found", "No such tool.")
    live_users = used_by(store, tenant, tool_id)["live"]
    if live_users:
        names = ", ".join(u["agent"] for u in live_users)
        raise LibraryError(409, "in_use", f"This tool is used by live agent(s) ({names}). Pause it instead, or remove it from those agents first.")
    updated = {**item, "deleted_at": now, "paused": True, "live_revision": 0, "live": None, "rev": item["rev"] + 1, "updated_at": now}
    if not store.replace_if(tool_key(tenant_id, tool_id), updated, "rev", item["rev"]):
        raise LibraryError(409, "changed", "The tool was changed by another call. Try again.")
    _remove_from_index(store, tool_index_key(tenant_id), tool_id)
    return {"deleted": tool_id}


# ---------- agent attachment & worker loading ----------

def check_tool_refs(store, tenant_id, tool_refs):
    """Ensure every tool id in tool_refs belongs to this business and is not deleted. Raises LibraryError otherwise."""
    for tid in tool_refs or []:
        item = store.get(tool_key(tenant_id, tid))
        if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("deleted_at"):
            raise LibraryError(400, "unknown_tool", f"Tool {tid!r} was not found in this business.")


def live_revisions_for(store, tenant_id, tool_refs):
    """Map tool_id -> current live_revision (0 if paused/unpublished/deleted) for each id in tool_refs."""
    revs = {}
    for tid in tool_refs or []:
        item = store.get(tool_key(tenant_id, tid))
        if isinstance(item, dict) and item.get("tenant_id") == tenant_id and not item.get("deleted_at"):
            revs[tid] = 0 if item.get("paused") else int(item.get("live_revision") or 0)
        else:
            revs[tid] = 0
    return revs


def load_agent_tools(store, tenant_id, tool_refs):
    """Read active, unpaused tools attached to an agent and their bound connections. One GetItem per attached tool."""
    if not tool_refs or store is None:
        return []
    active = []
    conns = {}
    for tid in tool_refs:
        item = store.get(tool_key(tenant_id, tid))
        if not isinstance(item, dict) or item.get("tenant_id") != tenant_id or item.get("deleted_at"):
            continue
        if item.get("paused") or not item.get("live_revision") or not isinstance(item.get("live"), dict):
            continue
        if item["live"].get("type") in NO_CONNECTION_TYPES:  # built in: nothing to bind
            active.append((item, None))
            continue
        conn_id = item["live"].get("connection")
        if conn_id not in conns:
            c = store.get(conn_key(tenant_id, conn_id))
            conns[conn_id] = c if (isinstance(c, dict) and c.get("tenant_id") == tenant_id and c.get("status") == "bound") else None
        conn = conns[conn_id]
        if conn is None:
            continue
        active.append((item, conn))
    return active
