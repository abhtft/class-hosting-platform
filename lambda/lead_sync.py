"""New leads out to the workflow engine (docs/LEADS.md "Sending new leads to n8n"): the wiring step of the suite plan.

When a site's lead setting `sync` is on and the workflow engine is installed, each NEW lead on that site (from the form, a Meta lead ad or the
chat agent; not a merged repeat) becomes one `lead_sync` job on the engine's queue. The engine (n8n on the laptop) does what the business wants
with it: a row in a Google Sheet, a CRM, a WhatsApp to the owner. It reports back like any job; past its deadline the owner gets an alert.

Rules:
  * Never fatal: a lead is kept whatever happens here. A failure is one log line with an outcome code.
  * Once per lead: the job's idempotency key is the lead's id, so a retried write makes no second job.
  * The lead's details travel only in the queue message, as the engine's contract says for every input (SQS keeps it at most 14 days). The job
    record on the platform holds ids, status and times, never the contact.
  * The business in the job is "site-<site name>", so a site's jobs never mix with a Studio business of the same name.
"""
import os
import re

NEXT_KINDS = ("reminder", "feedback", "upsell")
NEXT_ON = ("contacted", "qualified", "won")  # the lead statuses a next step may start from (never new, lost or spam)
AGENT_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")

DETAIL_KEYS = ("name", "phone", "email", "interest", "note", "channel", "channels")


def enabled():
    """True when the template gave the leads function the engine's queue (lead analytics and the workflow engine are both installed)."""
    return os.environ.get("LEAD_SYNC_ENABLED") == "true" and bool(os.environ.get("WORKFLOW_ENGINE_QUEUE_URL")) and bool(os.environ.get("CHATWOOT_TABLE"))


def job_input(item, lead):
    """What the engine's flow gets for one lead: the site, the lead's id and details, where it came from and when."""
    import leads
    out = {"site": item["slug"], "lead_id": leads.lead_id(lead["pk"]), "created_at": lead.get("created_at"),
           **{key: lead.get(key) for key in DETAIL_KEYS if lead.get(key) not in (None, "", [])},
           "utm": lead.get("utm") or {}}
    if lead.get("meta"):
        out["meta"] = lead["meta"]
    return out


def send(item, lead, now, store=None, queue=None):
    """Make the lead's job. Returns an outcome code: "made", "repeat", "off", "not_installed" or "error"."""
    import leads
    import workflow_engine as engine
    if not enabled():
        return "not_installed"
    if not leads.settings(item).get("sync"):
        return "off"
    try:
        job, made = engine.create_job(store or engine.default_store(), queue or engine.default_queue, "site-" + item["slug"], "lead_sync",
                                      job_input(item, lead), "lead:" + leads.lead_id(lead["pk"]).replace("~", ":"), now)
    except Exception as error:  # noqa: BLE001 -- the lead is kept either way
        leads.log("lead_sync", slug=item["slug"], outcome="error", error=type(error).__name__)
        return "error"
    outcome = "made" if made else "repeat"
    leads.log("lead_sync", slug=item["slug"], lead=leads.lead_id(lead["pk"]), job=job.get("job_id"), outcome=outcome, status=job.get("status"))
    return outcome


# ---------------------------------------------------------------- next-step bots (Studio 2.0 Phase 3b)
def clean_next_step(value):
    """A site's `next_step` setting: None (off) or {"agent", "kind", "on"}. Raises ValueError with a plain message for anything else."""
    if value in (None, False, {}):
        return None
    if not isinstance(value, dict) or set(value) - {"agent", "kind", "on"}:
        raise ValueError("next_step is off (null) or {agent, kind, on}.")
    agent, kind, on = value.get("agent"), value.get("kind"), value.get("on")
    if not isinstance(agent, str) or not AGENT_RE.fullmatch(agent):
        raise ValueError("next_step.agent is the next-step bot's name (lowercase letters, digits and -).")
    if kind not in NEXT_KINDS:
        raise ValueError(f"next_step.kind is one of {', '.join(NEXT_KINDS)}.")
    if on not in NEXT_ON:
        raise ValueError(f"next_step.on is one of {', '.join(NEXT_ON)}.")
    return {"agent": agent, "kind": kind, "on": on}


def consented(lead, kind):
    """A reminder or a feedback request needs the person's own agreement to be contacted about their enquiry (any consent the person gave, not a lead the
    business typed in); a next offer is marketing and needs the marketing tick."""
    consent = lead.get("consent")
    if not isinstance(consent, dict) or consent.get("version") in (None, "", "added_by_business"):
        return False
    return consent.get("marketing") is True if kind == "upsell" else True


def next_step_input(item, lead, step):
    """What the engine's flow gets: the site, the lead, the next-step bot and its kind, and the details it needs to write to the person."""
    import leads
    return {"site": item["slug"], "lead_id": leads.lead_id(lead["pk"]), "agent": step["agent"], "kind": step["kind"], "status": lead.get("status"),
            **{key: lead.get(key) for key in DETAIL_KEYS if lead.get(key) not in (None, "", [])}}


def send_next_step(item, lead, now, store=None, queue=None):
    """When a lead reaches the status the site's next step starts on, make one `next_step` job. The engine (n8n) writes to the person through the
    next-step bot, with the channel's own rules (WhatsApp templates and opt-in). Returns "made", "repeat", "off", "no_consent", "not_installed" or "error"."""
    import leads
    import workflow_engine as engine
    if not enabled():
        return "not_installed"
    step = leads.settings(item).get("next_step")
    if not step or lead.get("status") != step.get("on"):
        return "off"
    if not consented(lead, step["kind"]):
        leads.log("next_step", slug=item["slug"], lead=leads.lead_id(lead["pk"]), outcome="no_consent")
        return "no_consent"
    try:
        job, made = engine.create_job(store or engine.default_store(), queue or engine.default_queue, "site-" + item["slug"], "next_step",
                                      next_step_input(item, lead, step), "next:" + leads.lead_id(lead["pk"]).replace("~", ":") + ":" + step["on"], now)
    except Exception as error:  # noqa: BLE001 -- the lead's change is kept either way
        leads.log("next_step", slug=item["slug"], outcome="error", error=type(error).__name__)
        return "error"
    outcome = "made" if made else "repeat"
    leads.log("next_step", slug=item["slug"], lead=leads.lead_id(lead["pk"]), job=job.get("job_id"), outcome=outcome, agent=step["agent"], kind=step["kind"])
    return outcome


def is_next_step_event(event):
    """A direct invoke from the portal (leads.start_next_step): our kind and none of the parts an HTTP request carries."""
    return isinstance(event, dict) and event.get("kind") == "next_step" and "requestContext" not in event and "rawPath" not in event


def handle_next_step(event, now):
    """In the leads function: load the lead and its site again (the portal only names the lead) and make the job when the rules allow it."""
    import leads
    lid = event.get("lead")
    if not isinstance(lid, str) or not leads.LEAD_ID_RE.match(lid):
        return {"outcome": "bad_event"}
    lead = leads.store().get(leads.pk_for(lid))
    item = leads.site_item(lead.get("slug")) if lead and lead.get("kind") == "lead" else None
    if not item:
        return {"outcome": "not_found"}
    return {"outcome": send_next_step(item, lead, now)}
