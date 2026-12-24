"""An end date for the platform's own logs.

Lambda makes a function's log group on its first run and keeps the lines for ever. The daily sweep gives every log group of THIS stack that has no end
date one: alerts.platformLogDays (90). A group somebody set by hand keeps what they chose. Users' backends (sd-<slug>) have their own, shorter time
(backend.logRetentionDays, set when the backend is made). It never fails the sweep.
"""

import json
import os
import re

import platform_settings

RETENTION_DAYS = platform_settings.value("alerts.platformLogDays")
ALLOWED = (1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365)  # the only numbers CloudWatch takes up to a year


def allowed_days(days):
    """The nearest number CloudWatch takes that keeps the lines at least as long as asked. 0 (or less) means: keep for ever, change nothing."""
    return 0 if days <= 0 else next((n for n in ALLOWED if n >= days), ALLOWED[-1])


def own(name, stack):
    """True for /aws/lambda/<stack>-<Resource>-<random>. A resource name has no dash, so the group of another stack whose name starts with ours
    (class-hosting and class-hosting-dev) is not ours."""
    return bool(re.fullmatch(rf"/aws/lambda/{re.escape(stack)}-[A-Za-z0-9]+-[A-Za-z0-9]+", name))


def apply(logs, stack, days=None):
    """Returns how many log groups got an end date."""
    days, changed, args = allowed_days(RETENTION_DAYS if days is None else days), 0, {}
    while days:
        page = logs.describe_log_groups(logGroupNamePrefix=f"/aws/lambda/{stack}-", **args)
        for group in page.get("logGroups", []):
            if own(group["logGroupName"], stack) and not group.get("retentionInDays"):
                logs.put_retention_policy(logGroupName=group["logGroupName"], retentionInDays=days)
                changed += 1
        if not page.get("nextToken"):
            break
        args = {"nextToken": page["nextToken"]}
    return changed


def daily():
    stack = os.environ.get("PLATFORM_STACK")
    if not stack:
        return
    try:
        import boto3
        print(json.dumps({"platform_logs_given_an_end_date": apply(boto3.client("logs"), stack)}))
    except Exception as error:
        print(json.dumps({"platform_logs_failed": type(error).__name__}))
