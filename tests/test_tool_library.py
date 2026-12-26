"""Tool library end to end (docs/TOOL-LIBRARY-PLAN.md, phases T1 and T3). Google, the model and the clock are fakes.

Checks:
- Connections (paste link -> code -> confirm -> tabs -> headers), reusing an already-bound sheet.
- Two agents (`mdsclasses` and `library`) share one tool (`fee_list` alongside `class_schedule`), both follow its live revision.
- Broken revision cannot go live (`test_required`); rollback to an earlier live revision works.
- Pause stops all agents using the tool at once; unpause restores them; live tools cannot be deleted (`in_use`).
- Cross-business isolation: business B cannot see, revise, attach or call business A's tool or connection.
- Agent without tools makes ZERO reads of `tool#*` or `toolconn#*` and unchanged model calls; old `tools.class_schedule` versions still work.
- Durable daily cap in `ChatwootTable` (`toolcap#...`) survives container restarts (`sheets_tool.reset()`).
- T3: test suites accept any valid tool id (`fee_list`), `suite_run` and `suitestate` record `tool_revisions`, and traces include `revision`.
"""
import json
import logging
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", AI_SECRET_NAME="secret", BUCKET="b",
                  GOOGLE_SA_EMAIL="fake-reader@fake-project")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lambda"))
import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_runtime as rt  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import chatwoot_suite as suite  # noqa: E402
import chatwoot_trace  # noqa: E402
import google_sheets_auth  # noqa: E402
import sheet_ownership as own  # noqa: E402
import sheets_tool as tool  # noqa: E402
import tool_library as lib  # noqa: E402

NOW = 1_800_000_000
SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-lib"
LINK = f"https://docs.google.com/spreadsheets/d/{SHEET}/edit#gid=0"
TABS = ["Studio check", "Schedule", "Fees"]
SCHED_ROWS = [["Course", "Day", "Time", "Room", "Teacher"], ["Hindi Beginners", "Monday", "10:00", "R1", "Asha"]]
FEE_ROWS = [["Course", "Monthly fee", "Admission fee", "Internal note"], ["Hindi Beginners", "1500", "500", "SECRET_MARGIN_42"], ["Maths Class 8", "2000", "500", "SECRET_NOTE"]]
LOGS = []


class Collect(logging.Handler):
    def emit(self, record):
        LOGS.append(record.getMessage())


for name in ("sheet_actions", "sheet_ownership", "sheets_tool"):
    logging.getLogger(name).addHandler(Collect())
    logging.getLogger(name).setLevel(logging.INFO)
admin.log = lambda what, **details: LOGS.append(json.dumps({what: details}))
api.log = lambda what, **details: LOGS.append(json.dumps({what: details}))


class CountingStore(cs.MemoryStore):
    def __init__(self):
        super().__init__()
        self.gets = []

    def get(self, key):
        self.gets.append(key)
        return super().get(key)


class Google:
    def __init__(self):
        self.cell = ""
        self.calls = []
        self.tabs = list(TABS)
        self.fees_headers = list(FEE_ROWS[0])

    def __call__(self, url, headers):
        self.calls.append(url)
        if "fields=sheets.properties.title" in url:
            return 200, json.dumps({"sheets": [{"properties": {"title": t}} for t in self.tabs]}).encode("utf-8")
        if "Studio%20check" in url:
            values = [[self.cell]] if self.cell else []
            return 200, json.dumps({"values": values}).encode("utf-8")
        if "Fees" in url:
            rows = [self.fees_headers] + FEE_ROWS[1:]
            return 200, json.dumps({"values": rows}).encode("utf-8")
        return 200, json.dumps({"values": SCHED_ROWS}).encode("utf-8")


class Script:
    def __init__(self, *replies):
        self.replies, self.asked = list(replies), []

    def __call__(self, messages, max_tokens, **chosen):
        self.asked.append(json.loads(json.dumps(messages)))
        reply = self.replies.pop(0) if self.replies else {"final": "script over"}
        return {"text": reply if isinstance(reply, str) else json.dumps(reply), "tokens": 40, "cost_micro": 5}


def no_books(tenant_id, collections, query):
    return {"hits": [], "missing": [], "tokens": 0, "cost_micro": 0, "confident": False}


def make_tenant(table, tenant_id, agents):
    key, key_hash = reg.new_service_key(tenant_id)
    table.claim(reg.tenant_key(tenant_id), {"tenant_id": tenant_id, "name": tenant_id, "key_hash": key_hash, "enabled": True, "agents": list(agents), "rev": 1, "created_at": NOW})
    for a in agents:
        table.claim(reg.agent_key(a), {"tenant_id": tenant_id, "agent_id": a, "enabled": True, "live_version": 0, "versions": 0, "rev": 1, "created_at": NOW, "updated_at": NOW})
    return key


class World:
    def __init__(self):
        self.table = CountingStore()
        self.keys = {"acme": make_tenant(self.table, "acme", ["mdsclasses", "library", "frontdesk", "legacy"]), "rival": make_tenant(self.table, "rival", ["other"])}
        self.google = Google()
        tool.transport = self.google
        tool.access_token = lambda: "fake-token-never-logged"
        tool.ownership_check = own.is_bound
        tool.clock = lambda: NOW
        tool.reset()
        own.store = own.MemoryStore()

    def worker(self, payload):
        deps = api.Deps(self.table, None, registry=reg.Registry(self.table, ttl=0), runtime=rt.make_runtime(no_books, Script({"final": "x"})))
        return api.worker(json.loads(json.dumps(payload)), None, now=NOW, deps=deps)

    def call(self, method, path, body=None, who="acme"):
        event = {"headers": {"authorization": f"Bearer {self.keys[who]}"}, "requestContext": {"http": {"method": method}},
                 "rawPath": path, "body": json.dumps(body) if body is not None else ""}
        out = admin.handler(event, now=NOW, store=self.table, invoke=self.worker, trace_store=False)
        return out["statusCode"], json.loads(out["body"])


def base_config(**extra):
    return {"collections": ["faq"], "fallback_text": "Please wait for a person.", "mode": "auto", "instructions": "", "language": "en", **extra}


def fee_def(conn="main_sheet", answer_cols=None, range_str="Fees!A1:D200", when="The customer asks for course fees or monthly charges."):
    return {
        "title": "Fee list",
        "type": "sheet_lookup",
        "connection": conn,
        "when_to_use": when,
        "settings": {"range": range_str, "search_columns": ["Course"], "answer_columns": answer_cols or ["Course", "Monthly fee"]},
        "limits": {"max_rows": 10, "cache_s": 60},
        "on_error": "handover",
    }


def setup_library():
    w = World()
    st, res = w.call("POST", "/admin/connections", {"id": "main_sheet", "title": "Main sheet", "type": "google_sheet", "sheet": LINK})
    assert st == 201 and res["connection"]["status"] == "pending", (st, res)
    st, code_res = w.call("POST", "/admin/connections/main_sheet/code", {})
    assert st == 200 and len(code_res["code"]) == own.CODE_LENGTH, (st, code_res)
    # Tabs refused before confirm
    st, bad_tabs = w.call("POST", "/admin/connections/main_sheet/tabs", {})
    assert st == 409 and bad_tabs["error"] == "sheet_not_bound", (st, bad_tabs)
    w.google.cell = code_res["code"]
    st, conf = w.call("POST", "/admin/connections/main_sheet/confirm", {})
    assert st == 200 and conf["connection"]["status"] == "bound", (st, conf)
    st, tabs = w.call("POST", "/admin/connections/main_sheet/tabs", {})
    assert st == 200 and tabs["tabs"] == TABS, (st, tabs)
    st, hdrs = w.call("POST", "/admin/connections/main_sheet/headers", {"range": "Fees"})
    assert st == 200 and hdrs["headers"] == FEE_ROWS[0], (st, hdrs)
    st, made = w.call("POST", "/admin/tools", {"id": "fee_list", **fee_def()})
    assert st == 201 and made["tool"]["live_revision"] == 0, (st, made)
    # Cannot make live before testing revision 1
    st, blocked = w.call("POST", "/admin/tools/fee_list/live", {"revision": 1})
    assert st == 409 and blocked["error"] == "test_required", (st, blocked)
    st, tested = w.call("POST", "/admin/tools/fee_list/test", {"revision": 1, "query": "Hindi"})
    assert st == 200 and tested["status"] == "ok" and tested["tested_ok"] is True, (st, tested)
    assert "SECRET_MARGIN_42" not in json.dumps(tested), "unticked column must never appear"
    st, live = w.call("POST", "/admin/tools/fee_list/live", {"revision": 1})
    assert st == 200 and live["tool"]["live_revision"] == 1, (st, live)
    return w


# 1. Two agents attach one shared tool and both answer from it; unticked columns never reach model.
def check_two_agents_share_tool():
    w = setup_library()
    for agent in ("mdsclasses", "library"):
        st, _ = w.call("PUT", f"/admin/agents/{agent}/versions/1", {"config": base_config(tool_refs=["fee_list"])})
        assert st == 201
        st, _ = w.call("POST", f"/admin/agents/{agent}/live", {"version": 1})
        assert st == 200
    st, got = w.call("GET", "/admin/tools/fee_list")
    assert st == 200 and got["tool"]["used_by_count"] == 2, got
    assert {u["agent"] for u in got["tool"]["used_by"]["live"]} == {"mdsclasses", "library"}

    for agent in ("mdsclasses", "library"):
        model = Script({"tool": "fee_list", "args": {"query": "Hindi"}}, {"final": "Hindi Beginners costs Rs 1500 per month."})
        deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(no_books, model))
        cfg = rt.clean_config(base_config(tool_refs=["fee_list"]))
        turn = api.dry_turn(cfg, "Hindi fees?", [], {"channel": "whatsapp", "attachments": []}, "acme", deps, "usage#acme#x", NOW)
        assert turn["route"] == "agent" and turn["tool"] == {"name": "fee_list", "revision": 1, "status": "ok", "reason": "", "message": ""}, turn
        assert "SECRET_MARGIN_42" not in json.dumps(model.asked)
    print("  ok  two agents share one library tool (fee_list), both answer and unticked columns stay hidden")
    return w


# 2. Broken new revision is stopped by its test lookup; valid revision updates both agents; rollback works.
def check_revisions_and_rollback():
    w = check_two_agents_share_tool()
    st, r2 = w.call("POST", "/admin/tools/fee_list/revisions", fee_def(answer_cols=["Course", "Nonexistent column"]))
    assert st == 201 and r2["revision"]["revision"] == 2
    st, bad_test = w.call("POST", "/admin/tools/fee_list/test", {"revision": 2, "query": "Hindi"})
    assert st == 200 and bad_test["status"] == "handover" and bad_test["tested_ok"] is False, bad_test
    st, refused = w.call("POST", "/admin/tools/fee_list/live", {"revision": 2})
    assert st == 409 and refused["error"] == "test_required", (st, refused)

    # Revision 3 adds Admission fee, passes test, goes live -> both agents pick up revision 3
    st, r3 = w.call("POST", "/admin/tools/fee_list/revisions", fee_def(answer_cols=["Course", "Monthly fee", "Admission fee"]))
    assert st == 201 and r3["revision"]["revision"] == 3
    st, good_test = w.call("POST", "/admin/tools/fee_list/test", {"revision": 3, "query": "Maths"})
    assert st == 200 and good_test["status"] == "ok" and good_test["tested_ok"] is True
    st, live3 = w.call("POST", "/admin/tools/fee_list/live", {"revision": 3})
    assert st == 200 and live3["tool"]["live_revision"] == 3

    model = Script({"tool": "fee_list", "args": {"query": "Maths"}}, {"final": "Monthly 2000, admission 500."})
    deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(no_books, model))
    turn = api.dry_turn(rt.clean_config(base_config(tool_refs=["fee_list"])), "Maths fee?", [], {"channel": "whatsapp", "attachments": []}, "acme", deps, "usage#acme#x", NOW)
    assert turn["tool"]["revision"] == 3 and "Admission fee" in json.dumps(model.asked), turn

    # Rollback to revision 1 (was_live=True) succeeds without re-test
    st, back = w.call("POST", "/admin/tools/fee_list/live", {"revision": 1})
    assert st == 200 and back["tool"]["live_revision"] == 1
    print("  ok  broken revision is blocked from going live; valid revision reaches all agents; rollback works")
    return w


# 3. Pause stops both agents immediately; live tools cannot be deleted.
def check_pause_and_delete_guard():
    w = check_revisions_and_rollback()
    st, paused = w.call("POST", "/admin/tools/fee_list/pause", {"paused": True})
    assert st == 200 and paused["tool"]["paused"] is True
    for _ in ("mdsclasses", "library"):
        model = Script({"tool": "fee_list", "args": {"query": "Hindi"}}, {"final": "The books do not say."})
        deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(no_books, model))
        before = len(w.google.calls)
        turn = api.dry_turn(rt.clean_config(base_config(tool_refs=["fee_list"])), "Hindi fee?", [], {"channel": "whatsapp", "attachments": []}, "acme", deps, "usage#acme#x", NOW)
        assert turn["route"] == "fallback" and len(w.google.calls) == before
        assert "fee_list" not in model.asked[0][0]["content"] and "no tool called" in model.asked[1][-1]["content"]
    # Delete refused while live agent uses it
    st, in_use = w.call("DELETE", "/admin/tools/fee_list")
    assert st == 409 and in_use["error"] == "in_use", (st, in_use)
    # Unpause restores
    st, unpaused = w.call("POST", "/admin/tools/fee_list/pause", {"paused": False})
    assert st == 200 and unpaused["tool"]["paused"] is False
    print("  ok  pause stops every attached agent immediately; live tools cannot be deleted")
    return w


# 4. Cross-business isolation: business B cannot use or read business A's tool or connection.
def check_cross_business_isolation():
    w = check_pause_and_delete_guard()
    for method, path, body in (
        ("GET", "/admin/tools/fee_list", None),
        ("POST", "/admin/tools/fee_list/pause", {"paused": True}),
        ("POST", "/admin/tools/fee_list/revisions", fee_def()),
        ("POST", "/admin/connections/main_sheet/tabs", {}),
    ):
        st, _ = w.call(method, path, body, who="rival")
        assert st == 404, (method, path, st)
    st, bad_pub = w.call("PUT", "/admin/agents/other/versions/1", {"config": base_config(tool_refs=["fee_list"])}, who="rival")
    assert st == 400 and bad_pub["error"] == "unknown_tool", (st, bad_pub)
    # Rival trying to create a tool pointing at acme's connection is refused
    st, bad_conn = w.call("POST", "/admin/tools", {"id": "rival_fee", **fee_def(conn="main_sheet")}, who="rival")
    assert st == 400 and bad_conn["error"] == "unknown_connection", (st, bad_conn)
    print("  ok  business B cannot view, revise, attach or call business A's tool or connection")
    return w


# 5. Tool-less agent makes zero tool reads; legacy tools.class_schedule still works.
def check_tool_less_and_legacy():
    w = check_cross_business_isolation()
    w.table.gets.clear()
    model = Script({"final": "Welcome to front desk."})
    deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(no_books, model))
    turn = api.dry_turn(rt.clean_config(base_config()), "Hi", [], {"channel": "whatsapp", "attachments": []}, "acme", deps, "usage#acme#x", NOW)
    assert turn["route"] == "agent" and len(model.asked) == 1
    assert not any(k.startswith("tool") for k in w.table.gets), f"unexpected tool reads: {w.table.gets}"

    # Legacy tools.class_schedule version still works
    legacy_cfg = rt.clean_config(base_config(tools={"class_schedule": {"enabled": True, "sheet": SHEET, "range": "Schedule!A1:F200"}}))
    m2 = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "Monday at 10:00."})
    d2 = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(no_books, m2))
    t2 = api.dry_turn(legacy_cfg, "Hindi timing?", [], {"channel": "whatsapp", "attachments": []}, "acme", d2, "usage#acme#x", NOW)
    assert t2["route"] == "agent" and t2["tool"]["name"] == "class_schedule" and t2["tool"]["status"] == "ok", t2
    print("  ok  tool-less agent makes zero tool reads; legacy tools.class_schedule still works")
    return w


# 6. Durable daily cap in ChatwootTable survives sheets_tool.reset().
def check_durable_daily_cap():
    w = check_tool_less_and_legacy()
    tool.use_table(w.table)
    day = "2027-01-16"  # NOW = 1_800_000_000 -> 2027-01-15; verify dynamic day key works across reset
    import time as _t
    day = _t.strftime("%Y-%m-%d", _t.gmtime(NOW))
    w.table.put(f"toolcap#acme#{day}", {"count": tool.DAILY_READ_CAP, "ttl": NOW + 86400})
    tool._cache.clear()
    out = tool.run_lookup("acme", SHEET, fee_def(), "Hindi")
    assert out["status"] == "handover" and out["reason"] == "daily_cap", out
    # Resetting in-memory caches does not wipe the table cap
    tool.reset()
    tool.use_table(w.table)
    out2 = tool.run_lookup("acme", SHEET, fee_def(), "Hindi")
    assert out2["status"] == "handover" and out2["reason"] == "daily_cap", out2
    print("  ok  durable daily cap in ChatwootTable survives memory reset")
    return w


# 7. T3 checks: suite accepts any valid tool id, records tool_revisions, and traces record revision.
def check_t3_suite_and_traces():
    w = check_durable_daily_cap()
    st, saved = w.call("PUT", "/admin/agents/mdsclasses/suite", {
        "cases": [{"id": "q1", "turns": ["Hindi fee?"], "checks": {"tool_called": "fee_list", "contains_all": ["1500"]}}]
    })
    assert st in (200, 201) and saved["cases"][0]["checks"]["tool_called"] == "fee_list", (st, saved)

    # Run the suite directly via worker (with clean cap)
    w.table.put(f"toolcap#acme#{__import__('time').strftime('%Y-%m-%d', __import__('time').gmtime(NOW))}", {"count": 0, "ttl": NOW + 86400})
    run_id = "abcdef012345"
    w.table.put(reg.suite_run_key("mdsclasses", run_id), {
        "tenant_id": "acme", "agent_id": "mdsclasses", "run_id": run_id, "status": "queued",
        "target": "version 1", "version": 1, "total": 1, "done": 0, "results": [], "suite_rev": 1, "started_at": NOW,
    })
    model = Script({"tool": "fee_list", "args": {"query": "Hindi"}}, {"final": "Hindi Beginners costs 1500."})
    deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(no_books, model))
    api.suite_run({"kind": "suite", "tenant_id": "acme", "agent_id": "mdsclasses", "version": 1, "run_id": run_id}, deps, NOW)

    st, run_view = w.call("GET", f"/admin/agents/mdsclasses/suite/runs/{run_id}")
    assert st == 200 and run_view["ok"] is True and run_view["tool_revisions"] == {"fee_list": 1}, run_view
    assert run_view["results"][0]["tool"]["name"] == "fee_list" and run_view["results"][0]["tool"]["revision"] == 1, run_view

    # Revision bumped to 3 -> suite/state reports current_tool_revisions={"fee_list": 3} while version 1 tested {"fee_list": 1}
    w.call("POST", "/admin/tools/fee_list/live", {"revision": 3})
    st, state = w.call("GET", "/admin/agents/mdsclasses/suite/state")
    assert st == 200 and state["versions"]["1"]["tool_revisions"] == {"fee_list": 1} and state["current_tool_revisions"] == {"fee_list": 3}, state

    # Trace spans carry tool and revision
    spans = chatwoot_trace.build_spans({"text": "hi"}, {"status": "replied", "metrics": {"agent_trace": [{"kind": "tool", "tool": "fee_list", "revision": 3, "ms": 20, "failed": False, "chars": 50}]}}, {"text": "ok"}, NOW * 1000)
    tool_span = [s for s in spans if s[0] == "agent_tool"][0]
    assert tool_span[4]["tool"] == "fee_list" and tool_span[4]["revision"] == 3, tool_span

    # Delete unused tool works; logs never contain cell secret or token
    w.call("POST", "/admin/tools", {"id": "temp_tool", **fee_def()})
    st, deleted = w.call("DELETE", "/admin/tools/temp_tool")
    assert st == 200 and deleted == {"deleted": "temp_tool"}, (st, deleted)
    joined_logs = "\n".join(LOGS)
    assert "SECRET_MARGIN_42" not in joined_logs and "fake-token-never-logged" not in joined_logs
    print("  ok  T3 suite checks, tool_revisions, trace revision spans and unused tool deletion pass")


CONFIDENT_HIT = {"doc": "faq", "page": 4, "title": "Classes", "text": "We run only English spoken classes.", "vector": 0.9, "section": "Courses"}


def confident_books(tenant_id, collections, query):
    """The books are sure of an answer (an old one, in this case): a live tool must still be read first."""
    return {"hits": [dict(CONFIDENT_HIT)], "missing": [], "tokens": 3, "cost_micro": 1, "confident": True}


# 8. Books are confident and a live tool is attached: the model reads the tool first (no books answer). Paused tool or no tool: books answer as before.
def check_tool_first_routing():
    w = setup_library()
    st, _ = w.call("PUT", "/admin/agents/mdsclasses/versions/1", {"config": base_config(tool_refs=["fee_list"])})
    assert st == 201, st
    st, _ = w.call("POST", "/admin/agents/mdsclasses/live", {"version": 1})
    assert st == 200, st
    cfg = rt.clean_config(base_config(tool_refs=["fee_list"]))
    context = {"channel": "whatsapp", "attachments": []}

    model = Script({"tool": "fee_list", "args": {"query": "Hindi"}}, {"final": "Hindi Beginners costs Rs 1500 per month."})
    deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(confident_books, model))
    turn = api.dry_turn(cfg, "Hindi fee?", [], context, "acme", deps, "usage#acme#x", NOW)
    assert turn["route"] == "agent" and turn["tool"]["name"] == "fee_list" and turn["tool"]["status"] == "ok", turn
    assert "Hindi Beginners costs Rs 1500" in turn["text"], turn
    assert len(model.asked) == 2, "one tool step and the answer: no books-only model call first"
    assert "fee_list" in json.dumps(model.asked[0]), "the attached tool is offered to the model"

    st, _ = w.call("POST", "/admin/tools/fee_list/pause", {"paused": True})
    assert st == 200, st
    before = len(w.google.calls)
    paused_model = Script("Books say English spoken only.")
    deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(confident_books, paused_model))
    paused_turn = api.dry_turn(cfg, "Hindi fee?", [], context, "acme", deps, "usage#acme#x", NOW)
    assert paused_turn["route"] == "rag" and paused_turn["text"] == "Books say English spoken only.", paused_turn
    assert len(w.google.calls) == before, "a paused tool is never read"

    plain_model = Script("Books say English spoken only.")
    deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(confident_books, plain_model))
    plain_turn = api.dry_turn(rt.clean_config(base_config()), "Hindi fee?", [], context, "acme", deps, "usage#acme#x", NOW)
    assert plain_turn["route"] == "rag" and plain_turn["text"] == "Books say English spoken only.", plain_turn
    print("  ok  a live tool is read before a confident books answer; a paused tool or an agent with no tool keeps the books-first order")
    return w



class Boom:
    """A model that fails every call, to see what the agent route does when the model is down."""
    def __init__(self):
        self.asked = []

    def __call__(self, messages, max_tokens, **chosen):
        self.asked.append(messages)
        raise RuntimeError("model down")


def attach(w, agent="mdsclasses", refs=("fee_list",), mode="auto", extras=None):
    """Put an agent version with these tools (and mode) live; return its clean config."""
    cfg = base_config(tool_refs=list(refs), mode=mode, **({"extras": extras} if extras else {}))
    st, out = w.call("PUT", f"/admin/agents/{agent}/versions/1", {"config": cfg})
    assert st == 201, (st, out)
    st, out = w.call("POST", f"/admin/agents/{agent}/live", {"version": 1})
    assert st == 200, (st, out)
    return rt.clean_config(cfg)


def ask(w, cfg, books, model, text="Hindi fee?", context=None, extras_scorer=None):
    """One customer message through the dry run (the same code path as a real answer); returns the turn."""
    tool.reset()
    deps = api.Deps(w.table, None, registry=reg.Registry(w.table, ttl=0), runtime=rt.make_runtime(books, model, extras=extras_scorer))
    return api.dry_turn(cfg, text, [], context or {"channel": "whatsapp", "attachments": []}, "acme", deps, "usage#acme#x", NOW)


def scorer_all_match(texts, query):
    return {"scores": [0.95 for _ in texts], "tokens": 0, "cost_micro": 0}


# 9. Routing matrix: which route a message takes for each combination of books, tools and mode.
def check_routing_matrix():
    cases = []

    def case(name):
        def register(fn):
            cases.append((name, fn))
            return fn
        return register

    @case("live tool, model answers without a tool: the books are checked once, no tool read")
    def _(w):
        cfg = attach(w)
        model = Script({"final": "Namaste, aap kya poochna chahte hain?"}, "Namaste. Classes are listed here.")
        before = len(w.google.calls)
        turn = ask(w, cfg, confident_books, model, text="Hi")
        assert turn["route"] == "agent" and turn.get("tool") is None and len(model.asked) == 2, turn
        assert len(w.google.calls) == before, "no sheet read when the model does not need the tool"

    @case("live tool, model says it does not know: the agent's fallback text, not a books answer")
    def _(w):
        cfg = attach(w)
        turn = ask(w, cfg, confident_books, Script({"final": "The books do not say."}))
        assert turn["route"] == "fallback" and turn["text"] == "Please wait for a person.", turn

    @case("live tool, sheet cannot be read (handover): the customer goes to a person, not to the books")
    def _(w):
        cfg = attach(w)
        w.google.fees_headers = ["Broken", "Headers"]
        try:
            turn = ask(w, cfg, confident_books, Script({"tool": "fee_list", "args": {"query": "Hindi"}}, {"final": "x"}))
        finally:
            w.google.fees_headers = list(FEE_ROWS[0])
        assert turn["route"] == "handover" and turn["reason"] == "tool_failed", turn

    @case("live tool, model down: a failure is reported, the books are not used as a silent fallback")
    def _(w):
        cfg = attach(w)
        boom = Boom()
        turn = ask(w, cfg, confident_books, boom)
        assert turn["route"] == "handover" and turn["reason"] == "llm_error", turn

    @case("two tools attached, one paused: the live one is offered, the paused one is not")
    def _(w):
        st, _ = w.call("POST", "/admin/tools", {"id": "spare_fee", **fee_def()})
        assert st == 201, st
        st, _ = w.call("POST", "/admin/tools/spare_fee/test", {"revision": 1, "query": "Hindi"})
        st, _ = w.call("POST", "/admin/tools/spare_fee/live", {"revision": 1})
        assert st == 200, st
        st, _ = w.call("POST", "/admin/tools/spare_fee/pause", {"paused": True})
        assert st == 200, st
        cfg = attach(w, refs=("fee_list", "spare_fee"))
        model = Script({"tool": "fee_list", "args": {"query": "Hindi"}}, {"final": "Rs 1500."})
        turn = ask(w, cfg, confident_books, model)
        assert turn["route"] == "agent" and turn["tool"]["name"] == "fee_list", turn
        offered = json.dumps(model.asked[0])
        assert "fee_list" in offered and "spare_fee" not in offered, "a paused tool is not offered"

    @case("only an unpublished tool attached: books-first as before")
    def _(w):
        st, _ = w.call("POST", "/admin/tools", {"id": "draft_fee", **fee_def()})
        assert st == 201, st
        cfg = attach(w, refs=("draft_fee",))
        before = len(w.google.calls)
        turn = ask(w, cfg, confident_books, Script("Books say English spoken only."))
        assert turn["route"] == "rag" and len(w.google.calls) == before, turn

    @case("live tool in rag mode: the model never chooses tools, books route as before")
    def _(w):
        cfg = attach(w, mode="rag")
        before = len(w.google.calls)
        turn = ask(w, cfg, confident_books, Script("Books say English spoken only."))
        assert turn["route"] == "rag" and len(w.google.calls) == before, turn

    @case("teach session facts with a live tool: books route kept (the agent route does not read facts)")
    def _(w):
        cfg = attach(w)
        model = Script("Hindi class is Monday 10 am.")
        before = len(w.google.calls)
        turn = ask(w, cfg, confident_books, model, context={"channel": "whatsapp", "attachments": [], "facts": ["Hindi class is Monday 10 am"]})
        assert turn["route"] == "rag" and len(model.asked) == 1 and len(w.google.calls) == before, turn

    @case("a matching client correction with a live tool: books route kept, the correction answers")
    def _(w):
        correction = [{"text": "Hindi class moved to Tuesday", "at": NOW - 100}]
        cfg = attach(w, extras=correction)
        model = Script("Hindi class moved to Tuesday.")
        turn = ask(w, cfg, confident_books, model, extras_scorer=scorer_all_match)
        assert turn["route"] == "rag" and len(model.asked) == 1, turn

    @case("no live tool, books confident: books route, no extra model call (unchanged)")
    def _(w):
        cfg = rt.clean_config(base_config())
        model = Script("English spoken only.")
        turn = ask(w, cfg, confident_books, model)
        assert turn["route"] == "rag" and len(model.asked) == 1, turn

    @case("no live tool, books not sure: agent route as before")
    def _(w):
        cfg = rt.clean_config(base_config(tools={"class_schedule": {"enabled": True, "sheet": SHEET, "range": "Schedule!A1:F200"}}))
        model = Script({"tool": "class_schedule", "args": {"course": "Hindi"}}, {"final": "Monday at 10:00."})
        turn = ask(w, cfg, no_books, model, text="Hindi timing?")
        assert turn["route"] == "agent", turn

    @case("respond() without a store (no tool reads possible): books route, as the general desk did before this change")
    def _(w):
        cfg = attach(w)
        model = Script("English spoken only.")
        made = rt.respond(cfg, "Hindi fee?", "acme", rt.make_runtime(confident_books, model), [], {"channel": "whatsapp"}, False, store=None)
        assert made["route"] == "rag", made

    failures = []
    for name, fn in cases:
        w = setup_library()  # a bound sheet and one live tool, as in the other checks
        try:
            fn(w)
            print(f"  ok  {name}")
        except AssertionError as error:
            failures.append(f"{name}: {error}")
            print(f"  FAIL {name}: {error}")
    assert not failures, "\n".join(failures)
    print("  all routing cases checked")


if __name__ == "__main__":
    check_t3_suite_and_traces()
    check_tool_first_routing()
    check_routing_matrix()
    own.store = own.MemoryStore()
    tool.transport, tool.access_token, tool.ownership_check = None, google_sheets_auth.sheets_access_token, own.is_bound
    tool.reset()
    print("tool library: all checks passed")
