"""Claude connector (lambda/connector.py): the whole sign-in as Claude does it, the MCP calls, and every way it must refuse.
Uses the real portal code with an in-memory store and a fake clock; no AWS."""
import base64
import contextlib
import hashlib
import io
import json
import os
import sys
from urllib.parse import parse_qs, urlencode, urlsplit

os.environ.update(AWS_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x", BUCKET="b", DISTRIBUTION_ID="E",
                  DISTRIBUTION_DOMAIN="d", KEYS_PARAM="/k", ORIGIN_SECRET="origin-s3cr3t", CONNECTOR_ENABLED="true")
root = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
import connector  # noqa: E402
import portal  # noqa: E402

T0 = 1_800_000_000
DAY = portal.DAY
HOST = "deploy.example.com"
BASE = f"https://{HOST}"
CALLBACK = connector.CLAUDE_REDIRECT
site_url = lambda slug: f"https://{slug}.example.com/"  # noqa: E731

portal._store = portal.MemoryStore()
portal._teacher.update(loaded_at=10**12, value={"username": "teacher", "salt": "c2FsdA", "hash": "aGFzaA", "secret": portal.b64(b"0" * 32)})
logs = io.StringIO()


def make_site(token, slug, expires=T0 + 90 * DAY):
    tid = portal.token_hash(token)
    portal.db().put({"pk": f"tok#{tid}", "id": tid, "slug": slug, "student_name": slug.title(), "hint": token[-4:],
                     "created_at": T0, "expires_at": expires, "revoked": False})
    return tid


def call(method, path, *, query=None, body="", headers=None, now=T0, ip="1.1.1.1", through_cloudfront=True, b64=False):
    all_headers = dict(headers or {})
    if through_cloudfront:
        all_headers.update({"x-origin-secret": "origin-s3cr3t", "x-viewer-host": HOST, "x-viewer-ip": ip})
    event = {"rawPath": path, "requestContext": {"http": {"method": method, "sourceIp": ip}, "requestId": "r1"}, "headers": all_headers,
             "queryStringParameters": query, "body": base64.b64encode(body.encode()).decode() if b64 else body, "isBase64Encoded": b64}
    with contextlib.redirect_stdout(logs):
        return connector.handle(event, site_url, now=now)


def data(reply):
    return json.loads(reply["body"])


def form(path, fields, **extra):
    return call("POST", path, body=urlencode(fields), **extra)


make_site("mds_alice_secret_token", "alice")
make_site("mds_old_secret_token", "olive", expires=T0 - DAY)

# ---- off, or not through the portal's CloudFront: nothing exists ----
os.environ["CONNECTOR_ENABLED"] = "false"
assert call("GET", "/.well-known/oauth-authorization-server")["statusCode"] == 404
assert call("POST", "/mcp")["statusCode"] == 404
os.environ["CONNECTOR_ENABLED"] = "true"
assert call("GET", "/.well-known/oauth-authorization-server", through_cloudfront=False)["statusCode"] == 404
assert call("GET", "/.well-known/oauth-authorization-server", through_cloudfront=False,
            headers={"x-viewer-host": "evil.example", "x-origin-secret": "guess"})["statusCode"] == 404, "a forged host is never used"

# ---- discovery ----
first = call("POST", "/mcp", body="{}")
assert first["statusCode"] == 401
assert first["headers"]["www-authenticate"] == f'Bearer resource_metadata="{BASE}/.well-known/oauth-protected-resource"'
for path in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"):
    meta = data(call("GET", path))
    assert meta["resource"] == f"{BASE}/mcp" and meta["authorization_servers"] == [BASE]
meta = data(call("GET", "/.well-known/oauth-authorization-server"))
assert meta["issuer"] == BASE and meta["code_challenge_methods_supported"] == ["S256"]
assert meta["token_endpoint_auth_methods_supported"] == ["none"] and meta["registration_endpoint"] == f"{BASE}/oauth/register"

# ---- registration: only Claude's own return addresses ----
for bad in ("https://evil.example/callback", "http://localhost.evil.example/callback", "http://localhost/other", "https://claude.ai.evil.example/api/mcp/auth_callback"):
    reply = call("POST", "/oauth/register", body=json.dumps({"redirect_uris": [bad]}))
    assert reply["statusCode"] == 400 and data(reply)["error"] == "invalid_redirect_uri", bad
assert call("POST", "/oauth/register", body="not json")["statusCode"] == 400
reply = call("POST", "/oauth/register", body=json.dumps({"redirect_uris": [CALLBACK], "client_name": "Claude"}))
assert reply["statusCode"] == 201
CLIENT = data(reply)["client_id"]
loopback = data(call("POST", "/oauth/register", body=json.dumps({"redirect_uris": ["http://localhost:3118/callback"]})))["client_id"]

# ---- the sign-in page ----
verifier = "v" * 64
code_challenge = portal.b64(hashlib.sha256(verifier.encode()).digest())
request = {"response_type": "code", "client_id": CLIENT, "redirect_uri": CALLBACK, "state": "st-1", "code_challenge": code_challenge,
           "code_challenge_method": "S256", "resource": f"{BASE}/mcp"}
shown = call("GET", "/oauth/authorize", query=request)
assert shown["statusCode"] == 200 and 'type="password"' in shown["body"] and "frame-ancestors 'none'" in shown["headers"]["content-security-policy"]
attack = call("GET", "/oauth/authorize", query={**request, "state": '"><script>x()</script>'})
assert "<script>" not in attack["body"], "values are escaped"
for change in ({"client_id": "forged.sig"}, {"redirect_uri": "https://evil.example/cb"}, {"redirect_uri": "http://localhost:9/callback"}):
    reply = call("GET", "/oauth/authorize", query={**request, **change})
    assert reply["statusCode"] == 400 and "location" not in reply["headers"], f"never redirects: {change}"
reply = call("GET", "/oauth/authorize", query={**request, "code_challenge_method": "plain"})
assert reply["statusCode"] == 302 and "error=invalid_request" in reply["headers"]["location"]
reply = call("GET", "/oauth/authorize", query={**request, "resource": "https://other.example/mcp"})
assert "error=invalid_target" in reply["headers"]["location"]
assert call("GET", "/oauth/authorize", query={**request, "client_id": loopback, "redirect_uri": "http://localhost:5555/callback"})["statusCode"] == 200


def sign_in(token="mds_alice_secret_token", now=T0, ip="1.1.1.1", **extra):
    return form("/oauth/authorize", {**request, "token": token}, now=now, ip=ip, **extra)


assert "location" not in sign_in("mds_wrong")["headers"]
expired = sign_in("mds_old_secret_token")
assert "location" not in expired["headers"] and "expired" in expired["body"]
for _ in range(connector.MAX_WRONG_TOKENS):
    sign_in("mds_wrong", ip="9.9.9.9")
assert "Too many wrong tokens" in sign_in(ip="9.9.9.9")["body"], "a network that guesses is paused"
assert sign_in(ip="9.9.9.9", now=T0 + portal.LOCKOUT_SECONDS * 2)["statusCode"] == 302, "and let back in later"


def new_code(now=T0, **extra):
    reply = sign_in(now=now, **extra)
    assert reply["statusCode"] == 302, reply["body"]
    target = urlsplit(reply["headers"]["location"])
    assert f"{target.scheme}://{target.netloc}{target.path}" == CALLBACK
    query = parse_qs(target.query)
    assert query["state"] == ["st-1"]
    return query["code"][0]


# ---- the token endpoint ----
def exchange(code, now=T0, **change):
    return form("/oauth/token", {"grant_type": "authorization_code", "code": code, "redirect_uri": CALLBACK, "client_id": CLIENT,
                                 "code_verifier": verifier, "resource": f"{BASE}/mcp", **change}, now=now)


for change in ({"code_verifier": "w" * 64}, {"client_id": loopback}, {"redirect_uri": "http://localhost/callback"}):
    reply = exchange(new_code(), **change)
    assert reply["statusCode"] == 400 and data(reply)["error"] == "invalid_grant", change
assert data(exchange(new_code(), now=T0 + connector.CODE_SECONDS + 1))["error"] == "invalid_grant", "codes expire"
code = new_code(b64=True)  # API Gateway may send the form base64-encoded
tokens = data(exchange(code))
assert tokens["token_type"] == "Bearer" and tokens["expires_in"] == connector.ACCESS_SECONDS and tokens["refresh_token"]
assert data(exchange(code))["error"] == "invalid_grant", "a code works once"
assert data(form("/oauth/token", {"grant_type": "client_credentials"}))["error"] == "unsupported_grant_type"


def refresh(value, now=T0, client=CLIENT):
    return form("/oauth/token", {"grant_type": "refresh_token", "refresh_token": value, "client_id": client}, now=now)


assert data(refresh(data(exchange(new_code()))["refresh_token"], client=loopback))["error"] == "invalid_grant"
second = data(refresh(tokens["refresh_token"]))
assert second["access_token"] and second["refresh_token"] != tokens["refresh_token"], "the refresh token rotates"
assert data(refresh(tokens["refresh_token"]))["error"] == "invalid_grant", "and the old one is dead"


# ---- MCP ----
def rpc(method, params=None, token=None, now=T0, headers=None, request_id=1):
    message = {"jsonrpc": "2.0", "method": method}
    if request_id is not None:
        message["id"] = request_id
    if params is not None:
        message["params"] = params
    return call("POST", "/mcp", body=json.dumps(message), now=now,
                headers={"authorization": f"Bearer {token or second['access_token']}", **(headers or {})})


hello = data(rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "claude", "version": "1"}}))["result"]
assert hello["protocolVersion"] == "2025-06-18" and hello["capabilities"] == {"tools": {}}
assert data(rpc("initialize", {"protocolVersion": "1999-01-01"}))["result"]["protocolVersion"] == connector.PROTOCOL_VERSIONS[0]
note = rpc("notifications/initialized", request_id=None)
assert note["statusCode"] == 202 and not note["body"]
assert data(rpc("ping"))["result"] == {}
tools = data(rpc("tools/list"))["result"]["tools"]
assert [t["name"] for t in tools] == ["site_status", "list_files", "read_file", "save_files", "publish", "undo", "backend_logs"]
assert tools[0]["annotations"]["readOnlyHint"] is True and tools[0]["inputSchema"]["properties"] == {}
assert not any(k in t["inputSchema"]["properties"] for t in tools for k in ("site", "slug")), "no tool takes a site name: the sign-in decides the site"
status = data(rpc("tools/call", {"name": "site_status", "arguments": {}}))["result"]
text = status["content"][0]["text"]
assert "https://alice.example.com/" in text and "active" in text and "never" in text and not status["isError"]
assert "updates the live site directly" in text, "without previews a chat publishes straight to live, and the status says so"
assert data(rpc("tools/call", {"name": "make_live"}))["error"]["code"] == -32602
refusal = data(rpc("tools/call", {"name": "publish", "arguments": {"student_said_yes": True}}))["result"]
assert refusal["isError"] and "not available" in refusal["content"][0]["text"], "a refusal is a tool answer Claude can read"
assert data(rpc("resources/list"))["error"]["code"] == -32601
auth = {"authorization": f"Bearer {second['access_token']}"}
assert call("GET", "/mcp", headers=auth)["statusCode"] == 405
assert call("POST", "/mcp", headers=auth, body="[]")["statusCode"] == 400
assert call("POST", "/mcp", headers=auth, body="{")["statusCode"] == 400
assert rpc("ping", headers={"origin": "https://evil.example"})["statusCode"] == 403
assert rpc("ping", headers={"origin": "https://claude.ai"})["statusCode"] == 200
assert rpc("ping", headers={"mcp-protocol-version": "1999-01-01"})["statusCode"] == 400

# ---- who may not call ----
assert rpc("ping", now=T0 + connector.ACCESS_SECONDS + 1)["statusCode"] == 401, "access tokens expire"
alice_id = portal.token_hash("mds_alice_secret_token")
student_session = portal.sign_session("student", alice_id, 3600, T0)
bad = rpc("ping", token=student_session)
assert bad["statusCode"] == 401 and 'error="invalid_token"' in bad["headers"]["www-authenticate"], "a student page session is not a connector token"
try:
    portal.verify_session_data("student", {"headers": {"authorization": f"Bearer {second['access_token']}"}}, T0)
    raise AssertionError("a connector token must not open the student page")
except portal.PortalError:
    pass
portal.db().update(f"tok#{alice_id}", {"revoked": True})
assert rpc("ping")["statusCode"] == 401, "revoking the token ends the connection at once"
assert data(refresh(second["refresh_token"]))["error"] == "invalid_grant"
assert "location" not in sign_in()["headers"]

# ---- nothing secret in the logs ----
text = logs.getvalue()
assert '"connector_sign_in"' in text and '"connector_token"' in text and '"slug": "alice"' in text
for secret in ("mds_alice_secret_token", "mds_wrong", code, verifier, tokens["access_token"], tokens["refresh_token"], second["access_token"]):
    assert secret not in text, "a secret reached the logs"

# ---- the template: off by default, routed only to the portal function, the viewer host overwritten ----
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")
assert "  ConnectorEnabled:\n    Type: String\n    Default: 'false'" in template
assert "CONNECTOR_ENABLED: !Ref ConnectorEnabled" in template
for pattern in ("/mcp", "/oauth/*", "/.well-known/oauth-*"):
    assert f"          - PathPattern: {pattern}\n            TargetOriginId: api\n" in template, pattern
assert "request.headers['x-viewer-host'] = { value: request.headers.host.value };" in template

print("connector: ok")
