"""Leads from a business's chat agent (Studio's save_lead tool, docs/LEADS.md "Leads from the chat agent").

A customer who agrees in a chat to share their name and number is kept as a lead on the site the tool names, like a form, with channel "chat".
Two halves, one file, so both sides read the same rules:

  * send(...)    runs in the chat worker (chatwoot_agent.py). It never touches the leads table: it invokes the leads function directly
                 (lambda:InvokeFunction on that one function, granted only when lead analytics is installed) and waits for its answer.
  * handle(...)  runs in the leads function (leads_api.handler), which already reads sites and writes leads. It checks everything again,
                 because the worker's word is not trusted: the site must collect leads, the name and number must look right, and the
                 customer's agreement must be stated. Then leads.keep_lead stores it with the same limits as a form.

What the customer wrote is never logged: one line with the site, the business and an outcome code.
"""
import json
import os
import re

KIND = "chat_lead"
TENANT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
AGENT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
CONSENT_VERSION = "chat_agent"
INVOKE_TIMEOUT = 8  # seconds the worker waits for the leads function (fixed: a chat turn has little time left after the model)

_client = {}


def enabled():
    """True in the worker when lead analytics is installed (the template gives the leads function's name)."""
    return bool(os.environ.get("LEADS_FUNCTION"))


def _lambda():
    if "c" not in _client:
        import boto3
        from botocore.config import Config
        _client["c"] = boto3.client("lambda", config=Config(connect_timeout=2, read_timeout=INVOKE_TIMEOUT, retries={"max_attempts": 1}))
    return _client["c"]


def send(*, site, tenant_id, agent_id, name, phone, interest, note):
    """Worker side. Returns the outcome code from the leads function ("new", "merged", "off", "name", "phone", ...), or "error"."""
    return _invoke({"kind": KIND, "site": site, "tenant_id": tenant_id, "agent_id": agent_id,
                    "name": name, "phone": phone, "interest": interest or "", "note": note or "", "consent": True})


def check(site, tenant_id):
    """Worker side, for Studio's Test button: "ready" when the site collects leads, otherwise why not. Nothing is kept."""
    return _invoke({"kind": KIND, "check": True, "site": site, "tenant_id": tenant_id, "agent_id": "studio-test"})


def _invoke(payload):
    if not enabled():
        return "not_installed"
    try:
        answer = _lambda().invoke(FunctionName=os.environ["LEADS_FUNCTION"], InvocationType="RequestResponse",
                                  Payload=json.dumps(payload).encode("utf8"))
        body = json.loads(answer["Payload"].read() or b"{}")
    except Exception:  # noqa: BLE001 -- any failure is one outcome for the model: not saved
        return "error"
    return str(body.get("outcome") or "error")[:30]


def is_chat_event(event):
    """A direct invoke from the worker: our kind and none of the parts an HTTP request carries."""
    return isinstance(event, dict) and event.get("kind") == KIND and "requestContext" not in event and "rawPath" not in event


def handle(event, now):
    """Leads-function side: check and keep one chat lead (or, with "check", only say whether the site collects leads). Returns {"outcome": code}."""
    import leads
    site, tenant, agent = event.get("site"), event.get("tenant_id"), event.get("agent_id")
    if not (isinstance(tenant, str) and TENANT_RE.match(tenant)) or not (isinstance(agent, str) and AGENT_RE.match(agent)):
        return _done("shape", site, tenant)
    item = leads.site_item(site)
    if not item or not leads.live(item, now):
        return _done("off", site, tenant)
    if event.get("check") is True:
        return _done("ready", site, tenant)
    if event.get("consent") is not True:
        return _done("consent", site, tenant)
    name = leads._clean(event.get("name"), leads.FIELD_MAX["name"] + 1)
    if not name or len(name) > leads.FIELD_MAX["name"] or leads.LINK_RE.search(name):
        return _done("name", site, tenant)
    phone = leads.normalise_phone(str(event.get("phone") or ""))
    if not phone:
        return _done("phone", site, tenant)
    interest = leads._clean(event.get("interest"), leads.TEXT_MAX["interest"])
    note = leads._clean(event.get("note"), leads.FIELD_MAX["note"])
    if leads.LINK_RE.search(interest) or leads.LINK_RE.search(note):
        interest, note = leads.LINK_RE.sub("", interest), leads.LINK_RE.sub("", note)
    source = {"page": "", "ref": "", "utm": {"utm_source": "chat", "utm_medium": "studio_agent", "utm_campaign": agent[:leads.FIELD_MAX["utm"]]},
              "click": {}, "vid": "", "lang": "", "chat": {"business": tenant, "agent": agent}}
    consent = {"version": CONSENT_VERSION, "adult": None, "marketing": False, "at": now}
    status, _reply, outcome = leads.keep_lead(item, name=name, phone=phone, email="", interest=interest, note=note, source=source,
                                               consent=consent, channel="chat", now=now)
    return _done(outcome if status < 400 else (outcome or "refused"), site, tenant)


def _done(outcome, site, tenant):
    import leads
    leads.log("lead_chat", site=str(site or "")[:30], business=str(tenant or "")[:40], outcome=outcome)
    return {"outcome": outcome}
