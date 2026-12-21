"""Studio's built-in tools (Studio 2.0, step S2 and S3): tools that need no Google file and no connection.

  business_hours  "Are you open now?", "Sunday ko khula hai?": answered by code from the hours the owner typed, with the clock. The model only
                  words the answer; it never guesses a time. No outside call, so it adds nothing to a reply's time.
  save_lead       "Mera naam Ravi hai, number 98xxxxxx": once the customer agrees, their name and number go to the Leads tab of the site the
                  tool names, with channel "chat" (leads_chat.py). The customer's words are never logged here.

Both are declared to the agent loop by chatwoot_agent.library_tools, like the sheet tools, and both can be tested from Studio's Tools page.
"""
import json
import time

import leads_chat
import tool_library

DAY_NAMES = {"mon": "Monday", "tue": "Tuesday", "wed": "Wednesday", "thu": "Thursday", "fri": "Friday", "sat": "Saturday", "sun": "Sunday"}
LOOK_AHEAD_DAYS = 8  # how far "next open" looks (a full week and one day)


def _local(now, offset_minutes):
    """(weekday key, date text, minutes since local midnight) at the business's place."""
    t = time.gmtime(now + offset_minutes * 60)
    return tool_library.DAYS[t.tm_wday], time.strftime("%Y-%m-%d", t), t.tm_hour * 60 + t.tm_min


def _minutes(hhmm):
    return int(hhmm[:2]) * 60 + int(hhmm[3:])


def _spans_text(spans):
    return ", ".join(f"{a} to {b}" for a, b in spans) if spans else "closed"


def hours_answer(definition, now):
    """The facts for one question about opening hours, as a dict. Pure: the same definition and moment give the same answer."""
    s = definition["settings"]
    offset, week, closed = s.get("utc_offset_minutes", 330), s["week"], set(s.get("closed_dates") or [])
    day, date, minute = _local(now, offset)
    today = [] if date in closed else week.get(day) or []
    open_now = any(_minutes(a) <= minute < _minutes(b) for a, b in today)
    closes_at = next((b for a, b in today if _minutes(a) <= minute < _minutes(b)), "")
    next_open = ""
    if not open_now:
        later_today = [a for a, _b in today if _minutes(a) > minute]
        if later_today:
            next_open = f"today at {later_today[0]}"
        else:
            for ahead in range(1, LOOK_AHEAD_DAYS):
                d, dt, _m = _local(now + ahead * 86400, offset)
                spans = [] if dt in closed else week.get(d) or []
                if spans:
                    next_open = f"{'tomorrow' if ahead == 1 else DAY_NAMES[d]} ({dt}) at {spans[0][0]}"
                    break
    out = {
        "now_local": f"{DAY_NAMES[day]} {date} {minute // 60:02d}:{minute % 60:02d}",
        "open_now": open_now,
        "today": "closed for a holiday" if date in closed else _spans_text(today),
        "closes_at": closes_at,
        "next_open": next_open,
        "week": {DAY_NAMES[d]: _spans_text(week.get(d) or []) for d in tool_library.DAYS},
    }
    upcoming = sorted(x for x in closed if x >= date)[:5]
    if upcoming:
        out["closed_on"] = upcoming
    if s.get("address"):
        out["address"] = s["address"]
    if s.get("map_link"):
        out["map_link"] = s["map_link"]
    return out


def hours_tool(tool_rec, metrics, now_fn=time.time):
    """(name, description, args, fn) for the agent loop."""
    defn = tool_rec["live"]

    def run(_args):
        metrics["tool"] = {"id": tool_rec["id"], "revision": tool_rec["live_revision"], "status": "ok", "reason": ""}
        return json.dumps(hours_answer(defn, int(now_fn())), ensure_ascii=False)

    desc = f"{defn['when_to_use']} Gives the opening hours, whether the business is open right now, and where it is."
    return tool_rec["id"], desc, {}, run


LEAD_SAVED = ("new", "merged")
LEAD_REPLIES = {
    "new": "Saved. Tell the customer the business will contact them soon.",
    "merged": "Saved (this customer had already left their details today). Tell the customer the business will contact them soon.",
    "consent": "Not saved: first ask whether they agree to share their name and number with the business, and wait for a yes.",
    "name": "Not saved: ask for their name.",
    "phone": "Not saved: the number does not look right. Ask for a 10-digit mobile number, or one with + and the country code.",
    "rate_contact": "Not saved: their details are already with the business today. Tell them the business will contact them.",
}
LEAD_FAILED = "Not saved: the details could not be kept right now. Tell the customer to call or message the business directly."


def dry_sender(**fields):
    """A test chat in Studio: the same checks as the leads function for the name and number, and nothing is kept."""
    import leads
    if not leads._clean(fields.get("name"), 81) or leads.LINK_RE.search(fields.get("name") or ""):
        return "name"
    return "new" if leads.normalise_phone(str(fields.get("phone") or "")) else "phone"


def lead_tool(tool_rec, tenant_id, agent_id, metrics, failed, sender=leads_chat.send):
    """(name, description, args, fn) for the agent loop. The model must pass consent=true only after the customer said yes in the chat."""
    defn = tool_rec["live"]
    site, hint = defn["settings"]["site"], defn["settings"].get("interest_hint") or ""

    def run(args):
        if args.get("consent") is not True:
            outcome = "consent"
        else:
            outcome = sender(site=site, tenant_id=tenant_id, agent_id=agent_id, name=args.get("name") or "", phone=args.get("phone") or "",
                             interest=args.get("interest") or "", note=args.get("note") or "")
        ok = outcome in LEAD_SAVED
        metrics["tool"] = {"id": tool_rec["id"], "revision": tool_rec["live_revision"], "status": "ok" if ok else "handover" if outcome not in LEAD_REPLIES else "not_found",
                           "reason": "" if ok else outcome}
        if outcome not in LEAD_REPLIES and defn.get("on_error", "fallback") == "handover":
            failed["reason"] = f"lead_{outcome}"
        return LEAD_REPLIES.get(outcome, LEAD_FAILED)

    desc = ("Use it ONLY after the customer said yes to sharing their name and number with the business; set consent to true only then. "
            f"{defn['when_to_use']} Keeps the customer's name and phone number so the business can call them back."
            + (f" For interest, use a short word such as: {hint}." if hint else ""))
    return tool_rec["id"], desc, {"name": "text", "phone": "text", "interest": "text?", "note": "text?", "consent": "bool"}, run


def test_result(definition, tenant_id, now, check=None):
    """What Studio's Test button shows for a built-in tool: {"status", "rows", "truncated", "reason", "message", "preview"}."""
    if definition["type"] == "business_hours":
        preview = hours_answer(definition, now)
        state = "open" if preview["open_now"] else "closed"
        return {"status": "ok", "rows": [], "truncated": False, "reason": None, "preview": preview,
                "message": f"Right now ({preview['now_local']}) the business is {state}. Today: {preview['today']}."}
    outcome = (check or leads_chat.check)(definition["settings"]["site"], tenant_id)
    if outcome == "ready":
        return {"status": "ok", "rows": [], "truncated": False, "reason": None, "preview": {"site": definition["settings"]["site"]},
                "message": f"The site {definition['settings']['site']} collects leads: a lead from the chat will show in its Leads tab with the channel chat."}
    reason = {"off": "The site does not collect leads yet: switch on the lead card for it in the portal first.",
              "not_installed": "Lead analytics is not installed on this platform."}.get(outcome, "The site could not be checked. Try again.")
    return {"status": "handover", "rows": [], "truncated": False, "reason": outcome, "preview": {}, "message": reason}
