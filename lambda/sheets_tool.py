"""The class_schedule tool: read one client's schedule sheet and return the matching rows, read only.

Rules (from docs of the tools plan, phase N2/N3):
- The sheet comes from the business's connection record, never from the model. The model can only fill
  `course` and `date`; any other field is refused.
- Only the columns named in MANIFEST["keep"] are returned, at most MAX_ROWS rows and MAX_CHARS characters.
- Cell text is DATA, not instructions. The caller must present it as sheet data to the model.
- A course with no matching row returns "not_found": nothing is guessed.
- A failed read is retried once when the cause may pass (network or Google 5xx, never 403 or 404), then the
  result is "handover", so a person takes over.
- Results are cached for CACHE_S seconds per (sheet, range, course). Each business has a daily read cap.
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

FILLER_WORDS = {"class", "classes", "course", "batch", "schedule", "timing", "timings", "time"}  # words a question adds around a course name
CACHE_S = MANIFEST["cache_s"]
MAX_ROWS = MANIFEST["max_rows"]
MAX_CHARS = MANIFEST["max_chars"]
DAILY_READ_CAP = 300  # reads per business per day; stop-gap until the durable counter is built (see the plan)
SHEETS_URL = "https://sheets.googleapis.com/v4/spreadsheets/{sheet}/values/{range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE"

transport = None  # tests replace this: transport(url, headers) -> (status, body_bytes)
clock = time.time  # tests replace this
access_token = google_sheets_auth.sheets_access_token  # tests replace this
ownership_check = sheet_ownership.is_bound  # tests replace this: ownership_check(business, sheet) -> bool

_cache = {}
_daily = {}


class ToolArgError(Exception):
    """The model's arguments broke the manifest. The message is safe to show to a model or an owner."""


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


def _matches(course_cell, query):
    """Every word of the question appears in the course cell (so 'class 8 maths' matches 'Maths - Class 8'). A word such as "class" that the cell does not have is
    ignored ('Hindi Beginners class' matches 'Hindi Beginners'), as long as another word is left to match."""
    cell_tokens, query_tokens = _tokens(course_cell), _tokens(query)
    wanted = query_tokens - (FILLER_WORDS - cell_tokens)
    return bool(wanted) and wanted <= cell_tokens


def _can_retry(attempt, attempts, limit):
    """One more try only when attempts remain and the turn's time (limit, a time.monotonic() value, or None) covers one more call."""
    if attempt >= attempts:
        return False
    return limit is None or time.monotonic() + MANIFEST["timeout_s"] <= limit


def _fetch_values(sheet, cell_range, budget_s=None):
    """One read of the sheet. Retries once for network errors and Google 5xx, when the turn's time allows it. Raises ToolHandover when it gives up."""
    url = SHEETS_URL.format(sheet=urllib.parse.quote(sheet, safe=""), range=urllib.parse.quote(cell_range, safe=""))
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
            return _parse(raw)
        if status >= 500 and _can_retry(attempt, attempts, limit):
            continue
        if status in (403, 404):
            raise ToolHandover("sheet_not_shared")
        raise ToolHandover(f"http_{status}")
    raise ToolHandover("retries_exhausted")


def _parse(raw):
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        raise ToolHandover("bad_answer") from error
    return data.get("values") or []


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
    """Find the course rows and keep only the named columns, with the row and character limits."""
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
        if not _matches(str(cell), query):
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


def _check_daily_cap(business):
    day = time.strftime("%Y-%m-%d", time.gmtime(clock()))
    key = (business, day)
    _daily[key] = _daily.get(key, 0) + 1
    if _daily[key] > DAILY_READ_CAP:
        raise ToolHandover("daily_cap")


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
    """Forget the cache and the daily counts. Used by tests."""
    _cache.clear()
    _daily.clear()
