"""The public side of Studio chat on client sites (docs/SITE_CHAT.md): the only part of the platform the chat bubble on a client's site talks to.

  GET  /v1/chat.js                 the bubble (chat_widget.js), cached by the browser for an hour
  GET  /v1/chat/config?site=<s>    {enabled, title, greeting, lead_form, lines}; {"enabled": false} when the switch is off, no bot is chosen or the
                                   page's address is not the site's own
  POST /v1/chat                    one message {site, text, history, page} (JSON sent as text/plain, so the browser needs no preflight)

Its own API with a low throttle (template SiteChatApi) and its own function (CodeUri sitechat/), so a busy chat cannot slow the portal or the
Chatwoot webhook. It reads the project in the tokens table, reads the site's bot link and counts messages in the Chatwoot table, and asks the
Chatwoot worker for the answer (kind "site", the same path as Studio's test chat). A message's words are never logged: one line per message with
the site and an outcome code.
"""
import base64
import json
import os
import time

import site_chat as rules

_script = {}


def widget():
    if "text" not in _script:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "chat_widget.js"), encoding="utf8") as f:
            _script["text"] = f.read()
    return _script["text"]


def log(what, **details):
    """One structured line. Never pass a visitor's words, address or the page."""
    print(json.dumps({"site_chat": what, **details}))


class Deps:
    """What the handler needs from AWS, so the tests can put fakes here: `get_token(pk)`, `get_link(slug)`, `bump(key, ttl)` (a counter's new value)
    and `ask(event)` (the worker's answer)."""

    def __init__(self, get_token, get_link, bump, ask):
        self.get_token, self.get_link, self.bump, self.ask = get_token, get_link, bump, ask


def default_deps():
    import boto3
    dynamo = boto3.resource("dynamodb")
    tokens = dynamo.Table(os.environ["TOKENS_TABLE"])
    chat = dynamo.Table(os.environ["CHATWOOT_TABLE"])
    worker = boto3.client("lambda")

    def get_token(pk):
        return tokens.get_item(Key={"pk": pk}).get("Item")

    def get_link(slug):
        return chat.get_item(Key={"pk": f"site#{slug}"}).get("Item")

    def bump(key, ttl):
        result = chat.update_item(Key={"pk": key}, UpdateExpression="ADD #c :one SET #t = if_not_exists(#t, :ttl)", ExpressionAttributeNames={"#c": "count", "#t": "ttl"},
                                  ExpressionAttributeValues={":one": 1, ":ttl": int(ttl)}, ReturnValues="UPDATED_NEW")
        return int(result["Attributes"]["count"])

    def ask(event):
        answer = worker.invoke(FunctionName=os.environ["CHATWOOT_WORKER_FUNCTION"], InvocationType="RequestResponse", Payload=json.dumps(event).encode())
        if answer.get("FunctionError"):
            return {"error": "worker_error"}
        return json.loads(answer["Payload"].read() or b"{}")

    return Deps(get_token, get_link, bump, ask)


_deps = {}


def deps_now():
    if "value" not in _deps:
        _deps["value"] = default_deps()
    return _deps["value"]


def site_item(slug, deps):
    """The project behind a site name, or None (leads.site_item: slug#<slug> names the token, tok#<id> is the project)."""
    if not isinstance(slug, str) or not rules.SLUG_RE.match(slug):
        return None
    lock = deps.get_token(f"slug#{slug}") or {}
    tid = lock.get("token")
    item = deps.get_token(f"tok#{tid}") if isinstance(tid, str) and rules.TOKEN_ID_RE.match(tid) else None
    return item if isinstance(item, dict) and item.get("slug") == slug else None


def reply(status, body, origin=None, cache="no-store"):
    headers = {"content-type": "application/json", "cache-control": cache, "x-content-type-options": "nosniff", "vary": "Origin"}
    if origin:
        headers["access-control-allow-origin"] = origin
    return {"statusCode": status, "headers": headers, "body": json.dumps(body)}


def message(event, origin, ip, now, deps):
    """One POST /v1/chat: (response, site for the log, outcome code)."""
    lim = rules.limits()
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf8", "replace")
    if len(raw.encode("utf8")) > rules.MAX_BODY_BYTES:
        return reply(413, {"error": "The message is too large."}), "", "too_large"
    try:
        body = json.loads(raw)
    except ValueError:
        return reply(400, {"error": "Send the message as JSON."}), "", "bad_json"
    slug = body.get("site") if isinstance(body, dict) else None
    item = site_item(slug, deps)
    link = deps.get_link(slug) if item else None
    problem = rules.refusal(item, link, origin, now)
    if problem in ("no_site", "origin"):
        return reply(404, {"error": "Unknown site."}), (slug if item else ""), problem
    allowed = origin
    if problem:  # off, not active or no bot: the page may still carry the bubble for a moment (a cached page)
        return reply(200, {"reply": rules.LINES["off"], "route": "off", "lead": True}, allowed), slug, problem
    try:
        site, text, history, page = rules.clean_request(body, lim)
    except rules.Bad as bad:
        return reply(bad.status, {"error": str(bad)}, allowed), slug, bad.code
    if deps.bump(rules.visitor_key(site, ip, now), now + 2 * rules.HOUR) > lim["per_visitor_hour"]:
        return reply(200, {"reply": rules.LINES["limit"], "route": "limit", "lead": True}, allowed), site, "limit_visitor"
    if deps.bump(rules.day_key(site, now), now + 2 * rules.DAY) > lim["per_site_day"]:
        return reply(200, {"reply": rules.LINES["limit"], "route": "limit", "lead": True}, allowed), site, "limit_site"
    try:
        result = deps.ask(rules.worker_event(rules.clean_link(link), site, text, history, page))
    except Exception as error:
        log("worker_unavailable", site=site, error=type(error).__name__)
        result = None
    answer, outcome = rules.answer_of(result)
    return reply(200, answer, allowed), site, outcome


def handler(event, context=None, now=None, deps=None):
    now = int(now if now is not None else time.time())
    http = (event.get("requestContext") or {}).get("http") or {}
    method, path = http.get("method", ""), event.get("rawPath", "")
    headers = {str(k).lower(): v for k, v in (event.get("headers") or {}).items()}
    origin = str(headers.get("origin") or "")
    if (method, path) == ("GET", "/v1/chat.js"):
        return {"statusCode": 200, "body": widget(),
                "headers": {"content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", "access-control-allow-origin": "*",
                            "x-content-type-options": "nosniff"}}
    if method == "OPTIONS":
        return {"statusCode": 204, "body": "", "headers": {"access-control-allow-origin": origin or "*", "access-control-allow-methods": "GET, POST",
                                                              "access-control-allow-headers": "content-type", "access-control-max-age": "600", "vary": "Origin"}}
    deps = deps or deps_now()
    if (method, path) == ("GET", "/v1/chat/config"):
        slug = (event.get("queryStringParameters") or {}).get("site", "")
        item = site_item(slug, deps)
        if rules.refusal(item, deps.get_link(slug) if item else None, origin, now):
            return reply(200, {"enabled": False})
        return reply(200, rules.public_config(item), origin, cache="public, max-age=300")
    if (method, path) == ("POST", "/v1/chat"):
        try:
            response, site, outcome = message(event, origin, http.get("sourceIp", ""), now, deps)
        except Exception as error:  # a table or the network failed: the visitor gets a plain line, the log gets the error's type (never its text)
            log("failed", error=type(error).__name__)
            return reply(200, {"reply": rules.LINES["error"], "route": "error"})
        log("message", site=site or "", outcome=outcome)
        return response
    return reply(404, {"error": "Not found."})
