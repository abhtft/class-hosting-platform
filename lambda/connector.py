"""Claude connector (docs/notes/CLAUDE-CONNECTOR-PLAN.md): a student adds the portal to Claude as a custom connector.

Served by the portal function, through the portal's CloudFront address only:
  sign-in (OAuth 2.1 with PKCE)   /.well-known/oauth-*   /oauth/register   /oauth/authorize   /oauth/token
  tools (MCP, Streamable HTTP)    /mcp                   stateless, plain JSON replies, no server sessions

The student types the portal token on /oauth/authorize, never in a chat. Claude receives its own tokens: a signed access token
that names the site (checked against the live token record on every call) and a one-use refresh token. No tool takes a site name:
the sign-in decides the site. Off unless the stack parameter ConnectorEnabled is 'true'.
Phase P2 (connector_site.py) adds reading, saving, publishing to the preview and undo for a plain-pages site.
"""
import base64
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import time
import traceback
from urllib.parse import parse_qs, urlencode, urlsplit

import platform_settings
import portal
import trusted_ip

ACCESS_SECONDS = platform_settings.minutes("connector.accessMinutes")
REFRESH_SECONDS = platform_settings.value("connector.refreshDays") * portal.DAY
CODE_SECONDS = platform_settings.minutes("connector.codeMinutes")
MAX_WRONG_TOKENS = platform_settings.value("connector.maxWrongTokens")

PROTOCOL_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")  # newest first
CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback"  # claude.ai, the desktop app and the phone apps
LOOPBACK_HOSTS = ("localhost", "127.0.0.1")  # Claude Code listens on a port it picks
ALLOWED_ORIGINS = ("https://claude.ai", "https://claude.com")
HOST_RE = re.compile(r"^[a-z0-9.-]{4,253}$")
PKCE_RE = re.compile(r"^[A-Za-z0-9._~-]{43,128}$")
SCOPE = "site"

INSTRUCTIONS = (
    "This connector is the student's own website on their class hosting platform. Start with site_status: it gives the addresses, the "
    "limits, whether preview sites are on, and whether a Python backend is switched on. "
    "The site is plain pages: HTML, CSS and JavaScript in text files, with index.html as the front page. No React, no build step, no "
    "pictures (the student uploads those in the portal and you link them). "
    "When site_status says Backend is switched on, you can also save a Python 3.12 backend in backend/app.py (defining handler(event, context) "
    "using class_app.App() -> app.handle(event), class_ai.ask, class_storage, class_log, and standard library only — helpers are bundled "
    "automatically on publish) and call backend_logs to inspect /api/... logs and errors. "
    "Before changing a site, call list_files and read the files you will change, because the student may have changed them in another "
    "chat. Save with save_files: saving publishes nothing. "
    "Publish only after the student says yes to it in this chat, then call publish with student_said_yes: true. When previews are on, "
    "publishing goes to the preview address and the student presses Make live in the portal; when previews are off, publishing updates "
    "the live site directly. undo brings back the previous chat publish, also only after the student says yes. "
    "If a tool says the site or preview came from somewhere else, tell the student and ask before using replace_other. "
    "Never ask the student for their portal token. "
    "When the teacher has the lead card on, the platform adds an Enquire button and form to every page by itself. To place it in the "
    "layout, give any button or link the attribute data-class-enquire (its value, such as a course or trip name, fills the form), for "
    "example <a href=\"contact.html\" data-class-enquire=\"Spiti trip\">Enquire</a>: it opens the platform's form, the floating button "
    "then stays away on that page, and the link still works while the card is off. Prefer it to a new enquiry form of your own, whose "
    "enquiries never reach the teacher's Leads tab."
)

_YES = {"type": "boolean", "description": "true only after the student said yes to this in the chat."}
TOOLS = [{
    "name": "site_status",
    "title": "Site status",
    "description": "The signed-in student's website: its live and preview addresses, whether the token is active, when it expires, the "
                   "last publish, the saved draft, the limits for a chat-built site and the Python backend state.",
    "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    "annotations": {"readOnlyHint": True, "openWorldHint": False},
}, {
    "name": "list_files",
    "title": "List saved files",
    "description": "The files saved in the site's draft, with their sizes. Call it before reading or changing anything.",
    "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    "annotations": {"readOnlyHint": True, "openWorldHint": False},
}, {
    "name": "read_file",
    "title": "Read a saved file",
    "description": "The text of one saved file, such as index.html or css/style.css.",
    "inputSchema": {"type": "object", "properties": {"path": {"type": "string", "description": "The file's path, as list_files shows it."}},
                    "required": ["path"], "additionalProperties": False},
    "annotations": {"readOnlyHint": True, "openWorldHint": False},
}, {
    "name": "save_files",
    "title": "Save files",
    "description": "Add or replace text files in the site's draft (including backend/app.py when Backend is switched on), and delete files "
                   "from it. Each file is sent whole. Nothing is published: the draft keeps every earlier version for the teacher.",
    "inputSchema": {"type": "object", "properties": {
        "files": {"type": "array", "description": "Files to add or replace.", "items": {"type": "object", "properties": {
            "path": {"type": "string", "description": "A relative path such as index.html, about.html or css/style.css."},
            "content": {"type": "string", "description": "The whole file, as text."}}, "required": ["path", "content"], "additionalProperties": False}},
        "delete": {"type": "array", "description": "Paths to delete from the draft.", "items": {"type": "string"}},
    }, "additionalProperties": False},
    "annotations": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
}, {
    "name": "publish",
    "title": "Publish the site",
    "description": "Publish the saved draft (and backend/app.py when present) to the preview address, or directly to the live site when "
                   "previews are off. Only after the student says yes.",
    "inputSchema": {"type": "object", "properties": {
        "student_said_yes": _YES,
        "replace_other": {"type": "boolean", "description": "true only after the student agreed to replace a site published from "
                                                            "somewhere else (a tool answer says when)."},
    }, "required": ["student_said_yes"], "additionalProperties": False},
    "annotations": {"readOnlyHint": False, "destructiveHint": True, "idempotentHint": False, "openWorldHint": True},
}, {
    "name": "undo",
    "title": "Undo the last publish",
    "description": "Bring back the version the previous chat publish showed, on the site/preview and in the saved draft. One step back. Only "
                   "after the student says yes.",
    "inputSchema": {"type": "object", "properties": {"student_said_yes": _YES}, "required": ["student_said_yes"], "additionalProperties": False},
    "annotations": {"readOnlyHint": False, "destructiveHint": True, "idempotentHint": False, "openWorldHint": True},
}, {
    "name": "backend_logs",
    "title": "Read backend logs",
    "description": "Recent log lines and errors from this site's Python backend (secrets masked). Use after testing /api/... routes.",
    "inputSchema": {"type": "object", "properties": {
        "minutes": {"type": "integer", "description": "Minutes back to check (1 to 60, default 15)."},
        "limit": {"type": "integer", "description": "Maximum log lines to return (1 to 100, default 50)."},
        "errors_only": {"type": "boolean", "description": "true to show only errors and tracebacks."},
    }, "additionalProperties": False},
    "annotations": {"readOnlyHint": True, "openWorldHint": False},
}]


class OAuthError(Exception):
    def __init__(self, code, description, status=400):
        super().__init__(description)
        self.code, self.status = code, status


def is_connector_path(path):
    return path == "/mcp" or path.startswith("/oauth/") or path.startswith("/.well-known/oauth-")


def enabled():
    return os.environ.get("CONNECTOR_ENABLED", "") == "true"


# ---------- requests and replies ----------
def base_url(event):
    """The public address of the portal. CloudFront passes the host the student used; it is trusted only with the origin secret."""
    headers = trusted_ip.lower_headers(event)
    host = str(headers.get("x-viewer-host", "")).strip().lower()
    if trusted_ip.origin_ok(headers) and HOST_RE.match(host):
        return f"https://{host}"
    return None


def respond(status, body="", content_type=None, headers=None):
    all_headers = {"cache-control": "no-store", **(headers or {})}
    if content_type:
        all_headers["content-type"] = content_type
    return {"statusCode": status, "headers": all_headers, "body": body}


def json_reply(status, data, headers=None):
    return respond(status, json.dumps(data), "application/json", headers)


def raw_body(event):
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8", "replace")
    return raw


def form_body(event):
    return {k: v[0] for k, v in parse_qs(raw_body(event), keep_blank_values=True).items()}


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def log(what, event, **details):
    """Structured line per step. Never pass a token, a code, a verifier or what the student typed."""
    portal.log(what, request_id=(event.get("requestContext") or {}).get("requestId", ""), **details)


# ---------- clients (Dynamic Client Registration, kept inside the client id itself: nothing is stored) ----------
def allowed_redirect(uri):
    if uri == CLAUDE_REDIRECT:
        return True
    parts = urlsplit(uri)
    return parts.scheme == "http" and parts.hostname in LOOPBACK_HOSTS and parts.path == "/callback" and not parts.query and not parts.fragment


def same_redirect(registered, given):
    if registered == given:
        return True
    a, b = urlsplit(registered), urlsplit(given)  # a loopback address matches on any port
    return a.hostname in LOOPBACK_HOSTS and (a.scheme, a.hostname, a.path) == (b.scheme, b.hostname, b.path) and not b.query


def _client_signature(payload):
    return portal.b64(hmac.new(portal.signing_key("connector-client"), payload.encode(), hashlib.sha256).digest())


def register(event):
    try:
        body = json.loads(raw_body(event) or "{}")
    except ValueError:
        raise OAuthError("invalid_client_metadata", "The body must be JSON.")
    uris = body.get("redirect_uris") if isinstance(body, dict) else None
    if not isinstance(uris, list) or not 1 <= len(uris) <= 5 or not all(isinstance(u, str) and len(u) <= 300 for u in uris):
        raise OAuthError("invalid_redirect_uri", "redirect_uris must list 1 to 5 addresses.")
    refused = [u for u in uris if not allowed_redirect(u)]
    if refused:
        log("connector_register_refused", event, redirect_uris=refused)
        raise OAuthError("invalid_redirect_uri", "This platform accepts only Claude's own return addresses.")
    payload = portal.b64(json.dumps({"r": uris}).encode())
    log("connector_registered", event, redirect_uris=uris)
    return json_reply(201, {
        "client_id": f"{payload}.{_client_signature(payload)}", "client_id_issued_at": int(time.time()), "redirect_uris": uris,
        "token_endpoint_auth_method": "none", "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
    })


def client_redirects(client_id):
    payload, _, signature = (client_id or "").partition(".")
    if not payload or not hmac.compare_digest(signature.encode(), _client_signature(payload).encode()):
        raise OAuthError("invalid_client", "Unknown client. Remove the connector in Claude and add it again.")
    return json.loads(portal.unb64(payload))["r"]


# ---------- the sign-in page ----------
PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect your site to Claude</title><style>
body{font-family:system-ui,sans-serif;background:#f4f5f7;color:#1c1e21;margin:0;padding:24px}
main{max-width:420px;margin:8vh auto;background:#fff;border:1px solid #dcdfe4;border-radius:12px;padding:24px}
h1{font-size:1.25rem;margin:0 0 12px}p{line-height:1.5}label{display:block;font-weight:600;margin:16px 0 6px}
input[type=password]{box-sizing:border-box;width:100%;padding:12px;font-size:16px;border:1px solid #9aa0a8;border-radius:8px}
button{margin-top:16px;width:100%;min-height:44px;font-size:16px;border:0;border-radius:8px;background:#1d4ed8;color:#fff}
.error{color:#b00020;font-weight:600}.note{color:#555;font-size:.9rem}
</style></head><body><main>__CONTENT__</main></body></html>"""

PAGE_HEADERS = {
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
}


def page(status, content):
    return respond(status, PAGE.replace("__CONTENT__", content), "text/html; charset=utf-8", PAGE_HEADERS)


def sign_in_form(params, error=""):
    hidden = "".join(
        f'<input type="hidden" name="{name}" value="{html.escape(params.get(name, ""), quote=True)}">'
        for name in ("response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "resource"))
    message = f'<p class="error">{html.escape(error)}</p>' if error else ""
    return page(200, (
        "<h1>Connect your site to Claude</h1><p>Claude will be able to read and save your site's files and publish them to your preview. Only you can make it live, in the portal.</p>"
        f'{message}<form method="post" action="/oauth/authorize" autocomplete="off">{hidden}'
        '<label for="token">Your class token</label><input id="token" name="token" type="password" required autofocus>'
        '<button type="submit">Connect</button></form>'
        '<p class="note">Type the token only on this page. Never paste it into a chat.</p>'))


def redirect_back(redirect_uri, **fields):
    separator = "&" if urlsplit(redirect_uri).query else "?"
    return respond(302, headers={"location": redirect_uri + separator + urlencode({k: v for k, v in fields.items() if v})})


def check_authorize(params, base, event):
    """Validate an authorization request. Returns None, or the reply that ends it. A wrong client or return address is shown on the
    page and never redirected to."""
    redirect_uri = params.get("redirect_uri", "")
    try:
        registered = client_redirects(params.get("client_id", ""))
    except OAuthError as e:
        log("connector_authorize_refused", event, reason="client")
        return page(400, f'<h1>This link does not work</h1><p class="error">{html.escape(str(e))}</p>')
    if not allowed_redirect(redirect_uri) or not any(same_redirect(r, redirect_uri) for r in registered):
        log("connector_authorize_refused", event, reason="redirect_uri", redirect_uri=redirect_uri[:300])
        return page(400, '<h1>This link does not work</h1><p class="error">The return address is not Claude\'s.</p>')
    state = params.get("state", "")
    if params.get("response_type") != "code" or params.get("code_challenge_method") != "S256" \
            or not PKCE_RE.match(params.get("code_challenge", "")):
        return redirect_back(redirect_uri, error="invalid_request", state=state)
    if params.get("resource") and params["resource"].rstrip("/") != f"{base}/mcp":
        return redirect_back(redirect_uri, error="invalid_target", state=state)
    return None


def authorize(event, method, base, now):
    params = form_body(event) if method == "POST" else dict(event.get("queryStringParameters") or {})
    ended = check_authorize(params, base, event)
    if ended:
        return ended
    if method == "GET":
        return sign_in_form(params)

    attempts_key = f"fail#oauth#{portal.client_ip(event)}#{now // portal.LOCKOUT_SECONDS}"
    if (portal.db().get(attempts_key) or {}).get("count", 0) >= MAX_WRONG_TOKENS:
        log("connector_sign_in_locked", event)
        return sign_in_form(params, "Too many wrong tokens from this network. Try again in a few minutes.")
    try:
        item, subject, _ = portal.token_owner(params.get("token", "").strip(), now)
    except portal.PortalError as e:
        portal.db().counter_add(attempts_key, ttl=now + 2 * portal.LOCKOUT_SECONDS, now=now)
        log("connector_sign_in_failed", event)
        return sign_in_form(params, str(e))
    if portal.status_of(item, now) != "active":
        log("connector_sign_in_inactive", event, slug=item["slug"])
        return sign_in_form(params, "Your token has expired. Ask your teacher to renew it.")

    code = secrets.token_urlsafe(32)
    portal.db().put({
        "pk": f"oac#{digest(code)}", "subject": subject, "client": digest(params["client_id"]), "redirect": params["redirect_uri"],
        "challenge": params["code_challenge"], "expires_at": now + CODE_SECONDS, "ttl": now + 2 * CODE_SECONDS,
    })
    log("connector_sign_in", event, slug=item["slug"])
    return redirect_back(params["redirect_uri"], code=code, state=params.get("state", ""))


# ---------- tokens ----------
def spend(kind, value, now, lifetime):
    """The stored grant for a one-use code or refresh token, removed as it is taken. Two requests can never both get it."""
    key = f"{kind}#{digest(value)}"
    grant = portal.db().get(key)
    if not grant or grant["expires_at"] <= now:
        raise OAuthError("invalid_grant", "This sign-in has expired. Connect again.")
    if portal.db().counter_add(f"used#{key}", limit=1, ttl=now + lifetime, now=now) is None:
        raise OAuthError("invalid_grant", "This sign-in was already used. Connect again.")
    portal.db().delete(key)
    return grant


def live_site(subject, now):
    try:
        item = portal.site_for_subject(subject, now)
    except portal.PortalError as e:
        raise OAuthError("invalid_grant", str(e))
    if portal.status_of(item, now) != "active":
        raise OAuthError("invalid_grant", "Your token has expired. Ask your teacher to renew it.")
    return item


def issue(subject, client, now):
    refresh = secrets.token_urlsafe(32)
    portal.db().put({"pk": f"ort#{digest(refresh)}", "subject": subject, "client": client,
                     "expires_at": now + REFRESH_SECONDS, "ttl": now + REFRESH_SECONDS})
    return json_reply(200, {
        "access_token": portal.sign_session("connector", subject, ACCESS_SECONDS, now), "token_type": "Bearer",
        "expires_in": ACCESS_SECONDS, "refresh_token": refresh, "scope": SCOPE,
    })


def token(event, base, now):
    form = form_body(event)
    kind = form.get("grant_type", "")
    client = digest(form.get("client_id", ""))
    if form.get("resource") and form["resource"].rstrip("/") != f"{base}/mcp":
        raise OAuthError("invalid_target", "This sign-in is only for this platform.")
    if kind == "authorization_code":
        grant = spend("oac", form.get("code", ""), now, CODE_SECONDS)
        verifier = form.get("code_verifier", "")
        proof = portal.b64(hashlib.sha256(verifier.encode()).digest())
        if grant["client"] != client or grant["redirect"] != form.get("redirect_uri", "") or not PKCE_RE.match(verifier) \
                or not hmac.compare_digest(proof.encode(), grant["challenge"].encode()):
            raise OAuthError("invalid_grant", "This sign-in does not match. Connect again.")
    elif kind == "refresh_token":
        grant = spend("ort", form.get("refresh_token", ""), now, REFRESH_SECONDS)
        if grant["client"] != client:
            raise OAuthError("invalid_grant", "This sign-in does not match. Connect again.")
    else:
        raise OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.")
    item = live_site(grant["subject"], now)
    log("connector_token", event, grant=kind, slug=item["slug"])
    return issue(grant["subject"], client, now)


# ---------- discovery ----------
def resource_metadata(base):
    return {"resource": f"{base}/mcp", "authorization_servers": [base], "scopes_supported": [SCOPE],
            "bearer_methods_supported": ["header"], "resource_name": "Class site"}


def server_metadata(base):
    return {
        "issuer": base, "authorization_endpoint": f"{base}/oauth/authorize", "token_endpoint": f"{base}/oauth/token",
        "registration_endpoint": f"{base}/oauth/register", "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"], "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"], "scopes_supported": [SCOPE, "offline_access"],
    }


# ---------- MCP ----------
def challenge(base, error=""):
    value = f'Bearer resource_metadata="{base}/.well-known/oauth-protected-resource"'
    if error:
        value += f', error="{error}"'
    return json_reply(401, {"error": "Sign in to use this connector."}, {"www-authenticate": value})


def rpc_result(request_id, result):
    return json_reply(200, {"jsonrpc": "2.0", "id": request_id, "result": result})


def rpc_error(request_id, code, message, status=200):
    return json_reply(status, {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}})


def site_status(item, now, site_url):
    import backends
    day = lambda seconds: time.strftime("%Y-%m-%d", time.gmtime(seconds))  # noqa: E731
    last = item.get("last_deploy_at")
    lines = [
        f"Site name: {item['slug']}",
        f"Site address: {site_url(portal.public_slug(item))}",
        f"Token: {portal.status_of(item, now)}, expires on {day(item['expires_at'])} (UTC)",
        f"Last publish: {day(last) + ' (UTC)' if last else 'never'}",
        f"Backend: {'switched on' if backends.settings(item).get('enabled') else 'not switched on'} by the teacher",
    ]
    import connector_site
    return "\n".join(lines + connector_site.status_lines(item, now))


def call_tool(item, now, site_url, name, args, base=""):
    """One tool call. A refusal is a tool result with isError (Claude reads it and tells the student), never a protocol error."""
    import connector_site
    connector_site.portal_base = base
    try:
        if name == "site_status":
            text = site_status(item, now, site_url)
        else:
            text = connector_site.TOOLS[name](item, now, args)
        return {"content": [{"type": "text", "text": text}], "isError": False}
    except portal.PortalError as e:
        return {"content": [{"type": "text", "text": str(e)}], "isError": True}


def mcp(event, method, base, now, site_url):
    headers = event.get("headers") or {}
    origin = headers.get("origin", "")
    if origin and origin not in ALLOWED_ORIGINS and origin != base:
        log("connector_origin_refused", event, origin=origin[:200])
        return json_reply(403, {"error": "This origin is not allowed."})
    if not headers.get("authorization", ""):
        return challenge(base)
    try:
        item = live_site(portal.verify_session_data("connector", event, now)["s"], now)
    except (portal.PortalError, OAuthError):
        log("connector_access_refused", event)
        return challenge(base, "invalid_token")
    if method != "POST":
        return respond(405, headers={"allow": "POST"})
    version = headers.get("mcp-protocol-version", "")
    if version and version not in PROTOCOL_VERSIONS:
        return json_reply(400, {"error": "Unsupported MCP protocol version."})
    try:
        message = json.loads(raw_body(event))
    except ValueError:
        return rpc_error(None, -32700, "The body is not JSON.", status=400)
    if not isinstance(message, dict):
        return rpc_error(None, -32600, "Send one JSON-RPC message at a time.", status=400)
    if "id" not in message or "method" not in message:  # a notification or a reply from the client: nothing to answer
        return respond(202)
    request_id, name = message["id"], message["method"]
    params = message.get("params") if isinstance(message.get("params"), dict) else {}
    log("connector_call", event, method=str(name)[:60], slug=item["slug"])
    if name == "initialize":
        wanted = params.get("protocolVersion")
        return rpc_result(request_id, {
            "protocolVersion": wanted if wanted in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
            "capabilities": {"tools": {}}, "serverInfo": {"name": "class-site", "title": "Class site", "version": "0.2.0"},
            "instructions": INSTRUCTIONS,
        })
    if name == "ping":
        return rpc_result(request_id, {})
    if name == "tools/list":
        return rpc_result(request_id, {"tools": TOOLS})
    if name == "tools/call":
        tool = params.get("name")
        if tool not in {t["name"] for t in TOOLS}:
            return rpc_error(request_id, -32602, "Unknown tool.")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        log("connector_tool", event, tool=tool, slug=item["slug"])
        return rpc_result(request_id, call_tool(item, now, site_url, tool, args, base=base))
    return rpc_error(request_id, -32601, "Method not found.")


# ---------- routing ----------
def handle(event, site_url, now=None):
    now = int(now if now is not None else time.time())
    method = event["requestContext"]["http"]["method"]
    path = event.get("rawPath", "")
    base = base_url(event)
    if not enabled() or not base:
        return json_reply(404, {"error": "Not found."})
    try:
        if path == "/mcp":
            return mcp(event, method, base, now, site_url)
        if method == "GET" and path in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"):
            return json_reply(200, resource_metadata(base))
        if method == "GET" and path == "/.well-known/oauth-authorization-server":
            return json_reply(200, server_metadata(base))
        if method == "POST" and path == "/oauth/register":
            return register(event)
        if method in ("GET", "POST") and path == "/oauth/authorize":
            return authorize(event, method, base, now)
        if method == "POST" and path == "/oauth/token":
            return token(event, base, now)
        return json_reply(404, {"error": "Not found."})
    except OAuthError as e:
        log("connector_oauth_error", event, path=path, error=e.code)
        return json_reply(e.status, {"error": e.code, "error_description": str(e)})
    except portal.PortalError as e:
        log("connector_error", event, path=path, status=e.status)
        return json_reply(e.status, {"error": "server_error", "error_description": str(e)})
    except Exception as e:  # anything else: say little to the caller, and keep the place and type in the log
        frame = traceback.extract_tb(e.__traceback__)[-1]
        log("connector_crash", event, path=path, type=type(e).__name__, at=f"{os.path.basename(frame.filename)}:{frame.lineno}")
        return json_reply(500, {"error": "server_error"})
