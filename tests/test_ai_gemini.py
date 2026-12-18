"""Class AI with Gemini: the teacher's provider switch, the student's environment, the platform's OpenAI-compatible proxy (key check, forced
model, caps, cost including thinking tokens, lifecycle) and that no key ever leaves the server. Google and OpenRouter are fakes."""
import io
import json
import os
import sys
import time
import zipfile

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ROOT_DOMAIN="example.com", BACKEND_ENABLED="true",
                  SANDBOX_ROLE_ARN="arn:aws:iam::1:role/sandbox", ORIGIN_SECRET="s3cr3t",
                  AI_ENABLED="true", AI_SECRET_NAME="openrouter", AI_DEFAULT_MODEL="anthropic/claude-haiku-5.5",
                  AI_DEFAULT_LIMIT_USD="0.25", AI_STUDENT_TIMEOUT="25")
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda"), here]
import ai  # noqa: E402
import ai_proxy  # noqa: E402
import bedrock  # noqa: E402
import backends  # noqa: E402
import gemini  # noqa: E402
import openrouter  # noqa: E402
import portal  # noqa: E402
from fakes import FakeLambda, FakeLogs, FakeOpenRouter, FakeS3, store  # noqa: E402

site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731
salt = b"saltsaltsaltsalt"
GOOGLE_KEY = "AQ.fake-google-key-never-visible"
PROXY = "https://proxy.example.com"

portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={
    "username": "teacher", "salt": portal.b64(salt), "hash": portal.b64(portal.scrypt_hash("pw", salt)), "secret": portal.b64(b"3" * 32)})
logs, s3, lam, router = FakeLogs(), FakeS3(), FakeLambda(), FakeOpenRouter()
lam.logs = logs
backends._clients.update({"lambda": lam, "logs": logs, "s3": s3})
openrouter.transport = router
openrouter._secret.update(value="mgmt-secret", at=10**12)
gemini._secret.update(value=GOOGLE_KEY, at=10**12)
now = int(time.time())

google_calls, google_reply = [], {}


def fake_google(url, headers, body):
    google_calls.append((url, headers, body))
    if google_reply.get("error"):
        return google_reply["error"]
    return 200, google_reply.get("ok") or {"choices": [{"message": {"role": "assistant", "content": "Hello"}}],
                                           "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1900}}


gemini.transport = fake_google


def call(method, path, body=None, session=None, at=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": "1.1.1.1"}},
             "headers": {"authorization": f"Bearer {session}"} if session else {}, "body": json.dumps(body or {})}
    result = portal.handle(event, site_url, now=at if at is not None else now)
    return result["statusCode"], json.loads(result["body"])


def proxy(method, path, key=None, body=None, at=None):
    event = {"rawPath": path, "requestContext": {"http": {"method": method}}, "headers": {"authorization": f"Bearer {key}"} if key else {},
             "body": json.dumps(body) if body is not None else None}
    result = ai_proxy.handler(event, now=at if at is not None else now)
    return result["statusCode"], json.loads(result["body"])


admin = call("POST", "/api/teacher/login", {"username": "teacher", "password": "pw"})[1]["session"]
EXPOSED = []


def seen(status, body):
    EXPOSED.append(json.dumps(body))
    return status, body


def new_student(name):
    _, made = call("POST", "/api/admin/tokens", {"days": 30, "student_name": name}, admin)
    tid = made["item"]["id"]
    call("POST", f"/api/admin/tokens/{tid}/backend", {"enabled": True}, admin)
    return tid, call("POST", "/api/student/login", {"token": made["token"]})[1]["session"], made["item"]["slug"]


def ai_set(tid, at=None, **body):
    return seen(*call("POST", f"/api/admin/tokens/{tid}/ai", body, admin, at=at))


def stored(tid):
    return portal.db().get(f"tok#{tid}").get("ai") or {}


def deploy(session, slug):
    lam.polls_until_active = 1
    call("POST", "/api/student/backend/upload-url", session=session)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("app.py", "def handler(event, context):\n    return {'statusCode': 200, 'body': 'ok'}\n")
    store[f"uploads/{slug}-backend.zip"] = {"Body": buf.getvalue()}
    assert call("POST", "/api/student/backend/publish", session=session)[0] == 200
    for _ in range(5):
        if call("GET", "/api/student/backend", session=session)[1]["token"]["backend"]["state"] == "ready":
            return
    raise AssertionError("backend never became ready")


def env(slug):
    return (lam.functions[f"sd-{slug}"]["config"].get("Environment") or {}).get("Variables") or {}


CHAT = ("POST", "/v1/chat/completions")

# ---------- 1. without the Gemini feature the choice is not offered or accepted ----------
tid, session, slug = new_student("Alice")
view = call("GET", "/api/student/me", session=session)[1]["token"]["ai"]
assert view["provider"] == "openrouter" and view["providers"] == ["openrouter"], view
status, body = ai_set(tid, enabled=True, provider="gemini")
assert status == 503 and not [c for c in router.calls if c[:2] == ("POST", "/keys")], (status, body)
print("  ok  Gemini is refused (and nothing is created) while the feature is off")

os.environ.update(AI_GEMINI_ENABLED="true", AI_PROXY_URL=PROXY + "/")

# ---------- 2. Gemini is the default for a student who never had AI; switching a student to it ----------
tid0, session0, slug0 = new_student("Zed")
assert ai_set(tid0, enabled=True)[1]["token"]["ai"]["provider"] == "gemini" and not [c for c in router.calls if c[:2] == ("POST", "/keys")]
assert stored(tid0)["provider"] == "gemini" and stored(tid0)["gkey"].startswith("ga_")

assert ai_set(tid, enabled=True, provider="bogus")[0] == 400
assert ai_set(tid, enabled=True, provider="gemini", model="anthropic/claude-haiku-5.5")[0] == 400, "an OpenRouter model id is not a Gemini model"
deploy(session, slug)
status, body = ai_set(tid, enabled=True, provider="gemini")
assert status == 200, body
view = body["token"]["ai"]
assert view["provider"] == "gemini" and view["model"] == "gemini-3.5-flash-lite" and view["base_url"] == PROXY + "/v1", view
assert view["providers"] == ["openrouter", "gemini"] and view["gemini_models"] == ["gemini-3.5-flash-lite"] and view["key_active"], view
assert view["bedrock_models"] == [], "Bedrock is switched off by default (ai.bedrockEnabled): not offered, no models listed"
assert not [c for c in router.calls if c[:2] == ("POST", "/keys")], "no OpenRouter key is made for a Gemini student"
gkey = stored(tid)["gkey"]
assert gkey.startswith(f"ga_{slug}."), gkey
e = env(slug)
assert e["OPENAI_API_KEY"] == gkey and e["OPENAI_BASE_URL"] == PROXY + "/v1" and e["AI_MODEL"] == "gemini-3.5-flash-lite", e
assert GOOGLE_KEY not in json.dumps(e), "the platform's Google key is never in a student function"
print("  ok  provider=gemini: private key and proxy address in the student's function, no OpenRouter key, Google key absent")

# ---------- 3. the proxy ----------
assert proxy(*CHAT, None, {"messages": [{"role": "user", "content": "hi"}]})[0] == 401
assert proxy(*CHAT, "ga_nobody.aaaaaaaaaaaaaaaaaaaaaaaa", {"messages": []})[0] == 401
assert proxy(*CHAT, gkey[:-1] + ("A" if gkey[-1] != "A" else "B"), {"messages": [{"role": "user", "content": "hi"}]})[0] == 401, "a wrong secret"
assert not google_calls, "nothing reached Google with a bad key"
status, body = proxy(*CHAT, gkey, {"model": "gemini-3.5-flash", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 999999,
                                  "user": "x", "stream": False, "extra_junk": 1})
assert status == 200 and body["choices"][0]["message"]["content"] == "Hello", body
url, headers, sent = google_calls[-1]
assert sent["model"] == "gemini-3.5-flash-lite", "the teacher's model is forced"
assert sent["max_tokens"] == ai_proxy.MAX_MAX_TOKENS and "extra_junk" not in sent and "user" not in sent and "stream" not in sent, sent
assert headers["Authorization"] == "Bearer " + GOOGLE_KEY
print("  ok  proxy: bad keys refused before Google; model forced; output capped; unknown fields dropped")

# cost: 1000 in at $0.30/M + (1900-1000)=900 out (thinking included) at $2.50/M = 300 + 2250 micro-dollars
assert gemini.cost_micro("gemini-3.5-flash-lite", {"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1900}) == 2550
assert ai.gemini_used_micro(portal.db().get(f"tok#{tid}"), now) == 2550
view = call("GET", "/api/student/me", session=session)[1]["token"]["ai"]
assert view["used_usd"] == 0.00255 and abs(view["remaining_usd"] - (0.25 - 0.00255)) < 1e-9, view
status, body = ai_set(tid)
assert body["token"]["ai"]["used_usd"] == 0.00255
print("  ok  cost counts thinking tokens (total - prompt) and shows up in the usage numbers")

# ---------- 4. refusals ----------
assert proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}], "stream": True})[1]["error"]["code"] == "stream_not_supported"
assert proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}], "n": 3})[0] == 400
assert proxy(*CHAT, gkey, {"messages": []})[0] == 400
assert proxy("GET", "/v1/nothing", gkey)[0] == 404
status, body = proxy("GET", "/v1/models", gkey)
assert status == 200 and [m["id"] for m in body["data"]] == ["gemini-3.5-flash-lite"]
google_reply["error"] = (429, {"error": {"message": f"quota for {GOOGLE_KEY}"}})
status, body = proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})
assert status == 429 and GOOGLE_KEY not in json.dumps(body), body
google_reply["error"] = (500, {"error": {"message": "boom"}})
assert proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})[0] == 502
google_reply.clear()
assert ai.gemini_used_micro(portal.db().get(f"tok#{tid}"), now) == 2550, "failed calls cost nothing"
print("  ok  streaming, n>1, empty input and unknown routes are refused; provider errors are mapped and carry no key")

# ---------- 5. the cap ----------
assert ai_set(tid, limit_usd=0.01)[0] == 200
google_reply["ok"] = {"choices": [{"message": {"content": "big"}}], "usage": {"prompt_tokens": 1000, "total_tokens": 4000}}
assert proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})[0] == 200  # 2550 + 300 + 7500 > 10000 after this one
status, body = proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})
assert status == 429 and body["error"]["code"] == "insufficient_quota", body
calls_before = len(google_calls)
assert proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})[0] == 429 and len(google_calls) == calls_before, "no Google call once the cap is reached"

print("  ok  once the cap is reached the proxy stops before calling Google")
google_reply.clear()
assert ai_set(tid, limit_usd=20)[0] == 200 and proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})[0] == 200

# ---------- 6. models ----------
assert ai_set(tid, model="gemini-3.5-flash-lite")[0] == 200 and env(slug)["AI_MODEL"] == "gemini-3.5-flash-lite"
assert ai_set(tid, model="gemini-3.5-flash")[0] == 400 and ai_set(tid, model="gemini-9")[0] == 400, "gemini-3.5-flash-lite is the only Gemini model"
assert ai.model_of(portal.db().get(f"tok#{tid}")) == "gemini-3.5-flash-lite" and gemini.models() == ["gemini-3.5-flash-lite"]
print("  ok  gemini-3.5-flash-lite is the one Gemini model")

# ---------- 7. off, revoke ----------
assert ai_set(tid, enabled=False)[0] == 200
status, body = proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})
assert status == 403 and body["error"]["code"] == "not_enabled" and "OPENAI_API_KEY" not in env(slug)
assert ai_set(tid, enabled=True)[0] == 200 and env(slug)["OPENAI_API_KEY"] == gkey, "the same key comes back"
assert proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})[0] == 200
assert call("POST", f"/api/admin/tokens/{tid}/revoke", {}, admin)[0] == 200
assert proxy(*CHAT, gkey, {"messages": [{"role": "user", "content": "x"}]})[1]["error"]["code"] == "token_inactive"
print("  ok  switching off or revoking stops the proxy at once; switching on again restores the same key")

# ---------- 8. moving a student between providers ----------
tid2, session2, slug2 = new_student("Bob")
assert ai_set(tid2, enabled=True, provider="openrouter")[0] == 200
orkey = router.by_name(f"student:{slug2}")
assert orkey and not orkey["disabled"]
deploy(session2, slug2)
assert ai_set(tid2, enabled=True)[0] == 200 and env(slug2)["OPENAI_API_KEY"] == orkey["key"]
status, body = ai_set(tid2, provider="gemini")
assert status == 200 and orkey["disabled"] is True, "the OpenRouter key is disabled when the student moves to Gemini"
assert body["token"]["ai"]["model"] == "gemini-3.5-flash-lite", "the old model id does not carry over"
assert env(slug2)["OPENAI_BASE_URL"] == PROXY + "/v1"
ai.sweep(now)
assert orkey["disabled"] is True, "the sweeper keeps it disabled"
status, body = ai_set(tid2, provider="openrouter")
assert status == 200 and orkey["disabled"] is False and env(slug2)["OPENAI_API_KEY"] == orkey["key"] and body["token"]["ai"]["model"] == "anthropic/claude-haiku-5.5"
status, body = proxy(*CHAT, stored(tid2)["gkey"], {"messages": [{"role": "user", "content": "x"}]})
assert status == 403 and body["error"]["code"] == "not_enabled", "a Gemini key does nothing for an OpenRouter student"
print("  ok  moving between providers swaps the environment, disables/re-enables the OpenRouter key, resets the model")

# ---------- 8b. switching to Gemini without a saved Google key is said plainly ----------
import types  # noqa: E402

real_boto3, real_secret = sys.modules.get("boto3"), dict(gemini._secret)


def _missing(*a, **k):
    raise RuntimeError("ResourceNotFoundException arn:aws:secretsmanager:us-east-1:1:secret:openrouter")


sys.modules["boto3"] = types.SimpleNamespace(client=lambda name, **k: types.SimpleNamespace(get_secret_value=_missing))
gemini._secret.update(value=None, at=0.0)
tid3, session3, slug3 = new_student("Carol")
status, body = ai_set(tid3, enabled=True, provider="gemini")
assert status == 503 and "secrets command" in json.dumps(body) and "arn:aws" not in json.dumps(body), (status, body)
sys.modules["boto3"] = real_boto3 if real_boto3 else sys.modules.pop("boto3", None)
gemini._secret.update(real_secret)
print("  ok  a Gemini switch without a saved Google key is a plain 503 instruction, with no AWS detail")

# ---------- 8c. several Google keys take turns; a refused key moves the call on; OpenRouter is the last way ----------
saved_secret, saved_transport, saved_turn = dict(gemini._secret), gemini.transport, dict(gemini._turn)
many = {"GOOGLE_API_KEY": "g-main", "GOOGLE_API_KEY_B": "g-bee", "GOOGLE_API_KEY_A": "g-ay", "OTHER_KEY": "nope", "OPENROUTER_API_KEY": "or-key", "GOOGLE_API_KEY_EMPTY": " "}
gemini._secret.update(value=many, at=10**12)
assert [n for n, _ in gemini.google_keys()] == ["GOOGLE_API_KEY", "GOOGLE_API_KEY_A", "GOOGLE_API_KEY_B"], "the main key, then the others by name; other names and empty values are ignored"
used = []
good = {"choices": [{"message": {"content": "ok"}}], "usage": {}}


def spread(url, headers, body):
    used.append(headers["Authorization"].split()[1])
    return 200, good


gemini.transport = spread
gemini._turn["n"] = 0
for _ in range(4):
    gemini.chat({"model": gemini.DEFAULT_MODEL, "messages": []})
assert used == ["g-main", "g-ay", "g-bee", "g-main"], used
print("  ok  the Google keys take turns (round robin)")

used.clear()
trace = []


def first_busy(url, headers, body):
    key = headers["Authorization"].split()[1]
    used.append(key)
    return (429, {"error": {"message": "quota for g-main"}}) if key == "g-main" else (200, good)


gemini.transport = first_busy
gemini._turn["n"] = 0
assert gemini.chat({"model": gemini.DEFAULT_MODEL, "messages": []}, trace=trace) == good and used == ["g-main", "g-ay"] and trace == ["GOOGLE_API_KEY", "GOOGLE_API_KEY_A"]
print("  ok  a key that answers 429 moves the same call to the next key; the trace holds names, not values")

used.clear()
trace.clear()


def all_busy(url, headers, body):
    used.append(url.split("/")[2] + " " + headers["Authorization"].split()[1])
    if "openrouter" in url:
        return 200, good
    return 503, {"error": {"message": "busy g-ay"}}


gemini.transport = all_busy
gemini._turn["n"] = 0
assert gemini.chat({"model": gemini.DEFAULT_MODEL, "messages": []}, trace=trace) == good
assert [u.split()[0] for u in used] == ["generativelanguage.googleapis.com"] * 3 + ["openrouter.ai"] and trace[-1] == "OPENROUTER_API_KEY"
sent = []
gemini.transport = lambda url, headers, body: (sent.append(body), (429, {}) if "google" in url else (200, good))[1]
gemini.chat({"model": gemini.DEFAULT_MODEL, "messages": []})
assert sent[-1]["model"] == "google/" + gemini.DEFAULT_MODEL, "OpenRouter is asked for the same model"
print("  ok  when every Google key is refused the call goes to OpenRouter with the same model")

gemini.transport = lambda url, headers, body: (400, {"error": {"message": "bad request g-main"}})
try:
    gemini.chat({"model": gemini.DEFAULT_MODEL, "messages": []})
    raise AssertionError("a bad request must raise")
except gemini.GeminiError as error:
    assert error.status == 400 and "g-main" not in str(error), "a bad request is not tried on another key, and no key shows in the message"
gemini.transport = lambda url, headers, body: (429, {"error": {"message": "slow down g-ay or-key"}})
try:
    gemini.chat({"model": gemini.DEFAULT_MODEL, "messages": []})
    raise AssertionError("everything refused must raise")
except gemini.GeminiError as error:
    assert error.status == 429 and "g-ay" not in str(error) and "or-key" not in str(error)
gemini._secret.update(value={k: v for k, v in many.items() if k != "OPENROUTER_API_KEY"}, at=10**12)
try:
    gemini.chat({"model": gemini.DEFAULT_MODEL, "messages": []})
    raise AssertionError("no fallback key must raise the last refusal")
except gemini.GeminiError as error:
    assert error.status == 429
print("  ok  a bad request goes no further; with every way refused the last refusal is raised; no key ever shows in a message")
gemini._secret.update(saved_secret)
gemini.transport = saved_transport
gemini._turn.update(saved_turn)

# ---------- 8d. Bedrock is a third choice: same proxy and key, its own models, its own price, no Google or OpenRouter call ----------
bedrock_asked = []


class FakeBedrock:
    def converse(self, **request):
        bedrock_asked.append(request)
        return {"output": {"message": {"content": [{"text": "Hello from Bedrock"}]}}, "usage": {"inputTokens": 1000, "outputTokens": 100}, "stopReason": "end_turn"}


bedrock.client_factory = FakeBedrock
tidb, sessionb, slugb = new_student("Bea")
status, body = ai_set(tidb, enabled=True, provider="bedrock")
assert status == 503 and "switched off" in body["error"] and stored(tidb).get("provider") != "bedrock" and not bedrock_asked, (status, body)
print("  ok  Bedrock switched off (the default): the teacher cannot choose it and nothing calls it")
os.environ.update(AI_BEDROCK_ENABLED="true")
assert ai_set(tidb, enabled=True, provider="bedrock", model="gemini-3.5-flash-lite")[0] == 400, "a Gemini model is not a Bedrock model"
status, body = ai_set(tidb, enabled=True, provider="bedrock")
view = body["token"]["ai"]
assert status == 200 and view["provider"] == "bedrock" and view["model"] == "claude-haiku-5-5" and view["bedrock_models"] == ["claude-haiku-5-5", "claude-sonnet-5-5"] and view["base_url"] == PROXY + "/v1", view
bkey = stored(tidb)["gkey"]
assert bkey.startswith("ga_") and not [c for c in router.calls if c[:2] == ("POST", "/keys") and slugb in json.dumps(c)], "a private proxy key, no OpenRouter key"
before = len(google_calls)
status, body = proxy(*CHAT, bkey, {"model": "whatever", "messages": [{"role": "system", "content": "rules"}, {"role": "user", "content": "hi"}], "max_tokens": 50})
assert status == 200 and body["choices"][0]["message"]["content"] == "Hello from Bedrock" and len(google_calls) == before, "answered by Bedrock, nothing reached Google"
assert bedrock_asked[-1]["modelId"] == "us.anthropic.claude-haiku-5-5" and bedrock_asked[-1]["inferenceConfig"]["maxTokens"] == 50 and bedrock_asked[-1]["system"] == [{"text": "rules"}], "the teacher's model is forced"
assert ai.gemini_used_micro(portal.db().get(f"tok#{tidb}"), now) == bedrock.cost_micro("claude-haiku-5-5", {"prompt_tokens": 1000, "completion_tokens": 100}) == 165, "1000 in at 0.11 + 100 out at 0.55 micro-dollars"
assert ai_set(tidb, model="claude-sonnet-5-5")[0] == 200 and proxy("GET", "/v1/models", bkey)[1]["data"][0] == {"id": "claude-sonnet-5-5", "object": "model", "owned_by": "amazon"}
assert ai_set(tidb, provider="gemini")[1]["token"]["ai"]["model"] == "gemini-3.5-flash-lite", "switching provider goes back to that provider's default model"
class Refused:
    def converse(self, **request):
        error = Exception("no")
        error.response = {"Error": {"Code": "AccessDeniedException", "Message": "arn:aws:iam::1:role/x"}}
        raise error
bedrock.client_factory = Refused
assert ai_set(tidb, provider="bedrock")[0] == 200
status, body = proxy(*CHAT, bkey, {"messages": [{"role": "user", "content": "x"}]})
assert status == 403 and "arn:aws" not in json.dumps(body), (status, body)
print("  ok  provider=bedrock (switch on): private key and the proxy, its own models and prices, no Google or OpenRouter call, no AWS detail in a refusal")
bedrock.client_factory = FakeBedrock
asked_before, before = len(bedrock_asked), len(google_calls)
os.environ.update(AI_BEDROCK_ENABLED="false")
item_b = portal.db().get(f"tok#{tidb}")
assert stored(tidb)["provider"] == "bedrock" and ai.provider(item_b) == "gemini" and ai.model_of(item_b) == "gemini-3.5-flash-lite", "a student set to Bedrock is answered by Gemini while it is off"
status, body = proxy(*CHAT, bkey, {"messages": [{"role": "user", "content": "hi"}]})
assert status == 200 and len(bedrock_asked) == asked_before and len(google_calls) > before, "the same private key works and Gemini answers"
assert proxy("GET", "/v1/models", bkey)[1]["data"][0]["owned_by"] == "google"
assert "bedrock" not in call("GET", "/api/student/me", session=sessionb)[1]["token"]["ai"]["providers"]
bedrock.client_factory = None
print("  ok  Bedrock switched off after use: the student keeps their key and Gemini answers; Bedrock is not offered")

# ---------- 8e. the shared router (AiRouterEnabled): Gemini busy, OpenRouter answers at its own price; the "no fallback" pin; the switch off is the old path ----------
saved_secret = dict(gemini._secret)
gemini._secret.update(value={"GOOGLE_API_KEY": GOOGLE_KEY, "OPENROUTER_API_KEY": "or-router-key-1"}, at=10**12)
os.environ.update(AI_ROUTER_ENABLED="true")
import ai_router  # noqa: E402
ai_router.rand = lambda: 0.0
asked_urls = []


def google_down(url, headers, body):
    asked_urls.append((url, body["model"]))
    if "openrouter" in url:
        return 200, {"choices": [{"message": {"role": "assistant", "content": "from openrouter"}}], "model": body["model"],
                     "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15, "cost": 0.000777}}
    return 503, {"error": {"message": "busy " + GOOGLE_KEY}}


gemini.transport = google_down
item_b = portal.db().get(f"tok#{tidb}")
spent_before = ai.gemini_used_micro(item_b, now)
status, body = proxy(*CHAT, bkey, {"messages": [{"role": "user", "content": "hi"}]})
assert status == 200 and body["choices"][0]["message"]["content"] == "from openrouter", (status, body)
assert [m for _, m in asked_urls] == [gemini.DEFAULT_MODEL, gemini.DEFAULT_MODEL, "google/" + gemini.DEFAULT_MODEL], asked_urls
assert ai.gemini_used_micro(item_b, now) - spent_before == 777, "counted at the price of the route that answered (OpenRouter's own figure)"
assert GOOGLE_KEY not in json.dumps(body)
pinned = portal.db().get(f"tok#{tidb}")
pinned["ai"] = {**pinned["ai"], "no_fallback": True}
portal.db().put(pinned)
asked_urls.clear()
status, body = proxy(*CHAT, bkey, {"messages": [{"role": "user", "content": "hi"}]})
assert status == 502 and all("openrouter" not in u for u, _ in asked_urls) and GOOGLE_KEY not in json.dumps(body), (status, body, asked_urls)
pinned["ai"] = {k: v for k, v in pinned["ai"].items() if k != "no_fallback"}
portal.db().put(pinned)
gemini.transport = lambda url, headers, body: (400, {"error": {"message": "bad"}})
asked_urls.clear()
assert proxy(*CHAT, bkey, {"messages": [{"role": "user", "content": "hi"}]})[0] == 400, "a refused request is not sent to a fallback"
os.environ.update(AI_ROUTER_ENABLED="false")
gemini.transport = fake_google
gemini._secret.update(saved_secret)
print("  ok  router on: Gemini busy, OpenRouter answers at its own price; the pin keeps the student's own choice; a 400 stops; no key in any answer")

# ---------- 9. nothing secret in any response ----------
blob = "\n".join(EXPOSED)
assert GOOGLE_KEY not in blob and "ga_" + slug + "." not in blob, "no key material in any teacher response"
listing = json.dumps(call("GET", "/api/admin/tokens", session=admin)[1])
assert GOOGLE_KEY not in listing and "gkey" not in listing and "ga_" + slug + "." not in listing
print("  ok  the teacher's API never shows the Google key or any student's proxy key")

os.environ.update(AI_GEMINI_ENABLED="false")
assert call("GET", "/api/student/me", session=session2)[1]["token"]["ai"]["providers"] == ["openrouter"]
print("test_ai_gemini.py: all passed")
