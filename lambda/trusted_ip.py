"""The one place that decides whether a request came through our own CloudFront, and so which visitor address to trust.

CloudFront adds two headers on its way to our APIs:
  * x-origin-secret: a random value the installer made (stack parameter OriginSecret, docs/SECURITY.md); a caller who goes to an execute-api
    address directly does not know it;
  * x-viewer-ip: the visitor's real address, which the CloudFront function always overwrites (a visitor cannot choose it).

x-viewer-ip (and x-viewer-host) are believed only together with the right secret. Anything else falls back to the socket address API Gateway saw.

For one release after the random secret arrives, the older value (the last part of the stack id) is accepted too (ORIGIN_SECRET_PREVIOUS), so
a custom-domain distribution made before the change keeps working until `custom-domains` (or the next apply) gives it the new value.

Used by the teacher login, the student login, the Claude connector's sign-in, Google sign-in's rate limit, feedback, site reports and the
student backend gateway.
"""
import hashlib
import hmac
import os


def _secrets():
    return [s for s in (os.environ.get("ORIGIN_SECRET", ""), os.environ.get("ORIGIN_SECRET_PREVIOUS", "")) if s]


def lower_headers(event):
    return {str(k).lower(): v for k, v in (event.get("headers") or {}).items()}


def origin_ok(headers):
    """True when the request carries our origin secret (the current one, or during the rollover the previous one). Constant time for each."""
    sent = str(headers.get("x-origin-secret", "")).encode()
    ok = False
    for secret in _secrets():
        ok |= hmac.compare_digest(sent, secret.encode())
    return ok


def client_ip(event):
    """The visitor's address: x-viewer-ip when the request came through our CloudFront, else the socket address."""
    headers = lower_headers(event)
    if origin_ok(headers) and str(headers.get("x-viewer-ip", "")).strip():
        return str(headers["x-viewer-ip"]).strip()
    return event.get("requestContext", {}).get("http", {}).get("sourceIp") or "unknown"


def ip_hash(ip):
    """A short, stable stand-in for an address in logs: never log a full visitor address."""
    return hashlib.sha256(f"viewer-ip:{ip}".encode()).hexdigest()[:12]
