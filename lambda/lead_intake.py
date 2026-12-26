"""Leads that do not come from the lead card (docs/LEADS.md "A site's own forms" and "Import old enquiries").

  * A site's own form. The site's backend sends the entry to the storage API with its own key (kit helper class_leads, POST /v1/leads). The storage
    function calls send(), which asks the leads function by a direct invoke, as the chat worker does (leads_chat.py): only the leads function writes
    leads. The site comes from the key, never from the form.
  * An import of old enquiries. `node admin.mjs leads-import` on the owner's computer invokes the leads function with a few rows at a time. A dry run
    unless "write" is true. Dates are kept, the same person becomes one lead, and nobody is told: no alert e-mail, no sync, no next step.

Both reach handle() in the leads function, which checks everything again. What people wrote is never logged: one line with the site and counts.
"""
import datetime
import hashlib
import json
import re

SITE = "site_lead"
IMPORT = "leads_import"
CHANNEL = "site_form"
CONSENT_VERSION = "site_form"  # the person sent the site's own form under the site's own words, not the lead card's notice
IMPORT_VERSION = "import"
SEND_FIELDS = {"name": 200, "phone": 60, "email": 200, "interest": 200, "note": 2000, "page": 300, "ref": 200, "vid": 64, "lang": 20}
SEND_SECONDS = 6  # how long the storage function waits: less than the kit helper's own 8 seconds
IMPORT_DAYS = 180  # an import never reaches further back, even when leads are kept for longer
IMPORT_ROWS = 100
MARKS = 50  # imported rows remembered on one lead, so a second run changes nothing


# ---------------------------------------------------------------- the storage function's side
def send(slug, body):
    """One entry of the site's own form. Returns the leads function's outcome code, or "not_installed" or "error". Raises ValueError on a bad shape."""
    import leads
    import leads_chat
    wrong = [k for k in SEND_FIELDS if body.get(k) is not None and not isinstance(body[k], str)]
    if wrong:
        raise ValueError(f"{wrong[0]} must be text.")
    if not (body.get("phone") or "").strip() and not (body.get("email") or "").strip():
        raise ValueError("Send a phone number or an e-mail address.")
    fields = {k: body[k][:limit] for k, limit in SEND_FIELDS.items() if body.get(k)}
    marks = {k: body[k][:leads.FIELD_MAX["click"]] for k in leads.UTM_KEYS + leads.CLICK_KEYS if isinstance(body.get(k), str)}
    return leads_chat._invoke({**marks, **fields, "kind": SITE, "site": slug}, SEND_SECONDS)


# ---------------------------------------------------------------- the leads function's side
def is_intake_event(event):
    """A direct invoke: our kind and none of the parts an HTTP request carries."""
    return isinstance(event, dict) and event.get("kind") in (SITE, IMPORT) and "requestContext" not in event and "rawPath" not in event


def handle(event, now):
    return _import(event, now) if event["kind"] == IMPORT else _site_form(event, now)


def _site_form(event, now):
    import leads
    from portal import log
    item = leads.site_item(event.get("site"))

    def done(outcome):
        log("lead_site_form", slug=item["slug"] if item else "", outcome=outcome)
        return {"outcome": outcome}
    if not leads.live(item, now):
        return done("off")
    person, problem = _person(event)
    if problem:
        return done(problem)
    text = lambda key: leads._clean(event.get(key), leads.FIELD_MAX[key])  # noqa: E731
    source = {"page": text("page"), "ref": text("ref"),
              "utm": {k: leads._clean(event.get(k), leads.FIELD_MAX["utm"]) for k in leads.UTM_KEYS if leads._clean(event.get(k), leads.FIELD_MAX["utm"])},
              "click": {k: leads._clean(event.get(k), leads.FIELD_MAX["click"]) for k in leads.CLICK_KEYS if leads._clean(event.get(k), leads.FIELD_MAX["click"])},
              "vid": re.sub(r"[^0-9a-f]", "", str(event.get("vid") or ""))[:leads.FIELD_MAX["vid"]],
              "lang": re.sub(r"[^A-Za-z-]", "", str(event.get("lang") or ""))[:leads.FIELD_MAX["lang"]]}
    consent = {"version": CONSENT_VERSION, "adult": None, "marketing": False, "at": now}
    return done(leads.keep_lead(item, **person, source=source, consent=consent, channel=CHANNEL, now=now)[2])


def _person(row):
    """The person's fields, checked like the lead card's, or why not. A name is not required: many small forms do not ask for one."""
    import leads
    phone_raw = str(row.get("phone") or "").strip()
    phone = leads.normalise_phone(phone_raw) if phone_raw else None
    email = leads._clean(row.get("email"), leads.FIELD_MAX["email"] + 1).lower()
    email = email if len(email) <= leads.FIELD_MAX["email"] and leads.EMAIL_RE.match(email) else ""
    if not phone and not email:
        return None, "contact"
    clean = lambda key, limit: leads._clean(leads.LINK_RE.sub("", row.get(key) if isinstance(row.get(key), str) else ""), limit)  # noqa: E731
    return {"name": clean("name", leads.FIELD_MAX["name"]), "phone": phone, "email": email, "interest": clean("interest", leads.TEXT_MAX["interest"]),
            "note": clean("note", leads.FIELD_MAX["note"])}, None


# ---------------------------------------------------------------- the import
def when(value):
    """Unix seconds of a row's date: seconds, milliseconds, or an ISO date with or without a time (UTC when it names no zone). None: not a date."""
    if isinstance(value, bool) or value is None:
        return None
    text = str(value).strip()
    if re.fullmatch(r"\d{9,10}(\.\d+)?|\d{12,13}", text):
        number = float(text)
        return int(number / 1000 if number > 1e11 else number)
    try:
        at = datetime.datetime.fromisoformat(re.sub(r"\s*(UTC|Z)$", "+00:00", text))
        return int((at if at.tzinfo else at.replace(tzinfo=datetime.timezone.utc)).timestamp())
    except (ValueError, OverflowError, OSError):
        return None


def _import(event, now):
    """Returns {"ok", "rows": [[outcome, person], ...]}, in the order sent. `person` is a hash, so the command can tell in a dry run that two rows are
    one person. Outcomes: new, merged, repeat (this row was imported before), old, date, contact."""
    import leads
    from portal import log
    item, rows, write = leads.site_item(event.get("site")), event.get("rows"), event.get("write") is True
    if not item:
        return {"ok": False, "error": "No project has that site name."}
    if not isinstance(rows, list) or len(rows) > IMPORT_ROWS or not all(isinstance(r, dict) for r in rows):
        return {"ok": False, "error": f"Send at most {IMPORT_ROWS} rows at a time."}
    out = [_import_row(item, row, write, now) for row in rows]
    counts = {}
    for outcome, _ in out:
        counts[outcome] = counts.get(outcome, 0) + 1
    log("leads_import", slug=item["slug"], write=write, **{f"rows_{k}": v for k, v in counts.items()})
    return {"ok": True, "rows": out}


def _import_row(item, row, write, now):
    import lead_intent
    import leads
    at = when(row.get("date"))
    if at is None or at > now + leads.DAY:
        return ["date", ""]
    at = min(at, now)
    if at <= now - min(leads.RETENTION_DAYS, IMPORT_DAYS) * leads.DAY:
        return ["old", ""]
    person, problem = _person(row)
    if problem:
        return [problem, ""]
    who = leads.person_key(person["phone"], person["email"])
    mark = hashlib.sha256(json.dumps([at, person], sort_keys=True).encode()).hexdigest()[:12]
    existing = leads.find_person(item["slug"], who, now)
    if existing and mark in (existing.get("imported") or []):
        return ["repeat", who]
    if write and existing:
        _merge_old(existing, person, at, mark, who)
    elif write:
        level = "hot" if lead_intent.read(person["note"])["level"] == "hot" else "interested"
        source = {"page": leads._clean(row.get("page"), leads.FIELD_MAX["page"]), "ref": "", "utm": {}, "click": {}, "vid": "", "lang": ""}
        status = row.get("status") if row.get("status") in leads.STATUSES else "new"
        leads.new_lead(item, who, at, **person, source=source, consent={"version": IMPORT_VERSION, "adult": None, "marketing": False, "at": at},
                       channel=CHANNEL, level=level, quiet=True, status=status, imported=[mark])
    return ["merged" if existing else "new", who]


def _merge_old(lead, person, at, mark, who):
    """An old enquiry of someone who is already a lead: one visit more, gaps filled in, and nothing the team or a newer enquiry said replaced."""
    import leads
    interests = list(lead.get("interests") or [])
    if person["interest"] and person["interest"] not in interests:
        interests.insert(0, person["interest"])
    channels = list(lead.get("channels") or [lead.get("channel") or "form"])
    fields = {"visits": int(lead.get("visits") or 1) + 1, "imported": [*(lead.get("imported") or []), mark][-MARKS:],
              "interests": interests[-leads.MAX_INTERESTS:], "channels": channels if CHANNEL in channels else [*channels, CHANNEL]}
    fields.update({k: person[k] for k in ("name", "email", "interest", "note") if person[k] and not lead.get(k)})
    if person["note"]:  # an old message joins the history at its own date; the newest one stays on the list
        old = [*leads.history_of(lead), {"at": at, "note": person["note"], "channel": CHANNEL}]
        fields["history"] = sorted(old, key=lambda m: m.get("at") or 0)[-leads.MAX_HISTORY:]
    if at > int(lead.get("last_at") or lead.get("created_at") or 0):  # two old rows of one person: the later one says when they last wrote
        fields.update(last_at=at, updated_at=at, ttl=at + leads.RETENTION_DAYS * leads.DAY)
        leads.store().put({"pk": f"person#{lead['slug']}#{who}", "lead": lead["pk"], "ttl": fields["ttl"]})
    leads.store().update(lead["pk"], fields)
