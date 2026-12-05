"""The class_schedule tool: refused arguments, the sheet's columns only, not-found without guessing, one retry,
handover with a reason, the cache and the daily cap, and no cell contents in the log. Google and the clock are fakes."""
import io
import json
import logging
import os
import sys
import urllib.error

here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda")]
import google_sheets_auth  # noqa: E402
import sheets_tool as tool  # noqa: E402

CONNECTION = {"business": "biz-1", "sheet": "SHEET-ID-TEST", "range": "Schedule!A1:F200"}
SECRET_CELL = "Teacher Ravi Sharma Confidential Note 4411"
HEADER = ["Course", "Day", "Time", "Room", "Teacher", "Fee"]
ROWS = [
    ["Hindi Beginners", "Monday", "10:00", "R1", "Asha", "500"],
    ["Hindi Advanced", "Tuesday", "11:00", "R2", SECRET_CELL, "600"],
    ["Maths - Class 8", "Friday", "17:00", "R3", "Mohan", "700"],
    ["Guitar", "Sunday", "09:00", "R4", "Vikram", "800"],
]


def sheet_answer(rows=ROWS):
    return 200, json.dumps({"values": [HEADER] + rows}).encode("utf-8")


class Recorder:
    """A fake Sheets API. `script` is a list of answers returned in order; the last one repeats."""

    def __init__(self, script=None):
        self.calls = []
        self.script = list(script or [sheet_answer()])

    def __call__(self, url, headers):
        self.calls.append(url)
        answer = self.script.pop(0) if len(self.script) > 1 else self.script[0]
        if isinstance(answer, Exception):
            raise answer
        return answer


def setup(script=None, now=1000.0):
    tool.transport = Recorder(script)
    tool.access_token = lambda: "fake-token-never-logged"
    tool.ownership_check = lambda business, sheet: True  # ownership is tested in test_sheet_ownership.py
    tool.clock = lambda: now
    tool.reset()
    return tool.transport


def capture_logs():
    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    handler.setLevel(logging.DEBUG)
    tool.log.addHandler(handler)
    tool.log.setLevel(logging.DEBUG)
    return buffer, handler


# 1. The model's arguments are checked: unknown fields, wrong types, long or empty text are refused.
def check_arguments():
    assert tool.validate_args({"course": "Hindi"}) == {"course": "Hindi", "date": ""}
    for bad in ({"course": "Hindi", "sheet_id": "other"}, {"course": "Hindi", "range": "A:Z"},
                {"course": ""}, {"course": "x" * 61}, {"course": "Hindi", "date": "d" * 31},
                {"course": 7}, {"course": "Hin\x01di"}, "course=Hindi"):
        try:
            tool.validate_args(bad)
        except tool.ToolArgError:
            continue
        raise AssertionError(f"arguments should be refused: {bad!r}")
    print("  ok  arguments: unknown fields, wrong types, empty, long and control characters are refused")


# 1b. The address is the one Google publishes (Sheets API v4). A wrong version answers HTTP 400, which reads like a
# missing tab, and a fake Google that accepts any address cannot see it.
def check_address():
    recorder = setup()
    tool.read_code_cell("sheet-1")
    assert recorder.calls == ["https://sheets.googleapis.com/v4/spreadsheets/sheet-1/values/%27Studio%20check%27%21A1"
                              "?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE"], recorder.calls
    print("  ok  the read goes to the Sheets API v4 address, with the tab and cell encoded")


# 2. The sheet is named by the connection only; a model field cannot change it.
def check_sheet_from_connection_only():
    recorder = setup()
    result = tool.run(CONNECTION, {"course": "Hindi", "sheet_id": "attacker-sheet"})
    assert result["status"] == "handover" and result["reason"] == "bad_arguments"
    assert recorder.calls == [], "a refused argument must not reach Google"
    print("  ok  the sheet comes from the connection; a model-supplied sheet is refused before any call")


# 3. Only the named columns come back: the fee column and the other cells never reach the model.
def check_columns_and_matching():
    setup()
    result = tool.run(CONNECTION, {"course": "Hindi"})
    assert result["status"] == "ok" and len(result["rows"]) == 2, result
    for row in result["rows"]:
        assert set(row) <= set(tool.MANIFEST["keep"]), row
        assert "Fee" not in row and "fee" not in row
    assert {r["course"] for r in result["rows"]} == {"Hindi Beginners", "Hindi Advanced"}
    matched = tool.run(CONNECTION, {"course": "class 8 maths"})
    assert [r["course"] for r in matched["rows"]] == ["Maths - Class 8"], matched
    print("  ok  only the named columns come back, and every word of the question must match the course")


# 4. A course with no row is "not_found": nothing is guessed.
def check_not_found():
    setup()
    result = tool.run(CONNECTION, {"course": "Pottery"})
    assert result == {"status": "not_found", "rows": [], "truncated": False, "reason": None}, result
    print("  ok  a course with no row is not_found, with no guess")


# 5. Limits: at most 10 rows, and the total text is capped.
def check_limits():
    many = [[f"Hindi level {i}", "Monday", "10:00", "R", "T"] for i in range(15)]
    setup([sheet_answer(many)])
    result = tool.run(CONNECTION, {"course": "Hindi"})
    assert len(result["rows"]) == tool.MAX_ROWS and result["truncated"] is True
    setup([sheet_answer([["Hindi " + "x" * 400, "Monday", "10:00", "R", "T" * 400]] * 6)])
    capped = tool.run(CONNECTION, {"course": "Hindi"})
    total = sum(len(k) + len(v) for r in capped["rows"] for k, v in r.items())
    assert total <= tool.MAX_CHARS and capped["truncated"] is True
    print("  ok  at most 10 rows and 1500 characters; the answer says when it was cut")


# 6. A sheet without a course column is handed over, with the reason, not guessed at.
def check_sheet_format():
    setup([(200, json.dumps({"values": [["Name", "Day"], ["Asha", "Monday"]]}).encode())])
    result = tool.run(CONNECTION, {"course": "Hindi"})
    assert result["status"] == "handover" and result["reason"] == "sheet_format", result
    print("  ok  a sheet with no course column is handed over with the reason sheet_format")


# 7. One retry for a server error; a 403 is never retried and becomes a handover.
def check_retry_and_refusal():
    recorder = setup([(503, b"{}"), sheet_answer()])
    result = tool.run(CONNECTION, {"course": "Hindi"})
    assert result["status"] == "ok" and len(recorder.calls) == 2, "one retry after a 503"
    recorder = setup([(403, b"{}"), sheet_answer()])
    result = tool.run(CONNECTION, {"course": "Hindi"})
    assert result["reason"] == "sheet_not_shared" and len(recorder.calls) == 1, "403 is not retried"
    print("  ok  a 503 is retried once; a 403 is not retried and hands over as sheet_not_shared")


# 8. Repeated network failure hands over after the retry.
def check_network_handover():
    recorder = setup([urllib.error.URLError("down"), urllib.error.URLError("down")])
    result = tool.run(CONNECTION, {"course": "Hindi"})
    assert result["status"] == "handover" and result["reason"] == "network", result
    assert len(recorder.calls) == 2
    print("  ok  two network failures hand over with the reason network")


# 9. Google refusing the token is handed over; the token is not retried as a read.
def check_auth_failure():
    setup()
    tool.access_token = lambda: (_ for _ in ()).throw(
        google_sheets_auth.GoogleAuthError("google_refused", "Google sheet access was refused.", 503))
    result = tool.run(CONNECTION, {"course": "Hindi"})
    assert result["status"] == "handover" and result["reason"] == "google_auth", result
    print("  ok  a refused Google token hands over with the reason google_auth")


# 10. The cache answers repeat questions for 60 seconds, then reads again.
def check_cache():
    recorder = setup(now=1000.0)
    tool.run(CONNECTION, {"course": "Hindi"})
    tool.run(CONNECTION, {"course": "hindi"})
    assert len(recorder.calls) == 1, "same course in another case must come from the cache"
    tool.clock = lambda: 1061.0
    tool.run(CONNECTION, {"course": "Hindi"})
    assert len(recorder.calls) == 2, "after 60 seconds the sheet is read again"
    print("  ok  the cache answers repeat questions for 60 seconds, then reads again")


# 11. The daily cap stops reads for one business, not for others.
def check_daily_cap():
    setup()
    saved = tool.DAILY_READ_CAP
    tool.DAILY_READ_CAP = 2
    try:
        for course in ("Hindi", "Guitar", "Maths"):
            result = tool.run(CONNECTION, {"course": course})
        assert result["reason"] == "daily_cap", result
        other = tool.run(dict(CONNECTION, business="biz-2"), {"course": "Hindi"})
        assert other["status"] == "ok", "another business keeps its own cap"
    finally:
        tool.DAILY_READ_CAP = saved
    print("  ok  the daily cap stops one business's reads and leaves the others working")


# 12. The log holds the status and counts, never a cell, a token or the sheet id's contents.
def check_logs():
    buffer, handler = capture_logs()
    try:
        setup([sheet_answer()])
        tool.run(CONNECTION, {"course": "Hindi"})
        setup([(403, b"{}")])
        tool.run(CONNECTION, {"course": "Hindi"})
    finally:
        tool.log.removeHandler(handler)
    logged = buffer.getvalue()
    assert "status=ok" in logged or "status=200" in logged
    for secret in (SECRET_CELL, "Asha", "fake-token-never-logged", "Ravi"):
        assert secret not in logged, f"cell or token reached the log: {secret[:10]}"
    print("  ok  the log records status and counts only: no cell contents and no token")


if __name__ == "__main__":
    check_arguments()
    check_address()
    check_sheet_from_connection_only()
    check_columns_and_matching()
    check_not_found()
    check_limits()
    check_sheet_format()
    check_retry_and_refusal()
    check_network_handover()
    check_auth_failure()
    check_cache()
    check_daily_cap()
    check_logs()
    tool.transport = None
    tool.access_token = google_sheets_auth.sheets_access_token
    tool.ownership_check = __import__("sheet_ownership").is_bound
    tool.clock = __import__("time").time
    tool.reset()
    print("sheets_tool: all checks passed")
