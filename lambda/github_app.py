"""The platform's GitHub App: the one credential the Playground uses to make and look after student repos (docs/PLAYGROUND.md).

Nothing here is used unless the teacher stores the App in Systems Manager (a SecureString named in GITHUB_PARAM, written by
`node admin.mjs github-setup`). It holds: org, app_id, client_id, client_secret, private_key (PEM) and, optionally, installation_id.

Standard library only, like the rest of the platform:
  * the App's own JWT is signed RS256 here (RSASSA-PKCS1-v1_5, SHA-256), with RSA blinding, and the signature is checked before it is used;
  * installation tokens (one hour) are cached in memory until five minutes before they end;
  * every call goes through `_send`, which tests replace (set_transport) so no test ever reaches GitHub.

Nothing secret is ever logged: not the key, the JWT, an installation token or a student's GitHub user token.
"""
import base64
import calendar
import hashlib
import json
import os
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

import jwtcheck

API = "https://api.github.com"
WEB = "https://github.com"
API_VERSION = "2022-11-28"
USER_AGENT = "class-platform-playground"
TIMEOUT_SECONDS = 10
CONFIG_SECONDS = 300  # how long the stored App settings are reused before Systems Manager is read again
TOKEN_MARGIN_SECONDS = 300  # an installation token is renewed this long before GitHub ends it
JWT_SECONDS = 540  # GitHub allows at most 10 minutes
CLOCK_SKEW_SECONDS = 60
REQUIRED = ("org", "app_id", "client_id", "client_secret", "private_key")

_config = {"loaded_at": 0, "value": None}
_token = {"value": None, "expires_at": 0}
_transport = None


class GitHubError(Exception):
    """A GitHub call that did not succeed. `status` is GitHub's HTTP status (0 when GitHub could not be reached)."""

    def __init__(self, status, message, data=None):
        super().__init__(message)
        self.status = status
        self.data = data or {}


# ---------- settings ----------
def parameter_name():
    return os.environ.get("GITHUB_PARAM", "")


def _read_parameter(name):
    import boto3
    value = boto3.client("ssm").get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"]
    return json.loads(value or "{}")


def config(now=None):
    """The stored App settings, or None when the Playground is not set up (no parameter, an empty one, or a field missing)."""
    now = int(now if now is not None else time.time())
    if _config["value"] is not None and now - _config["loaded_at"] < CONFIG_SECONDS:
        return _config["value"] or None
    name = parameter_name()
    value = {}
    if name:
        try:
            value = _read_parameter(name)
        except Exception as e:  # a missing parameter means "not set up"; the reason is logged without any value
            print(json.dumps({"playground": "github_config_unreadable", "level": "warning", "type": type(e).__name__}))
            value = {}
    if not isinstance(value, dict) or any(not value.get(k) for k in REQUIRED):
        value = {}
    _config.update(loaded_at=now, value=value)
    return value or None


def use_config(value):
    """Tests: put settings in place without Systems Manager (kept until forgotten). None forgets them."""
    _config.update(loaded_at=10**12 if value is not None else 0, value=value)
    _token.update(value=None, expires_at=0)


def set_transport(fn):
    """Tests: fn(method, url, headers, body_bytes) -> (status, body_bytes). None restores the real network."""
    global _transport
    _transport = fn
    _token.update(value=None, expires_at=0)


def org():
    cfg = config()
    return cfg["org"] if cfg else ""


# ---------- RS256 signing with the standard library ----------
def _der(data, i):
    """One DER element at i: (tag, start of contents, end of contents)."""
    if i + 2 > len(data):
        raise ValueError("truncated key")
    tag, length = data[i], data[i + 1]
    i += 2
    if length & 0x80:
        count = length & 0x7F
        if count == 0 or count > 4 or i + count > len(data):
            raise ValueError("bad length")
        length = int.from_bytes(data[i:i + count], "big")
        i += count
    if i + length > len(data):
        raise ValueError("truncated key")
    return tag, i, i + length


def _integers(data, start, end):
    out, i = [], start
    while i < end:
        tag, s, e = _der(data, i)
        if tag != 0x02:
            raise ValueError("expected an integer")
        out.append(int.from_bytes(data[s:e], "big"))
        i = e
    return out


def parse_private_key(pem):
    """(n, e, d) from a PEM RSA private key: PKCS#1 ("RSA PRIVATE KEY", what GitHub gives) or PKCS#8 ("PRIVATE KEY")."""
    if not isinstance(pem, str):
        raise ValueError("the key must be text")
    lines = [line.strip() for line in pem.strip().splitlines()]
    if len(lines) < 3 or not lines[0].startswith("-----BEGIN ") or not lines[-1].startswith("-----END "):
        raise ValueError("not a PEM key")
    label = lines[0][len("-----BEGIN "):].rstrip("-").strip()
    der = base64.b64decode("".join(lines[1:-1]), validate=True)
    tag, start, end = _der(der, 0)
    if tag != 0x30:
        raise ValueError("not a key")
    if label == "PRIVATE KEY":  # PKCS#8: version, algorithm, then the PKCS#1 key inside an OCTET STRING
        _, s, i = _der(der, start)  # version
        _, s, i = _der(der, i)  # algorithm identifier
        tag, s, e = _der(der, i)
        if tag != 0x04:
            raise ValueError("not an RSA key")
        der = der[s:e]
        tag, start, end = _der(der, 0)
    elif label != "RSA PRIVATE KEY":
        raise ValueError("not an RSA private key")
    numbers = _integers(der, start, end)
    if len(numbers) < 4 or numbers[0] != 0:
        raise ValueError("not an RSA private key")
    n, e, d = numbers[1], numbers[2], numbers[3]
    if n.bit_length() < 2048:
        raise ValueError("the key is shorter than 2048 bits")
    return n, e, d


def rsa_sign(n, e, d, message):
    """RSASSA-PKCS1-v1_5 with SHA-256. Blinded (a random r per signature), and checked with the public half before it is returned."""
    k = (n.bit_length() + 7) // 8
    digest_info = jwtcheck.SHA256_PREFIX + hashlib.sha256(message).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(digest_info) - 3) + b"\x00" + digest_info
    m = int.from_bytes(em, "big")
    while True:
        r = secrets.randbelow(n - 2) + 2
        try:
            r_inv = pow(r, -1, n)
        except ValueError:
            continue
        break
    s = (pow((m * pow(r, e, n)) % n, d, n) * r_inv) % n
    signature = s.to_bytes(k, "big")
    if not jwtcheck.rsa_verify(n, e, message, signature):
        raise ValueError("the signature did not check out")
    return signature


def _b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def app_jwt(cfg, now):
    """The App's own short JWT (asks GitHub for an installation token). iat is set a minute back for clock differences."""
    n, e, d = parse_private_key(cfg["private_key"])
    head = _b64url(json.dumps({"alg": "RS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64url(json.dumps({"iat": now - CLOCK_SKEW_SECONDS, "exp": now + JWT_SECONDS, "iss": str(cfg["client_id"] or cfg["app_id"])},
                              separators=(",", ":")).encode())
    signed = f"{head}.{body}".encode("ascii")
    return f"{head}.{body}.{_b64url(rsa_sign(n, e, d, signed))}"


# ---------- calls ----------
def _send(method, url, headers, body):
    if _transport:
        return _transport(method, url, headers, body)
    request = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:  # noqa: S310 (fixed https addresses only)
            return response.status, response.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception:
        return 0, b""


def _decode(raw):
    if not raw:
        return {}
    try:
        return json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return {}


def call(method, path, body=None, token=None, accept=(200, 201, 202, 204), base=API, form=False):
    """One GitHub call. Returns the decoded answer; raises GitHubError for anything outside `accept`."""
    url = path if path.startswith("https://") else base + path
    if not url.startswith((API + "/", WEB + "/")):
        raise GitHubError(0, "Only GitHub's own addresses are called.")
    headers = {"Accept": "application/json" if base == WEB else "application/vnd.github+json", "User-Agent": USER_AGENT,
               "X-GitHub-Api-Version": API_VERSION}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
    status, raw = _send(method, url, headers, data)
    answer = _decode(raw)
    if status in accept:
        return answer if isinstance(answer, (dict, list)) else {}
    message = answer.get("message") if isinstance(answer, dict) else ""
    if status == 0:
        raise GitHubError(0, "GitHub could not be reached. Try again in a minute.")
    if status in (403, 429) and ("rate limit" in str(message).lower() or status == 429):
        raise GitHubError(429, "GitHub asks the platform to slow down. Try again in a few minutes.", answer)
    raise GitHubError(status, f"GitHub answered {status}: {str(message or 'no reason given')[:200]}", answer)


def installation_token(now=None):
    """A token for the App's installation on the class org, reused until five minutes before it ends."""
    now = int(now if now is not None else time.time())
    if _token["value"] and now < _token["expires_at"] - TOKEN_MARGIN_SECONDS:
        return _token["value"]
    cfg = config(now)
    if not cfg:
        raise GitHubError(0, "The Playground is not set up: the platform has no GitHub App yet.")
    jwt = app_jwt(cfg, now)
    installation = cfg.get("installation_id")
    if not installation:
        installation = call("GET", f"/orgs/{urllib.parse.quote(cfg['org'])}/installation", token=jwt, accept=(200,))["id"]
    answer = call("POST", f"/app/installations/{int(installation)}/access_tokens", {}, token=jwt, accept=(201,))
    expires = _parse_time(answer.get("expires_at"), now + 3600)
    _token.update(value=answer["token"], expires_at=expires)
    return answer["token"]


def _parse_time(text, fallback):
    try:
        return calendar.timegm(time.strptime(str(text), "%Y-%m-%dT%H:%M:%SZ"))
    except (ValueError, OverflowError):
        return fallback


def app(method, path, body=None, accept=(200, 201, 202, 204), now=None):
    """A call made as the App's installation on the class org."""
    return call(method, path, body, token=installation_token(now), accept=accept)


# ---------- a student's GitHub account (the App's user sign-in) ----------
def authorize_url(state, redirect_uri):
    cfg = config()
    if not cfg:
        raise GitHubError(0, "The Playground is not set up: the platform has no GitHub App yet.")
    query = urllib.parse.urlencode({"client_id": cfg["client_id"], "redirect_uri": redirect_uri, "state": state, "allow_signup": "true"})
    return f"{WEB}/login/oauth/authorize?{query}"


def user_from_code(code, redirect_uri):
    """Exchange the one-time code for a user token, read who it is, and forget the token. Returns {login, id}."""
    cfg = config()
    if not cfg:
        raise GitHubError(0, "The Playground is not set up: the platform has no GitHub App yet.")
    answer = call("POST", "/login/oauth/access_token", {"client_id": cfg["client_id"], "client_secret": cfg["client_secret"], "code": code,
                                                         "redirect_uri": redirect_uri}, base=WEB, form=True, accept=(200,))
    token = answer.get("access_token") if isinstance(answer, dict) else None
    if not token:
        raise GitHubError(400, "GitHub did not accept the sign-in. Start again.")
    who = call("GET", "/user", token=token, accept=(200,))
    if not isinstance(who.get("id"), int) or not isinstance(who.get("login"), str):
        raise GitHubError(502, "GitHub answered with something unexpected.")
    return {"login": who["login"], "id": who["id"]}
