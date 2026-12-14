"""Anyone can report a student site (docs/future/APP_BASELINE_PLAN.md, phase C; FUTURE.md section 1, item 7).

POST /api/site-report   {site, reason, details, contact?}  (public, no sign-in)

The report is saved as a portal feedback message with page "report", so the teacher sees it in the Feedback tab with the other messages, and the
alert e-mail (when the teacher has one) says a report arrived. The row also keeps the site, the reason and a status (open, acted, dismissed): the
Feedback tab is the takedown queue (feedback.set_report_status), and it offers "Take site offline" when the site belongs to a project here. A person can send at most RATE_LIMIT_PER_HOUR reports an hour (by address).
Nothing about the reporter is kept except what they type.
"""
import json
import os
import re
import secrets

import feedback
import portal

REASONS = {"harmful": "Harmful or unsafe", "copyright": "Copyright or my own work", "privacy": "Shows private information", "scam": "Scam or pretending to be someone", "other": "Something else"}
SITE_RE = re.compile(r"^(?=.{4,100}$)[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+$")  # a host with at least one dot
RATE_LIMIT_PER_HOUR = 5
MAX_DETAILS = 800


def _bad(message):
    return 400, {"error": message, "message": message}


def clean_site(value):
    """The site's address as a bare host: 'https://x.example.edu/page' becomes 'x.example.edu'."""
    if not isinstance(value, str):
        return None
    host = re.sub(r"^[a-z]+://", "", value.strip().lower()).split("/")[0].split("?")[0]
    return host if SITE_RE.match(host) else None


def submit(event, body, now):
    if not isinstance(body, dict):
        return _bad("Send the site, a reason and a few words about the problem.")
    site = clean_site(body.get("site"))
    if not site:
        return _bad("Write the address of the site you are reporting, for example alice.example.edu.")
    reason = body.get("reason")
    if reason not in REASONS:
        return _bad("Choose the reason that fits best.")
    details = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", body.get("details") if isinstance(body.get("details"), str) else "").strip()
    if len(details) < 5:
        return _bad("Say in a few words what the problem is.")
    if len(details) > MAX_DETAILS:
        return _bad(f"Please keep it under {MAX_DETAILS} characters.")
    contact = re.sub(r"[\x00-\x1f\x7f]", " ", body.get("contact") if isinstance(body.get("contact"), str) else "").strip()[:120]
    ip = portal.client_ip(event)
    if portal.db().counter_add(f"rptfail#{ip}", 1, limit=RATE_LIMIT_PER_HOUR, ttl=int(now + 3600), now=now) is None:
        raise portal.PortalError(429, "Too many reports from this address. Please try again later.")
    message = f"Report about {site} ({REASONS[reason]}): {details}" + (f" Reporter: {contact}" if contact else "")
    eid = secrets.token_hex(8)
    portal.db().put({
        "pk": f"{feedback.PORTAL_PREFIX}{int(now):010d}#{eid}", "id": eid, "page": "report", "sender": "visitor", "message": message[:feedback.MAX_MESSAGE_CHARS + 400],
        "created_at": int(now), "done": False, "ttl": int(now + 180 * portal.DAY), "site": site, "reason": reason, "status": "open",
    })
    existing = portal.db().list_prefix(feedback.PORTAL_PREFIX)
    if len(existing) > feedback.MAX_PORTAL_ITEMS:
        for old in existing[:len(existing) - feedback.MAX_PORTAL_ITEMS]:
            portal.db().delete(old["pk"])
    _alert(site, reason)
    print(json.dumps({"level": "info", "site_report": "saved", "request_id": eid, "reason": reason}))
    return 200, {"ok": True, "id": eid, "message": "Thank you. The people who run this platform will look at it."}


def _alert(site, reason):
    """One e-mail to the teacher when an alert address is set up. Never fails the report."""
    topic = os.environ.get("ALERTS_TOPIC_ARN", "")
    if not topic:
        return
    try:
        import boto3
        boto3.client("sns").publish(TopicArn=topic, Subject=f"A student site was reported: {site}"[:99], Message=f"Someone reported {site} ({REASONS[reason]}). Open the Feedback tab of the teacher portal to read it.")
    except Exception as error:
        print(json.dumps({"level": "warn", "site_report": "alert_failed", "error": type(error).__name__}))
