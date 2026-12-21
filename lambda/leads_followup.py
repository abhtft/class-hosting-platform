"""The morning follow-up list (docs/LEADS.md "Morning follow-up e-mail"): a native playbook of the suite plan, run on AWS so it never waits on a laptop.

Once a day (09:00 in India by default) it reads the leads table and, when any lead is still "new" after `leads.followupAfterHours`, sends ONE
e-mail to the alerts address: how many leads wait on each site, how long the oldest has waited, and which channels they came from. No name,
phone or e-mail is in it; the people are in the Leads tab and the client screen. Nothing waits: no e-mail.

Its own function (template LeadsFollowupFunction, only with LeadsFollowupEnabled='true' and the alerts e-mail set): it may scan the leads table
and publish to the alerts topic, nothing else. It writes nothing.
"""
import os
import time

import leads
import platform_settings

AFTER_HOURS = platform_settings.value("leads.followupAfterHours")
LOOK_BACK_DAYS = 30  # older "new" leads are left out: after a month they are no longer a follow-up but a clean-up (fixed)
MAX_SITES_LISTED = 25  # sites named in one e-mail; the rest are counted (fixed)
HOUR = 3600


def waiting(items, now):
    """{site: {"count", "oldest_hours", "channels": {channel: n}}} for leads still new after AFTER_HOURS and within LOOK_BACK_DAYS."""
    out = {}
    for lead in items:
        if lead.get("kind") != "lead" or lead.get("status") != "new":
            continue
        age = now - int(lead.get("created_at") or now)
        if age < AFTER_HOURS * HOUR or age > LOOK_BACK_DAYS * 86400:
            continue
        site = out.setdefault(str(lead.get("slug") or "?"), {"count": 0, "oldest_hours": 0, "channels": {}})
        site["count"] += 1
        site["oldest_hours"] = max(site["oldest_hours"], age // HOUR)
        channel = lead.get("channel") or "form"
        site["channels"][channel] = site["channels"].get(channel, 0) + 1
    return out


def _age(hours):
    return f"{hours // 24} day{'s' if hours // 24 != 1 else ''}" if hours >= 48 else f"{hours} hours"


def message(found):
    """(subject, text) for the e-mail, or None when nothing waits."""
    if not found:
        return None
    total = sum(s["count"] for s in found.values())
    ranked = sorted(found.items(), key=lambda kv: (-kv[1]["oldest_hours"], kv[0]))
    lines = []
    for slug, s in ranked[:MAX_SITES_LISTED]:
        words = ", ".join(f"{n} from {leads.CHANNEL_WORDS.get(ch, ch)}" for ch, n in sorted(s["channels"].items()))
        lines.append(f"- {slug}: {s['count']} waiting, the oldest for {_age(s['oldest_hours'])} ({words})")
    if len(ranked) > MAX_SITES_LISTED:
        lines.append(f"- and {len(ranked) - MAX_SITES_LISTED} more sites")
    subject = f"{total} lead{'s' if total != 1 else ''} still waiting for a call"
    text = (f"These leads are still marked new after {AFTER_HOURS} hours:\n" + "\n".join(lines) + "\n\n"
            "Open the Leads tab (or the client screen) to call them and set their status. This e-mail has no names or numbers on purpose.")
    return subject, text


def run(now, items=None, publish=None):
    """One pass. Returns {"sites", "leads", "sent"} (numbers only, also logged)."""
    found = waiting(items if items is not None else leads.store().list_prefix("lead#"), now)
    made = message(found)
    sent = False
    if made and os.environ.get("ALERTS_TOPIC_ARN"):
        subject, text = made
        (publish or _publish)(subject, text)
        sent = True
    result = {"sites": len(found), "leads": sum(s["count"] for s in found.values()), "sent": sent}
    leads.log("leads_followup", **result)
    return result


def _publish(subject, text):
    import boto3
    boto3.client("sns").publish(TopicArn=os.environ["ALERTS_TOPIC_ARN"], Subject=subject[:100], Message=text)


def handler(event=None, context=None):
    return run(int(time.time()))
