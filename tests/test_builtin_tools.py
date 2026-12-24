"""Studio's built-in tools (Studio 2.0 steps S2 and S3, docs/TOOL-LIBRARY-PLAN.md "Built-in tools"): business_hours and save_lead.

Checks:
- The library takes both types with no connection, refuses bad hours, overlaps, a connection, and a bad site name; built-ins load with no connection read.
- Hours are worked out by code with the clock: open now, closing time, next opening, closed dates, the India offset.
- save_lead: consent first; the worker's lead goes through the leads function's own checks; a site without leads keeps nothing; a dry run keeps nothing;
  a direct invoke is told apart from an HTTP request; nothing the customer wrote is logged.
- The agent loop declares both tools; the hours tool is "quick" (no time check), the lead tool sends consent as a bool.
"""
import contextlib
import io
import json
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com")
for name in ("LEADS_TABLE", "LEADS_URL", "META_SECRET_NAME", "ALERTS_TOPIC_ARN", "LEADS_FUNCTION"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import builtin_tools  # noqa: E402
import chatwoot_agent  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import leads  # noqa: E402
import leads_api  # noqa: E402
import leads_chat  # noqa: E402
import portal  # noqa: E402
import tool_library as lib  # noqa: E402

T0 = 1_800_000_000  # 2027-01-15 08:00 UTC, a Friday: 13:30 in India
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": portal.b64(salt),
                                                 "hash": portal.b64(portal.scrypt_hash("correct horse", salt)), "secret": portal.b64(b"0" * 32)})
portal.apply_leads = lambda slug, tenant_id, on: 1


def call(method, path, body=None, session=None, now=T0):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}, "requestId": "req-1"},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    with contextlib.redirect_stdout(io.StringIO()):
        result = portal.handle(event, site_url, now=now)
    return result["statusCode"], json.loads(result["body"])


def expect_error(fn, code_part):
    try:
        fn()
    except lib.LibraryError as error:
        assert code_part in str(error.args) or code_part in getattr(error, "message", "") or code_part in str(error), (code_part, error.args)
        return
    raise AssertionError(f"expected an error mentioning {code_part}")


WEEK = {"mon": [["09:00", "13:00"], ["14:00", "18:00"]], "tue": [["09:00", "18:00"]], "wed": [["09:00", "18:00"]], "thu": [["09:00", "18:00"]],
        "fri": [["09:00", "13:00"], ["15:00", "19:00"]], "sat": [["10:00", "14:00"]], "sun": []}
HOURS = {"id": "opening_hours", "title": "Opening hours", "type": "business_hours", "when_to_use": "When the customer asks if we are open, our timings or the address.",
         "settings": {"week": WEEK, "closed_dates": ["2027-01-26"], "address": "Near the station, Darbhanga", "map_link": "https://maps.example.com/x"}}
LEAD = {"id": "take_details", "title": "Take details", "type": "save_lead", "when_to_use": "When the customer wants a call back or admission details by phone.",
        "settings": {"site": "placeholder", "interest_hint": "ADCA, English, AI course"}}

# ---- definitions ----
_, hours_def = lib.clean_definition(HOURS, require_id=True)
assert hours_def["settings"]["utc_offset_minutes"] == 330 and "connection" not in hours_def
for bad, part in (({**HOURS, "connection": "x"}, "takes no connection"),
                  ({**HOURS, "settings": {**HOURS["settings"], "week": {**WEEK, "mon": [["18:00", "09:00"]]}}}, "opening before closing"),
                  ({**HOURS, "settings": {**HOURS["settings"], "week": {**WEEK, "mon": [["09:00", "13:00"], ["12:00", "18:00"]]}}}, "overlap"),
                  ({**HOURS, "settings": {**HOURS["settings"], "week": {"funday": []}}}, "mon to sun"),
                  ({**HOURS, "settings": {**HOURS["settings"], "closed_dates": ["26-01-2027"]}}, "YYYY-MM-DD"),
                  ({**HOURS, "settings": {**HOURS["settings"], "map_link": "javascript:alert(1)"}}, "https://"),
                  ({**LEAD, "settings": {"site": "Bad Site!"}}, "site name"),
                  ({**LEAD, "settings": {"site": "ok", "extra": 1}}, "Unknown setting")):
    expect_error(lambda bad=bad: lib.clean_definition(bad, require_id=True), part)
print("  ok  built-in tools need no connection, and bad hours, links and site names are refused")

# ---- hours by the clock ----
fri_1330 = builtin_tools.hours_answer(hours_def, T0)
assert fri_1330["now_local"].startswith("Friday 2027-01-15 13:30") and fri_1330["open_now"] is False, fri_1330
assert fri_1330["next_open"] == "today at 15:00" and fri_1330["today"] == "09:00 to 13:00, 15:00 to 19:00"
fri_1600 = builtin_tools.hours_answer(hours_def, T0 + 9000)
assert fri_1600["open_now"] is True and fri_1600["closes_at"] == "19:00" and fri_1600["next_open"] == ""
sat_night = builtin_tools.hours_answer(hours_def, T0 + 86400 + 8 * 3600)  # Saturday 21:30
assert sat_night["open_now"] is False and sat_night["next_open"].startswith("Monday (2027-01-18) at 09:00"), sat_night  # Sunday is closed
holiday = builtin_tools.hours_answer(hours_def, T0 + 11 * 86400 - 3 * 3600)  # Tuesday 26 Jan, 10:30
assert holiday["today"] == "closed for a holiday" and holiday["open_now"] is False and holiday["next_open"].startswith("tomorrow"), holiday
assert fri_1330["closed_on"] == ["2027-01-26"] and fri_1330["address"] and fri_1330["map_link"].startswith("https://")
print("  ok  hours are worked out with the clock: open now, closing time, next opening and holidays")

# ---- the library: create, test-free go-live for hours after a test, loading without connections ----
store = cs.MemoryStore()
tenant = {"tenant_id": "mds", "name": "MDS"}
lib.create_tool(store, "mds", HOURS, T0)
lib.create_tool(store, "mds", {**LEAD, "settings": {**LEAD["settings"], "site": "anysite"}}, T0)
lib.mark_revision_tested(store, "mds", "opening_hours", 1, T0, ok=True)
lib.mark_revision_tested(store, "mds", "take_details", 1, T0, ok=True)
lib.set_live_revision(store, tenant, "opening_hours", 1, T0)
lib.set_live_revision(store, tenant, "take_details", 1, T0)
loaded = lib.load_agent_tools(store, "mds", ["opening_hours", "take_details"])
assert [(item["id"], conn) for item, conn in loaded] == [("opening_hours", None), ("take_details", None)]
assert lib.load_agent_tools(store, "other", ["opening_hours"]) == []
print("  ok  built-in tools go live after a test and load for their own business only, with no connection")

# ---- the agent loop declares them ----
metrics, failed = {}, {}
declared = chatwoot_agent.library_tools({"tool_refs": ["opening_hours", "take_details"], "_dry": True, "_agent_id": "mds-desk"}, "mds", store, metrics, 10**9, failed)
by_name = {t["name"]: t for t in declared}
assert by_name["opening_hours"]["quick"] is True and by_name["opening_hours"]["args"] == {}
assert by_name["take_details"]["args"]["consent"] == ("bool", False) and by_name["take_details"]["args"]["interest"] == ("text", True)
assert by_name["take_details"]["description"].startswith("Use it ONLY after the customer said yes") and "ADCA" in by_name["take_details"]["description"]
answer = json.loads(by_name["opening_hours"]["fn"]({}))
assert "open_now" in answer and metrics["tool"]["status"] == "ok"
print("  ok  the agent loop gets the hours tool (quick) and the lead tool (consent is a yes or no)")

# ---- the lead tool, with a fake sender ----
sent = []


def fake_sender(**fields):
    sent.append(fields)
    return {"98765": "new", "11111": "merged"}.get(fields["phone"][:5], "phone")


lead_rec = {"id": "take_details", "live_revision": 1, "live": {**lib.clean_definition(LEAD, require_id=True)[1], "on_error": "fallback"}}
name, desc, args, run = builtin_tools.lead_tool(lead_rec, "mds", "mds-desk", metrics, failed, sender=fake_sender)
assert "ADCA" in desc
assert run({"name": "Ravi", "phone": "9876543210", "consent": False}).startswith("Not saved: first ask") and not sent
assert run({"name": "Ravi", "phone": "9876543210", "consent": True}).startswith("Saved.") and sent[-1]["site"] == "placeholder" and sent[-1]["agent_id"] == "mds-desk"
assert run({"name": "Ravi", "phone": "1234", "consent": True}).startswith("Not saved: the number") and metrics["tool"]["status"] == "not_found"
assert builtin_tools.dry_sender(name="Ravi", phone="9876543210") == "new" and builtin_tools.dry_sender(name="Ravi", phone="12") == "phone"
assert not failed
handover_rec = {**lead_rec, "live": {**lead_rec["live"], "on_error": "handover"}}
_, _, _, run_h = builtin_tools.lead_tool(handover_rec, "mds", "mds-desk", metrics, failed, sender=lambda **f: "error")
assert run_h({"name": "Ravi", "phone": "9876543210", "consent": True}).startswith("Not saved: the details could not") and failed["reason"] == "lead_error"
print("  ok  the lead tool asks for consent first, words each outcome for the model, and hands over on a failure when set to")

# ---- the leads function side ----
_, body = call("POST", "/api/teacher/login", {"username": "teacher", "password": "correct horse"})
admin_session = body["session"]
_, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": "Asha"}, admin_session)
pid, slug = made["item"]["id"], made["item"]["slug"]
os.environ["LEADS_TABLE"] = "leads"
os.environ["LEADS_URL"] = "https://leads.example.com"
leads._store = portal.MemoryStore()


def invoke(event):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        result = leads_api.handler(event, now=T0)
    return result, out.getvalue()


chat = {"kind": "chat_lead", "site": slug, "tenant_id": "mds", "agent_id": "mds-desk", "name": "Ravi Kumar", "phone": "98765 43210",
        "interest": "ADCA", "note": "Evening batch please", "consent": True}
assert invoke(chat)[0] == {"outcome": "off"}  # the site does not collect leads yet
assert invoke({**chat, "check": True})[0] == {"outcome": "off"}
call("POST", f"/api/admin/tokens/{pid}/leads", {"enabled": True}, admin_session)
assert invoke({**chat, "check": True})[0] == {"outcome": "ready"}
assert not [k for k in leads._store.items if k.startswith("lead#")]  # a check keeps nothing
assert invoke({**chat, "consent": False})[0] == {"outcome": "consent"}
assert invoke({**chat, "phone": "12345"})[0] == {"outcome": "phone"}
assert invoke({**chat, "name": "see www.spam.example"})[0] == {"outcome": "name"}
assert invoke({**chat, "tenant_id": "Bad Tenant"})[0] == {"outcome": "shape"}
result, logs = invoke(chat)
assert result == {"outcome": "new"}, result
kept = [v for k, v in leads._store.items.items() if k.startswith("lead#")]
assert len(kept) == 1 and kept[0]["channel"] == "chat" and kept[0]["phone"] == "+919876543210" and kept[0]["consent"]["version"] == "chat_agent"
assert kept[0]["utm"] == {"utm_source": "chat", "utm_medium": "studio_agent", "utm_campaign": "mds-desk"} and kept[0]["chat"] == {"business": "mds", "agent": "mds-desk"}
assert not any(word in logs for word in ("Ravi", "98765", "Evening", "ADCA")) and "lead_chat" in logs, logs
assert invoke(chat)[0] == {"outcome": "merged"}
print("  ok  a chat lead is checked again by the leads function and kept with channel chat; the customer's words are not logged")

# ---- an HTTP request is never taken for a direct invoke ----
http_like = {**chat, "rawPath": "/v1/lead", "requestContext": {"http": {"method": "POST", "sourceIp": "1.1.1.1"}}, "headers": {}, "body": "{}"}
assert not leads_chat.is_chat_event(http_like)
response, _ = invoke(http_like)
assert "statusCode" in response and "outcome" not in response
print("  ok  a request over HTTP is never treated as a lead from the chat worker")

# ---- worker side without lead analytics installed ----
assert leads_chat.send(site=slug, tenant_id="mds", agent_id="a", name="R", phone="9876543210", interest="", note="") == "not_installed"
assert leads_chat.check(slug, "mds") == "not_installed"
test = builtin_tools.test_result(lead_rec["live"], "mds", T0, check=lambda s, t: "off")
assert test["status"] == "handover" and "switch on the lead card" in test["message"]
assert builtin_tools.test_result(lead_rec["live"], "mds", T0, check=lambda s, t: "ready")["status"] == "ok"
assert builtin_tools.test_result(hours_def, "mds", T0)["message"].startswith("Right now (Friday")
print("  ok  Studio's Test button says whether the site collects leads, and shows the hours answer for this moment")
print("builtin tools: all checks passed")
