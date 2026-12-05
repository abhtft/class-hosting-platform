"""Sheet linking end to end (lambda/sheet_actions.py): Studio's admin API calls the worker, the ownership records live in the
adapter's table, Google is a fake. Checks: a business links its sheet from a pasted link and can then read it; the records
survive a restart (a new store on the same table); another business can neither take the sheet nor read it; read problems are
explained and do not use up the code; wrong input is refused; nothing secret is logged or stored."""
import json
import logging
import os
import sys
import urllib.error

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", AI_SECRET_NAME="secret", BUCKET="b",
                  GOOGLE_SA_EMAIL="fake-reader@fake-project")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lambda"))
import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_registry as reg  # noqa: E402
import chatwoot_store as cs  # noqa: E402
import google_sheets_auth  # noqa: E402
import sheet_ownership as own  # noqa: E402
import sheets_tool as tool  # noqa: E402

NOW = 1_800_000_000
SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-test"
LINK = f"https://docs.google.com/spreadsheets/d/{SHEET}/edit#gid=0"
RANGE = "Schedule!A1:F200"
ROWS = [["Course", "Day", "Time", "Room", "Teacher"], ["Hindi Beginners", "Monday", "10:00", "R1", "Asha"]]

LOGS = []


class Collect(logging.Handler):
    def emit(self, record):
        LOGS.append(record.getMessage())


for name in ("sheet_actions", "sheet_ownership", "sheets_tool"):
    logging.getLogger(name).addHandler(Collect())
    logging.getLogger(name).setLevel(logging.INFO)
admin.log = lambda what, **details: LOGS.append(json.dumps({what: details}))


class Google:
    """The Sheets API: the code cell and the schedule rows, or a refusal."""

    def __init__(self):
        self.cell, self.status, self.down, self.calls = "", 200, False, []

    def __call__(self, url, headers):
        self.calls.append(url)
        if self.down:
            raise urllib.error.URLError("down")
        if self.status != 200:
            return self.status, b"{}"
        values = ([[self.cell]] if self.cell else []) if "Studio%20check" in url else ROWS
        return 200, json.dumps({"values": values}).encode("utf-8")


def make_tenant(table, tenant_id, agent):
    key, key_hash = reg.new_service_key(tenant_id)
    table.claim(reg.tenant_key(tenant_id), {"tenant_id": tenant_id, "name": tenant_id, "key_hash": key_hash, "enabled": True, "agents": [agent], "rev": 1, "created_at": NOW})
    table.claim(reg.agent_key(agent), {"tenant_id": tenant_id, "agent_id": agent, "enabled": True, "live_version": 0, "versions": 0, "rev": 1, "created_at": NOW, "updated_at": NOW})
    return key


class World:
    def __init__(self):
        self.table = cs.MemoryStore()
        self.keys = {"acme": make_tenant(self.table, "acme", "shop"), "rival": make_tenant(self.table, "rival", "other")}
        self.google = Google()
        tool.transport = self.google
        tool.access_token = lambda: "fake-token-never-logged"
        tool.ownership_check = own.is_bound
        tool.reset()
        own.store = own.MemoryStore()  # what a fresh container starts with: the worker must switch to the table itself

    def worker(self, payload):
        deps = api.Deps(self.table, None)
        return api.worker(json.loads(json.dumps(payload)), None, now=NOW, deps=deps)

    def call(self, action, body, who="acme", agent="shop", method="POST"):
        event = {"headers": {"authorization": f"Bearer {self.keys[who]}"}, "requestContext": {"http": {"method": method}},
                 "rawPath": f"/admin/agents/{agent}/sheet/{action}", "body": json.dumps(body)}
        out = admin.handler(event, now=NOW, store=self.table, invoke=self.worker, trace_store=False)
        return out["statusCode"], json.loads(out["body"])


# 1. The whole path: a code for a pasted link, written into the sheet, confirmed; the schedule is then read; the records are in the table.
def check_link_and_read():
    w = World()
    status, issued = w.call("code", {"sheet": LINK})
    assert status == 200 and issued["sheet"] == SHEET and issued["cell"] == own.CODE_RANGE, issued
    assert issued["share_with"] == "fake-reader@fake-project" and len(issued["code"]) == own.CODE_LENGTH
    stored = json.dumps(w.table.items)
    assert issued["code"] not in stored and SHEET not in stored, "the table holds digests only"
    w.google.cell = f" {issued['code'].lower()} "
    status, done = w.call("confirm", {"sheet": LINK})
    assert status == 200 and done == {"status": "bound", "sheet": SHEET}, done
    status, read = w.call("test", {"sheet": SHEET, "range": RANGE, "course": "Hindi"})
    assert status == 200 and read["status"] == "ok" and read["rows"][0]["time"] == "10:00", read
    text = "\n".join(LOGS)
    assert issued["code"] not in text and SHEET not in text and "Asha" not in text, "no code, sheet id or cell in the logs"
    print("  ok  a pasted link gets a code, the confirmed sheet is read, and the table holds digests only")
    return w, issued


# 2. The binding is durable: a fresh container (empty memory) still knows it, because it is in the table.
def check_survives_restart():
    w, _ = check_link_and_read()
    own.store = own.MemoryStore()
    tool.reset()
    status, read = w.call("test", {"sheet": SHEET, "range": RANGE, "course": "Hindi"})
    assert status == 200 and read["status"] == "ok", read
    print("  ok  the binding survives a restart")
    return w


# 3. Another business can neither take the sheet nor read it, and cannot use another business's agent.
def check_other_business():
    w = check_survives_restart()
    status, out = w.call("code", {"sheet": SHEET}, who="rival", agent="other")
    assert status == 409 and out["error"] == "already_bound", out
    before = len(w.google.calls)
    status, out = w.call("test", {"sheet": SHEET, "range": RANGE, "course": "Hindi"}, who="rival", agent="other")
    assert status == 200 and out["status"] == "handover" and out["reason"] == "sheet_not_bound" and out["rows"] == [], out
    assert len(w.google.calls) == before, "nothing is read for a business that does not own the sheet"
    status, out = w.call("code", {"sheet": SHEET}, who="rival", agent="shop")
    assert status == 404, "another business's agent looks like no agent"
    print("  ok  another business cannot take or read the sheet, nor use someone else's agent")


# 4. A sheet that cannot be read is explained and does not use up the code; a wrong code is refused and counted.
def check_read_problems():
    w = World()
    _, issued = w.call("code", {"sheet": SHEET})
    for setup, words in (({"status": 403}, "Share it"), ({"status": 400}, "Studio check"), ({"down": True}, "could not be reached")):
        w.google.status, w.google.down = setup.get("status", 200), setup.get("down", False)
        status, out = w.call("confirm", {"sheet": SHEET})
        assert status == 409 and out["error"] == "sheet_unreadable" and words in out["message"], out
    w.google.status, w.google.down = 200, False
    w.google.cell = "WRONGONE"
    status, out = w.call("confirm", {"sheet": SHEET})
    assert status == 409 and out["error"] == "code_mismatch", out
    w.google.cell = issued["code"]
    status, out = w.call("confirm", {"sheet": SHEET})
    assert status == 200 and out["status"] == "bound", out
    status, out = w.call("confirm", {"sheet": SHEET})
    assert status == 409 and out["error"] == "no_code", "a used code does nothing"
    print("  ok  read problems are explained and cost nothing; a wrong code is refused; a used code does nothing")


# 5. Wrong input is refused before anything is read.
def check_bad_input():
    w = World()
    for action, body, code in (("code", {}, 400), ("code", {"sheet": "https://example.com/x"}, 400), ("code", {"sheet": SHEET, "tenant_id": "rival"}, 400),
                               ("test", {"sheet": SHEET, "range": "A1:F2", "course": "Hindi"}, 400), ("test", {"sheet": SHEET, "range": RANGE}, 400),
                               ("code", {"sheet": "x" * 400}, 400)):
        status, out = w.call(action, body)
        assert status == code, (action, body, status, out)
    status, _ = w.call("code", {"sheet": SHEET}, method="GET")
    assert status == 405
    assert w.google.calls == []
    assert w.worker({"kind": "sheet", "action": "drop", "tenant_id": "acme", "sheet": SHEET})["error"] == "bad_event"
    print("  ok  wrong input, unknown fields and a wrong method are refused before anything is read")


# 6. The audit trail records a linking, not a code or a test.
def check_audit_entry():
    import chatwoot_projects as projects
    assert projects.classify("POST", "/admin/agents/shop/sheet/confirm") == ("sheet.link", "shop")
    assert projects.classify("POST", "/admin/agents/shop/sheet/code") is None and projects.classify("POST", "/admin/agents/shop/sheet/test") is None
    print("  ok  linking a sheet is recorded in the project's changes; asking for a code or testing is not")


if __name__ == "__main__":
    check_other_business()
    check_read_problems()
    check_bad_input()
    check_audit_entry()
    own.store = own.MemoryStore()
    tool.transport = None
    tool.access_token = google_sheets_auth.sheets_access_token
    tool.reset()
    print("sheet linking: all checks passed")
