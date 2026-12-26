"""Phase 5 executor: the class-schedule tool inside the budgeted agent loop (lambda/chatwoot_agent.py). The model, Google and the
sheet's ownership are fakes. Checks: a tool-less agent is unchanged (no extra model call, no step spans); the kill switch in the
live configuration; a schedule answer in Try, with the sheet's rows fenced as data; one tool round per message; a failed read and an
unbound sheet both hand over; too little time means no tool and no model call; the Try route end to end."""
import json
import os
import sys
import time
import urllib.error

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", AI_SECRET_NAME="secret", BUCKET="b")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lambda"))
import chatwoot_agent as ag  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
import google_sheets_auth  # noqa: E402
import sheet_ownership as own  # noqa: E402
import sheets_tool as tool  # noqa: E402

BUSINESS = "tenant-1"
SHEET = "SHEET-EXECUTOR-TEST"
SCHEDULE = {"class_schedule": {"enabled": True, "sheet": SHEET, "range": "Schedule!A1:F200"}}
ROWS = [["Course", "Day", "Time", "Room", "Teacher"], ["Hindi Beginners", "Monday", "10:00", "R1", "Asha"]]
FALLBACK = "Please wait for a person."


class Script:
    """A model that says what the script says, and remembers what it was asked."""

    def __init__(self, *replies):
        self.replies, self.asked = list(replies), []

    def __call__(self, messages, max_tokens):
        self.asked.append(json.loads(json.dumps(messages)))
        reply = self.replies.pop(0) if self.replies else {"final": "script over"}
        return {"text": reply if isinstance(reply, str) else json.dumps(reply), "tokens": 50, "cost_micro": 7}


class Sheets:
    """Google's Sheets answer: the schedule rows, or a network failure."""

    def __init__(self, fail=False):
        self.calls, self.fail = [], fail

    def __call__(self, url, headers):
        self.calls.append(url)
        if self.fail:
            raise urllib.error.URLError("down")
        return 200, json.dumps({"values": ROWS}).encode("utf-8")


def no_books(tenant_id, collections, query):
    return {"hits": [], "missing": [], "tokens": 0, "cost_micro": 0, "confident": False}


def config(tools=None):
    raw = {"collections": ["faq"], "fallback_text": FALLBACK, "mode": "auto", "instructions": "", "language": "en"}
    if tools is not None:
        raw["tools"] = tools
    return rt.clean_config(raw)


def metrics():
    return {"route": "fallback", "confident": False, "hits": 0, "shelves": ["faq"], "tokens": 0, "cost_micro": 0, "retrieval_ms": 0, "llm_ms": 0, "sources": []}


def result(route, reply):
    return {"route": route, "text": reply}


def ask(cfg, model, deadline=None, text="What time is the Hindi class?"):
    """One turn through the agent route. Returns (the result, the metrics)."""
    numbers = metrics()
    out = ag.answer(cfg, text, BUSINESS, numbers, result, no_books, model, deadline=deadline)
    return out, numbers


def fresh_sheets(bound=True, fail=False):
    """Reset the fakes: the sheet is bound to the business (or not), and Google answers with the rows (or fails)."""
    own.store = own.MemoryStore()
    if bound:
        code = own.start(BUSINESS, SHEET)["code"]
        own.confirm(BUSINESS, SHEET, lambda: code)
    sheets = Sheets(fail=fail)
    tool.transport = sheets
    tool.access_token = lambda: "fake-token-never-logged"
    tool.ownership_check = own.is_bound
    tool.reset()
    return sheets


def in_try(seconds=22):
    return time.monotonic() + seconds


# 1. A tool-less agent is unchanged: one model call, no step spans, no schedule fields.
def check_tool_less_unchanged():
    sheets = fresh_sheets()
    model = Script({"final": "We are open."})
    out, numbers = ask(config(), model, deadline=None)
    assert out == {"route": "agent", "text": "We are open."}, out
    assert len(model.asked) == 1 and "class_schedule" not in model.asked[0][0]["content"]
    assert "agent_trace" not in numbers and "schedule" not in numbers and numbers["agent_steps"] == 1
    assert sheets.calls == []
    print("  ok  a tool-less agent is unchanged: one model call, no step spans, no schedule fields")


# 1b. With a live tool attached, a final answer that rests on no book search and no tool result is not sent as it is.
def check_ungrounded_final():
    hit = {"doc": "faq-doc", "title": "Faq", "page": 2, "section": "Courses", "text": "We teach Hindi.", "vector": 0.9}
    found = lambda sure: (lambda *args: {"hits": [hit] if sure else [], "confident": sure, "tokens": 0, "cost_micro": 0, "missing": []})
    for label, replies, sure, calls, route in (("books answer on the one extra turn", ({"final": "Ten courses at Rs 500."}, "We teach Hindi."), True, 2, "agent"),
                                               ("books do not answer", ({"final": "Ten courses at Rs 500."},), False, 1, "fallback"),
                                               ("the extra turn is not sure", ({"final": "Ten courses."}, rt.NOT_SURE), True, 2, "fallback")):
        fresh_sheets()
        model, numbers = Script(*replies), metrics()
        out = ag.answer(config(SCHEDULE), "Which courses?", BUSINESS, numbers, result, found(sure), model, deadline=in_try())
        assert out["route"] == route and len(model.asked) == calls and numbers["checked_books"] is True, (label, out)
        assert "Rs 500" not in out["text"], label
        if calls == 2:
            assert "We teach Hindi." in json.dumps(model.asked[1]), "the passages reach the model"
    print("  ok  with a live tool, an answer from the model's own head is checked against the books once, and falls back when they do not answer")


# 2. The kill switch: switched off in the live configuration, the tool is not offered and cannot be called.
def check_kill_switch():
    sheets = fresh_sheets()
    model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "I cannot check that now."})
    out, numbers = ask(config({"class_schedule": {"enabled": False}}), model, deadline=in_try())
    assert "class_schedule" not in model.asked[0][0]["content"], "a switched-off tool must not be offered"
    assert "no tool called" in model.asked[1][-1]["content"], "the refused call says there is no such tool"
    assert sheets.calls == [] and "schedule" not in numbers
    print("  ok  the kill switch: a switched-off tool is not offered and its call is refused, without a new version")


# 3. A schedule answer in Try: the rows come back as fenced data, the answer uses them, and the steps are spans.
def check_schedule_answer_in_try():
    sheets = fresh_sheets()
    model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "Hindi Beginners is on Monday at 10:00 in room R1."})
    out, numbers = ask(config(SCHEDULE), model, deadline=in_try())
    assert out == {"route": "agent", "text": "Hindi Beginners is on Monday at 10:00 in room R1."}, out
    assert numbers["schedule"] == "ok" and len(sheets.calls) == 1
    assert [step["kind"] for step in numbers["agent_trace"]] == ["model", "tool", "model", "final"], numbers["agent_trace"]
    assert '<tool_result name="class_schedule">' in model.asked[1][-1]["content"] and "Hindi Beginners" in model.asked[1][-1]["content"]
    assert "Hindi Beginners" not in json.dumps(numbers), "the sheet's contents never reach the metrics"
    print("  ok  a schedule answer in Try: the rows are fenced as data, one read, timed steps, no rows in the metrics")


# 4. One tool round per message: after the schedule was read, another tool call is refused.
def check_one_tool_round():
    sheets = fresh_sheets()
    model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"tool": "class_schedule", "args": {"course": "Guitar"}}, {"final": "Monday at 10:00."})
    out, numbers = ask(config(SCHEDULE), model, deadline=in_try())
    assert out["text"] == "Monday at 10:00." and len(sheets.calls) == 1, "a second read in the same message is refused"
    assert [step["kind"] for step in numbers["agent_trace"]] == ["model", "tool", "model", "refused", "model", "final"], numbers["agent_trace"]
    print("  ok  one tool round per message: a second lookup in the same message is refused")


# 5. A failed read hands over: the customer goes to a person, whatever the model wrote.
def check_failed_read_hands_over():
    sheets = fresh_sheets(fail=True)
    model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "It is at 10:00."})
    try:
        ask(config(SCHEDULE), model, deadline=in_try())
    except rt.RuntimeFailure as failure:
        assert failure.reason == "tool_failed", failure.reason
        assert len(sheets.calls) == 2, "one retry for a network error, then the hand-over"
        assert "Hindi" not in json.dumps(failure.metrics), "the failure carries numbers only"
        print("  ok  a failed read hands over (tool_failed) after one retry, whatever the model wrote")
        return
    raise AssertionError("a failed read must hand over")


# 6. An unbound sheet is never read, and hands over.
def check_unbound_sheet_hands_over():
    sheets = fresh_sheets(bound=False)
    model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "It is at 10:00."})
    try:
        ask(config(SCHEDULE), model, deadline=in_try())
    except rt.RuntimeFailure as failure:
        assert failure.reason == "tool_failed" and sheets.calls == [], "an unbound sheet is not read at all"
        print("  ok  an unbound sheet is never read and hands over (tool_failed)")
        return
    raise AssertionError("an unbound sheet must hand over")


# 7. Little time left: the tool is refused (no read), and the model is asked for the final answer.
def check_no_time_no_tool():
    sheets = fresh_sheets()
    model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "Please ask again in a moment."})
    out, numbers = ask(config(SCHEDULE), model, deadline=time.monotonic() + 6)  # more than a model call, less than a tool
    assert out["route"] == "fallback" and sheets.calls == [] and "schedule" not in numbers, "no read, and no book answers: nothing to answer from"
    assert "not enough time left" in model.asked[1][-1]["content"]
    print("  ok  with too little time left the tool is refused and nothing is read")


# 8. No time for a model call at all: the turn stops and the agent's fallback text is the answer.
def check_no_time_for_a_model():
    fresh_sheets()
    model = Script({"final": "never asked"})
    out, numbers = ask(config(SCHEDULE), model, deadline=time.monotonic() + 2)
    assert out == {"route": "fallback", "text": FALLBACK} and model.asked == [], "no model call without time"
    assert numbers["agent_status"] == "budget"
    print("  ok  with no time for a model call the turn stops with the fallback text")


# 9. The Try route end to end: respond() with a dry context (Studio's test chat) reaches the agent with the 22 s budget. `explain` alone (a live answer whose
#    trace wants the passages) is a real answer: the channel's 45 s, and not a dry run.
def check_try_route_end_to_end():
    given = []

    def agent(cfg, text, tenant_id, numbers, res, deadline=None):
        given.append((deadline - time.monotonic(), cfg["_dry"]))
        return ag.answer(cfg, text, tenant_id, numbers, res, no_books, model, deadline=deadline)
    runtime = rt.Runtime(no_books, None, agent, None, None)
    for context, explain, seconds, is_dry in (({"dry": True}, True, 22, True), (None, True, 45, False), ({"dry": False}, True, 45, False), ({}, False, 45, False), ({"dry": True}, False, 22, True)):
        sheets = fresh_sheets()
        model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "Monday at 10:00."})
        reply = rt.respond(config(SCHEDULE), "What time is the Hindi class?", BUSINESS, runtime, context=context, explain=explain)
        assert reply["route"] == "agent" and reply["text"] == "Monday at 10:00." and len(sheets.calls) == 1
        assert seconds - 5 < given[-1][0] <= seconds and given[-1][1] is is_dry, (context, explain, given[-1])
        assert ("explain" in reply["metrics"]) is explain
    print("  ok  the Try route: a dry run gets 22 seconds, a live answer 45 with or without a trace, and only a dry run is dry")


# 10. Settings for the tool are checked: a bad sheet or range is refused when the configuration is saved.
def check_config_validation():
    for bad in ({"class_schedule": {"enabled": True, "sheet": "", "range": "Schedule!A1:F200"}},
                {"class_schedule": {"enabled": True, "sheet": SHEET, "range": "A1:F200"}},
                {"class_schedule": {"enabled": "yes", "sheet": SHEET, "range": "Schedule!A1:F200"}},
                {"class_schedule": {"enabled": True, "sheet": SHEET, "range": "Schedule!A1", "extra": 1}},
                {"email_tool": {"enabled": True}}):
        try:
            config(bad)
        except rt.ConfigError:
            continue
        raise AssertionError(f"the configuration should be refused: {bad}")
    off = config({"class_schedule": {"enabled": False}})
    assert off["tools"] == {"class_schedule": {"enabled": False, "sheet": "", "range": ""}}
    print("  ok  the tool's configuration is checked when saved, and a switched-off tool keeps no sheet")


if __name__ == "__main__":
    check_tool_less_unchanged()
    check_ungrounded_final()
    check_kill_switch()
    check_schedule_answer_in_try()
    check_one_tool_round()
    check_failed_read_hands_over()
    check_unbound_sheet_hands_over()
    check_no_time_no_tool()
    check_no_time_for_a_model()
    check_try_route_end_to_end()
    check_config_validation()
    own.store = own.MemoryStore()
    tool.transport = None
    tool.access_token = google_sheets_auth.sheets_access_token
    tool.ownership_check = own.is_bound
    tool.reset()
    print("chatwoot executor: all checks passed")
