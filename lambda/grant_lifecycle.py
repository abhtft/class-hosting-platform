"""Grant lifecycle (phase R3 of docs/future/ADMIN_APPROVAL_PLAN.md): what happens to an app's AWS extras after they were approved.

  cost caps    each app has a monthly cap (default `capabilities.appMonthlyCapUsd`, the teacher can set one per app) and the class has one
               (`capabilities.classMonthlyCapUsd`). The month's spend is measured, not guessed: queue requests from CloudWatch, priced at
               the SQS rate with no free tier taken off (so it is an upper bound). A schedule has no figure of its own: what it costs is
               the backend runs it causes, which the platform already counts and caps.
  80 / 100 %   at 80 percent the teacher is e-mailed once a month; at 100 percent (app or class) the metered grants are **paused**.
  pause        a paused grant gives the app nothing: its CLASS_RES_* variable is withheld (capabilities.env_for), a schedule is disabled
               in EventBridge Scheduler. A cap pause lifts itself in a new month if the spend is under the cap; the teacher can also
               pause and resume by hand.
  expiry       a grant ends at its own date or, by default, the token's end date. The teacher is warned `capabilities.grantWarnDays` days
               before; at the end it is paused; `capabilities.grantCleanupDays` days later, when every grant of the app is over, the app's
               stack is deleted and the app goes back to `user` (the same as the teacher's "move back").
  move back    the teacher can move an app back to `user` at any time (with a confirm): the functions go back to the shared sandbox role
               first, then the app's stack is deleted. A queue's messages are transient and are lost with it.
  audit        every change is one `ga#` item (kept a year); the teacher's audit list shows them with the request decisions.

`sweep` runs from the daily sweeper (portal.sweep). Every step is safe to repeat. Nothing here is logged with student text.
"""
import calendar
import json
import os
import secrets
import time

import capabilities
from portal import PortalError

AUDIT_PREFIX = "ga#"
AUDIT_KEEP_DAYS = 365
AUDIT_SHOWN = 100
# What an SQS request costs (USD per request); the first million a month are free in AWS, but the free tier is per account, so it is not
# taken off here: the figure is an upper bound.
SQS_USD_PER_REQUEST = 0.40 / 1_000_000
METERED = ("queue",)          # grants that have a spend of their own
QUEUE_METRICS = ("NumberOfMessagesSent", "NumberOfMessagesReceived", "NumberOfMessagesDeleted", "NumberOfEmptyReceives")
_clients = {}                 # tests plug in fakes here


def client(name):
    if name not in _clients:
        import boto3
        _clients[name] = boto3.client(name, region_name=os.environ.get("AWS_REGION"))
    return _clients[name]


def _log(what, **details):
    print(json.dumps({"level": "info", "grant_lifecycle": what, **details}))


def _db():
    import portal
    return portal.db()


def _day():
    import portal
    return portal.DAY


def month_of(now):
    return time.strftime("%Y-%m", time.gmtime(now))


def _month_start(now):
    t = time.gmtime(now)
    return calendar.timegm((t.tm_year, t.tm_mon, 1, 0, 0, 0))


def _micro(usd):
    return round(float(usd) * 1_000_000)


# ---------------------------------------------------------------- caps and spend

def app_cap_micro(item):
    return _micro(item.get("app_cap_usd", capabilities.DEFAULT_APP_CAP_USD))


def class_cap_micro():
    return _micro(capabilities.DEFAULT_CLASS_CAP_USD)


def ends_at(item, grant):
    """When a grant ends: its own date, else the token's end date (so extending the token extends the grant)."""
    return int(grant.get("expires_at") or item["expires_at"])


def queue_requests(slug, now):
    """Queue requests this month, from CloudWatch (one datapoint a day, summed)."""
    cw, total = client("cloudwatch"), 0
    for metric in QUEUE_METRICS:
        data = cw.get_metric_statistics(
            Namespace="AWS/SQS", MetricName=metric, Dimensions=[{"Name": "QueueName", "Value": f"sd-{slug}-queue"}],
            StartTime=_month_start(now), EndTime=now + 60, Period=86400, Statistics=["Sum"])
        total += sum(point.get("Sum", 0) for point in data.get("Datapoints", []))
    return int(total)


def spend_micro(item, now):
    """This month's spend of the app's metered grants, in micro-dollars (DynamoDB takes no floats)."""
    total = 0
    for cid in capabilities.grants(item):
        if cid == "queue":
            total += round(queue_requests(item["slug"], now) * SQS_USD_PER_REQUEST * 1_000_000)
    return total


def has_metered(item):
    return any(cid in METERED for cid in capabilities.grants(item))


# ---------------------------------------------------------------- audit and telling the teacher

def audit(item, event, by, now, **details):
    """One line of the audit list. Ids, capability names and numbers only."""
    entry = {"pk": f"{AUDIT_PREFIX}{item['id']}#{int(now)}-{secrets.token_hex(3)}", "token_id": item["id"], "slug": item["slug"],
             "event": event, "by": by, "at": int(now), "details": details, "ttl": int(now) + AUDIT_KEEP_DAYS * _day()}
    _db().put(entry)
    _log(event, token_id=item["id"], by=by, **details)


def notify(subject, message):
    """E-mail through the alert topic. Best effort: a failed e-mail never stops the sweep."""
    topic = os.environ.get("ALERTS_TOPIC_ARN", "")
    if not topic:
        return False
    try:
        import boto3
        boto3.client("sns").publish(TopicArn=topic, Subject=subject[:99], Message=message)
        return True
    except Exception as error:
        _log("notify_failed", error=type(error).__name__)
        return False


# ---------------------------------------------------------------- pause, resume, move back

def _save_grant(item, cid, grant):
    grants = capabilities.grants(item)
    grants[cid] = grant
    return _db().update(item["pk"], {"grants": grants})


def pause(item, cid, reason, by, now):
    """Pause one grant ("cap", "expired" or "teacher"). The side effects come first, so a failure leaves nothing half-recorded."""
    import provisioner
    grant = capabilities.grants(item).get(cid)
    if not grant:
        raise PortalError(404, "This app has no such extra.")
    if grant.get("paused"):
        return item
    if cid == "schedule":
        provisioner.set_schedule(item, grant, False)
    item = _save_grant(item, cid, dict(grant, paused={"reason": reason, "at": int(now), "month": month_of(now)}))
    provisioner.apply(item)
    audit(item, "grant_paused", by, now, capability=cid, reason=reason)
    return item


def resume(item, cid, by, now):
    import provisioner
    grant = capabilities.grants(item).get(cid)
    if not grant:
        raise PortalError(404, "This app has no such extra.")
    if not grant.get("paused"):
        return item
    if ends_at(item, grant) <= now:
        raise PortalError(409, "This grant has ended. Extend its end date first.")
    if cid == "schedule":
        provisioner.set_schedule(item, grant, True)
    rest = {k: v for k, v in grant.items() if k != "paused"}
    item = _save_grant(item, cid, rest)
    provisioner.apply(item)
    audit(item, "grant_resumed", by, now, capability=cid)
    return item


def move_back(item, by, now):
    """The app goes back to `user`: functions to the shared role first, then the app's stack is deleted. Returns the item."""
    import provisioner
    stack = (item.get("app_stack") or {}).get("stack") or capabilities.stack_name(item["slug"])
    gone = sorted(capabilities.grants(item))
    cleared = _db().update(item["pk"], {"grants": {}, "category": "user"}, remove=("app_stack",))
    provisioner.apply(cleared)  # role_for is the sandbox role and env_for is empty now, so the CLASS_RES_* variables are dropped
    provisioner.delete_stack(stack)
    audit(cleared, "moved_back", by, now, capabilities=gone, stack=stack)
    return cleared


# ---------------------------------------------------------------- the teacher's settings for one app

def set_limits(item, body, by, now):
    """`monthly_cap_usd` for the app, and `expires_at` for one grant (`capability`). Both inside the registry's ranges."""
    import platform_settings
    changes = {}
    if "monthly_cap_usd" in body:
        key = "capabilities.appMonthlyCapUsd"
        try:
            usd = float(body["monthly_cap_usd"])
        except (TypeError, ValueError):
            raise PortalError(400, "The monthly cap must be a number.")
        if not platform_settings.minimum(key) <= usd <= platform_settings.maximum(key):
            raise PortalError(400, f"The monthly cap must be between {platform_settings.minimum(key)} and {platform_settings.maximum(key)} USD.")
        changes["app_cap_usd"] = usd
    if "expires_at" in body:
        cid = body.get("capability")
        grant = capabilities.grants(item).get(cid)
        if not grant:
            raise PortalError(400, "Say which extra the end date is for (capability).")
        if not isinstance(body["expires_at"], int) or isinstance(body["expires_at"], bool) or body["expires_at"] <= now:
            raise PortalError(400, "The end date must be a time in the future (seconds).")
        grants = capabilities.grants(item)
        grants[cid] = dict(grant, expires_at=body["expires_at"], warned={k: v for k, v in (grant.get("warned") or {}).items() if k != "expiry"})
        changes["grants"] = grants
    if not changes:
        raise PortalError(400, "Nothing to change.")
    item = _db().update(item["pk"], changes)
    audit(item, "limits_changed", by, now, **{k: v for k, v in body.items() if k in ("monthly_cap_usd", "expires_at", "capability")})
    return item


def grants_view(item, now, spent=None):
    """What the teacher sees for one app's extras: each grant with its end date and state, and the month's spend against the cap."""
    g = capabilities.grants(item)
    if not g:
        return None
    spent = spend_micro(item, now) if spent is None and has_metered(item) else (spent or 0)
    return {"cap_usd": app_cap_micro(item) / 1_000_000, "spent_usd": round(spent / 1_000_000, 4),
            "grants": [{"capability": cid, "expires_at": ends_at(item, grant), "paused": (grant.get("paused") or {}).get("reason"),
                        "metered": cid in METERED} for cid, grant in sorted(g.items())]}


# ---------------------------------------------------------------- the daily sweep

def _warn_once(item, cid, grant, key, value, subject, message, now):
    if (grant.get("warned") or {}).get(key) == value:
        return item
    notify(subject, message)
    item = _save_grant(item, cid, dict(grant, warned={**(grant.get("warned") or {}), key: value}))
    audit(item, "warned", "platform", now, capability=cid, kind=key)
    return item


def _check(item, spent, class_over, now):
    """One app: expiry, cap, warnings, clean-up. Returns what it did, for the sweep's report."""
    done = []
    month = month_of(now)
    cap = app_cap_micro(item)
    for cid, grant in sorted(capabilities.grants(item).items()):
        end = ends_at(item, grant)
        paused = grant.get("paused") or {}
        if now >= end:
            if not paused:
                item = pause(item, cid, "expired", "platform", now)
                done.append(f"{item['slug']}: {cid} expired")
            continue
        if paused.get("reason") == "cap" and paused.get("month") != month and spent < cap and not class_over:
            item = resume(item, cid, "platform", now)  # a new month
            done.append(f"{item['slug']}: {cid} resumed (new month)")
            continue
        if end - now <= capabilities.GRANT_WARN_DAYS * _day():
            item = _warn_once(item, cid, grant, "expiry", end, "An AWS extra of a student app ends soon",
                              f"The {cid} of project {item['slug']} ends in under {capabilities.GRANT_WARN_DAYS} days. Open the teacher page "
                              "to extend it or let it end.", now)
        if cid in METERED and not paused:
            grant = capabilities.grants(item)[cid]
            if spent >= cap or class_over:
                item = pause(item, cid, "cap", "platform", now)
                notify("AWS extras paused: monthly cap reached",
                       f"The {cid} of project {item['slug']} is paused because "
                       f"{'the class' if class_over and spent < cap else 'the app'} reached its monthly cap. It resumes next month, or when you raise the cap.")
                done.append(f"{item['slug']}: {cid} paused (cap)")
            elif cap and spent >= 0.8 * cap:
                item = _warn_once(item, cid, grant, "cap80", month, "AWS extras at 80 percent of the monthly cap",
                                  f"The {cid} of project {item['slug']} has used 80 percent of its monthly cap.", now)
    grants = capabilities.grants(item)
    if grants and all(ends_at(item, g) + capabilities.GRANT_CLEANUP_DAYS * _day() <= now for g in grants.values()):
        move_back(item, "platform", now)
        done.append(f"{item['slug']}: moved back to user (expired)")
    return done


def sweep(now):
    """Daily. Measures every app's spend, applies the caps, the warnings, the expiry and the clean-up. One bad app never stops the rest."""
    now = int(now)
    if not capabilities.available():
        return {"done": [], "failed": []}
    apps = [i for i in _db().list_prefix("tok#") if capabilities.grants(i) and not i.get("revoked")]
    spend, done, failed = {}, [], []
    for item in apps:
        try:
            spend[item["id"]] = spend_micro(item, now) if has_metered(item) else 0
        except Exception as error:  # no figure: do not pause on a guess
            failed.append(f"{item['slug']}: could not measure ({type(error).__name__})")
    class_over = sum(spend.values()) >= class_cap_micro() > 0
    for item in apps:
        if item["id"] not in spend:
            continue
        try:
            done += _check(item, spend[item["id"]], class_over, now)
        except Exception as error:
            failed.append(f"{item['slug']}: {type(error).__name__}")
    return {"done": done, "failed": failed}


# ---------------------------------------------------------------- the audit list

def audit_list(now):
    """Newest first: the platform's grant events and the teacher's decisions on requests."""
    import resource_requests
    rows = [{"at": e["at"], "slug": e["slug"], "event": e["event"], "by": e["by"], "details": e.get("details") or {}}
            for e in _db().list_prefix(AUDIT_PREFIX)]
    for e in _db().list_prefix(resource_requests.PREFIX):
        for step in e.get("history") or []:
            if step["from"] in resource_requests.OPEN and step["to"] != "withdrawn":
                rows.append({"at": step["at"], "slug": e["slug"], "event": f"request_{step['to']}", "by": step["by"],
                             "details": {"request_id": e["id"], "capabilities": [i["capability"] for i in e["items"]]}})
    return {"events": sorted(rows, key=lambda r: -r["at"])[:AUDIT_SHOWN]}
