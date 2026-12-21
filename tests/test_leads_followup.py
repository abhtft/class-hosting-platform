"""The morning follow-up e-mail (lambda/leads_followup.py; docs/LEADS.md "Morning follow-up e-mail") and its template guards.

Checks:
- Only leads still "new" after leads.followupAfterHours and within the look-back count; other statuses, fresh leads and old ones do not.
- One e-mail with per-site counts, the oldest wait and the channels; no name, phone or e-mail; nothing waits, no e-mail; no alerts address, no e-mail.
- Template: off by default, only with lead analytics and the alerts e-mail; the function may scan the leads table and publish to the alerts topic, nothing else.
"""
import contextlib
import io
import os
import re
import sys

os.environ.update(AWS_REGION="us-east-1", AWS_DEFAULT_REGION="us-east-1", AWS_ACCESS_KEY_ID="x", AWS_SECRET_ACCESS_KEY="x")
os.environ.pop("ALERTS_TOPIC_ARN", None)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "lambda"))
import leads_followup as f  # noqa: E402

NOW = 1_800_000_000
H = 3600


def lead(slug, hours_ago, status="new", channel="form", name="Ravi Kumar", phone="+919876543210"):
    return {"pk": f"lead#{slug}#{NOW - hours_ago * H:010d}#abcd1234", "kind": "lead", "slug": slug, "created_at": NOW - hours_ago * H, "status": status,
            "channel": channel, "name": name, "phone": phone, "email": "ravi" + chr(64) + "example.com"}


items = [lead("mds", 30), lead("mds", 80, channel="chat"), lead("mds", 2), lead("mds", 50, status="contacted"), lead("mds", 40 * 24),
         lead("yatra", 26, channel="meta_ad"), {"pk": "dup#mds#x", "lead": "lead#mds#1"}, {"pk": "lead#mds#gone", "kind": "gone", "slug": "mds"}]
found = f.waiting(items, NOW)
assert found == {"mds": {"count": 2, "oldest_hours": 80, "channels": {"form": 1, "chat": 1}}, "yatra": {"count": 1, "oldest_hours": 26, "channels": {"meta_ad": 1}}}, found
print("  ok  only leads still new after the wait and within the look-back count")

subject, text = f.message(found)
assert subject == "3 leads still waiting for a call"
assert text.index("- mds: 2 waiting, the oldest for 3 days") < text.index("- yatra: 1 waiting, the oldest for 26 hours")
assert "a chat with the business's assistant" in text and "a Meta lead ad" in text
assert not any(word in text + subject for word in ("Ravi", "98765", "example.com"))
assert f.message({}) is None
print("  ok  one e-mail: counts, the oldest wait and the channels per site, and no names or numbers")

sent = []
with contextlib.redirect_stdout(io.StringIO()):
    assert f.run(NOW, items=items, publish=lambda s, t: sent.append(s)) == {"sites": 2, "leads": 3, "sent": False} and not sent  # no alerts address
    os.environ["ALERTS_TOPIC_ARN"] = "arn:aws:sns:us-east-1:ACCOUNT:alerts"
    assert f.run(NOW, items=items, publish=lambda s, t: sent.append(s))["sent"] is True and sent == [subject]
    assert f.run(NOW, items=[lead("mds", 1)], publish=lambda s, t: sent.append(s))["sent"] is False and len(sent) == 1
many = [lead(f"site{n:02d}", 30) for n in range(30)]
assert f.message(f.waiting(many, NOW))[1].count("\n- ") == f.MAX_SITES_LISTED + 1 and "and 5 more sites" in f.message(f.waiting(many, NOW))[1]
print("  ok  sent only when something waits and the alerts address is set; a long list is cut and counted")

template = open(os.path.join(os.path.dirname(__file__), "..", "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")
params = template[template.index("\nParameters:"):template.index("\nConditions:")]
assert re.search(r"  LeadsFollowupEnabled:\n    Type: String\n    Default: 'false'\n    AllowedValues: \['false', 'true'\]", params), "off unless asked for"
assert "UseLeadsFollowup: !And [!Condition UseLeadsAlerts, !Equals [!Ref LeadsFollowupEnabled, 'true']]" in template, "needs lead analytics and the alerts e-mail"
start = template.index("\n  LeadsFollowupFunction:\n")
fn = template[start:template.index("\n  # ----------", start)]
assert "Condition: UseLeadsFollowup" in fn and "Handler: leads_followup.handler" in fn and "Schedule: cron(30 3 * * ? *)" in fn
code = re.sub(r"#[^\n]*", "", fn)
assert sorted(re.findall(r"Action: ([\w:]+)", code)) == ["dynamodb:Scan", "sns:Publish"], "scan the leads table and publish one e-mail, nothing else"
assert re.search(r"Action: dynamodb:Scan\n\s+Resource: !GetAtt LeadsTable\.Arn", code) and re.search(r"Action: sns:Publish\n\s+Resource: !Ref AlertsTopic", code)
assert "Events:" in fn and "HttpApi" not in fn, "a schedule only: no public address"
print("  ok  template: off by default, a schedule only, and only a scan of the leads table and one topic")
print("leads follow-up: all checks passed")
