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
