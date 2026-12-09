"""Logo ideas (lambda/logo_ideas.py): off until the teacher switches them on, only on the student's own OpenRouter key, a daily count, the
prompt and colours validated, and the model's SVG refused whole (never cleaned) when it could run a script or load something from outside."""
import base64
import os
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", BACKEND_ENABLED="true",
                  SANDBOX_ROLE_ARN="arn:aws:iam::1:role/sandbox", ORIGIN_SECRET="s3cr3t",
                  AI_ENABLED="true", AI_SECRET_NAME="openrouter", AI_DEFAULT_MODEL="anthropic/claude-haiku-5.5", AI_DEFAULT_LIMIT_USD="0.25")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import ai  # noqa: E402
import logo_ideas  # noqa: E402
import portal  # noqa: E402

portal._store = portal.MemoryStore()
NOW = 1_800_000_000
GOOD = '<?xml version="1.0"?><!-- made by a model --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path fill="#15803d" d="M0 0h10v10z"/></svg>'
calls = []


def answer(svg, status=200, media="image/svg+xml"):
    def fake(url, key, body):
        calls.append((url, key, body))
        return status, {"data": [{"b64_json": base64.b64encode(svg.encode()).decode(), "media_type": media}]} if status < 400 else {"error": {"message": "nope"}}
    return fake


def student(slug, **ai_settings):
    item = {"pk": f"tok#{slug}", "slug": slug, "ai": {"enabled": True, "key": "sk-or-v1-student-own", "provider": "openrouter", **ai_settings}}
    portal.db().put(item)
    return item


def refused(item, body, status, words):
    try:
        logo_ideas.generate(item, body, NOW)
    except portal.PortalError as e:
        assert e.status == status, (e.status, str(e))
        assert words in str(e), str(e)
        return
    raise AssertionError(f"expected {status}: {words}")


# off by default, and only on OpenRouter with class AI on
logo_ideas.transport = answer(GOOD)
refused(student("a"), {"prompt": "a leaf"}, 403, "switched off for you")
refused(student("b", logo_ideas=True, provider="gemini", gkey="ga_x"), {"prompt": "a leaf"}, 403, "OpenRouter")
refused(student("c", logo_ideas=True, enabled=False), {"prompt": "a leaf"}, 403, "class AI")
assert not calls, "nothing is sent to the model when the student may not ask"
print("  ok  off until the teacher switches it on; only with class AI on OpenRouter")

# the switch is the teacher's: a boolean in the AI settings, shown in the view
assert ai._parse({"logo_ideas": True}, student("t")) == {"logo_ideas": True}
try:
    ai._parse({"logo_ideas": "yes"}, student("t"))
    raise AssertionError("a non-boolean switch must be refused")
except portal.PortalError as e:
    assert e.status == 400
view = ai.view(student("v", logo_ideas=True), NOW)
assert view["logo_ideas"] is True and view["logo_ideas_offered"] is True and "key" not in view
print("  ok  the teacher's switch is a boolean in the AI settings; the view shows it and never the key")

# validated input
item = student("d", logo_ideas=True)
refused(item, {"prompt": "x"}, 400, "prompt")
refused(item, {"prompt": "a" * 601}, 400, "prompt")
refused(item, {"prompt": "a leaf", "colors": ["green"]}, 400, "colors")
refused(item, {"prompt": "a leaf", "colors": ["#000000"] * 4}, 400, "colors")
assert not calls
print("  ok  prompt length and colours are checked before anything is sent")

# a good answer: the student's own key, a square vector request, the guide in the prompt, the SVG returned cleanly
out = logo_ideas.generate(item, {"prompt": "a leaf on a notebook.", "colors": ["#15803d"]}, NOW)
url, key, body = calls[-1]
assert url.endswith("/images") and key == "sk-or-v1-student-own", "paid from the student's own capped key"
assert body["model"] == "recraft/recraft-v4-vector" and body["aspect_ratio"] == "1:1" and body["n"] == 1
assert "a leaf on a notebook" in body["prompt"] and "#15803d" in body["prompt"] and "no text" in body["prompt"]
assert out["svg"].startswith("<svg") and "<?xml" not in out["svg"] and "<!--" not in out["svg"]
assert out["ideas_left_today"] == logo_ideas.PER_DAY - 1 and out["model"] == "recraft/recraft-v4-vector"
os.environ["AI_LOGO_MODEL"] = "recraft/other-vector"
assert logo_ideas.model() == "recraft/other-vector"
del os.environ["AI_LOGO_MODEL"]
print("  ok  one square SVG idea on the student's own key; the model can be changed with AI_LOGO_MODEL")

# unsafe or unusable answers are refused whole
for svg, words in [
    (GOOD.replace("<path", "<script>alert(1)</script><path"), "not allowed"),
    (GOOD.replace("<path", '<path onload="x()"'), "not allowed"),
    (GOOD.replace("<path", '<image href="https://example.com/x.png"/><path'), "not allowed"),
    (GOOD.replace('fill="#15803d"', 'fill="url(https://example.com/a)"'), "not allowed"),
    ("<svg><!ENTITY x \"y\"></svg>", "not allowed"),
    (GOOD.replace("<path", "<!--><script>alert(1)</script><!-- --><path"), "not allowed"),  # HTML reads <!--> as a whole comment

    ("a picture of a leaf", "did not answer with a drawing"),
    (GOOD.replace("</svg>", "<path d='" + "M1 1 " * 90000 + "'/></svg>"), "too detailed"),
]:
    logo_ideas.transport = answer(svg)
    refused(student("e", logo_ideas=True), {"prompt": "a leaf"}, 502, words)
logo_ideas.transport = answer(GOOD, media="image/png")
refused(student("f", logo_ideas=True), {"prompt": "a leaf"}, 502, "did not answer with an SVG")
logo_ideas.transport = answer(GOOD, status=402)
refused(student("g", logo_ideas=True), {"prompt": "a leaf"}, 402, "allowance is used up")
logo_ideas.transport = answer(GOOD, status=500)
refused(student("h", logo_ideas=True), {"prompt": "a leaf"}, 502, "refused the request")
print("  ok  scripts, handlers, outside links, DOCTYPE, non-SVG, oversized drawings and provider errors are refused with a plain message")

# a daily count on top of the money cap
logo_ideas.transport = answer(GOOD)
item = student("k", logo_ideas=True)
for _ in range(logo_ideas.PER_DAY):
    logo_ideas.generate(item, {"prompt": "a leaf"}, NOW)
refused(item, {"prompt": "a leaf"}, 429, "today's")
assert logo_ideas.generate(item, {"prompt": "a leaf"}, NOW + 86400)["ideas_left_today"] == logo_ideas.PER_DAY - 1, "a new day starts again"
print(f"  ok  at most {logo_ideas.PER_DAY} ideas a day per student, then a plain refusal until the next day")
print("test_logo_ideas.py: all passed")
