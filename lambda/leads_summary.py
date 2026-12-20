"""Lead summaries for the new teacher portal (docs/PORTAL_APP.md, plan S11 and S19). Off unless the stack parameter LeadsSummaryEnabled is 'true'.

With it on:
  - a lead's status change also saves when it happened: `status_at` {status: time} on the lead (leads.update_lead calls `stamp`);
  - GET /api/admin/leads/summary?days=&slug= gives exact counts across every lead (the Leads tab lists at most leads.listMax):
    by status, by source, new leads per day (UTC) for the last `days` (at most leads.summaryMaxDays), and how long the first contact took
    (median hours from the lead to its first `contacted` stamp, over the leads that have one);
  - GET /api/admin/leads/chat gives the site chat's lead counters per agent, for the sites whose bubble is on: counts by status and the last
    time, read from the agent's hashed lead index (chatwoot_leads.py). No contact details exist there, so none are returned.
With it off both routes answer {"enabled": false} and nothing is stamped. Reads only; no new table."""
import os
import statistics
import time

import platform_settings
from portal import PortalError

DAY = 86400
MAX_DAYS = platform_settings.value("leads.summaryMaxDays")


def enabled():
    return os.environ.get("LEADS_SUMMARY_ENABLED") == "true"


def stamp(current, fields, now):
    """Add the status change time to the fields leads.update_lead is about to save. Only a real change, only with the switch on."""
    status = fields.get("status")
    if not enabled() or not status or status == current.get("status"):
        return fields
    return {**fields, "status_at": {**(current.get("status_at") or {}), status: int(now)}}


def _source(lead):
    click = lead.get("click") or {}
    return (lead.get("utm") or {}).get("utm_source") or ("meta" if click.get("fbclid") else "google" if click.get("gclid") else lead.get("ref") or "direct")


def _day(ts):
    return time.strftime("%Y-%m-%d", time.gmtime(int(ts)))


def summary(all_leads, statuses, query, now):
    """Exact counts over the given leads (the caller reads them from the leads table)."""
    if not enabled():
        return {"enabled": False}
    try:
        days = int(query.get("days") or 30)
    except (TypeError, ValueError):
        raise PortalError(400, "days is a whole number.") from None
    if not 1 <= days <= MAX_DAYS:
        raise PortalError(400, f"days is from 1 to {MAX_DAYS}.")
    first = (int(now) // DAY - days + 1) * DAY
    per_day = {_day(first + i * DAY): 0 for i in range(days)}
    by_status = {s: 0 for s in statuses}
    sources = {}
    waits = []
    for lead in all_leads:
        by_status[lead.get("status") or "new"] = by_status.get(lead.get("status") or "new", 0) + 1
        key = _source(lead)
        sources[key] = sources.get(key, 0) + 1
        created = int(lead.get("created_at") or 0)
        if created >= first:
            per_day[_day(created)] = per_day.get(_day(created), 0) + 1
        contacted = (lead.get("status_at") or {}).get("contacted")
        if contacted and int(contacted) >= created:
            waits.append((int(contacted) - created) / 3600)
    return {"enabled": True, "total": len(all_leads), "statuses": by_status, "sources": sources,
            "days": [{"day": d, "count": n} for d, n in sorted(per_day.items())],
            "contact": {"measured": len(waits), "median_hours": round(statistics.median(waits), 1) if waits else None}}


# The site chat side (app.py and the tests plug in other readers): the site's agent link and the agent's lead index.
read_index = None


def _read_index(tenant_id, agent_id):
    table = os.environ.get("CHATWOOT_TABLE")
    if not table:
        return None
    import boto3
    import chatwoot_leads
    return boto3.resource("dynamodb").Table(table).get_item(Key={"pk": chatwoot_leads.lead_index_key(tenant_id, agent_id)}).get("Item")


def chat(tokens, now, link_of=None):
    """Lead counters of the agents that answer the class's site chat bubbles, one row per agent with the sites it answers."""
    if not enabled():
        return {"enabled": False}
    import site_chat_switch
    if not site_chat_switch.available():
        return {"enabled": True, "available": False, "agents": []}
    link_of = link_of or site_chat_switch.link_of
    agents = {}
    for item in tokens:
        if not site_chat_switch.settings(item)["enabled"] or item.get("revoked"):
            continue
        link = link_of(item["slug"])
        if not link:
            continue
        row = agents.setdefault((link["tenant_id"], link["agent_id"]), {"agent": link["name"], "sites": [], "total": 0, "new": 0, "warm": 0, "hot": 0, "last_at": 0})
        row["sites"].append(item["slug"])
    for (tenant_id, agent_id), row in agents.items():
        try:
            idx = (read_index or _read_index)(tenant_id, agent_id)
        except Exception as error:  # noqa: BLE001 one unreadable agent shows as no leads, the rest still show
            print(f"site chat lead index unreadable: {type(error).__name__}")
            idx = None
        if not isinstance(idx, dict) or idx.get("tenant_id") != tenant_id or (isinstance(idx.get("ttl"), (int, float)) and idx["ttl"] < now):
            continue
        for meta in (idx.get("entries") or {}).values():
            meta = meta if isinstance(meta, dict) else {}
            status = meta.get("status") if meta.get("status") in ("new", "warm", "hot") else "warm"
            row["total"] += 1
            row[status] += 1
            row["last_at"] = max(row["last_at"], int(meta.get("last_seen") or 0))
    rows = sorted(agents.values(), key=lambda r: (-r["total"], r["agent"]))
    for r in rows:
        r["sites"].sort()
    return {"enabled": True, "available": True, "agents": rows}
