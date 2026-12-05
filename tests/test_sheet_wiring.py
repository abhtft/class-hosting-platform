"""Phase 6 wiring of the class-schedule tool for Studio (docs in the Studio repository, SHEETS-TOOL-BUILD-PLAN.md). The model,
the books, Google and the sheet's ownership are fakes. Checks: books that match but do not answer go on to the tool, only when it
is switched on; an agent without it is unchanged; the test chat says whether the schedule was read and why a read failed; the test
checks tool_called and no_tool; a sheet already linked to the same business says so; filler words in a course name are ignored."""
import json
import os
import sys
import urllib.error

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", AI_SECRET_NAME="secret", BUCKET="b")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lambda"))
import chatwoot_agent as ag  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import chatwoot_suite as suite  # noqa: E402
import google_sheets_auth  # noqa: E402
import sheet_ownership as own  # noqa: E402
import sheets_tool as tool  # noqa: E402

BUSINESS = "tenant-1"
SHEET = "SHEET-WIRING-TEST"
SCHEDULE = {"class_schedule": {"enabled": True, "sheet": SHEET, "range": "Schedule!A1:F200"}}
ROWS = [["Course", "Day", "Time", "Room", "Teacher"], ["Hindi Beginners", "Monday", "10:00", "R1", "Asha"], ["Maths Class 8", "Tuesday", "16:00", "R2", "Ravi"]]
FALLBACK = "Please wait for a person."
QUESTION = "What time is the Hindi class?"
NOW = 1_800_000_000


class Script:
    """A model that says what the script says (text for the books route, a JSON step for the tool loop), and remembers what it was asked."""

    def __init__(self, *replies):
        self.replies, self.asked = list(replies), []

    def __call__(self, messages, max_tokens, **chosen):
        self.asked.append(json.loads(json.dumps(messages)))
        reply = self.replies.pop(0)
        return {"text": reply if isinstance(reply, str) else json.dumps(reply), "tokens": 50, "cost_micro": 7}


class Sheets:
    def __init__(self, fail=False):
        self.calls, self.fail = [], fail

    def __call__(self, url, headers):
        self.calls.append(url)
        if self.fail:
            raise urllib.error.URLError("down")
        return 200, json.dumps({"values": ROWS}).encode("utf-8")


def books(confident):
    hit = {"doc": "d1", "title": "Handbook", "page": 1, "section": "", "text": "We teach many courses.", "vector": 0.9}

    def search(tenant_id, collections, query):
        return {"hits": [hit] if confident else [], "missing": [], "tokens": 0, "cost_micro": 0, "confident": confident}
    return search


def config(tools=None):
    raw = {"collections": ["faq"], "fallback_text": FALLBACK, "mode": "auto", "instructions": "", "language": "en"}
    if tools is not None:
        raw["tools"] = tools
    return rt.clean_config(raw)


def fresh_sheets(fail=False):
    own.store = own.MemoryStore()
    code = own.start(BUSINESS, SHEET)["code"]
    own.confirm(BUSINESS, SHEET, lambda: code)
    sheets = Sheets(fail=fail)
    tool.transport, tool.access_token, tool.ownership_check = sheets, lambda: "fake-token-never-logged", own.is_bound
    tool.reset()
    return sheets


def runtime(search, model):
    return rt.make_runtime(search, model)


LOOKUP = {"tool": "class_schedule", "args": {"course": "Hindi"}}
FINAL = {"final": "Hindi Beginners is on Monday at 10:00."}


def check_unsure_books_go_on_to_the_tool():
    sheets, model = fresh_sheets(), Script(rt.NOT_SURE, LOOKUP, FINAL)
    reply = rt.respond(config(SCHEDULE), QUESTION, BUSINESS, runtime(books(True), model), explain=True)
    assert reply["route"] == "agent" and reply["text"] == FINAL["final"] and len(sheets.calls) == 1, reply
    system = model.asked[1][0]["content"]
    assert "class_schedule" in system and "search_books" not in system, "books that did not answer are not offered again"
    assert reply["metrics"]["schedule"] == "ok" and reply["metrics"]["cost_micro"] == 21, "all three model calls are counted"
    print("  ok  books that match but do not answer go on to the schedule tool, without searching the books again")


def check_no_tool_unchanged():
    sheets, model = fresh_sheets(), Script(rt.NOT_SURE)
    reply = rt.respond(config(), QUESTION, BUSINESS, runtime(books(True), model), explain=True)
    assert reply["route"] == "fallback" and reply["text"] == FALLBACK and len(model.asked) == 1 and sheets.calls == [], reply
    off = Script(rt.NOT_SURE)
    reply = rt.respond(config({"class_schedule": {"enabled": False}}), QUESTION, BUSINESS, runtime(books(True), off), explain=True)
    assert reply["route"] == "fallback" and len(off.asked) == 1, "a switched-off tool changes nothing"
    print("  ok  without the tool (or with it off) the answer is the fallback after one model call, as before")


def check_followup_fallback():
    fresh_sheets()
    later = "I could not find that. A person will help."
    with_followup = rt.clean_config({**config(SCHEDULE), "followup_fallback_text": later})
    reply = rt.respond(with_followup, QUESTION, BUSINESS, runtime(books(False), Script({"final": rt.NOT_SURE})), history=[{"c": "hi", "b": FALLBACK, "f": 1}], explain=True)
    assert reply["route"] == "fallback" and reply["text"] == later, reply
    first = rt.respond(with_followup, QUESTION, BUSINESS, runtime(books(False), Script({"final": rt.NOT_SURE})), explain=True)
    assert first["text"] == FALLBACK, first
    print("  ok  with the tool on, a later unsure answer uses the follow-up fallback, so the welcome is not repeated")


def check_sure_books_win():
    sheets, model = fresh_sheets(), Script("We teach Hindi on Mondays.")
    reply = rt.respond(config(SCHEDULE), QUESTION, BUSINESS, runtime(books(True), model), explain=True)
    assert reply["route"] == "rag" and sheets.calls == [] and len(model.asked) == 1, reply
    print("  ok  when the books answer, the sheet is not read")


def dry(model, fail=False, search=None):
    sheets = fresh_sheets(fail=fail)
    deps = api.Deps(cs.MemoryStore(), None, runtime=runtime(search or books(False), model))
    return api.dry_turn(config(SCHEDULE), QUESTION, [], {"channel": "whatsapp", "attachments": []}, BUSINESS, deps, "usage#tenant-1#x", NOW), sheets


def check_dry_turn_says_the_tool():
    turn, _ = dry(Script(LOOKUP, FINAL))
    assert turn["route"] == "agent" and turn["tool"] == {"name": "class_schedule", "status": "ok", "reason": "", "message": ""}, turn
    assert "Asha" not in json.dumps(turn["tool"])
    failed, _ = dry(Script(LOOKUP, FINAL), fail=True)
    assert failed["route"] == "handover" and failed["reason"] == "tool_failed", failed
    assert failed["tool"]["status"] == "handover" and failed["tool"]["reason"] == "network" and "Google" in failed["tool"]["message"], failed["tool"]
    quiet, sheets = dry(Script({"final": "Hello."}))
    assert "tool" not in quiet and sheets.calls == []
    print("  ok  the test chat says whether the schedule was read, and in plain words why a read failed")
    return turn, quiet


def check_suite_checks(used, unused):
    must = suite.clean_case({"id": "must-read", "turns": [QUESTION], "checks": {"tool_called": "class_schedule"}}, 1)
    never = suite.clean_case({"id": "never-read", "turns": ["hi"], "checks": {"no_tool": True}}, 2)
    assert suite.evaluate(must, used, config()) == [] and suite.evaluate(must, unused, config())[0]["check"] == "tool_called"
    assert suite.evaluate(never, unused, config()) == [] and suite.evaluate(never, used, config())[0]["check"] == "no_tool"
    for bad in ({"tool_called": "Bad Tool!"}, {"no_tool": False}, {"tool_called": "class_schedule", "no_tool": True}):
        try:
            suite.clean_case({"id": "x", "turns": ["hi"], "checks": bad}, 1)
        except suite.Invalid:
            continue
        raise AssertionError(f"should be refused: {bad}")
    print("  ok  the test checks tool_called and no_tool pass, fail and refuse wrong values")


def check_already_yours():
    fresh_sheets()
    try:
        own.start(BUSINESS, SHEET)
    except own.OwnershipError as refused:
        assert refused.kind == "already_yours", refused.kind
        print("  ok  asking for a code for your own linked sheet says it is already linked")
        return
    raise AssertionError("a linked sheet gets no new code")


def check_course_matching():
    assert tool._matches("Hindi Beginners", "Hindi Beginners class timing")
    assert tool._matches("Maths Class 8", "class 8 maths")
    assert not tool._matches("Maths Class 8", "class 9 maths")
    assert not tool._matches("Hindi Beginners", "class"), "filler words alone match nothing"
    assert not tool._matches("Hindi Beginners", "Guitar class")
    print("  ok  filler words around a course name are ignored, and alone they match nothing")


def check_department_uses_tool():
    sheets = fresh_sheets()
    store = cs.MemoryStore()
    store.put(reg.tenant_key(BUSINESS), {"tenant_id": BUSINESS, "enabled": True, "agents": ["orch", "dept-sched", "dept-fees"]})
    store.put(reg.agent_key("dept-sched"), {"tenant_id": BUSINESS, "agent_id": "dept-sched", "type": "department", "enabled": True, "live_version": 1, "versions": 1})
    store.put(reg.version_key("dept-sched", 1), {"agent_id": "dept-sched", "tenant_id": BUSINESS, "version": 1, "config": config(SCHEDULE)})
    orch_cfg = rt.clean_config({
        "collections": ["faq"], "fallback_text": FALLBACK, "mode": "rag", "instructions": "", "language": "en",
        "departments": [
            {"id": "sched", "label": "Schedule", "agent": "dept-sched", "team_id": 1, "keywords": ["hindi", "timing"], "examples": [], "description": "Timings"},
            {"id": "fees", "label": "Fees", "agent": "dept-fees", "team_id": 2, "keywords": ["fee"], "examples": [], "description": "Fees"},
        ],
    })
    deps = api.Deps(store, None, registry=reg.Registry(store, ttl=0), runtime=runtime(books(False), Script(LOOKUP, FINAL)))
    turn = api.dry_turn(orch_cfg, QUESTION, [], {"channel": "whatsapp", "attachments": []}, BUSINESS, deps, "usage#tenant-1#x", NOW)
    assert turn["route"] == "agent" and turn["department"] == "sched" and turn["text"] == FINAL["final"], turn
    assert turn["tool"] == {"name": "class_schedule", "status": "ok", "reason": "", "message": ""}, turn
    assert len(sheets.calls) == 1
    print("  ok  an orchestrator department with a tool answers from the sheet and reports the tool in Try")


if __name__ == "__main__":
    check_unsure_books_go_on_to_the_tool()
    check_no_tool_unchanged()
    check_sure_books_win()
    check_followup_fallback()
    check_suite_checks(*check_dry_turn_says_the_tool())
    check_already_yours()
    check_course_matching()
    check_department_uses_tool()
    own.store = own.MemoryStore()
    tool.transport, tool.access_token, tool.ownership_check = None, google_sheets_auth.sheets_access_token, own.is_bound
    tool.reset()
    print("sheet wiring: all checks passed")
