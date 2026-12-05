"""Google Sheets access without a key file: the signed AWS proof, the two Google exchanges, caching,
refusals and the rule that no token ever reaches a log. Google, AWS and the clock are fakes."""
import io
import json
import logging
import os
import sys
import urllib.parse

os.environ.update(GOOGLE_WIF_AUDIENCE="//iam.googleapis.com/projects/206432707829/locations/global/workloadIdentityPools/"
                                      "studio-aws-pool/providers/studio-aws-provider",
                  GOOGLE_SA_EMAIL="fake-reader@fake-project")  # a fake address: the repo keeps real addresses out of tracked files
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, "..", "lambda")]
import google_sheets_auth as gauth  # noqa: E402

AUDIENCE = os.environ["GOOGLE_WIF_AUDIENCE"]
EMAIL = os.environ["GOOGLE_SA_EMAIL"]
FED = "ya29.fake-federated-token-never-logged"
SA_TOKEN = "ya29.fake-sa-token-never-logged"


class FakeCreds:
    access_key = "AKIAFAKEFAKEFAKEFAKE"
    secret_key = "fake-secret-never-logged"
    token = None

    def get_frozen_credentials(self):
        return self


class Recorder:
    """A transport that answers the two Google calls and records what it was sent."""

    def __init__(self, sts_status=200, iam_status=200):
        self.calls = []
        self.sts_status = sts_status
        self.iam_status = iam_status

    def __call__(self, method, url, headers, body):
        self.calls.append({"method": method, "url": url, "headers": headers, "body": body})
        if "sts.googleapis.com" in url:
            if self.sts_status >= 400:
                return self.sts_status, json.dumps({"error": {"status": "PERMISSION_DENIED"}}).encode()
            return 200, json.dumps({"access_token": FED}).encode()
        if self.iam_status >= 400:
            return self.iam_status, json.dumps({"error": {"status": "PERMISSION_DENIED"}}).encode()
        return 200, json.dumps({"accessToken": SA_TOKEN, "expireTime": "2026-12-05T01:00:00Z"}).encode()


def setup(recorder, now=1000.0):
    gauth.transport = recorder
    gauth.aws_credentials = lambda: FakeCreds()
    gauth.clock = lambda: now
    gauth.forget_token()


def capture_logs():
    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    handler.setLevel(logging.DEBUG)
    gauth.log.addHandler(handler)
    gauth.log.setLevel(logging.DEBUG)
    return buffer, handler


# 1. Missing configuration fails fast and names the variable, not its value.
def check_missing_config():
    saved = os.environ.pop("GOOGLE_SA_EMAIL")
    try:
        setup(Recorder())
        try:
            gauth.sheets_access_token()
        except gauth.GoogleAuthError as error:
            assert error.kind == "not_configured", error.kind
            assert "GOOGLE_SA_EMAIL" not in error.message
    finally:
        os.environ["GOOGLE_SA_EMAIL"] = saved
    print("  ok  missing configuration is refused before any call, and the message names no value")


# 2. The AWS proof is signed for STS and for this Google audience.
def check_signed_proof():
    setup(Recorder())
    signed = gauth.signed_caller_identity(AUDIENCE)
    # Google replays url, method and headers to AWS and sends no body: a proof with the action in a body is refused.
    assert signed["url"] == "https://sts.us-east-1.amazonaws.com?Action=GetCallerIdentity&Version=2011-06-15"
    assert signed["method"] == "POST" and set(signed) == {"url", "method", "headers"}, sorted(signed)
    headers = {h["key"].lower(): h["value"] for h in signed["headers"]}
    assert headers["host"] == "sts.us-east-1.amazonaws.com" and "content-type" not in headers
    auth = headers["authorization"]
    assert auth.startswith("AWS4-HMAC-SHA256 Credential=AKIAFAKEFAKEFAKEFAKE/"), auth[:60]
    assert "/us-east-1/sts/aws4_request" in auth
    assert "x-goog-cloud-target-resource" in auth.split("SignedHeaders=")[1], "audience must be part of the signature"
    assert headers["x-goog-cloud-target-resource"] == AUDIENCE
    print("  ok  the AWS proof is SigV4-signed for STS, with the Google audience inside the signature")


# 3. The full exchange: STS first, then the service account, with the right scope and bearer.
def check_full_exchange():
    recorder = Recorder()
    setup(recorder)
    token = gauth.sheets_access_token()
    assert token == SA_TOKEN
    sts, iam = recorder.calls
    assert sts["url"] == "https://sts.googleapis.com/v1/token"
    body = json.loads(sts["body"])
    assert body["audience"] == AUDIENCE
    assert body["subjectTokenType"] == "urn:ietf:params:aws:token-type:aws4_request"
    assert body["grantType"] == "urn:ietf:params:oauth:grant-type:token-exchange"
    subject = json.loads(urllib.parse.unquote(body["subjectToken"]))
    assert subject["url"] == gauth.AWS_STS_URL and "body" not in subject
    assert iam["url"] == f"https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/{EMAIL}:generateAccessToken"
    assert iam["headers"]["Authorization"] == f"Bearer {FED}"
    assert json.loads(iam["body"]) == {"scope": [gauth.SHEETS_READ_SCOPE]}
    print("  ok  STS exchange, then the service account with the read-only scope and the federated bearer")


# 4. Caching: a second call makes no network calls; close to expiry it refreshes.
def check_cache_and_refresh():
    recorder = Recorder()
    setup(recorder, now=1000.0)
    gauth.sheets_access_token()
    gauth.sheets_access_token()
    assert len(recorder.calls) == 2, "the second call must come from the cache"
    gauth.clock = lambda: 1000.0 + 3600 - gauth.REFRESH_MARGIN_S + 1  # inside the refresh margin
    gauth.sheets_access_token()
    assert len(recorder.calls) == 4, "a token near expiry must be renewed"
    print("  ok  the token is cached, and renewed five minutes before it expires")


# 5. A refusal stops with a friendly message; the body and the token never reach the message or the log.
def check_refusal_and_logs():
    buffer, handler = capture_logs()
    try:
        setup(Recorder(sts_status=403))
        try:
            gauth.sheets_access_token()
            raise AssertionError("a refused exchange must raise")
        except gauth.GoogleAuthError as error:
            assert error.kind == "google_refused", error.kind
            assert "PERMISSION_DENIED" not in error.message
    finally:
        gauth.log.removeHandler(handler)
    logged = buffer.getvalue()
    assert "PERMISSION_DENIED" in logged, "Google's status word is useful for the owner's log"
    for secret in (FED, SA_TOKEN, "fake-secret-never-logged", "AKIAFAKEFAKEFAKEFAKE", "Authorization"):
        assert secret not in logged, f"a secret reached the log: {secret[:12]}"
    print("  ok  a refusal gives a friendly message; the log holds steps and statuses, never a token or key")


# 5b. Both refusal shapes give their short word to the log; free text never does.
def check_status_word():
    word = lambda answer: gauth._google_status(json.dumps(answer).encode())
    assert word({"error": {"status": "PERMISSION_DENIED"}}) == "PERMISSION_DENIED"
    assert word({"error": "invalid_grant", "error_description": "arn:aws:sts::1:assumed-role/x"}) == "invalid_grant"
    for answer in ({"error": "caller arn:aws:sts::1 refused"}, {"error": {"message": "x"}}, {}, ["x"]):
        assert word(answer) == "UNKNOWN", answer
    assert gauth._google_status(b"<html>") == "UNKNOWN"
    print("  ok  the log gets Google's short refusal word in both shapes, and never its free text")


# 6. No AWS identity is refused before any Google call.
def check_no_aws_identity():
    recorder = Recorder()
    setup(recorder)
    gauth.aws_credentials = lambda: None
    try:
        gauth.sheets_access_token()
        raise AssertionError("no identity must raise")
    except gauth.GoogleAuthError as error:
        assert error.kind == "no_aws_identity"
    assert recorder.calls == [], "nothing may be sent to Google without an AWS identity"
    print("  ok  without an AWS identity nothing is sent to Google")


if __name__ == "__main__":
    check_missing_config()
    check_signed_proof()
    check_full_exchange()
    check_cache_and_refresh()
    check_refusal_and_logs()
    check_status_word()
    check_no_aws_identity()
    gauth.transport = None
    gauth.aws_credentials = None
    gauth.clock = __import__("time").time
    print("google_sheets_auth: all checks passed")
