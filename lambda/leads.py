"""Lead analytics for student sites (guide docs/LEADS.md; design docs/future/LEAD_ANALYTICS_PLAN.md).

An add-on, off for every project until the teacher switches it on in the project's drawer. When it is on, the platform adds one script line to
the site's pages (`inject`, at publish and at once when the switch changes), the visitor's browser loads the lead card from the leads API
(`leads_api.py`), and a submission is checked here (`accept`) and kept in the leads table. The teacher reads every site's leads in the Leads tab;
the student sees their own site's numbers and, unless the teacher unmasks them for that project, masked contacts.

Unlike the chat agents' lead counters (chatwoot_leads.py, hashed on purpose), a form lead keeps the name, phone and e-mail the visitor typed:
that is what the visitor asked for. So it has its own table, its own retention (`leads.retentionDays`, the item expires by TTL), it is never
logged (log lines carry the site, the lead id and an outcome code only), and the consent text the visitor saw is stored once per version.

Leads table items (string key `pk`):
  lead#<slug>#<created, 10 digits>#<8 hex>   one lead
  person#<slug>#<contact hash>               one lead per person on a site: a repeat from any source updates it
  gone#<slug>#<time, 10 digits>#<8 hex>      a "deleted on request" row: site, date, count, no contact details (kept GONE_KEEP_DAYS)
  consent#<version>                          the exact notice texts of one version (kept, so the teacher can show what a visitor agreed to)
  rl#ip#<ip hash>#<hour> / rl#site#<slug>#<day> / rl#who#<contact hash>#<day>   rate counters (expire)
  callmark#<hash>                            a phone call already kept, so a repeated notice counts once (leads_calls.py)
  tap#... tapv#... waref#... chatseen#...    contact taps, WhatsApp codes and the bot mark (lead_taps.py)
Tokens table: the project's `leads` field (switch and card texts) and `leadcfg#class` (the institute's name and the privacy link).
"""
import csv
import hashlib
import io
import json
import os
import re
import secrets
import time

import platform_settings
import portal
from portal import PortalError

RETENTION_DAYS = platform_settings.value("leads.retentionDays")
MAX_PER_SITE_DAY = platform_settings.value("leads.maxPerSiteDay")
PER_IP_HOUR = platform_settings.value("leads.perIpPerHour")
PER_CONTACT_DAY = platform_settings.value("leads.perContactPerDay")
MIN_FILL_MS = platform_settings.value("leads.minFillMs")
LIST_MAX = platform_settings.value("leads.listMax")
CARD_DELAY = platform_settings.value("leads.cardDelaySeconds")
BUTTON_LIFT = platform_settings.value("leads.buttonLiftPx")
ALERT_PER_SITE_DAY = platform_settings.value("leads.alertPerSiteDay")
DAY = 86400
HOUR = 3600
GONE_KEEP_DAYS = 180  # how long the Leads tab shows a "deleted on request" row
FIELD_MAX = {"name": 80, "email": 120, "note": 300, "page": 200, "ref": 100, "utm": 100, "click": 200, "vid": 32, "lang": 10}
TEXT_MAX = {"heading": 80, "intro": 200, "business": 80, "interest": 40, "institute": 80, "privacy_url": 200, "notes": 1000, "tag": 30}
MAX_INTERESTS = 8
MAX_HISTORY = 50  # messages kept in one lead's history, oldest dropped first
MAX_TAGS = 10
MAX_NUMBERS = 5  # the site's own phone numbers whose taps count
MAX_ORIGINS = 5  # sites hosted elsewhere that may use this project's card
MAX_BODY_BYTES = 8192
MAX_HTML_BYTES = 5 * 1024 * 1024

STATUSES = ("new", "contacted", "qualified", "won", "lost", "spam")
TRIGGERS = ("scroll", "time", "exit", "button")
BUTTONS = ("right", "left", "off")  # where the floating Enquire pill sits; off: only the page's own data-class-enquire buttons open the card
UTM_KEYS = ("utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content")
CLICK_KEYS = ("fbclid", "gclid")
CLASS_KEY = "leadcfg#class"
ADULT_TEXT = "I am 18 or older, or a parent or guardian filling this in for a child."
DEFAULTS = {"enabled": False, "business": "", "heading": "Interested? Leave your details", "intro": "We will get back to you soon.",
            "interests": [], "trigger": "scroll", "delay": CARD_DELAY, "button": "right", "lift": BUTTON_LIFT, "unmask": False, "sync": False, "next_step": None,
            "numbers": [], "followup": None, "origins": []}  # numbers: the site's own ones (empty: every number counts); followup None: on, except on a card that opens from the button only
LEAD_ID_RE = re.compile(r"^([a-z0-9][a-z0-9-]{0,29})~(\d{10})~([0-9a-f]{8})$")
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,100}\.[A-Za-z]{2,24}$")
ORIGIN_RE = re.compile(r"^https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$")
LINK_RE = re.compile(r"(https?:|www\.|<|>)", re.I)
MARK_START = b"<!-- class-platform-leads -->"
MARK_END = b"<!-- /class-platform-leads -->"
_BLOCK_RE = re.compile(re.escape(MARK_START) + rb".*?" + re.escape(MARK_END), re.S)
# The kit's security policy (end user plan EU16): a page may carry <meta http-equiv="Content-Security-Policy" content="... script-src 'self'; ...">.
# With the card on, its address joins script-src so the browser runs lead.js; with it off, the address is taken out again.
_CSP_META_RE = re.compile(rb"<meta\b[^>]*http-equiv\s*=\s*[\"']?content-security-policy[\"']?[^>]*>", re.I)
_SCRIPT_SRC_RE = re.compile(rb"(script-src)([^;\"]*)")
_OPT_OUT_RE = re.compile(rb"<meta[^>]*name=[\"']lead-widget[\"'][^>]*content=[\"']off[\"']|<meta[^>]*content=[\"']off[\"'][^>]*name=[\"']lead-widget[\"']", re.I)

_store = None


def available():
    return bool(os.environ.get("LEADS_TABLE"))


def store():
    """The leads table (same small interface as the tokens table; tests put a MemoryStore here)."""
    global _store
    if _store is None:
        if not available():
            raise PortalError(409, "Lead analytics is not installed on this platform. Update it with  plan --enable leads  and  apply <id>.")
        _store = portal.DynamoStore(os.environ["LEADS_TABLE"])
    return _store


def log(what, **details):
    portal.log(what, **details)


# ---------------------------------------------------------------- settings
def settings(item):
    return {**DEFAULTS, **(item.get("leads") or {})}


def view(item):
    """The project's lead settings for the portal pages (no lead data)."""
    return {"available": available(), **settings(item), "script": script_tag(item.get("slug")).decode()}  # script: the line an outside site adds


def _text(body, key, limit=None, required=False):
    value = body.get(key)
    if value is None:
        if required:
            raise PortalError(400, f"{key} is required.")
        return None
    if not isinstance(value, str):
        raise PortalError(400, f"{key} must be text.")
    value = " ".join(value.split())
    if len(value) > (limit or TEXT_MAX[key]):
        raise PortalError(400, f"{key} is too long (at most {limit or TEXT_MAX[key]} characters).")
    return value


def validate_settings(body):
    changes = {}
    if "enabled" in body:
        changes["enabled"] = body["enabled"] is True
    if "unmask" in body:
        changes["unmask"] = body["unmask"] is True
    if "sync" in body:  # new leads of this site also go to the workflow engine as lead_sync jobs (lead_sync.py)
        changes["sync"] = body["sync"] is True
    if "next_step" in body:  # a lead that reaches a status starts the site's next-step bot through the workflow engine (lead_sync.send_next_step)
        import lead_sync
        try:
            changes["next_step"] = lead_sync.clean_next_step(body["next_step"])
        except ValueError as problem:
            raise PortalError(400, str(problem)) from None
    for key in ("business", "heading", "intro"):
        value = _text(body, key)
        if value is not None:
            if LINK_RE.search(value):
                raise PortalError(400, f"{key} may not contain links or angle brackets.")
            changes[key] = value
    if "interests" in body:
        raw = body["interests"]
        if isinstance(raw, str):
            raw = [part for part in raw.split(",")]
        if not isinstance(raw, list) or len(raw) > MAX_INTERESTS:
            raise PortalError(400, f"interests is a list of at most {MAX_INTERESTS} choices.")
        out = []
        for entry in raw:
            if not isinstance(entry, str):
                raise PortalError(400, "Each interest is text.")
            entry = " ".join(entry.split())
            if not entry:
                continue
            if len(entry) > TEXT_MAX["interest"] or LINK_RE.search(entry):
                raise PortalError(400, f"An interest has at most {TEXT_MAX['interest']} characters and no links.")
            if entry not in out:
                out.append(entry)
        changes["interests"] = out
    if "numbers" in body:
        changes["numbers"] = _numbers(body["numbers"])
    if "followup" in body:
        if body["followup"] not in (True, False, None):
            raise PortalError(400, "followup is true, false, or null for the usual choice.")
        changes["followup"] = body["followup"]
    if "origins" in body:
        changes["origins"] = _origins(body["origins"])
    if "trigger" in body:
        if body["trigger"] not in TRIGGERS:
            raise PortalError(400, f"trigger is one of {', '.join(TRIGGERS)}.")
        changes["trigger"] = body["trigger"]
    if "delay" in body:
        low, high = platform_settings.minimum("leads.cardDelaySeconds"), platform_settings.maximum("leads.cardDelaySeconds")
        if not isinstance(body["delay"], int) or isinstance(body["delay"], bool) or not low <= body["delay"] <= high:
            raise PortalError(400, f"delay is a whole number of seconds from {low} to {high}.")
        changes["delay"] = body["delay"]
    if "button" in body:
        if body["button"] not in BUTTONS:
            raise PortalError(400, f"button is one of {', '.join(BUTTONS)}.")
        changes["button"] = body["button"]
    if "lift" in body:
        low, high = platform_settings.minimum("leads.buttonLiftPx"), platform_settings.maximum("leads.buttonLiftPx")
        if not isinstance(body["lift"], int) or isinstance(body["lift"], bool) or not low <= body["lift"] <= high:
            raise PortalError(400, f"lift is a whole number of pixels from {low} to {high}.")
        changes["lift"] = body["lift"]
    return changes


def _numbers(raw):
    """The site's own phone numbers, as digits with the country code. Empty: a tap on any number counts."""
    if isinstance(raw, str):
        raw = raw.split(",")
    if not isinstance(raw, list):
        raise PortalError(400, "numbers is a list of the site's own phone numbers.")
    out = []
    for entry in raw:
        if isinstance(entry, str) and not entry.strip():
            continue
        number = normalise_phone(entry)
        if not number:
            raise PortalError(400, "One of the site's own numbers does not look right. Use 10 digits, or start with + and the country code.")
        if number not in out:
            out.append(number)
    if len(out) > MAX_NUMBERS:
        raise PortalError(400, f"Give at most {MAX_NUMBERS} numbers.")
    return out


def _origins(raw):
    """Sites hosted elsewhere that may use this project's card: exact https addresses, nothing after the host name."""
    if isinstance(raw, str):
        raw = raw.split(",")
    if not isinstance(raw, list) or not all(isinstance(entry, str) for entry in raw):
        raise PortalError(400, "origins is a list of https addresses.")
    out = []
    for entry in (e.strip().lower() for e in raw):
        if not entry:
            continue
        entry = entry[:-1] if entry.endswith("/") else entry
        if len(entry) > 200 or not ORIGIN_RE.match(entry):
            raise PortalError(400, "Give each outside site as https:// and its exact name, with nothing after it. www and no www are two addresses.")
        if entry not in out:
            out.append(entry)
    if len(out) > MAX_ORIGINS:
        raise PortalError(400, f"Give at most {MAX_ORIGINS} outside sites.")
    return out


def follow_up(s):
    """Whether the card asks once for a number after a tap: the project's own choice, else yes unless the card opens from the button only."""
    return s["followup"] if isinstance(s["followup"], bool) else s["trigger"] != "button"


def set_settings(item, body, now, apply_site=None, links_of=None):
    """Save the project's switch and card texts. When the switch changes, `apply_site(slug, tenant_id, on)` (app.py) adds or removes the script
    line in the published pages at once, so the switch takes effect without a new publish. After that, or when the site's own numbers change,
    `links_of(slug, numbers)` (app.py) counts the contact links in the published files again for Coverage. Returns (item, pages changed)."""
    if not available():
        raise PortalError(409, "Lead analytics is not installed on this platform. Update it with  plan --enable leads  and  apply <id>.")
    before = settings(item)
    merged = {**before, **validate_settings(body)}
    item = portal.db().update(item["pk"], {"leads": merged})
    changed, switched = 0, bool(apply_site) and merged["enabled"] != before["enabled"]
    if switched:
        changed = apply_site(item["slug"], item.get("tenant_id"), merged["enabled"])
    if switched or merged["numbers"] != before["numbers"]:
        try:
            found = links_of(item["slug"], merged["numbers"]) if links_of else None
        except Exception as error:  # noqa: BLE001 -- the settings are already saved; Coverage keeps the last count
            log("contact_links", slug=item["slug"], outcome="error", error=type(error).__name__)
            found = None
        if found is not None:
            import lead_taps
            item = lead_taps.save_links(item, found, now)
    log("leads_settings", slug=item["slug"], enabled=merged["enabled"], pages=changed, at=now)
    return item, changed


def class_settings():
    item = portal.db().get(CLASS_KEY) or {}
    return {"institute": item.get("institute", ""), "privacy_url": item.get("privacy_url", ""), "marketing": bool(item.get("marketing"))}


def set_class_settings(body, now):
    current = class_settings()
    institute = _text(body, "institute")
    if institute is not None:
        if LINK_RE.search(institute):
            raise PortalError(400, "The institute's name may not contain links or angle brackets.")
        current["institute"] = institute
    url = _text(body, "privacy_url")
    if url is not None:
        if url and not re.fullmatch(r"https://[^\s<>\"']+", url):
            raise PortalError(400, "The privacy link must start with https://")
        current["privacy_url"] = url
    if "marketing" in body:
        current["marketing"] = body["marketing"] is True
    if current["marketing"] and not current["institute"]:
        raise PortalError(400, "Give the institute's name before offering its news and offers on the card.")
    portal.db().put({"pk": CLASS_KEY, **current, "updated_at": now})
    return current


# ---------------------------------------------------------------- the notice a visitor sees
def business_name(item):
    s = settings(item)
    if s["business"]:
        return s["business"]
    root = os.environ.get("ROOT_DOMAIN", "")
    name = portal.public_slug(item)
    return f"{name}.{root}" if root else name


def notice(item, cls=None):
    """The texts on the card, and their version (a hash): a submission must carry the version it was shown, so the stored text is the text seen."""
    cls = cls if cls is not None else class_settings()
    who = business_name(item)
    if cls["institute"] and cls["institute"].lower() != who.lower():
        who = f"{who} and {cls['institute']}"
    consent = (f"By sending this form you agree that {who} may contact you about your enquiry. "
               f"Your details are kept for up to {RETENTION_DAYS} days and you can ask for them to be deleted.")
    marketing = f"Also send me news and offers from {cls['institute']}." if cls["marketing"] and cls["institute"] else ""
    version = hashlib.sha256(json.dumps([consent, ADULT_TEXT, marketing, cls["privacy_url"]]).encode()).hexdigest()[:12]
    return {"consent": consent, "adult": ADULT_TEXT, "marketing": marketing, "privacy_url": cls["privacy_url"], "version": version}


# ---------------------------------------------------------------- the public side (called by leads_api.py)
def site_item(slug):
    """The project behind a site name, or None."""
    if not isinstance(slug, str) or not SLUG_RE.match(slug):
        return None
    lock = portal.db().get(f"slug#{slug}")
    tid = (lock or {}).get("token")
    item = portal.db().get(f"tok#{tid}") if isinstance(tid, str) and re.fullmatch(r"[0-9a-f]{64}", tid) else None
    return item if item and item.get("slug") == slug else None


def allowed_origins(item):
    root, dist = os.environ.get("ROOT_DOMAIN", ""), os.environ.get("DISTRIBUTION_DOMAIN", "")
    out = set()
    if root:
        out.add(f"https://{item['slug']}.{root}".lower())
        if item.get("alias"):  # the project's public name (alias.py) serves the same site
            out.add(f"https://{item['alias']}.{root}".lower())
    elif dist:
        out.add(f"https://{dist}".lower())
    if item.get("domain"):
        out.add(f"https://{item['domain']}".lower())
    return out | set(settings(item)["origins"])  # sites hosted elsewhere, named by the owner


def live(item, now):
    return bool(item) and settings(item)["enabled"] and portal.status_of(item, now) == "active"


def public_config(item, now):
    if not live(item, now):
        return {"enabled": False}
    s = settings(item)
    return {"enabled": True, "business": business_name(item), "heading": s["heading"], "intro": s["intro"], "interests": s["interests"],
            "trigger": s["trigger"], "delay": s["delay"], "button": s["button"], "lift": s["lift"],
            "numbers": s["numbers"], "followup": follow_up(s), **notice(item)}


def normalise_phone(raw):
    """Digits with a country code (+91 for a 10-digit Indian mobile number), or None when it cannot be a phone number."""
    if not isinstance(raw, str):
        return None
    raw = raw.strip()
    digits = re.sub(r"\D", "", raw)
    if not digits:
        return None
    if raw.startswith("+"):
        pass
    elif len(digits) == 10 and digits[0] in "6789":
        digits = "91" + digits
    elif len(digits) == 11 and digits[0] == "0" and digits[1] in "6789":
        digits = "91" + digits[1:]
    elif not (len(digits) == 12 and digits.startswith("91")):
        return None
    if not 8 <= len(digits) <= 15:
        return None
    return "+" + digits


def contact_hash(phone, email):
    return hashlib.sha256(f"{phone or ''}|{email or ''}".encode()).hexdigest()[:16]


def _clean(value, limit):
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit]


def _day(now):
    return str(now // DAY)


def _rate(key, limit, ttl, now):
    return store().counter_add(key, 1, limit=limit, ttl=ttl, now=now) is not None


def accept(item, body, origin, ip, now):
    """Check one submission and keep it. Returns (http status, reply, outcome). A bot is answered like a person (it learns nothing)."""
    if not live(item, now):
        return 404, {"error": "This site is not collecting enquiries."}, "off"
    if (origin or "").lower() not in allowed_origins(item):
        return 403, {"error": "This form can only be sent from its own site."}, "origin"
    if not isinstance(body, dict):
        return 400, {"error": "Send the form as JSON."}, "shape"
    if body.get("website"):  # the hidden field: people never see it, simple bots fill it
        return 200, {"ok": True}, "honeypot"
    try:
        filled_ms = int(body.get("ms"))
    except (TypeError, ValueError):
        filled_ms = 0
    if filled_ms < MIN_FILL_MS:
        return 200, {"ok": True}, "too_fast"

    s, shown = settings(item), notice(item)
    if body.get("version") != shown["version"]:
        return 409, {"error": "This form changed while it was open. Reload the page and send it again."}, "version"
    if body.get("adult") is not True:
        return 400, {"error": "Please confirm that you are 18 or older, or a parent or guardian."}, "adult"
    name = _clean(body.get("name"), FIELD_MAX["name"] + 1)
    if not name or len(name) > FIELD_MAX["name"] or LINK_RE.search(name):
        return 400, {"error": "Please give your name (no links)."}, "name"
    phone_raw = body.get("phone") or ""
    phone = normalise_phone(phone_raw) if phone_raw else None
    if phone_raw and not phone:
        return 400, {"error": "That phone number does not look right. Use 10 digits, or start with + and the country code."}, "phone"
    email = _clean(body.get("email"), FIELD_MAX["email"] + 1).lower()
    if email and (len(email) > FIELD_MAX["email"] or not EMAIL_RE.match(email)):
        return 400, {"error": "That e-mail address does not look right."}, "email"
    if not phone and not email:
        return 400, {"error": "Please give a phone number or an e-mail address."}, "contact"
    interest = _clean(body.get("interest"), TEXT_MAX["interest"])
    if s["interests"] and interest not in s["interests"]:
        return 400, {"error": "Please choose what you are interested in."}, "interest"
    if not s["interests"]:
        interest = ""
    note = _clean(body.get("note"), FIELD_MAX["note"])
    if LINK_RE.search(note):
        return 400, {"error": "Please leave links out of your message."}, "note"

    ip_key = hashlib.sha256(str(ip or "").encode()).hexdigest()[:16]
    if not _rate(f"rl#ip#{ip_key}#{now // HOUR}", PER_IP_HOUR, now + 2 * HOUR, now):
        return 429, {"error": "Too many forms from this connection. Try again in an hour."}, "rate_ip"

    source = {
        "page": _clean(body.get("page"), FIELD_MAX["page"]),
        "ref": _clean(body.get("ref"), FIELD_MAX["ref"]),
        "utm": {k: _clean(body.get(k), FIELD_MAX["utm"]) for k in UTM_KEYS if _clean(body.get(k), FIELD_MAX["utm"])},
        "click": {k: _clean(body.get(k), FIELD_MAX["click"]) for k in CLICK_KEYS if _clean(body.get(k), FIELD_MAX["click"])},
        "vid": re.sub(r"[^0-9a-f]", "", str(body.get("vid") or ""))[:FIELD_MAX["vid"]],
        "lang": re.sub(r"[^A-Za-z-]", "", str(body.get("lang") or ""))[:FIELD_MAX["lang"]],
    }
    marketing = body.get("marketing") is True and bool(shown["marketing"])
    store().put({"pk": f"consent#{shown['version']}", "consent": shown["consent"], "adult": shown["adult"], "marketing": shown["marketing"],
                 "privacy_url": shown["privacy_url"], "first_used_at": now}, if_absent=True)
    consent = {"version": shown["version"], "adult": True, "marketing": marketing, "at": now}
    return keep_lead(item, name=name, phone=phone, email=email, interest=interest, note=note, source=source, consent=consent,
                     channel="web_chat" if body.get("via") == "chat" else "form", form=True, now=now)


def keep_lead(item, *, name, phone, email, interest, note, source, consent, channel, now, form=False):
    """Store one checked lead from any source (the site's form, a Meta lead ad, the chat agent): per-contact and per-site limits, one lead
    per person on a site (a repeat updates it), an optional alert e-mail. Returns (http status, reply, outcome)."""
    who = contact_hash(phone, email)
    if channel != "web_chat" and not _rate(f"rl#who#{who}#{_day(now)}", PER_CONTACT_DAY, now + 2 * DAY, now):
        return 429, {"error": "We already have your details. We will be in touch."}, "rate_contact"
    # A chat lead is a real conversation: the per-site limit that stops form spam never drops it. A number typed into a website chat (web_chat) is never
    # dropped by either limit: the chat has its own, and the visitor was told that we have it.
    if channel not in ("chat", "web_chat") and not _rate(f"rl#site#{item['slug']}#{_day(now)}", MAX_PER_SITE_DAY, now + 2 * DAY, now):
        return 429, {"error": "This site cannot take more enquiries today. Please try tomorrow."}, "rate_site"

    import lead_intent
    # Hot is for someone who asks for a call or wants to buy or visit. A chat bot saves a lead only when the person agreed to be
    # contacted; a form is Interested unless its message says so (the team's Follow up now list shows every new lead either way).
    level = "hot" if channel in ("chat", "web_chat") or lead_intent.read(note)["level"] == "hot" else "interested"
    import lead_taps
    tapped = lead_taps.kinds_of(item["slug"], source.get("vid"), now)  # the same visitor id tapped Call, WhatsApp or e-mail before
    existing = find_person(item["slug"], person_key(phone, email), now)
    if existing:
        merge_lead(existing, now, channel=channel, level=level, interest=interest, note=note, name=name, email=email, consent=consent, form=form,
                   **({"tapped": join_taps(existing, tapped)} if tapped else {}))
        return 200, {"ok": True}, "merged"
    lead = new_lead(item, person_key(phone, email), now, name=name, phone=phone, email=email, interest=interest, note=note, source=source,
                    consent=consent, channel=channel, level=level, **({"tapped": tapped} if tapped else {}))
    alert_new_lead(item, lead, now)
    return 201, {"ok": True}, "new"


def join_taps(lead, kinds):
    """What a lead tapped so far, and now: each kind once."""
    have = list(lead.get("tapped") or [])
    return have + [k for k in kinds if k not in have]


def person_key(phone, email, other=""):
    """What makes two enquiries one person: the phone number, else the e-mail, else the chat contact."""
    return contact_hash(phone, "") if phone else contact_hash(None, email or other)


def find_person(slug, who, now):
    mark = store().get(f"person#{slug}#{who}")
    if not mark or mark.get("ttl", 0) <= now:
        return None
    lead = store().get(mark["lead"])
    return lead if lead and lead.get("kind") == "lead" else None


def new_lead(item, who, now, *, name, phone, email, interest, note, source, consent, channel, level, quiet=False, **more):
    """`quiet`: an imported old enquiry (lead_intake.py); `now` is then its own date, and it is not sent to the workflow engine."""
    pk = f"lead#{item['slug']}#{now:010d}#{secrets.token_hex(4)}"
    ttl = now + RETENTION_DAYS * DAY
    lead = {
        "pk": pk, "kind": "lead", "slug": item["slug"], "created_at": now, "updated_at": now, "last_at": now,
        "name": name, "phone": phone or "", "email": email, "interest": interest, "interests": [interest] if interest else [], "note": note,
        **source, "consent": consent, "channel": channel, "channels": [channel], "level": level, "needs_reply": False,
        "status": "new", "tags": [], "notes": "", "visits": 1, "ttl": ttl, **more,
    }
    if note:
        lead["history"] = [{"at": now, "note": note, "channel": channel}]
    store().put(lead)
    store().put({"pk": f"person#{item['slug']}#{who}", "lead": pk, "ttl": ttl})
    log("lead_new", slug=item["slug"], lead=lead_id(pk), channel=channel)
    if quiet:
        return lead
    try:
        import lead_sync
        lead_sync.send(item, lead, now)  # to the workflow engine, when the site asks for it; never fatal
    except Exception as error:  # noqa: BLE001 -- the lead is kept whatever happens there
        log("lead_sync", slug=item["slug"], outcome="error", error=type(error).__name__)
    return lead


def history_of(lead):
    """Every message a person sent, oldest first, with its date and source. A lead kept before the history holds only its one note."""
    if lead.get("history"):
        return [dict(m) for m in lead["history"]]
    if not lead.get("note"):
        return []
    return [{"at": lead.get("created_at"), "note": lead["note"], "channel": lead.get("channel") or "form"}]


def merge_lead(existing, now, *, channel, level, interest="", note="", name="", email="", consent=None, needs_reply=False, form=False, **more):
    """The same person again: add what is new, keep what the team set, and keep the lead from now for the whole retention time."""
    import lead_intent
    interests = list(existing.get("interests") or [])
    if interest and interest not in interests:
        interests.append(interest)
    channels = list(existing.get("channels") or [existing.get("channel") or "form"])
    if channel not in channels:
        channels.append(channel)
    last = existing.get("last_at") or existing.get("updated_at") or existing.get("created_at") or 0
    ttl = now + RETENTION_DAYS * DAY
    fields = {"updated_at": now, "last_at": now, "ttl": ttl, "interests": interests[-MAX_INTERESTS:], "channels": channels,
              "level": lead_intent.higher(level_of(existing), level), **more}
    if form or channel in ("form", "meta_ad", "site_form", "call") or now - last > DAY:  # each form and each call counts; chat messages count once a day
        fields["visits"] = int(existing.get("visits", 1)) + 1
        if existing.get("status") in ("won", "lost"):
            fields["returned_at"] = now
    if interest:
        fields["interest"] = interest
    if note:
        fields["note"] = note
        fields["history"] = [*history_of(existing), {"at": now, "note": note, "channel": channel}][-MAX_HISTORY:]
    if name and not existing.get("name"):
        fields["name"] = name
    if email and not existing.get("email"):
        fields["email"] = email
    if existing.get("channel") == "chat" and channel not in ("chat", "form", "meta_ad", "site_form", "call"):
        fields["channel"] = channel  # the chat's own word (WhatsApp...) says more than "chat"
        fields["channels"] = [c for c in channels if c != "chat"]
    if needs_reply:
        fields["needs_reply"] = True
    if consent and consent.get("marketing"):
        fields["consent"] = {**(existing.get("consent") or {}), "marketing": True, "marketing_at": now}
    store().update(existing["pk"], fields)
    who = person_key(existing.get("phone"), existing.get("email") or email, existing.get("contact", ""))
    store().put({"pk": f"person#{existing['slug']}#{who}", "lead": existing["pk"], "ttl": ttl})
    log("lead_merged", slug=existing["slug"], lead=lead_id(existing["pk"]), channel=channel)


def level_of(lead):
    """Leads kept before levels came from someone who left their details to be called: hot."""
    return lead.get("level") or ("hot" if (lead.get("channel") or "form") in ("form", "meta_ad", "chat", "site_form") else "neutral")


CHANNEL_WORDS = {"form": "the site's form", "site_form": "the site's own form", "meta_ad": "a Meta lead ad", "chat": "a chat with the business's assistant", "whatsapp": "WhatsApp",
                 "web_chat": "the website chat", "messenger": "Messenger", "instagram": "Instagram", "call": "a phone call", "manual": "the team's own entry"}


def alert_new_lead(item, lead, now):
    """One e-mail through the alerts topic for a new lead, at most ALERT_PER_SITE_DAY per site per day (0: none). Only masked contact details
    go in the e-mail. Never fails the lead."""
    topic = os.environ.get("ALERTS_TOPIC_ARN", "")
    if not topic or ALERT_PER_SITE_DAY <= 0:
        return False
    if not _rate(f"alert#{item['slug']}#{_day(now)}", ALERT_PER_SITE_DAY, now + 2 * DAY, now):
        return False
    contact = mask_phone(lead.get("phone") or "") if lead.get("phone") else mask_email(lead.get("email") or "")
    try:
        import boto3
        boto3.client("sns").publish(
            TopicArn=topic, Subject=f"New lead on {item['slug']}"[:99],
            Message=(f"A new lead came to {item['slug']} from {CHANNEL_WORDS.get(lead.get('channel'), 'a source')}: "
                     f"{mask_name(lead.get('name') or '')}, {contact}"
                     + (f", interested in {lead['interest']}" if lead.get("interest") else "") + ".\n"
                     "Open the Leads tab in the portal for the full details and to set its status.\n"
                     f"Sent {time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(now))}. Up to {ALERT_PER_SITE_DAY} of these per site per day."))
        return True
    except Exception as error:  # an e-mail must never fail the lead
        log("lead_alert_failed", slug=item["slug"], error=type(error).__name__)
        return False


# ---------------------------------------------------------------- publishing: the one script line
def script_tag(slug):
    url = os.environ.get("LEADS_URL", "").rstrip("/")
    if not url or not SLUG_RE.match(slug or ""):
        return b""
    return f'<script src="{url}/v1/lead.js" data-site="{slug}" defer></script>'.encode()


def _origin():
    m = re.match(r"^(https://[^/?#\s\"';]+)", os.environ.get("LEADS_URL", ""))
    return m.group(1).encode() if m else b""


def _allow_in_policy(data, on):
    """Add the lead card's address to script-src of the page's security policy (on), or take it out (off). No policy: unchanged."""
    origin = _origin()
    if not origin:
        return data

    def meta(m):
        def directive(d):
            sources = [x for x in d.group(2).split() if x != origin]
            if on:
                sources.append(origin)
            return d.group(1) + b" " + b" ".join(sources)
        return _SCRIPT_SRC_RE.sub(directive, m.group(0), count=1)
    return _CSP_META_RE.sub(meta, data)


def inject(data, tag):
    """Remove the platform's block from an HTML page and, with a tag, add it again before </body>. A page with
    <meta name="lead-widget" content="off"> is left without it. A page with the kit's security policy gets the card's address in its
    script-src while the card is on, and loses it when the card is off. Pure bytes in, bytes out."""
    if len(data) > MAX_HTML_BYTES:
        return data
    data = _BLOCK_RE.sub(b"", data)
    if not tag or _OPT_OUT_RE.search(data):
        return _allow_in_policy(data, False)
    data = _allow_in_policy(data, True)
    block = MARK_START + tag + MARK_END
    at = data.lower().rfind(b"</body>")
    return data[:at] + block + data[at:] if at >= 0 else data + block


def tag_for(item):
    """The tag a publish adds for this project, or None when lead analytics is off for it."""
    return script_tag(item["slug"]) if available() and settings(item)["enabled"] else None


# ---------------------------------------------------------------- the teacher's side
def lead_id(pk):
    _, slug, created, rand = pk.split("#")
    return f"{slug}~{created}~{rand}"


def pk_for(lid):
    m = LEAD_ID_RE.match(lid or "")
    if not m:
        raise PortalError(404, "Lead not found.")
    return f"lead#{m.group(1)}#{m.group(2)}#{m.group(3)}"


def _lead_view(item, masked=False):
    keep = ("slug", "created_at", "updated_at", "name", "phone", "email", "interest", "interests", "note", "page", "ref", "utm", "click",
            "status", "tags", "notes", "visits", "status_at", "meta")
    out = {k: item.get(k) for k in keep}
    out["history"] = history_of(item)
    out["channel"] = item.get("channel") or "form"  # leads from before channels came from the site's form
    out["channels"] = list(item.get("channels") or [out["channel"]])
    out["level"] = level_of(item)
    out["needs_reply"] = bool(item.get("needs_reply"))
    out["last_at"] = item.get("last_at") or item.get("updated_at") or item.get("created_at")
    out["missed_call"] = bool(item.get("missed_call"))  # rang and reached nobody, and nobody has called back yet (leads_calls.py)
    out["returned"] = bool(item.get("returned_at"))
    out["how"] = item.get("how", "")
    out["tapped"] = list(item.get("tapped") or [])
    out["unanswered"] = int(item.get("unanswered") or 0)
    out["bot"] = (item.get("chat") or {}).get("agent", "")
    out["id"] = lead_id(item["pk"])
    out["marketing"] = bool((item.get("consent") or {}).get("marketing"))
    out["consent_version"] = (item.get("consent") or {}).get("version", "")
    if masked:
        out.update(name=mask_name(out["name"]), phone=mask_phone(out["phone"]), email=mask_email(out["email"]), note="", history=[], notes="", click={})
    return out


def mask_name(name):
    name = name or ""
    return (name[:2] + "***") if name else ""


def mask_phone(phone):
    phone = phone or ""
    return (phone[:5] + "x" * max(0, len(phone) - 7) + phone[-2:]) if len(phone) > 7 else ("x" * len(phone))


def mask_email(email):
    if not email or "@" not in email:
        return ""
    user, _, domain = email.partition("@")
    return f"{user[:1]}***@{domain}"


def _all(slug=None):
    prefix = f"lead#{slug}#" if slug else "lead#"
    return [i for i in store().list_prefix(prefix) if i.get("kind") == "lead"]


def _matches(lead, status, q):
    if status and lead.get("status") != status:
        return False
    if q:
        hay = " ".join(str(lead.get(k) or "") for k in ("name", "phone", "email", "interest", "note", "notes", "slug", "page")).lower()
        hay += " " + " ".join(lead.get("tags") or []).lower() + " " + " ".join((lead.get("utm") or {}).values()).lower()
        return q.lower() in hay
    return True


def teacher_list(query, now, start=0):
    if not available():
        return {"available": False, "leads": [], "sites": [], "class": None}
    import lead_taps
    slug = query.get("slug") or None
    if slug and not SLUG_RE.match(slug):
        raise PortalError(400, "That site name is not valid.")
    status = query.get("status") or None
    if status and status not in STATUSES:
        raise PortalError(400, f"status is one of {', '.join(STATUSES)}.")
    q = _clean(query.get("q"), FIELD_MAX["name"])
    everything = _all()
    leads = [lead for lead in everything if not slug or lead.get("slug") == slug]
    sites = {}
    for lead in everything:  # the site list counts every site, whichever one is chosen
        row = sites.setdefault(lead["slug"], {"slug": lead["slug"], "total": 0, "new": 0, "won": 0, "last_at": 0, "week": 0})
        row["total"] += 1
        row["new"] += lead.get("status") == "new"
        row["won"] += lead.get("status") == "won"
        row["week"] += lead.get("created_at", 0) >= now - 7 * DAY
        row["last_at"] = max(row["last_at"], lead.get("created_at", 0))
    projects = [i for i in portal.db().list_prefix("tok#") if i.get("slug")]
    ids = {i["slug"]: i["pk"][len("tok#"):] for i in projects}
    switched = {i["slug"]: i for i in projects if settings(i)["enabled"]}
    for s in switched:
        sites.setdefault(s, {"slug": s, "total": 0, "new": 0, "won": 0, "last_at": 0, "week": 0})
    for s, row in sites.items():
        row["enabled"] = s in switched
        row["id"] = ids.get(s, "")
    shown = [lead for lead in leads if _matches(lead, status, q)]
    shown.sort(key=lambda lead: -lead.get("created_at", 0))
    sources = {}
    for lead in leads:
        key = (lead.get("utm") or {}).get("utm_source") or ("meta" if (lead.get("click") or {}).get("fbclid") else "google" if (lead.get("click") or {}).get("gclid") else lead.get("ref") or "direct")
        sources[key] = sources.get(key, 0) + 1
    return {"available": True, "leads": [_lead_view(lead) for lead in shown[start:start + LIST_MAX]], "total": len(shown), "cut": len(shown) > LIST_MAX,
            "sites": sorted(sites.values(), key=lambda r: (-r["total"], r["slug"])), "sources": sources, "statuses": list(STATUSES),
            "class": class_settings(), "retention_days": RETENTION_DAYS, "removed": removed_on_request(slug, now),
            "taps": lead_taps.summary([slug] if slug else None, now)}


def update_lead(lid, body, now):
    pk = pk_for(lid)
    current = store().get(pk)
    if not current or current.get("kind") != "lead":
        raise PortalError(404, "Lead not found.")
    fields = {"updated_at": now}
    if "status" in body:
        if body["status"] not in STATUSES:
            raise PortalError(400, f"status is one of {', '.join(STATUSES)}.")
        fields["status"] = body["status"]
        if body["status"] != current.get("status"):
            fields["needs_reply"] = False
            fields["returned_at"] = 0
            if current.get("missed_call"):
                fields["missed_call"] = 0
    if "level" in body:
        import lead_intent
        if body["level"] not in lead_intent.LEVELS:
            raise PortalError(400, f"level is one of {', '.join(lead_intent.LEVELS)}.")
        fields["level"] = body["level"]
    if "needs_reply" in body:
        fields["needs_reply"] = body["needs_reply"] is True
        if not fields["needs_reply"] and current.get("missed_call"):
            fields["missed_call"] = 0  # the same button settles a missed call
    if "notes" in body:
        notes = body["notes"]
        if not isinstance(notes, str) or len(notes) > TEXT_MAX["notes"]:
            raise PortalError(400, f"notes is text of at most {TEXT_MAX['notes']} characters.")
        fields["notes"] = notes
    if "tags" in body:
        tags = body["tags"]
        if isinstance(tags, str):
            tags = tags.split(",")
        if not isinstance(tags, list) or len(tags) > MAX_TAGS:
            raise PortalError(400, f"tags is a list of at most {MAX_TAGS}.")
        clean = []
        for tag in tags:
            tag = _clean(tag, TEXT_MAX["tag"] + 1).lower()
            if len(tag) > TEXT_MAX["tag"]:
                raise PortalError(400, f"A tag has at most {TEXT_MAX['tag']} characters.")
            if tag and tag not in clean:
                clean.append(tag)
        fields["tags"] = clean
    import leads_summary
    fields = leads_summary.stamp(current, fields, now)
    item = store().update(pk, fields)
    log("lead_updated", lead=lid, fields=sorted(k for k in fields if k != "updated_at"))
    if fields.get("status") and fields["status"] != current.get("status"):
        start_next_step(item, lid)
    return _lead_view(item)


_lambda_client = {}


def start_next_step(lead, lid):
    """A lead moved to the status its site's next step starts on: ask the leads function (which may make workflow-engine jobs; this function may not)
    to make the `next_step` job, without waiting. Off unless the template gave this function the leads function's name (UseLeadsSync). Never fatal."""
    name = os.environ.get("LEADS_NEXT_STEP_FUNCTION")
    if not name:
        return "not_installed"
    try:
        site = site_item(lead.get("slug"))
        step = settings(site).get("next_step") if site else None
        if not step or step.get("on") != lead.get("status"):
            return "off"
        if "c" not in _lambda_client:
            import boto3
            _lambda_client["c"] = boto3.client("lambda")
        _lambda_client["c"].invoke(FunctionName=name, InvocationType="Event", Payload=json.dumps({"kind": "next_step", "lead": lid}).encode("utf8"))
        return "asked"
    except Exception as error:  # noqa: BLE001 -- the lead's change is kept whatever happens here
        log("next_step", slug=lead.get("slug"), outcome="error", error=type(error).__name__)
        return "error"


def delete_lead(lid):
    pk = pk_for(lid)
    if not store().get(pk):
        raise PortalError(404, "Lead not found.")
    store().delete(pk)
    log("lead_deleted", lead=lid)
    return {"deleted": 1}


def forget(body):
    """Delete every lead of one person (by phone or e-mail) on every site: the answer to "delete my details"."""
    phone = normalise_phone(body.get("phone") or "") if body.get("phone") else None
    email = _clean(body.get("email"), FIELD_MAX["email"]).lower()
    if not phone and not email:
        raise PortalError(400, "Give the person's phone number or e-mail address.")
    gone = 0
    for lead in _all():
        if (phone and lead.get("phone") == phone) or (email and lead.get("email") == email):
            store().delete(lead["pk"])
            gone += 1
    for key in {f"person#{lead_slug}#{person_key(phone, email)}" for lead_slug in {i["slug"] for i in portal.db().list_prefix("tok#")}}:
        store().delete(key)
    log("leads_forgotten", deleted=gone)
    return {"deleted": gone}


def forget_visitor(slug, email, now):
    """A visitor deleted their account in a student's app: remove that site's leads with this e-mail (EU3, docs/LEADS.md).

    Called through the storage API with the app's own key, so it reaches only that site. It keeps one "deleted on request" row with the date
    and the count (no contact details), so the teacher's Leads tab shows that leads were removed at the visitor's request."""
    email = _clean(email, FIELD_MAX["email"] + 1).lower()
    if not SLUG_RE.match(slug or "") or not email or len(email) > FIELD_MAX["email"] or not EMAIL_RE.match(email):
        raise PortalError(400, "Give the visitor's e-mail address.")
    if not available():
        return {"deleted": 0, "available": False}
    gone, markers = 0, set()
    for lead in _all(slug):
        if lead.get("email") == email:
            markers.add(f"person#{slug}#{person_key(lead.get('phone'), email)}")
            store().delete(lead["pk"])
            gone += 1
    markers.add(f"person#{slug}#{person_key(None, email)}")
    for key in markers:
        store().delete(key)
    if gone:
        store().put({"pk": f"gone#{slug}#{int(now):010d}#{secrets.token_hex(4)}", "kind": "gone", "slug": slug, "count": gone,
                     "created_at": int(now), "ttl": int(now + GONE_KEEP_DAYS * DAY)})
    log("leads_visitor_deleted", site=slug, deleted=gone)
    return {"deleted": gone, "available": True}


def removed_on_request(slug=None, now=None):
    """The "deleted on request" rows (newest first): site, date and how many leads, never who."""
    prefix = f"gone#{slug}#" if slug else "gone#"
    rows = [i for i in store().list_prefix(prefix) if i.get("kind") == "gone"]
    if now is not None:
        rows = [i for i in rows if int(i.get("ttl") or 0) > now]
    rows.sort(key=lambda i: -int(i.get("created_at") or 0))
    return [{"slug": i["slug"], "at": int(i.get("created_at") or 0), "count": int(i.get("count") or 0)} for i in rows]


CSV_COLUMNS = ("created", "site", "name", "phone", "email", "interest", "status", "level", "message", "channel", "source", "utm_source",
               "utm_medium", "utm_campaign", "page", "ref", "visits", "last_contact", "marketing_ok", "notes", "tags")
IST_SECONDS = 19800  # India time is UTC + 5:30 all year


def india_time(at):
    return time.strftime("%Y-%m-%d %H:%M IST", time.gmtime(int(at) + IST_SECONDS)) if at else ""


def csv_row(lead):
    """One lead (as _lead_view shows it) in the columns above: the portal's export and the client app's are the same."""
    utm = lead.get("utm") or {}
    values = (india_time(lead.get("created_at")), lead.get("slug"), lead.get("name"), lead.get("phone"), lead.get("email"), lead.get("interest"),
              lead.get("status"), lead.get("level"), lead.get("note"), lead.get("channel"), utm.get("utm_source") or lead.get("ref") or "direct",
              utm.get("utm_source"), utm.get("utm_medium"), utm.get("utm_campaign"), lead.get("page"), lead.get("ref"), lead.get("visits"),
              india_time(lead.get("last_at")), "yes" if lead.get("marketing") else "no", lead.get("notes"), " ".join(lead.get("tags") or []))
    return [_cell(v) for v in values]


def _cell(value):
    text = str(value or "")
    return "'" + text if text[:1] in ("=", "+", "-", "@") and not re.fullmatch(r"\+\d+", text) else text  # a spreadsheet must not run a cell


def export_csv(query, now):
    """One page of the leads as CSV: leads.listMax rows from `offset`, the heading only on the first page, and `next` until the last one."""
    try:
        start = max(0, int(query.get("offset") or 0))
    except (TypeError, ValueError):
        raise PortalError(400, "offset must be a whole number.")
    data = teacher_list(query, now, start)
    out = io.StringIO()
    writer = csv.writer(out)
    if not start:
        writer.writerow(CSV_COLUMNS)
    for lead in data["leads"]:
        writer.writerow(csv_row(lead))
    rows, total = len(data["leads"]), data.get("total", 0)
    log("leads_export", rows=rows, slug=query.get("slug") or "")
    return {"csv": out.getvalue(), "rows": rows, "total": total, "next": start + rows if rows and start + rows < total else None}


def admin_route(method, path, body, query, now, apply_site=None, role="admin"):
    """Teacher routes under /api/admin/leads. Returns (status, data) or None."""
    if (method, path) == ("GET", "/api/admin/leads"):
        return 200, teacher_list(query, now)
    if (method, path) == ("GET", "/api/admin/leads/export"):
        return 200, export_csv(query, now)
    if (method, path) == ("GET", "/api/admin/leads/settings"):
        return 200, {"available": available(), "class": class_settings()}
    if (method, path) == ("POST", "/api/admin/leads/settings"):
        return 200, {"available": available(), "class": set_class_settings(body, now)}
    if (method, path) == ("POST", "/api/admin/leads/forget"):
        return 200, forget(body)
    if (method, path) == ("GET", "/api/admin/leads/summary"):
        import leads_summary
        if not leads_summary.enabled():
            return 200, {"enabled": False}
        if not available():
            return 200, {"enabled": True, "available": False}
        slug = query.get("slug") or None
        if slug and not SLUG_RE.match(slug):
            raise PortalError(400, "That site name is not valid.")
        return 200, {"available": True, **leads_summary.summary(_all(slug), STATUSES, query, now)}
    if (method, path) == ("GET", "/api/admin/leads/coverage"):
        import lead_taps
        return 200, lead_taps.coverage(now) if available() else {"available": False, "sites": [], "warnings": 0}
    if (method, path) == ("GET", "/api/admin/leads/chat"):
        import leads_summary
        return 200, leads_summary.chat(portal.db().list_prefix("tok#"), now)
    if path == "/api/admin/leads/clients" or path.startswith("/api/admin/leads/clients/"):  # businesses that see their own leads (lead_clients.py)
        import lead_clients
        return lead_clients.admin_route(method, path, body, now, role)
    one = re.fullmatch(r"/api/admin/leads/([a-z0-9~-]{1,60})", path)
    if one and one.group(1) not in ("export", "settings", "forget", "summary", "chat", "clients", "coverage"):
        if method == "POST":
            return 200, {"lead": update_lead(one.group(1), body, now)}
        if method == "DELETE":
            return 200, delete_lead(one.group(1))
    return None


# ---------------------------------------------------------------- the student's side
def student_view(item, now):
    s = settings(item)
    if not available() or not s["enabled"]:
        return {"enabled": False}
    import lead_taps
    leads = sorted(_all(item["slug"]), key=lambda lead: -lead.get("created_at", 0))
    days = {}
    for lead in leads:
        day = max(0, (now - lead.get("created_at", 0)) // DAY)
        if day < 14:
            days[day] = days.get(day, 0) + 1
    statuses = {st: sum(1 for lead in leads if lead.get("status") == st) for st in STATUSES}
    sources = {}
    for lead in leads:
        key = (lead.get("utm") or {}).get("utm_source") or lead.get("ref") or "direct"
        sources[key] = sources.get(key, 0) + 1
    real = [lead for lead in leads if lead.get("status") != "spam"]  # the same counting as a client's numbers and graphs
    channels = {}
    for lead in leads:
        key = lead.get("channel") or "form"
        channels[key] = channels.get(key, 0) + 1
    made = [lead.get("created_at", 0) for lead in real]
    overview = {"total": len(real), "week": sum(1 for t in made if t >= now - 7 * DAY),
                "week_before": sum(1 for t in made if now - 14 * DAY <= t < now - 7 * DAY),
                "created": [t for t in made if t >= now - 31 * DAY]}
    return {"enabled": True, "unmasked": s["unmask"], "total": len(leads), "statuses": statuses, "sources": sources,
            "channels": channels, "overview": overview, "taps": lead_taps.summary([item["slug"]], now),
            "last14": [days.get(d, 0) for d in range(13, -1, -1)],
            "leads": [_lead_view(lead, masked=not s["unmask"]) for lead in leads[:50]]}
