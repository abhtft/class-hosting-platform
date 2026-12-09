"""Granted AWS extras after approval (phase R3 of docs/future/ADMIN_APPROVAL_PLAN.md): spending caps, pause, expiry, revoke, audit.

A capability granted through a resource request (capabilities.py, provisioner.py) lives in the app's own stack until it is taken
away. This module keeps it inside its limits:

  spend      once a day (app.sweep -> portal.sweep -> daily) each app's extras are measured from CloudWatch for the calendar month
             (UTC) and priced with PRICES. A schedule is counted from its own timetable (calls x the backend's longest run).
  caps       every app has a monthly cap (capabilities.appMonthlyCapUsd, the teacher can set one per app) and the class has one
             (capabilities.classMonthlyCapUsd). At 80% the teacher gets one e-mail a month; at 100% the app's extras are paused
             (class cap: every app's). A cap pause lifts by itself in the new month or when the teacher raises the cap.
  expiry     a grant never outlives its project: when the project expires its extras are paused, REMOVE_AFTER_DAYS later (or as
             soon as it is revoked) they are removed: the functions go back to the sandbox role, then the stack is deleted.
  teacher    pause, resume and revoke one capability, set an app's cap, set the class cap, move an app back to a `user` app.
  audit      every grant, pause, resume, warning, revoke and removal is one item `ra#<time>#<id>` (kept AUDIT_KEEP_DAYS).

Pausing keeps the resource and its data and takes the use away (capabilities.render(paused=...)): a queue's permission leaves the
app role, a schedule is disabled. These changes only reduce access, or give back what the teacher approved before, so they run
without a new plan (provisioner.sync). Adding anything always goes through a request and a plan the teacher approves.
"""
import calendar
import datetime
import json
import os
import secrets
import time

import capabilities
import platform_settings

AUDIT_PREFIX = "ra#"
CLASS_KEY = "extras#class"
AUDIT_KEEP_DAYS = 400       # a little over a school year of history
REMOVE_AFTER_DAYS = 30      # an expired project's extras are removed this long after it expired
WARN_PERCENT = 80
APP_CAP_USD = platform_settings.default("capabilities.appMonthlyCapUsd")
CLASS_CAP_USD = platform_settings.default("capabilities.classMonthlyCapUsd")
AUTO_REASONS = ("cap", "class_cap", "expired")
REASON_TEXT = {"teacher": "paused by the teacher", "cap": "paused: this app reached its monthly spending cap",
               "class_cap": "paused: the class reached its monthly spending cap", "expired": "paused: the project has expired"}

# What AWS charges, in micro-dollars (us-east-1 list prices, December 2026, without the free tiers: a worst case).
PRICES = {
    "sqs_request": 0.40,            # SQS standard, per request ($0.40 per million)
    "scheduler_call": 1.00,         # EventBridge Scheduler, per invocation ($1.00 per million)
    "lambda_request": 0.20,         # Lambda, per request ($0.20 per million)
    "lambda_gb_second": 13.3334,    # Lambda on arm64, per GB-second
    "dynamodb_write": 0.625,        # DynamoDB on-demand, per write request unit ($0.625 per million)
    "dynamodb_read": 0.125,         # DynamoDB on-demand, per read request unit ($0.125 per million)
    "s3_gb_month": 23000.0,         # S3 Standard, per GB-month ($0.023)
}


def _db():
    import portal
    return portal.db()


def _day():
    import portal
    return portal.DAY


def _error(status, message):
    import portal
    return portal.PortalError(status, message)


def _log(what, **details):
    print(json.dumps({"level": "info", "extras": what, **details}))


def _usd(micro):
    return round((micro or 0) / 1_000_000, 2)


def month_of(now):
    return time.strftime("%Y-%m", time.gmtime(now))


def month_start(now):
    t = time.gmtime(now)
    return calendar.timegm((t.tm_year, t.tm_mon, 1, 0, 0, 0))


# ---------------------------------------------------------------- audit

def audit(event, item, now, by, **detail):
    """One line of the extras history. Ids, capability names and numbers only: never a student's text."""
    entry = {"pk": f"{AUDIT_PREFIX}{int(now):010d}#{secrets.token_hex(4)}", "at": int(now), "event": event, "by": by,
             "token_id": item.get("id", ""), "slug": item.get("slug", ""), "ttl": int(now) + AUDIT_KEEP_DAYS * _day(), **detail}
    try:
        _db().put(entry)
    except Exception as error:  # the history must never stop the change it records
        _log("audit_failed", error=type(error).__name__)


def audit_list(limit=100):
    entries = sorted(_db().list_prefix(AUDIT_PREFIX), key=lambda e: -e["at"])[:limit]
    return [{k: v for k, v in e.items() if k not in ("pk", "ttl")} for e in entries]


# ---------------------------------------------------------------- caps

def _class_item():
    return _db().get(CLASS_KEY) or {"pk": CLASS_KEY}


def _save_class(fields):
    item = dict(_class_item(), **fields)
    _db().put(item)
    return item


def class_cap_micro():
    stored = _class_item().get("cap_micro")
    return int(stored) if stored is not None else round(platform_settings.value("capabilities.classMonthlyCapUsd") * 1_000_000)


def app_cap_micro(item):
    stored = (item.get("extras") or {}).get("cap_micro")
    return int(stored) if stored is not None else round(platform_settings.value("capabilities.appMonthlyCapUsd") * 1_000_000)


def _checked_usd(key, value):
    try:
        usd = float(value)
    except (TypeError, ValueError):
        raise _error(400, "The cap must be a number of dollars.")
    low, high = platform_settings.minimum(key), platform_settings.maximum(key)
    if not low <= usd <= high:
        raise _error(400, f"The cap must be from {low} to {high} dollars a month.")
    return round(usd * 1_000_000)


def spend_now(item, now):
    """The stored spend of this month (micro-dollars), 0 when the last measurement is from an earlier month."""
    spend = (item.get("extras") or {}).get("spend") or {}
    return int(spend.get("micro", 0)) if spend.get("month") == month_of(now) else 0


def _class_spend(tokens, now):
    return sum(spend_now(t, now) for t in tokens)


# ---------------------------------------------------------------- measuring

def _metric(qid, namespace, name, dims, stat="Sum"):
    return {"Id": qid, "ReturnData": True, "MetricStat": {"Period": 86400, "Stat": stat, "Metric": {
        "Namespace": namespace, "MetricName": name, "Dimensions": [{"Name": k, "Value": v} for k, v in dims.items()]}}}


def _queries(item):
    """CloudWatch queries for the granted resources: {query id: (capability, price key or "s3_bytes")}."""
    slug, g = item["slug"], capabilities.grants(item)
    queries, meaning = [], {}
    if "queue" in g:
        for i, name in enumerate(("NumberOfMessagesSent", "NumberOfMessagesReceived", "NumberOfMessagesDeleted", "NumberOfEmptyReceives")):
            queries.append(_metric(f"q{i}", "AWS/SQS", name, {"QueueName": f"sd-{slug}-queue"}))
            meaning[f"q{i}"] = ("queue", "sqs_request")
    if "table" in g:
        table = (g["table"].get("outputs") or {}).get("TableName") or f"sd-{slug}-table"
        queries.append(_metric("t0", "AWS/DynamoDB", "ConsumedWriteCapacityUnits", {"TableName": table}))
        queries.append(_metric("t1", "AWS/DynamoDB", "ConsumedReadCapacityUnits", {"TableName": table}))
        meaning.update(t0=("table", "dynamodb_write"), t1=("table", "dynamodb_read"))
    if "bucket" in g and (g["bucket"].get("outputs") or {}).get("BucketName"):
        queries.append(_metric("b0", "AWS/S3", "BucketSizeBytes", {"BucketName": g["bucket"]["outputs"]["BucketName"], "StorageType": "StandardStorage"}, "Average"))
        meaning["b0"] = ("bucket", "s3_bytes")
    return queries, meaning


def _schedule_micro(item, now):
    """A schedule's cost is known from its own timetable: every call is one backend run of at most its timeout."""
    g = capabilities.grants(item).get("schedule")
    if not g:
        return 0
    since = max(month_start(now), int(g.get("granted_at") or now))
    calls = max(0, int((now - since) // (3600 * int(g["params"].get("everyHours", capabilities.DEFAULT_EVERY_HOURS)))))
    gb_seconds = platform_settings.value("backend.memoryMB") / 1024 * platform_settings.value("backend.timeoutSeconds")
    return round(calls * (PRICES["scheduler_call"] + PRICES["lambda_request"] + gb_seconds * PRICES["lambda_gb_second"]))


def measure(item, now):
    """This month's spend on the app's extras: {capability: micro-dollars}. Email (phase R4) is not measured per app (see docs)."""
    import provisioner
    by = {cid: 0 for cid in capabilities.grants(item)}
    if "schedule" in by:
        by["schedule"] = _schedule_micro(item, now)
    queries, meaning = _queries(item)
    if queries:
        start = month_start(now)
        args = {"MetricDataQueries": queries, "StartTime": datetime.datetime.fromtimestamp(start, datetime.timezone.utc),
                "EndTime": datetime.datetime.fromtimestamp(max(now, start + 60), datetime.timezone.utc)}
        days_in_month = calendar.monthrange(*time.gmtime(now)[:2])[1]
        while True:
            page = provisioner.client("cloudwatch").get_metric_data(**args)
            for result in page.get("MetricDataResults") or []:
                cid, price = meaning[result["Id"]]
                values = result.get("Values") or []
                if price == "s3_bytes":  # a daily average of bytes: each day is 1/days of a month
                    by[cid] += round(sum(values) / days_in_month / 1024 ** 3 * PRICES["s3_gb_month"])
                else:
                    by[cid] += round(sum(values) * PRICES[price])
            if not page.get("NextToken"):
                break
            args["NextToken"] = page["NextToken"]
    return by


# ---------------------------------------------------------------- deciding and applying

def _removal_due(item, now):
    return bool(item.get("revoked")) or now >= item["expires_at"] + REMOVE_AFTER_DAYS * _day()


def _auto_reason(item, now, spend, class_over):
    if now >= item["expires_at"]:
        return "expired"
    if spend >= app_cap_micro(item):
        return "cap"
    if class_over:
        return "class_cap"
    return None


def _wanted_pauses(item, now, spend, class_over):
    """{capability: reason or None} after the rules: a teacher's pause stays; the automatic ones follow the numbers."""
    reason = _auto_reason(item, now, spend, class_over)
    return {cid: ("teacher" if g.get("paused") == "teacher" else reason) for cid, g in capabilities.grants(item).items()}


def _set_pauses(item, pauses, now, by):
    """Write the new pause reasons, record each change, and bring the stack in line. Returns the fresh item and the changes made."""
    grants = capabilities.grants(item)
    changes = []
    for cid, reason in pauses.items():
        before = grants[cid].get("paused")
        if before == reason:
            continue
        grants[cid] = dict(grants[cid], paused=reason, paused_at=now if reason else None)
        changes.append((cid, before, reason))
        audit("paused" if reason else "resumed", item, now, by=by, capability=cid, reason=reason or before)
    pending = bool((item.get("extras") or {}).get("pending"))
    if not changes and not pending:
        return item, []
    item = _db().update(item["pk"], {"grants": grants})
    return _sync(item, now), changes


def _sync(item, now):
    import provisioner
    result = provisioner.sync(item)
    extras = dict(item.get("extras") or {}, pending=result == "busy")
    return _db().update(item["pk"], {"extras": extras})


def remove_all(item, now, by, reason):
    """Take every extra away: the functions go back to the sandbox role (and lose the CLASS_RES_* variables), then the stack is
    deleted. If the functions cannot be switched yet, nothing is deleted and the next daily run tries again."""
    import provisioner
    stack = (item.get("app_stack") or {}).get("stack") or capabilities.stack_name(item["slug"])
    had = sorted(capabilities.grants(item))
    extras = dict(item.get("extras") or {}, pending_remove=stack, pending=False)
    item = _db().update(item["pk"], {"grants": {}, "category": "user", "extras": extras}, remove=("app_stack",))
    try:
        item = provisioner.apply(item)
    except Exception as error:
        _log("remove_later", token_id=item["id"], error=type(error).__name__)
        return item
    provisioner.remove(stack)
    extras = {k: v for k, v in (item.get("extras") or {}).items() if k != "pending_remove"}
    item = _db().update(item["pk"], {"extras": extras})
    audit("removed", item, now, by=by, reason=reason, capabilities=had)
    return item


def _warn(subject, message):
    topic = os.environ.get("ALERTS_TOPIC_ARN", "")
    if not topic:
        return False
    try:
        import boto3
        boto3.client("sns").publish(TopicArn=topic, Subject=subject[:99], Message=message)
        return True
    except Exception as error:  # an e-mail must never stop the daily run
        _log("warn_failed", error=type(error).__name__)
        return False


def _reconcile(item, now, class_over):
    """Apply the rules to one app with its stored spend. Returns a list of what changed (for the daily result)."""
    extras = item.get("extras") or {}
    if extras.get("pending_remove"):
        remove_all(dict(item, app_stack={"stack": extras["pending_remove"]}), now, by="platform", reason="retry")
        return [f"{item['slug']}: removed"]
    if not capabilities.grants(item):
        return []
    if _removal_due(item, now):
        remove_all(item, now, by="platform", reason="revoked" if item.get("revoked") else "expired")
        return [f"{item['slug']}: removed"]
    spend = spend_now(item, now)
    month = month_of(now)
    cap = app_cap_micro(item)
    if spend >= cap * WARN_PERCENT // 100 and extras.get("warned") != month:
        item = _db().update(item["pk"], {"extras": dict(extras, warned=month)})
        audit("warned", item, now, by="platform", spend_usd=_usd(spend), cap_usd=_usd(cap))
        _warn(f"App {item['slug']}: AWS extras at {min(100, spend * 100 // max(cap, 1))}% of the monthly cap",
              f"The extras of project {item['slug']} cost about ${_usd(spend)} this month; its cap is ${_usd(cap)}. At the cap they are "
              f"paused until the new month. Open the teacher page, Requests tab, Granted extras, to raise the cap, pause or revoke.")
    item, changes = _set_pauses(item, _wanted_pauses(item, now, spend, class_over), now, by="platform")
    return [f"{item['slug']}: {cid} {'paused (' + reason + ')' if reason else 'resumed'}" for cid, _, reason in changes]


def daily(now):
    """The daily run: measure every app with extras, then apply the caps, the expiry and the removals. Never raises."""
    if not capabilities.available():
        return {"changed": [], "failed": []}
    changed, failed = [], []
    tokens = [t for t in _db().list_prefix("tok#") if capabilities.grants(t) or (t.get("extras") or {}).get("pending_remove")]
    month = month_of(now)
    for i, item in enumerate(tokens):
        if not capabilities.grants(item):
            continue
        try:
            by = measure(item, now)
            spend = {"month": month, "micro": sum(by.values()), "by": by, "at": now}
            tokens[i] = _db().update(item["pk"], {"extras": dict(item.get("extras") or {}, spend=spend)})
        except Exception as error:  # an app that cannot be measured keeps its last numbers; tomorrow tries again
            failed.append(f"{item['slug']}: spend not measured ({type(error).__name__})")
    total, cap = _class_spend(tokens, now), class_cap_micro()
    klass = _class_item()
    if total >= cap * WARN_PERCENT // 100 and klass.get("warned") != month:
        _save_class({"warned": month})
        audit("class_warned", {}, now, by="platform", spend_usd=_usd(total), cap_usd=_usd(cap))
        _warn(f"Class AWS extras at {min(100, total * 100 // max(cap, 1))}% of the monthly cap",
              f"All granted AWS extras together cost about ${_usd(total)} this month; the class cap is ${_usd(cap)}. At the cap every "
              f"app's extras are paused until the new month. Open the teacher page, Requests tab, Granted extras.")
    for item in tokens:
        try:
            changed += _reconcile(item, now, total >= cap)
        except Exception as error:  # one app must not stop the others
            failed.append(f"{item['slug']}: extras not updated ({str(error)[:120]})")
    return {"changed": changed, "failed": failed}


# ---------------------------------------------------------------- the class's e-mail sender (phase R4)

def email_sender():
    """The address apps with the `email` extra send from, or "" (then `email` is not offered)."""
    return str(_class_item().get("email_sender") or "")


def _verified(address):
    """SES must already allow sending from this address, or from its domain. The teacher verifies it in SES (terminal or console)."""
    import provisioner
    from botocore.exceptions import ClientError
    for identity in (address, address.split("@", 1)[1]):
        try:
            if provisioner.client("sesv2").get_email_identity(EmailIdentity=identity).get("VerifiedForSendingStatus"):
                return True
        except ClientError as e:
            if e.response["Error"]["Code"] not in ("NotFoundException", "BadRequestException"):
                raise _error(502, f"Could not ask SES: {e.response['Error'].get('Message', 'AWS error')}")
    return False


def set_email_sender(body, now):
    """Teacher: set (or clear) the class sender. Set only when SES says it is verified; cleared only when no app has `email`."""
    import re
    address = str(body.get("address") or "").strip().lower()
    using = [t for t in _db().list_prefix("tok#") if "email" in capabilities.grants(t)]
    if not address:
        if using:
            raise _error(409, f"{len(using)} app(s) still have e-mail. Revoke it from them first.")
        klass = _class_item()
        klass.pop("email_sender", None)
        _db().put(klass)
        audit("email_sender_cleared", {}, now, by="teacher")
        return overview(now)
    if not re.fullmatch(r"[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}", address):
        raise _error(400, "That is not an e-mail address.")
    if not _verified(address):
        raise _error(409, "SES does not allow sending from this address yet. Verify the address (or its domain) in Amazon SES first, "
                          "in the same region as the platform; a new SES account may also need production access to mail anyone.")
    _save_class({"email_sender": address})
    audit("email_sender_set", {}, now, by="teacher")  # the address itself is not written into the history
    for item in using:  # their role must allow the new address
        _sync(item, now)
    return overview(now)


# ---------------------------------------------------------------- the teacher's side

def _class_over(now):
    return _class_spend(_db().list_prefix("tok#"), now) >= class_cap_micro()


def teacher_action(item, cid, action, now):
    """pause | resume | revoke one granted capability."""
    grants = capabilities.grants(item)
    if cid not in grants:
        raise _error(404, "This app has no such extra.")
    if action == "pause":
        if grants[cid].get("paused") == "teacher":
            return item
        item, _ = _set_pauses(item, {cid: "teacher"}, now, by="teacher")
        return item
    if action == "resume":
        reason = _auto_reason(item, now, spend_now(item, now), _class_over(now))
        if reason:
            raise _error(409, f"It stays paused: {REASON_TEXT[reason].split(': ', 1)[-1]}. "
                              + ("Extend the project first." if reason == "expired" else "Raise the cap first."))
        item, _ = _set_pauses(item, {cid: None}, now, by="teacher")
        return item
    # revoke: the capability leaves the stack (a queue is deleted with its messages; R4 tables and buckets are kept, see capabilities)
    del grants[cid]
    if not grants:
        return remove_all(item, now, by="teacher", reason="revoked")
    import provisioner
    item = _db().update(item["pk"], {"grants": grants})
    audit("revoked", item, now, by="teacher", capability=cid)
    item = _sync(item, now)
    try:
        item = provisioner.apply(item)  # the variable of the revoked capability goes away
    except Exception as error:  # the next publish sets the variables again
        _log("apply_later", token_id=item["id"], error=type(error).__name__)
    return item


def move_to_user(item, now):
    """The teacher moves an app back to a `user` app: every extra is removed (features the teacher switched on stay as they are)."""
    if capabilities.grants(item):
        return remove_all(item, now, by="teacher", reason="moved to user")
    item = _db().update(item["pk"], {"category": "user"})
    audit("moved_to_user", item, now, by="teacher")
    return item


def set_app_cap(item, body, now):
    if body.get("usd") in (None, ""):
        extras = {k: v for k, v in (item.get("extras") or {}).items() if k != "cap_micro"}
        cap = None
    else:
        cap = _checked_usd("capabilities.appMonthlyCapUsd", body.get("usd"))
        extras = dict(item.get("extras") or {}, cap_micro=cap)
    item = _db().update(item["pk"], {"extras": extras})
    audit("cap_set", item, now, by="teacher", cap_usd=_usd(app_cap_micro(item)), default=cap is None)
    if capabilities.grants(item):
        item, _ = _set_pauses(item, _wanted_pauses(item, now, spend_now(item, now), _class_over(now)), now, by="teacher")
    return item


def set_class_cap(body, now):
    if body.get("usd") in (None, ""):
        klass = _class_item()
        klass.pop("cap_micro", None)
        _db().put(klass)
    else:
        _save_class({"cap_micro": _checked_usd("capabilities.classMonthlyCapUsd", body.get("usd"))})
    audit("class_cap_set", {}, now, by="teacher", cap_usd=_usd(class_cap_micro()))
    over = _class_over(now)
    for item in _db().list_prefix("tok#"):
        if capabilities.grants(item):
            _set_pauses(item, _wanted_pauses(item, now, spend_now(item, now), over), now, by="teacher")
    return overview(now)


def _grant_rows(item):
    import resource_requests
    rows = []
    for cid, g in sorted(capabilities.grants(item).items()):
        spec = resource_requests.CATALOGUE.get(cid, {"title": cid})
        rows.append({"capability": cid, "title": spec["title"], "params": g.get("params") or {}, "granted_at": g.get("granted_at"),
                     "request_id": g.get("request_id"), "paused": g.get("paused") or None,
                     "paused_text": REASON_TEXT.get(g.get("paused") or "", ""), "names": sorted((g.get("outputs") or {}).values())})
    return rows


def _spend_view(item, now):
    by = ((item.get("extras") or {}).get("spend") or {})
    same = by.get("month") == month_of(now)
    return {"month": month_of(now), "usd": _usd(spend_now(item, now)), "cap_usd": _usd(app_cap_micro(item)),
            "cap_is_default": (item.get("extras") or {}).get("cap_micro") is None,
            "by_usd": {k: _usd(v) for k, v in (by.get("by") or {}).items()} if same else {}, "measured_at": by.get("at") if same else None}


def overview(now):
    """Teacher: every app with extras (or a removal still to finish), the class's spend against its cap, and the history."""
    tokens = _db().list_prefix("tok#")
    apps = []
    for item in sorted(tokens, key=lambda t: t["slug"]):
        extras = item.get("extras") or {}
        if not capabilities.grants(item) and not extras.get("pending_remove"):
            continue
        apps.append({"token_id": item["id"], "slug": item["slug"], "student_name": item.get("student_name", ""),
                     "category": item.get("category") or "user", "expires_at": item["expires_at"], "revoked": bool(item.get("revoked")),
                     "stack": (item.get("app_stack") or {}).get("stack") or extras.get("pending_remove"),
                     "pending": bool(extras.get("pending")), "removing": bool(extras.get("pending_remove")),
                     "grants": _grant_rows(item), "spend": _spend_view(item, now)})
    klass = _class_item()
    return {"available": capabilities.available(), "apps": apps, "email_sender": email_sender(),
            "class": {"month": month_of(now), "spend_usd": _usd(_class_spend(tokens, now)), "cap_usd": _usd(class_cap_micro()),
                      "cap_is_default": klass.get("cap_micro") is None},
            "audit": audit_list()}


def student_view(item, now):
    """What the student (and their editor) sees: their extras, whether each is paused and why, and the month's spend against the cap."""
    return {"grants": _grant_rows(item), "spend": _spend_view(item, now)}
