"""Sheet lookup tool type (`sheet_lookup`) and legacy `class_schedule` wrapper, read only.

Rules (from docs of the tools plan and tool library plan):
- The sheet comes from the business's connection record, never from the model.
- Only the configured answer columns are returned, at most MAX_ROWS rows and MAX_CHARS characters.
- Cell text is DATA, not instructions. The caller must present it as sheet data to the model.
- A query with no matching row returns "not_found": nothing is guessed.
- A failed read is retried once when the cause may pass (network or Google 5xx, never 403 or 404), then the
  result is "handover", so a person takes over.
- Results are cached for cache_s seconds per (business, sheet, range, columns, query). Each business has a durable daily read cap.
- Logs hold the tool name, business id, status, row count and time. Never cell contents.
"""

import json
import logging
import re
import time
import urllib.error
import urllib.parse
import urllib.request

import google_sheets_auth
import sheet_ownership

log = logging.getLogger("sheets_tool")

MANIFEST = {
    "id": "class_schedule",
    "title": "Class schedule",
    "when_to_use": "The customer asks when, on which day, or at what time a class happens.",
    "kind": "read",
    "params": {
        "course": {"from": "model", "type": "text", "max": 60},
        "date": {"from": "model", "type": "text", "max": 30},
    },
    "keep": ["course", "day", "time", "room", "teacher"],
    "max_rows": 10,
    "max_chars": 1500,
    "timeout_s": 4,
    "retries": 1,
    "cache_s": 60,
    "approval": "none",
    "on_error": "handover",
}

LEGACY_FILLER_WORDS = {"class", "classes", "course", "batch", "schedule", "timing", "timings", "time"}
CACHE_S = MANIFEST["cache_s"]
MAX_ROWS = MANIFEST["max_rows"]
MAX_CHARS = MANIFEST["max_chars"]
MAX_QUERY_CHARS = 60
DAILY_READ_CAP = 300  # reads per business per day
SHEETS_URL = "https://sheets.googleapis.com/v4/spreadsheets/{sheet}/values/{range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE"
TABS_URL = "https://sheets.googleapis.com/v4/spreadsheets/{sheet}?fields=sheets.properties.title"

transport = None  # tests replace this: transport(url, headers) -> (status, body_bytes)
clock = time.time  # tests replace this
access_token = google_sheets_auth.sheets_access_token  # tests replace this
ownership_check = sheet_ownership.is_bound  # tests replace this: ownership_check(business, sheet) -> bool

_cache = {}
_daily = {}
_cap_store = None


def use_table(store):
    """Use this table store (ChatwootTable) for the durable daily read cap (`toolcap#<business>#<day>`)."""
    global _cap_store
    _cap_store = store


class ToolArgError(Exception):
    """The model's arguments broke the manifest. The message is safe to show to a model or an owner."""


def validate_query(value):
    """Check one lookup query string (non-empty text up to 60 characters, no control chars)."""
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ToolArgError("query must be text")
    value = value.strip()
    if not value:
        raise ToolArgError("query is required")
    if len(value) > MAX_QUERY_CHARS:
        raise ToolArgError(f"query is longer than {MAX_QUERY_CHARS} characters")
    if re.search(r"[\x00-\x1f\x7f]", value):
        raise ToolArgError("query contains control characters")
    return value


def validate_args(args):
    """Check the model's arguments against MANIFEST. Refuses unknown fields, wrong types and long text."""
    if not isinstance(args, dict):
        raise ToolArgError("arguments must be an object")
    unknown = set(args) - set(MANIFEST["params"])
    if unknown:
        raise ToolArgError("unknown fields refused: " + ", ".join(sorted(unknown)))
    clean = {}
    for name, rule in MANIFEST["params"].items():
        value = args.get(name, "")
        if value is None:
            value = ""
        if not isinstance(value, str):
            raise ToolArgError(f"{name} must be text")
        value = value.strip()
        if len(value) > rule["max"]:
            raise ToolArgError(f"{name} is longer than {rule['max']} characters")
        if re.search(r"[\x00-\x1f\x7f]", value):
            raise ToolArgError(f"{name} contains control characters")
        clean[name] = value
    if not clean["course"]:
        raise ToolArgError("course is required")
    return clean


def _tokens(text):
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def _matches(cell_text, query, filler_words=None):
    """Every word of the query appears in the cell text. Filler words that the cell does not have are ignored when another word remains."""
    cell_tokens, query_tokens = _tokens(cell_text), _tokens(query)
    words = LEGACY_FILLER_WORDS if filler_words is None else filler_words
    wanted = query_tokens - (words - cell_tokens)
    return bool(wanted) and wanted <= cell_tokens


def _can_retry(attempt, attempts, limit):
    """One more try only when attempts remain and the turn's time (limit, a time.monotonic() value, or None) covers one more call."""
    if attempt >= attempts:
        return False
    return limit is None or time.monotonic() + MANIFEST["timeout_s"] <= limit


def _fetch_json(url, budget_s=None):
    """One GET from the Sheets API. Retries once for network errors and Google 5xx, when the turn's time allows it. Raises ToolHandover when it gives up."""
    attempts = 1 + MANIFEST["retries"]
    limit = None if budget_s is None else time.monotonic() + budget_s
    for attempt in range(1, attempts + 1):
        started = time.monotonic()
        try:
            token = access_token()
            status, raw = (transport or _urllib_get)(url, {"Authorization": f"Bearer {token}"})
        except google_sheets_auth.GoogleAuthError as error:
            log.error("sheets_tool step=read attempt=%d auth_error=%s", attempt, error.kind)
            if error.kind == "google_refused" or not _can_retry(attempt, attempts, limit):
                raise ToolHandover("google_auth") from error
            continue
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            log.error("sheets_tool step=read attempt=%d network_error=%s", attempt, type(error).__name__)
            if not _can_retry(attempt, attempts, limit):
                raise ToolHandover("network") from error
            continue
        log.info("sheets_tool step=read attempt=%d status=%s seconds=%.2f", attempt, status, time.monotonic() - started)
        if status == 200:
            try:
                return json.loads(raw.decode("utf-8"))
            except (ValueError, UnicodeDecodeError) as error:
                raise ToolHandover("bad_answer") from error
        if status >= 500 and _can_retry(attempt, attempts, limit):
            continue
        if status in (403, 404):
            raise ToolHandover("sheet_not_shared")
        raise ToolHandover(f"http_{status}")
    raise ToolHandover("retries_exhausted")


def _fetch_values(sheet, cell_range, budget_s=None):
    """One read of a sheet range."""
    url = SHEETS_URL.format(sheet=urllib.parse.quote(sheet, safe=""), range=urllib.parse.quote(cell_range, safe=""))
    return _fetch_json(url, budget_s).get("values") or []


def _urllib_get(url, headers):
    request = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=MANIFEST["timeout_s"]) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, b"{}"


class ToolHandover(Exception):
    """The tool could not answer. The caller hands the customer to a person and tells the owner the reason."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def _shape(values, query):
    """Legacy class_schedule shaping: find the course rows and keep only MANIFEST['keep']."""
    if not values:
        return [], False
    headers = [str(h).strip().lower() for h in values[0]]
    if "course" not in headers:
        raise ToolHandover("sheet_format")
    course_at = headers.index("course")
    keep_at = [(headers.index(name), name) for name in MANIFEST["keep"] if name in headers]
    rows, used, truncated = [], 0, False
    for raw_row in values[1:]:
        cell = raw_row[course_at] if course_at < len(raw_row) else ""
        if not _matches(str(cell), query, LEGACY_FILLER_WORDS):
            continue
        if len(rows) >= MAX_ROWS:
            truncated = True
            break
        row = {}
        for index, name in keep_at:
            row[name] = str(raw_row[index]).strip() if index < len(raw_row) else ""
        size = sum(len(k) + len(v) for k, v in row.items())
        if used + size > MAX_CHARS:
            truncated = True
            break
        used += size
        rows.append(row)
    return rows, truncated


def _shape_generic(values, query, search_columns, answer_columns, max_rows=MAX_ROWS, max_chars=MAX_CHARS, filler_words=None):
    """Generic sheet_lookup shaping: require every named search and answer column in row 1, match across search_columns, return only answer_columns."""
    if not values or not values[0]:
        raise ToolHandover("sheet_format")
    headers = [str(h).strip().lower() for h in values[0]]
    for col in search_columns:
        if col.strip().lower() not in headers:
            raise ToolHandover("sheet_format")
    for col in answer_columns:
        if col.strip().lower() not in headers:
            raise ToolHandover("sheet_format")
    search_at = [headers.index(col.strip().lower()) for col in search_columns]
    keep_at = [(headers.index(col.strip().lower()), col.strip()) for col in answer_columns]
    rows, used, truncated = [], 0, False
    for raw_row in values[1:]:
        combined = " ".join(str(raw_row[idx]) for idx in search_at if idx < len(raw_row))
        if not _matches(combined, query, filler_words):
            continue
        if len(rows) >= max_rows:
            truncated = True
            break
        row = {}
        for index, name in keep_at:
            row[name] = str(raw_row[index]).strip() if index < len(raw_row) else ""
        size = sum(len(k) + len(v) for k, v in row.items())
        if used + size > max_chars:
            truncated = True
            break
        used += size
        rows.append(row)
    return rows, truncated


def _check_daily_cap(business):
    now = clock()
    day = time.strftime("%Y-%m-%d", time.gmtime(now))
    if _cap_store is not None and hasattr(_cap_store, "cap_bump"):
        count = _cap_store.cap_bump(f"toolcap#{business}#{day}", int(now))
    else:
        key = (business, day)
        _daily[key] = _daily.get(key, 0) + 1
        count = _daily[key]
    if count > DAILY_READ_CAP:
        raise ToolHandover("daily_cap")


def run_lookup(business, sheet, definition, query, tool_id="sheet_lookup", budget_s=None):
    """Run one generic `sheet_lookup` tool definition against a bound sheet for `business`."""
    started = time.monotonic()
    settings = definition.get("settings") or {}
    limits = definition.get("limits") or {}
    cell_range = str(settings.get("range") or "").strip()
    search_columns = list(settings.get("search_columns") or [])
    answer_columns = list(settings.get("answer_columns") or [])
    max_rows = int(limits.get("max_rows") or MAX_ROWS)
    max_chars = int(limits.get("max_chars") or MAX_CHARS)
    cache_s = int(limits.get("cache_s") if limits.get("cache_s") is not None else CACHE_S)
    try:
        clean_q = validate_query(query)
        if not ownership_check(business, sheet):
            raise ToolHandover("sheet_not_bound")
        key = ("lookup", business, sheet, cell_range, tuple(search_columns), tuple(answer_columns), clean_q.lower())
        cached = _cache.get(key) if cache_s > 0 else None
        if cached and clock() - cached["at"] < cache_s:
            result = cached["result"]
            log.info("sheets_tool tool=%s business=%s status=%s rows=%d cache=hit", tool_id, business, result["status"], len(result["rows"]))
            return result
        _check_daily_cap(business)
        if budget_s is not None and budget_s < MANIFEST["timeout_s"]:
            raise ToolHandover("time")
        values = _fetch_values(sheet, cell_range, budget_s)
        rows, truncated = _shape_generic(values, clean_q, search_columns, answer_columns, max_rows=max_rows, max_chars=max_chars, filler_words=frozenset())
        result = {"status": "ok" if rows else "not_found", "rows": rows, "truncated": truncated, "reason": None}
        if cache_s > 0:
            _cache[key] = {"at": clock(), "result": result}
    except ToolArgError as error:
        result = {"status": "handover", "rows": [], "truncated": False, "reason": "bad_arguments"}
        log.error("sheets_tool tool=%s business=%s bad_arguments=%s", tool_id, business, error)
    except ToolHandover as handover:
        result = {"status": "handover", "rows": [], "truncated": False, "reason": handover.reason}
        log.error("sheets_tool tool=%s business=%s handover=%s", tool_id, business, handover.reason)
    log.info("sheets_tool tool=%s business=%s status=%s rows=%d seconds=%.2f", tool_id, business, result["status"], len(result["rows"]), time.monotonic() - started)
    return result


def read_catalog(business, sheet, cell_range, budget_s=None):
    """Every row of a catalog range (the photos a Drive media tool may send). Only for a sheet the business has bound;
    counted against the daily cap and cached like a lookup. Raises ToolHandover."""
    if not ownership_check(business, sheet):
        raise ToolHandover("sheet_not_bound")
    key = ("catalog", business, sheet, cell_range)
    cached = _cache.get(key)
    if cached and clock() - cached["at"] < CACHE_S:
        return cached["values"]
    _check_daily_cap(business)
    if budget_s is not None and budget_s < MANIFEST["timeout_s"]:
        raise ToolHandover("time")
    values = _fetch_values(sheet, cell_range, budget_s)
    _cache[key] = {"at": clock(), "values": values}
    return values


def read_tabs(sheet):
    """The tab titles of a Google Sheet. Raises ToolHandover on refusal or error."""
    url = TABS_URL.format(sheet=urllib.parse.quote(sheet, safe=""))
    data = _fetch_json(url)
    tabs = []
    for item in data.get("sheets") or []:
        title = ((item.get("properties") or {}).get("title") if isinstance(item, dict) else None)
        if isinstance(title, str) and title.strip():
            tabs.append(title)
    return tabs


def read_headers(sheet, cell_range):
    """Row-1 column headings for a tab or range. Raises ToolHandover when Google refuses or row 1 is empty."""
    target = cell_range if "!" in cell_range else f"{cell_range}!1:1"
    values = _fetch_values(sheet, target)
    if not values or not values[0]:
        raise ToolHandover("sheet_format")
    headers = [str(h).strip() for h in values[0] if str(h).strip()]
    if not headers:
        raise ToolHandover("sheet_format")
    return headers


def run(connection, args, budget_s=None):
    """Answer one schedule question for one business.

    connection: {"business": str, "sheet": str, "range": str}; comes from the business's connection record.
    Returns {"status": "ok"|"not_found"|"handover", "rows": [...], "truncated": bool, "reason": str|None}.
    """
    started = time.monotonic()
    business = connection["business"]
    try:
        clean = validate_args(args)
        if not ownership_check(business, connection["sheet"]):
            # Phase 4: the business has not proved it owns this sheet, so nothing is read, not even from the cache
            raise ToolHandover("sheet_not_bound")
        cell_range = connection["range"]
        key = (business, connection["sheet"], cell_range, clean["course"].lower())
        cached = _cache.get(key)
        if cached and clock() - cached["at"] < CACHE_S:
            result = cached["result"]
            log.info("sheets_tool tool=%s business=%s status=%s rows=%d cache=hit", MANIFEST["id"], business,
                     result["status"], len(result["rows"]))
            return result
        _check_daily_cap(business)
        if budget_s is not None and budget_s < MANIFEST["timeout_s"]:
            raise ToolHandover("time")  # the turn has no time left for even one call to Google
        values = _fetch_values(connection["sheet"], cell_range, budget_s)
        rows, truncated = _shape(values, clean["course"])
        result = {"status": "ok" if rows else "not_found", "rows": rows, "truncated": truncated, "reason": None}
        _cache[key] = {"at": clock(), "result": result}
    except ToolArgError as error:
        result = {"status": "handover", "rows": [], "truncated": False, "reason": "bad_arguments"}
        log.error("sheets_tool tool=%s business=%s bad_arguments=%s", MANIFEST["id"], business, error)
    except ToolHandover as handover:
        result = {"status": "handover", "rows": [], "truncated": False, "reason": handover.reason}
        log.error("sheets_tool tool=%s business=%s handover=%s", MANIFEST["id"], business, handover.reason)
    log.info("sheets_tool tool=%s business=%s status=%s rows=%d seconds=%.2f", MANIFEST["id"], business,
             result["status"], len(result["rows"]), time.monotonic() - started)
    return result


def read_code_cell(sheet):
    """The text of the ownership cell ("" when empty). Raises ToolHandover when Google refuses or cannot answer."""
    values = _fetch_values(sheet, sheet_ownership.CODE_RANGE)
    if not values or not values[0]:
        return ""
    return str(values[0][0])


def reset():
    """Forget the cache, daily counts and table store. Used by tests."""
    global _cap_store
    _cache.clear()
    _daily.clear()
    _cap_store = None
