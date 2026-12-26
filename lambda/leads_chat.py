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
NUMBER = "chat_number"  # a mobile number typed into a website chat, sent by the platform itself (chatwoot_api.website_number)
KEPT = ("new", "merged")  # the outcomes that mean the lead is in the Leads tab
SEEN = "chat_contact"  # one handled customer message: the person is kept as a lead with a level (lead_intent.py)
TENANT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
AGENT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
CONSENT_VERSION = "chat_agent"
CODE_RE = re.compile(r"\s*\(Ref ([2-9A-HJ-NP-Z]{6})\)")  # what the lead card's script adds to a WhatsApp link's ready-written text (lead_widget.js)
INVOKE_TIMEOUT = 8  # seconds the worker waits for the leads function (fixed: a chat turn has little time left after the model)

_client = {}


def enabled():
    """True in the worker when lead analytics is installed (the template gives the leads function's name)."""
    return bool(os.environ.get("LEADS_FUNCTION"))


def _lambda(seconds=INVOKE_TIMEOUT):
    if "c" not in _client:
        import boto3
        from botocore.config import Config
        _client["c"] = boto3.client("lambda", config=Config(connect_timeout=2, read_timeout=seconds, retries={"max_attempts": 1}))
    return _client["c"]


def send(*, site, tenant_id, agent_id, name, phone, interest, note):
    """Worker side. Returns the outcome code from the leads function ("new", "merged", "off", "name", "phone", ...), or "error"."""
    return _invoke({"kind": KIND, "site": site, "tenant_id": tenant_id, "agent_id": agent_id,
                    "name": name, "phone": phone, "interest": interest or "", "note": note or "", "consent": True})


def send_number(*, site, tenant_id, agent_id, phone, name, email, contact_id, text, page):
    """Worker side: keep the number a website visitor typed. Waits for the outcome, because the visitor is only told "we have it" when that is true."""
    return _invoke({"kind": NUMBER, "site": site, "tenant_id": tenant_id, "agent_id": agent_id, "phone": phone, "name": name, "email": email,
                    "contact_id": contact_id, "text": text[:2000], "page": page})


def check(site, tenant_id):
    """Worker side, for Studio's Test button: "ready" when the site collects leads, otherwise why not. Nothing is kept."""
    return _invoke({"kind": KIND, "check": True, "site": site, "tenant_id": tenant_id, "agent_id": "studio-test"})


def take_code(text):
    """(the message without the WhatsApp code, the code or ""). The code is for the platform: the bot, its memory and its trace never see it."""
    if not isinstance(text, str) or "(Ref " not in text:
        return text, ""
    found = CODE_RE.search(text)
    return (CODE_RE.sub("", text).strip() or "Hello", found.group(1)) if found else (text, "")


def seen(*, site, tenant_id, agent_id, contact_id, name, phone, email, channel, text, handover_reason, missed=False, code=""):
    """Worker side: tell the leads function who wrote. It does not wait, and a failure only loses this update, never the reply."""
    if not enabled():
        return False
    payload = {"kind": SEEN, "site": site, "tenant_id": tenant_id, "agent_id": agent_id, "contact_id": contact_id, "name": name, "phone": phone,
               "email": email, "channel": channel, "text": text[:2000], "handover": handover_reason, "missed": bool(missed), **({"code": code} if code else {})}
    _lambda().invoke(FunctionName=os.environ["LEADS_FUNCTION"], InvocationType="Event", Payload=json.dumps(payload).encode("utf8"))
    return True


def _invoke(payload, seconds=INVOKE_TIMEOUT):
    if not enabled():
        return "not_installed"
    try:
        answer = _lambda(seconds).invoke(FunctionName=os.environ["LEADS_FUNCTION"], InvocationType="RequestResponse",
                                  Payload=json.dumps(payload).encode("utf8"))
        body = json.loads(answer["Payload"].read() or b"{}")
    except Exception:  # noqa: BLE001 -- any failure is one outcome for the model: not saved
        return "error"
    return str(body.get("outcome") or "error")[:30]


def is_chat_event(event):
    """A direct invoke from the worker: our kind and none of the parts an HTTP request carries."""
    return isinstance(event, dict) and event.get("kind") in (KIND, SEEN, NUMBER) and "requestContext" not in event and "rawPath" not in event


def handle(event, now):
    """Leads-function side: check and keep one chat lead (or, with "check", only say whether the site collects leads). Returns {"outcome": code}."""
    import leads
    site, tenant, agent = event.get("site"), event.get("tenant_id"), event.get("agent_id")
    if not (isinstance(tenant, str) and TENANT_RE.match(tenant)) or not (isinstance(agent, str) and AGENT_RE.match(agent)):
        return _done("shape", site, tenant)
    item = leads.site_item(site)
    if not item or not leads.live(item, now):
        return _done("off", site, tenant)
    if event.get("check") is not True:
        import lead_taps
        lead_taps.chat_seen(item["slug"], now)
    if event.get("kind") == SEEN:
        return _done(_keep_contact(item, event, tenant, agent, now), site, tenant)
    if event.get("kind") == NUMBER:
        return _done(_keep_number(item, event, tenant, agent, now), site, tenant)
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


def _keep_number(item, event, tenant, agent, now):
    """The number a website visitor typed, as a hot lead with their message. The same number again updates the same person; someone known so far only as a chat
    contact becomes that person."""
    import lead_intent
    import leads
    phone = leads.normalise_phone(str(event.get("phone") or ""))
    if not phone:
        return "phone"
    email = leads._clean(event.get("email"), leads.FIELD_MAX["email"]).lower()
    email = email if leads.EMAIL_RE.match(email) else ""
    name = leads._clean(event.get("name"), leads.FIELD_MAX["name"])
    name = "" if leads.LINK_RE.search(name) else name
    page = event.get("page") if isinstance(event.get("page"), str) and event["page"].startswith("/") else ""
    note = leads._clean(leads.LINK_RE.sub("", str(event.get("text") or "")), leads.FIELD_MAX["note"])
    read = lead_intent.read(event.get("text"), leads.settings(item)["interests"], "warm_lead")
    contact_id = event.get("contact_id")
    contact = f"cw:{tenant}:{contact_id}" if isinstance(contact_id, int) and not isinstance(contact_id, bool) else ""
    slug, who, joined = item["slug"], leads.person_key(phone, ""), None
    if (contact or email) and not leads.find_person(slug, who, now):
        joined = leads.find_person(slug, leads.person_key("", email, contact), now)
        if joined and not joined.get("phone"):
            leads.store().update(joined["pk"], {"phone": phone})
            leads.store().put({"pk": f"person#{slug}#{who}", "lead": joined["pk"], "ttl": joined["ttl"]})
        else:
            joined = None
    source = {"page": page[:leads.FIELD_MAX["page"]], "ref": "", "utm": {"utm_source": "chat", "utm_medium": "studio_agent", "utm_campaign": agent[:leads.FIELD_MAX["utm"]]},
              "click": {}, "vid": "", "lang": "", "chat": {"business": tenant, "agent": agent}}
    status, _reply, outcome = leads.keep_lead(item, name=name, phone=phone, email=email, interest=read["interest"], note=note, source=source,
                                               consent={"version": "chat_number", "adult": None, "marketing": False, "at": now}, channel="web_chat", now=now)
    lead = leads.find_person(slug, who, now)
    if status >= 400 or not lead:
        return outcome or "refused"
    if contact and outcome == "new":  # what they write next, without the number, is the same person
        leads.store().update(lead["pk"], {"contact": contact})
        leads.store().put({"pk": f"person#{slug}#{leads.person_key('', email, contact)}", "lead": lead["pk"], "ttl": lead["ttl"]})
    if read["needs_reply"]:
        leads.store().update(lead["pk"], {"needs_reply": True})
    if joined:
        leads.alert_new_lead(item, lead, now)
    return outcome


def _keep_contact(item, event, tenant, agent, now):
    """One lead per person on the site, raised by what they write. The message is read for its level and interest and then dropped."""
    import lead_intent
    import lead_taps
    import leads
    phone = leads.normalise_phone(str(event.get("phone") or "")) or ""
    email = leads._clean(event.get("email"), leads.FIELD_MAX["email"]).lower()
    email = email if leads.EMAIL_RE.match(email) else ""
    contact_id = event.get("contact_id")
    contact = f"cw:{tenant}:{contact_id}" if isinstance(contact_id, int) else ""
    if not (phone or email or contact):
        return "shape"
    name = leads._clean(event.get("name"), leads.FIELD_MAX["name"])
    if leads.LINK_RE.search(name):
        name = ""
    channel = lead_intent.channel_of(event.get("channel"))
    seen = lead_intent.read(event.get("text"), leads.settings(item)["interests"], event.get("handover"))
    who = leads.person_key(phone, email, contact)
    existing = leads.find_person(item["slug"], who, now)
    chat = {"business": tenant, "agent": agent}
    tap = lead_taps.use_code(item["slug"], event.get("code"), now) if event.get("code") else {}  # the page and campaign the WhatsApp tap came from
    missed = 1 if event.get("missed") is True else 0  # a count only: the question itself stays in Studio
    if existing:
        came = _came_from(existing, tap)
        leads.merge_lead(existing, now, channel=channel, level=seen["level"], interest=seen["interest"], name=name, email=email,
                         needs_reply=seen["needs_reply"], chat=chat, messages=int(existing.get("messages") or 0) + 1,
                         unanswered=int(existing.get("unanswered") or 0) + missed, **came)
        return "merged"
    source = {"page": "", "ref": "", "utm": {"utm_source": "chat", "utm_medium": "studio_agent", "utm_campaign": agent[:leads.FIELD_MAX["utm"]]},
              "click": {}, "vid": "", "lang": "", "chat": chat}
    source.update(_came_from(source, tap))
    lead = leads.new_lead(item, who, now, name=name, phone=phone, email=email, interest=seen["interest"], note="", source=source,
                          consent={"version": "chat_message", "adult": None, "marketing": False, "at": now}, channel=channel,
                          level=seen["level"], contact=contact, messages=1, unanswered=missed)
    if seen["needs_reply"]:
        leads.store().update(lead["pk"], {"needs_reply": True})
    if seen["level"] != "neutral" or seen["needs_reply"]:  # a "hello" alone is not worth an e-mail
        leads.alert_new_lead(item, lead, now)
    return "new"


def _came_from(lead, tap):
    """The fields a lead takes from the tap behind its WhatsApp message. What a form or an ad said before is never replaced."""
    if not tap:
        return {}
    import leads
    out = {k: tap[k] for k in ("page", "click", "vid") if tap.get(k) and not lead.get(k)}
    if tap.get("utm") and (lead.get("utm") or {}).get("utm_source", "chat") == "chat":
        out["utm"] = tap["utm"]
    return {**out, "tapped": leads.join_taps(lead, ["whatsapp"])}


def _done(outcome, site, tenant):
    import leads
    leads.log("lead_chat", site=str(site or "")[:30], business=str(tenant or "")[:40], outcome=outcome)
    return {"outcome": outcome}
