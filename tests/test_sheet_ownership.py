"""Ownership proof (Phase 4): a business binds a sheet only by writing a one-time code into it. The clock, the store,
Google and the sheet are fakes. The schedule tool is run to show that an unbound sheet is never read."""
import io
import json
import logging
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda")]
import sheet_ownership as own  # noqa: E402
import sheets_tool as tool  # noqa: E402

BUSINESS_A = "biz-a"
BUSINESS_B = "biz-b"
SHEET_A = "SHEET-OF-A-TEST"
SHEET_B = "SHEET-OF-B-TEST"
NOW = [1000.0]


def fresh():
    """A new, empty store and a clock the test controls."""
    own.store = own.MemoryStore()
    own.clock = lambda: NOW[0]
    NOW[0] = 1000.0


def cell(code):
    """A reader for the owner's cell that returns what the cell holds."""
    return lambda: code


def expect(kind, action):
    try:
        action()
    except own.OwnershipError as error:
        assert error.kind == kind, f"expected {kind}, got {error.kind}"
        return
    raise AssertionError(f"expected {kind}, but the step succeeded")


# 1. The happy path: the code written into the cell binds the sheet to this business only.
def check_happy_path():
    fresh()
    issued = own.start(BUSINESS_A, SHEET_A)
    assert len(issued["code"]) == own.CODE_LENGTH and issued["cell"] == own.CODE_RANGE
    assert own.confirm(BUSINESS_A, SHEET_A, cell(issued["code"])) == {"status": "bound"}
    assert own.is_bound(BUSINESS_A, SHEET_A) and not own.is_bound(BUSINESS_B, SHEET_A)
    print("  ok  the code in the owner's cell binds the sheet to that business, and to nobody else")


# 2. Business B cannot start on a sheet that business A has bound.
def check_bound_sheet_refused():
    fresh()
    code = own.start(BUSINESS_A, SHEET_A)["code"]
    own.confirm(BUSINESS_A, SHEET_A, cell(code))
    expect("already_bound", lambda: own.start(BUSINESS_B, SHEET_A))
    print("  ok  business B cannot even ask for a code on business A's sheet")


# 3. The race: B asked for a code before A bound the sheet. Whoever binds first keeps it; B's later confirm fails.
def check_race_for_a_sheet():
    fresh()
    code_a = own.start(BUSINESS_A, SHEET_A)["code"]
    code_b = own.start(BUSINESS_B, SHEET_A)["code"]  # allowed: nothing is bound yet
    own.confirm(BUSINESS_A, SHEET_A, cell(code_a))
    expect("already_bound", lambda: own.confirm(BUSINESS_B, SHEET_A, cell(code_b)))
    assert own.is_bound(BUSINESS_A, SHEET_A) and not own.is_bound(BUSINESS_B, SHEET_A)
    print("  ok  when two businesses race for one sheet, the first to bind keeps it")


# 4. A wrong code counts an attempt; after MAX_ATTEMPTS the code is burned.
def check_wrong_code_and_attempts():
    fresh()
    own.start(BUSINESS_A, SHEET_A)
    for _ in range(own.MAX_ATTEMPTS - 1):
        expect("code_mismatch", lambda: own.confirm(BUSINESS_A, SHEET_A, cell("WRONGCODE")))
    expect("too_many_attempts", lambda: own.confirm(BUSINESS_A, SHEET_A, cell("WRONGCODE")))
    expect("no_code", lambda: own.confirm(BUSINESS_A, SHEET_A, cell("WRONGCODE")))
    assert not own.is_bound(BUSINESS_A, SHEET_A)
    print("  ok  a wrong code is refused; after the attempt limit the code is burned")


# 5. An expired code is refused, and cannot be used afterwards.
def check_expired_code():
    fresh()
    code = own.start(BUSINESS_A, SHEET_A)["code"]
    NOW[0] += own.CODE_TTL_S + 1
    expect("expired", lambda: own.confirm(BUSINESS_A, SHEET_A, cell(code)))
    expect("no_code", lambda: own.confirm(BUSINESS_A, SHEET_A, cell(code)))
    assert not own.is_bound(BUSINESS_A, SHEET_A)
    print("  ok  an expired code is refused and cannot be retried")


# 6. A code used once does nothing the second time, and the bound sheet stays bound.
def check_reused_code():
    fresh()
    code = own.start(BUSINESS_A, SHEET_A)["code"]
    own.confirm(BUSINESS_A, SHEET_A, cell(code))
    expect("no_code", lambda: own.confirm(BUSINESS_A, SHEET_A, cell(code)))
    expect("already_yours", lambda: own.start(BUSINESS_A, SHEET_A))
    assert own.is_bound(BUSINESS_A, SHEET_A)
    print("  ok  a used code does nothing again, and the sheet stays bound to its business")


# 7. A code belongs to one business and one sheet: it cannot be used for another.
def check_code_is_bound_to_business_and_sheet():
    fresh()
    code_a = own.start(BUSINESS_A, SHEET_A)["code"]
    code_b = own.start(BUSINESS_B, SHEET_B)["code"]
    expect("code_mismatch", lambda: own.confirm(BUSINESS_B, SHEET_B, cell(code_a)))
    expect("no_code", lambda: own.confirm(BUSINESS_A, SHEET_B, cell(code_a)))
    assert own.confirm(BUSINESS_B, SHEET_B, cell(code_b)) == {"status": "bound"}
    print("  ok  a code works only for its own business and its own sheet")


# 8. Spaces and letter case in the cell do not matter.
def check_cell_is_forgiving():
    fresh()
    code = own.start(BUSINESS_A, SHEET_A)["code"]
    assert own.confirm(BUSINESS_A, SHEET_A, cell("  " + code.lower() + " "))["status"] == "bound"
    print("  ok  the code is matched ignoring spaces and letter case")


# 9. Nothing secret reaches the logs: not the code, not the sheet id.
def check_logs():
    fresh()
    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    handler.setLevel(logging.DEBUG)
    own.log.addHandler(handler)
    own.log.setLevel(logging.DEBUG)
    try:
        code = own.start(BUSINESS_A, SHEET_A)["code"]
        expect("code_mismatch", lambda: own.confirm(BUSINESS_A, SHEET_A, cell("WRONGCODE")))
        own.confirm(BUSINESS_A, SHEET_A, cell(code))
    finally:
        own.log.removeHandler(handler)
    logged = buffer.getvalue()
    assert "status=bound" in logged and "status=code_mismatch" in logged
    for secret in (code, "WRONGCODE", SHEET_A):
        assert secret not in logged, f"a secret reached the log: {secret[:4]}..."
    print("  ok  the log holds the steps and the business only: no code, no sheet id")


# 10. The owner's cell is read through the same Google path as the schedule, and an empty cell is "".
def check_read_code_cell():
    cells = {"answer": {"values": [["ABCD2345"]]}}
    calls = []

    def transport(url, headers):
        calls.append(url)
        body = cells["answer"]
        return 200, json.dumps(body).encode("utf-8")

    tool.transport = transport
    tool.access_token = lambda: "fake-token-never-logged"
    tool.reset()
    assert tool.read_code_cell(SHEET_A) == "ABCD2345"
    assert "Studio%20check" in calls[0], "the owner's cell is the 'Studio check' tab"
    cells["answer"] = {"range": "'Studio check'!A1"}  # Google omits "values" for an empty cell
    assert tool.read_code_cell(SHEET_A) == ""
    print("  ok  the owner's cell is read from the 'Studio check' tab; an empty cell reads as nothing")


# 11. The schedule tool never reads a sheet the business has not proved it owns.
def check_schedule_refuses_unbound_sheet():
    fresh()
    calls = []

    def transport(url, headers):
        calls.append(url)
        return 200, json.dumps({"values": [["Course", "Day"], ["Hindi", "Monday"]]}).encode("utf-8")

    connection = {"business": BUSINESS_A, "sheet": SHEET_A, "range": "Schedule!A1:F200"}
    tool.transport = transport
    tool.access_token = lambda: "fake-token-never-logged"
    tool.ownership_check = own.is_bound
    tool.reset()
    refused = tool.run(connection, {"course": "Hindi"})
    assert refused == {"status": "handover", "rows": [], "truncated": False, "reason": "sheet_not_bound"}, refused
    assert calls == [], "an unbound sheet must not be read, not even once"
    code = own.start(BUSINESS_A, SHEET_A)["code"]
    own.confirm(BUSINESS_A, SHEET_A, cell(code))
    assert tool.run(connection, {"course": "Hindi"})["status"] == "ok" and len(calls) == 1
    print("  ok  the schedule tool reads a sheet only after the business has bound it")


if __name__ == "__main__":
    check_happy_path()
    check_bound_sheet_refused()
    check_race_for_a_sheet()
    check_wrong_code_and_attempts()
    check_expired_code()
    check_reused_code()
    check_code_is_bound_to_business_and_sheet()
    check_cell_is_forgiving()
    check_logs()
    check_read_code_cell()
    check_schedule_refuses_unbound_sheet()
    own.store = own.MemoryStore()
    own.clock = __import__("time").time
    tool.transport = None
    tool.access_token = __import__("google_sheets_auth").sheets_access_token
    tool.ownership_check = own.is_bound
    tool.reset()
    print("sheet_ownership: all checks passed")
