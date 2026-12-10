"""A business's logo for Studio's Logo card (lambda/chatwoot_logo.py, admin route /admin/brand/logo, worker kind brand_logo): the brief is validated, the three
variants ask for different ideas, a revision carries the chosen drawing and the owner's note, the model's SVG is used only when it follows the drawing rules
(never cleaned up), the cost is counted against the business's month, and a business at its cap or a failing model gets a plain error."""
import json
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
os.environ.setdefault("AWS_DEFAULT_REGION", "us-east-1")

import chatwoot_admin as admin  # noqa: E402
import chatwoot_api as api  # noqa: E402
import chatwoot_logo as logo  # noqa: E402
import chatwoot_registry as reg  # noqa: E402

NOW = 1_800_000_000
admin.log = lambda *a, **k: None
api.log = lambda *a, **k: None
GOOD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#b45309"/><circle cx="256" cy="256" r="120" fill="#fde68a"/></svg>'
BRIEF = {"name": "Sharma Sweets", "purpose": "a sweet shop in Karol Bagh", "mood": ["warm", "festive"], "colors": ["#b45309", "#fde68a"], "symbol": "a laddoo"}

# ---- the brief and the drawing rules ----
assert logo.clean_brief(BRIEF)["name"] == "Sharma Sweets"
for bad in [None, {}, {"name": "x" * 61}, {"name": "A", "colors": ["orange"]}, {"name": "A", "mood": ["a", "b", "c", "d"]}, {"name": "A", "logo": "x"}, {"name": "A", "purpose": 5}]:
    try:
        logo.clean_brief(bad)
        raise AssertionError(f"brief {bad!r} must be refused")
    except logo.Invalid:
        pass
assert logo.parse(f"Here is your logo:\n```svg\n{GOOD}\n```\nEnjoy!") == GOOD + "\n", "words and code fences around the drawing are dropped"
for bad in [GOOD.replace("<circle", "<script>x()</script><circle"), GOOD.replace("<circle", '<circle onclick="x()"'), GOOD.replace("<circle", "<text>S</text><circle"),
            GOOD.replace("<circle", '<image href="https://example.com/a.png"/><circle'), GOOD.replace("0 0 512 512", "0 0 512 256"), GOOD.replace(' viewBox="0 0 512 512"', ""),
            GOOD.replace('fill="#b45309"', 'fill="url(https://example.com/x)"'), GOOD.replace("<circle", "<style>@import url(x);</style><circle"),
            GOOD.replace("</svg>", '<path d="' + "M1 1 " * 12000 + '"/></svg>'), "no drawing at all", ""]:
    assert logo.parse(bad) == "", f"must be refused: {bad[:80]}"
print("  ok  the brief is validated; a drawing is used only when it follows the rules (square, shapes only, no text, scripts, pictures or outside links, under 50 KB)")

# ---- the request: three different directions, or a revision ----
brief = logo.clean_brief(BRIEF)
asks = [logo.messages(brief, v)[1]["content"] for v in (1, 2, 3)]
assert len(set(asks)) == 3 and "ONE object" in asks[0] and "abstract" in asks[1] and "monogram" in asks[2] and "never <text>" in asks[2]
assert all("Sharma Sweets" in a and "#b45309" in a and "laddoo" in a for a in asks)
assert "no <text>" in logo.messages(brief, 1)[0]["content"].replace("No <text>", "no <text>")
revised = logo.messages(brief, 1, {"svg": GOOD + "\n", "note": "make the laddoo bigger"})[1]["content"]
assert "make the laddoo bigger" in revised and GOOD in revised
print("  ok  variants 1, 2 and 3 ask for a picture, an abstract mark and a monogram; a revision carries the drawing and the owner's note")

# ---- the admin route ----
asked = []


def worker_ok(payload):
    asked.append(payload)
    return {"result": {"svg": GOOD + "\n", "variant": payload["variant"], "spent_micro": 21}}


tenant = {"tenant_id": "acme", "enabled": True}
status, out = admin.brand_logo_route(tenant, "POST", {"brief": BRIEF, "variant": 2, "provider": "gemini"}, worker_ok)
assert status == 200 and out["svg"].startswith("<svg") and out["spent_micro"] == 21
assert asked[-1] == {"kind": "brand_logo", "tenant_id": "acme", "brief": logo.clean_brief(BRIEF), "variant": 2, "provider": "gemini"}, asked[-1]
status, _ = admin.brand_logo_route(tenant, "POST", {"brief": BRIEF, "revise": {"svg": GOOD, "note": "bigger"}}, worker_ok)
assert status == 200 and asked[-1]["revise"]["note"] == "bigger"
for body in [{"brief": BRIEF, "variant": 4}, {"brief": BRIEF, "variant": True}, {"brief": {"name": ""}}, {"brief": BRIEF, "extra": 1},
             {"brief": BRIEF, "revise": {"svg": "<svg><script/></svg>", "note": "x"}}, {"brief": BRIEF, "revise": {"svg": GOOD}}]:
    try:
        admin.brand_logo_route(tenant, "POST", body, worker_ok)
        raise AssertionError(f"must be refused: {body}")
    except reg.Invalid:
        pass
assert admin.brand_logo_route(tenant, "GET", {}, worker_ok)[0] == 405
assert admin.brand_logo_route(tenant, "POST", {"brief": BRIEF}, lambda p: {"error": "bad_answer"})[0] == 502
assert admin.brand_logo_route(tenant, "POST", {"brief": BRIEF}, lambda p: {"error": "cap_reached"})[0] == 429
assert admin.brand_logo_route(tenant, "POST", {"brief": BRIEF}, lambda p: (_ for _ in ()).throw(RuntimeError("down")))[0] == 502
assert admin.BRAND_LOGO.fullmatch("/admin/brand/logo")
print("  ok  /admin/brand/logo validates before the worker is asked, passes the business of the KEY, and maps the worker's errors to plain answers")


# ---- the worker ----
class Store:
    def __init__(self):
        self.items = {reg.tenant_key("acme"): {"tenant_id": "acme", "enabled": True}, reg.tenant_key("off"): {"tenant_id": "off", "enabled": False}}
        self.spent = {}

    def get(self, key):
        return self.items.get(key)

    def usage(self, key):
        return self.spent.get(key, 0)

    def usage_add(self, key, micro, now):
        self.spent[key] = self.spent.get(key, 0) + micro


class Runtime:
    def __init__(self):
        self.answer, self.error, self.calls = {"text": GOOD, "cost_micro": 33}, None, []

    def llm(self, messages, max_tokens, **extra):
        self.calls.append((messages, max_tokens, extra))
        if self.error:
            raise self.error
        return self.answer


class Deps:
    def __init__(self):
        self.store, self.runtime = Store(), Runtime()


d = Deps()
event = {"kind": "brand_logo", "tenant_id": "acme", "brief": BRIEF, "variant": 3, "model": "gemini-x"}
out = api.worker(event, None, now=NOW, deps=d)
assert out == {"result": {"svg": GOOD + "\n", "variant": 3, "spent_micro": 33}}, out
assert d.runtime.calls[-1][1] == logo.MAX_TOKENS and d.runtime.calls[-1][2] == {"model": "gemini-x"} and "monogram" in d.runtime.calls[-1][0][1]["content"]
assert d.store.usage(api.usage_key("acme", NOW)) == 33, "the cost is counted against the business's month"
d.runtime.answer = {"text": GOOD.replace("<circle", "<text>S</text><circle"), "cost_micro": 5}
assert api.worker(event, None, now=NOW, deps=d) == {"error": "bad_answer"} and d.store.usage(api.usage_key("acme", NOW)) == 38, "a refused drawing still cost money, and is counted"
d.runtime.error = RuntimeError("down")
assert api.worker(event, None, now=NOW, deps=d) == {"error": "model_unavailable"}
d.runtime.error = None
assert api.worker({**event, "tenant_id": "off"}, None, now=NOW, deps=d) == {"error": "not_found"}
assert api.worker({**event, "brief": {"name": ""}}, None, now=NOW, deps=d) == {"error": "bad_event"}
d.store.spent[api.usage_key("acme", NOW)] = 10 ** 12
assert api.worker(event, None, now=NOW, deps=d) == {"error": "cap_reached"}
print("  ok  the worker draws one logo on the business's model, counts the cost, and refuses a bad drawing, a failed model, a switched-off business and one at its cap")
print("test_chatwoot_logo.py: all passed")
