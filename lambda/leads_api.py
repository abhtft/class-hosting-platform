"""The public side of lead analytics (docs/LEADS.md): the only part of the platform a site visitor's browser talks to for leads.

  GET  /v1/lead.js           the lead card script (lead_widget.js), cached by the browser for an hour
  GET  /v1/config?site=<s>   the card's texts and trigger for one site; {"enabled": false} when the teacher has not switched it on
  POST /v1/lead              one form (JSON sent as text/plain, so the browser needs no preflight); checked by leads.accept
  POST /v1/tap               one tap on a call, WhatsApp or e-mail link (lead_taps.count); always answered 204, counted or not
  GET  /v1/meta              Meta's webhook setup check (leads_meta.py); 404 unless the stack has LeadsMetaEnabled='true'
  POST /v1/meta              a Meta lead ad notice, signed with the app secret; each lead is read from Meta and kept (leads_meta.py)
  GET, POST /v1/call/<key>   one phone call, told by the phone provider after it ended (leads_calls.py); 404 unless LeadsCallsEnabled='true' and the key fits
  (direct invoke)            a lead from a business's chat agent, sent by the chat worker (leads_chat.py); an entry of a site's own form, sent by the
                             storage function; the owner's import of old enquiries (lead_intake.py). Not reachable over HTTP

Its own API with a low throttle (template LeadsApi), so a flood of fake forms cannot slow the portal. It reads the tokens table and writes only
to the leads table. A form's contents are never logged: one line per form with the site and an outcome code.
"""
import base64
import json
import os
import time

import lead_intake
import lead_taps
import leads
import leads_calls
import leads_chat
import leads_meta
import portal

_script = {}


def widget():
    if "text" not in _script:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "lead_widget.js"), encoding="utf8") as f:
            _script["text"] = f.read()
    return _script["text"]


def reply(status, body, origin=None, cache="no-store"):
    headers = {"content-type": "application/json", "cache-control": cache, "x-content-type-options": "nosniff", "vary": "Origin"}
    if origin:
        headers["access-control-allow-origin"] = origin
    return {"statusCode": status, "headers": headers, "body": json.dumps(body)}


def handler(event, context=None, now=None):
    now = int(now if now is not None else time.time())
    if leads_chat.is_chat_event(event):  # a direct invoke from the chat worker (Studio's save_lead tool), never an HTTP request
        try:
            return leads_chat.handle(event, now)
        except Exception:  # noqa: BLE001 -- the worker only needs to know it was not kept
            portal.log("lead_chat", outcome="error")
            return {"outcome": "error"}
    if lead_intake.is_intake_event(event):  # a direct invoke from the storage function (a site's own form) or the owner's import command
        try:
            return lead_intake.handle(event, now)
        except Exception as error:  # noqa: BLE001 -- the site keeps its own entry; the import command says it failed
            portal.log("lead_intake", outcome="error", error=type(error).__name__)
            return {"ok": False, "outcome": "error", "error": "The leads function could not do it. Its log has the reason."}
    import lead_sync
    if lead_sync.is_next_step_event(event):  # a direct invoke from the portal: a lead reached its site's next-step status (Studio 2.0 Phase 3b)
        try:
            return lead_sync.handle_next_step(event, now)
        except Exception:  # noqa: BLE001 -- the portal does not wait for an answer
            portal.log("next_step", outcome="error")
            return {"outcome": "error"}
    http = (event.get("requestContext") or {}).get("http") or {}
    method, path = http.get("method", ""), event.get("rawPath", "")
    headers = {str(k).lower(): v for k, v in (event.get("headers") or {}).items()}
    origin = str(headers.get("origin") or "")
    try:
        if (method, path) == ("GET", "/v1/lead.js"):
            return {"statusCode": 200, "body": widget(),
                    "headers": {"content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=300",
                                "access-control-allow-origin": "*", "x-content-type-options": "nosniff"}}
        if method == "OPTIONS":
            return {"statusCode": 204, "body": "", "headers": {"access-control-allow-origin": origin or "*", "access-control-allow-methods": "GET, POST",
                                                                  "access-control-allow-headers": "content-type", "access-control-max-age": "600", "vary": "Origin"}}
        if (method, path) == ("GET", "/v1/config"):
            item = leads.site_item((event.get("queryStringParameters") or {}).get("site", ""))
            if not item or origin.lower() not in leads.allowed_origins(item):
                return reply(200, {"enabled": False})
            return reply(200, leads.public_config(item, now), origin, cache="public, max-age=300")
        if (method, path) == ("POST", "/v1/tap"):
            return tap(event, origin, http.get("sourceIp", ""), now)
        if path == "/v1/meta" and method in ("GET", "POST"):
            return meta(method, event, headers, now)
        if path.startswith("/v1/call/") and method in ("GET", "POST"):
            return call(event, path[len("/v1/call/"):], now)
        if (method, path) == ("POST", "/v1/lead"):
            raw = event.get("body") or ""
            if event.get("isBase64Encoded"):
                raw = base64.b64decode(raw).decode("utf8", "replace")
            if len(raw.encode("utf8")) > leads.MAX_BODY_BYTES:
                return reply(413, {"error": "The form is too large."})
            try:
                body = json.loads(raw)
            except ValueError:
                return reply(400, {"error": "Send the form as JSON."})
            slug = body.get("site") if isinstance(body, dict) else None
            item = leads.site_item(slug)
            status, data, outcome = leads.accept(item, body, origin, http.get("sourceIp", ""), now)
            portal.log("lead_form", slug=slug if item else "", outcome=outcome)
            allowed = origin if item and origin.lower() in leads.allowed_origins(item) else None
            return reply(status, data, allowed)
        return reply(404, {"error": "Not found."})
    except portal.PortalError as e:
        return reply(e.status, {"error": str(e)})


def tap(event, origin, ip, now):
    """One tap. A refused, unknown or broken one is answered like a counted one, so a script learns nothing and the page never waits for a reason."""
    outcome, slug = "shape", ""
    try:
        raw = event.get("body") or ""
        raw = base64.b64decode(raw).decode("utf8", "replace") if event.get("isBase64Encoded") else raw
        body = json.loads(raw) if len(raw.encode("utf8")) <= leads.MAX_BODY_BYTES else None
        if isinstance(body, dict):
            item = leads.site_item(body.get("site"))
            slug = item["slug"] if item else ""
            outcome = lead_taps.count(item, body, origin, ip, now)
    except ValueError:
        pass
    except Exception as error:  # noqa: BLE001 -- a tap is a number: losing one must not raise the alarm for lost enquiries
        outcome = f"error_{type(error).__name__}"
    portal.log("lead_tap", slug=slug, outcome=outcome)
    return {"statusCode": 204, "body": "", "headers": {"cache-control": "no-store", "access-control-allow-origin": origin or "*", "vary": "Origin"}}


def call(event, key, now):
    """One phone call from the provider. A wrong key and a platform without the feature answer alike. The path holds the key, so it is never logged."""
    if not leads_calls.enabled():
        return reply(404, {"error": "Not found."})
    try:
        line = leads_calls.line_for(key.rstrip("/"), leads_calls.config(now))
    except Exception as error:  # noqa: BLE001 -- a missing or broken secret: the log says which
        portal.log("lead_call", outcome="secret", error=type(error).__name__)
        return reply(503, {"error": "Not ready."})
    if not line:
        portal.log("lead_call", outcome="key")
        return reply(404, {"error": "Not found."})
    raw = event.get("body") or ""
    raw = base64.b64decode(raw).decode("utf8", "replace") if event.get("isBase64Encoded") else raw
    if len(raw.encode("utf8")) > leads.MAX_BODY_BYTES * 8:
        return reply(413, {"error": "Too large."})
    slug, outcome = leads_calls.handle(line, leads_calls.read_fields(event.get("queryStringParameters"), raw), now)
    portal.log("lead_call", slug=slug, outcome=outcome)
    return reply(200, {"ok": True})


def meta(method, event, headers, now):
    """Meta lead ads (leads_meta.py). Not found while the stack has no Meta secret, so the address gives nothing away."""
    if not leads_meta.enabled():
        return reply(404, {"error": "Not found."})
    try:
        cfg = leads_meta.config(now)
    except Exception as error:  # a missing or broken secret: Meta retries; the log says which
        portal.log("lead_meta", outcome="secret", error=type(error).__name__)
        return reply(503, {"error": "Not ready."})
    if method == "GET":
        challenge = leads_meta.verify_challenge(event.get("queryStringParameters"), cfg)
        portal.log("lead_meta", outcome="verified" if challenge else "verify_refused")
        if challenge is None:
            return reply(403, {"error": "Forbidden."})
        return {"statusCode": 200, "body": challenge, "headers": {"content-type": "text/plain", "cache-control": "no-store"}}
    raw = event.get("body") or ""
    raw = base64.b64decode(raw) if event.get("isBase64Encoded") else raw.encode("utf8")
    if len(raw) > leads.MAX_BODY_BYTES * 8:
        return reply(413, {"error": "Too large."})
    status, results = leads_meta.handle_notice(raw, headers, now, cfg)
    for site, outcome in results or [("", "empty")]:
        portal.log("lead_meta", slug=site, outcome=outcome)
    return reply(status, {"ok": status == 200})
