"""Google Sheets access for the worker, with no key file.

The worker's AWS role proves who it is (Workload Identity Federation). Google exchanges that proof for a
federated token, and the federated token lets the worker act as one service account, `studio-tools-reader`,
which can read only the sheets a client has shared with it. The access token is kept in memory until shortly
before it expires. Nothing here is written to logs: only step names, HTTP status codes and timings.

Configuration comes from two environment variables that are not secrets:
  GOOGLE_WIF_AUDIENCE  the full provider name, //iam.googleapis.com/projects/<number>/locations/global/...
  GOOGLE_SA_EMAIL      the service account the worker acts as
"""

import json
import logging
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import boto3
from botocore.auth import SigV4Auth
from botocore.awsrequest import AWSRequest

log = logging.getLogger("google_sheets_auth")

SHEETS_READ_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly"
STS_URL = "https://sts.googleapis.com/v1/token"
IAM_URL = "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/{email}:generateAccessToken"
AWS_REGION = "us-east-1"  # the region the proof is signed for; it must match the host below
# Google sends only url, method and headers on to AWS, so the action has to be in the address, never in a body.
AWS_STS_HOST = f"sts.{AWS_REGION}.amazonaws.com"
AWS_STS_URL = f"https://{AWS_STS_HOST}?Action=GetCallerIdentity&Version=2011-06-15"
STATUS_WORD = re.compile(r"[A-Za-z_]{1,40}")  # what may be copied from Google's refusal into the log
TIMEOUT_S = 4  # a tool call has a 4 second budget (tools plan, phase N2)
REFRESH_MARGIN_S = 300  # renew this long before the token expires

transport = None  # tests replace this: transport(method, url, headers, body_bytes) -> (status, body_bytes)
aws_credentials = None  # tests replace this with an object that has access_key, secret_key, token
clock = time.time  # tests replace this to test expiry without waiting

_lock = threading.Lock()
_cache = {}  # scope -> {"token": ..., "expires_at": ...}; one entry per scope, so Sheets and Drive never share a token


class GoogleAuthError(Exception):
    """Raised when the worker cannot get Google access. The message is safe to show to a customer."""

    def __init__(self, kind, message, status=503):
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.status = status


def _config(name):
    value = os.environ.get(name, "").strip()
    if not value:
        log.error("google_auth config_missing variable=%s", name)
        raise GoogleAuthError("not_configured", "Google sheet access is not set up yet.", status=503)
    return value


def _urllib_transport(method, url, headers, body):
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def _send(step, method, url, headers, body):
    """One HTTP call. Logs the step and status only. Never raises a raw network error."""
    started = time.monotonic()
    try:
        status, raw = (transport or _urllib_transport)(method, url, headers, body)
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        log.error("google_auth step=%s network_error=%s", step, type(error).__name__)
        raise GoogleAuthError("google_unreachable", "Google sheet access is not available right now.") from error
    log.info("google_auth step=%s status=%s seconds=%.2f", step, status, time.monotonic() - started)
    if status >= 400:
        google_status = _google_status(raw)
        log.error("google_auth step=%s refused status=%s google_status=%s", step, status, google_status)
        raise GoogleAuthError("google_refused", "Google sheet access was refused. The owner needs to check the connection.",
                              status=503)
    try:
        return json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        log.error("google_auth step=%s bad_json", step)
        raise GoogleAuthError("google_bad_answer", "Google sheet access gave an unreadable answer.") from error


def _google_status(raw):
    """Google's own short status word (PERMISSION_DENIED, or invalid_grant from the token exchange). Never the
    message or description, which can quote the caller's identity."""
    try:
        error = json.loads(raw.decode("utf-8")).get("error")
    except (ValueError, AttributeError, UnicodeDecodeError):
        return "UNKNOWN"
    word = error.get("status") if isinstance(error, dict) else error
    return word if isinstance(word, str) and STATUS_WORD.fullmatch(word) else "UNKNOWN"


def _credentials():
    creds = aws_credentials() if aws_credentials else boto3.Session().get_credentials()
    if creds is None:
        log.error("google_auth step=aws_credentials missing")
        raise GoogleAuthError("no_aws_identity", "The worker has no AWS identity to prove.", status=503)
    return creds.get_frozen_credentials() if hasattr(creds, "get_frozen_credentials") else creds


def signed_caller_identity(audience):
    """A SigV4-signed STS GetCallerIdentity request, in the form Google's token exchange expects.

    The audience is signed in, so the proof cannot be reused for another Google provider.
    """
    creds = _credentials()
    headers = {"Host": AWS_STS_HOST, "x-goog-cloud-target-resource": audience}
    request = AWSRequest(method="POST", url=AWS_STS_URL, headers=headers)
    SigV4Auth(creds, "sts", AWS_REGION).add_auth(request)
    return {
        "url": AWS_STS_URL,
        "method": "POST",
        "headers": [{"key": key, "value": value} for key, value in request.headers.items()],
    }


def _federated_token(audience):
    signed = signed_caller_identity(audience)
    subject_token = urllib.parse.quote(json.dumps(signed), safe="")
    payload = json.dumps({
        "audience": audience,
        "grantType": "urn:ietf:params:oauth:grant-type:token-exchange",
        "requestedTokenType": "urn:ietf:params:oauth:token-type:access_token",
        "scope": "https://www.googleapis.com/auth/cloud-platform",
        "subjectTokenType": "urn:ietf:params:aws:token-type:aws4_request",
        "subjectToken": subject_token,
    }).encode("utf-8")
    answer = _send("sts_exchange", "POST", STS_URL, {"Content-Type": "application/json"}, payload)
    token = answer.get("access_token")
    if not token:
        raise GoogleAuthError("google_bad_answer", "Google sheet access gave an unreadable answer.")
    return token


def _service_account_token(federated, email, scope):
    url = IAM_URL.format(email=urllib.parse.quote(email, safe="@"))
    payload = json.dumps({"scope": [scope]}).encode("utf-8")
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {federated}"}
    answer = _send("impersonate", "POST", url, headers, payload)
    token = answer.get("accessToken")
    if not token:
        raise GoogleAuthError("google_bad_answer", "Google sheet access gave an unreadable answer.")
    return token


def access_token(scope):
    """A Google access token for one scope, that the service account may use. Cached per scope until shortly before expiry."""
    with _lock:
        now = clock()
        entry = _cache.get(scope)
        if entry and entry["token"] and now < entry["expires_at"] - REFRESH_MARGIN_S:
            return entry["token"]
        audience = _config("GOOGLE_WIF_AUDIENCE")
        email = _config("GOOGLE_SA_EMAIL")
        log.info("google_auth start scope=%s", scope)
        federated = _federated_token(audience)
        token = _service_account_token(federated, email, scope)
        _cache[scope] = {"token": token, "expires_at": now + 3600}  # Google issues one hour tokens for this flow
        log.info("google_auth ok scope=%s expires_in_s=3600", scope)
        return token


def sheets_access_token():
    """A Google access token that may read the sheets shared with the service account. Cached until shortly before expiry."""
    return access_token(SHEETS_READ_SCOPE)


def forget_token(scope=None):
    """Drop the cached token (one scope, or all), for example after Google refused it. Used by tests and by the executor."""
    with _lock:
        if scope is None:
            _cache.clear()
        else:
            _cache.pop(scope, None)
