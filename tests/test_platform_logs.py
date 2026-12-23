"""The platform's own logs get an end date from the daily sweep (lambda/platform_logs.py): only this stack's, only those without one, never failing the sweep.

Run: python tests/test_platform_logs.py
"""

import contextlib
import io
import os
import sys

root = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, os.path.join(root, "lambda"))
import platform_logs  # noqa: E402


class Logs:
    def __init__(self, pages):
        self.pages, self.put = pages, []

    def describe_log_groups(self, logGroupNamePrefix, nextToken=None):
        n = int(nextToken or 0)
        groups = [g for g in self.pages[n] if g["logGroupName"].startswith(logGroupNamePrefix)]
        return {"logGroups": groups, **({"nextToken": str(n + 1)} if n + 1 < len(self.pages) else {})}

    def put_retention_policy(self, logGroupName, retentionInDays):
        self.put.append((logGroupName, retentionInDays))


def group(name, days=None):
    return {"logGroupName": "/aws/lambda/" + name, **({"retentionInDays": days} if days else {})}


logs = Logs([[group("class-hosting-DeployFunction-abc123"), group("class-hosting-dev-DeployFunction-abc123"), group("class-hosting-LeadsFunction-x1", 30)],
             [group("class-hosting-SweeperFunction-Zz9"), group("sd-asha", 7), group("sd-binu")]])
assert platform_logs.apply(logs, "class-hosting") == 2
assert logs.put == [("/aws/lambda/class-hosting-DeployFunction-abc123", 90), ("/aws/lambda/class-hosting-SweeperFunction-Zz9", 90)], logs.put
print("  ok  every page of this stack's logs without an end date gets 90 days; another stack, a user's backend and a time set by hand are left alone")

logs = Logs([[group("class-hosting-dev-DeployFunction-abc123")]])
assert platform_logs.apply(logs, "class-hosting-dev", 45) == 1 and logs.put[0][1] == 60
assert platform_logs.apply(logs, "class-hosting-dev", 0) == 0 and len(logs.put) == 1
assert [platform_logs.allowed_days(n) for n in (0, 1, 90, 91, 365, 9999)] == [0, 1, 90, 120, 365, 365]
print("  ok  a number CloudWatch does not take becomes the next longer one, and 0 changes nothing")


class Broken:
    @staticmethod
    def client(name):
        raise RuntimeError("no permission")


before, sys.modules["boto3"] = sys.modules.get("boto3"), Broken
os.environ["PLATFORM_STACK"] = "class-hosting"
out = io.StringIO()
with contextlib.redirect_stdout(out):
    platform_logs.daily()
assert "platform_logs_failed" in out.getvalue() and "RuntimeError" in out.getvalue()
del os.environ["PLATFORM_STACK"]
platform_logs.daily()
print("  ok  a problem is logged and never fails the sweep")
print("test_platform_logs.py: all checks passed")
