"""Contact taps and Coverage (docs/LEADS.md "Taps on Call, WhatsApp and e-mail"; plan docs/plans/F-lead-capture.md, CP1 and CP3).

A browser never tells a site its visitor's phone number, so a tap on a call, WhatsApp or e-mail link can only be counted. The lead card's script
(lead_widget.js) sends each tap here; when the visitor comes back, the card asks once for a number, and that lead says what was tapped.

A tap is a number, never a lead. Nothing about the person is kept: no name, number, internet address or link text. Kept for KEEP_DAYS:

Leads table items (string key `pk`, written by the leads function with put and update only; it may not scan or delete):
  tap#<slug>#<day, 5 digits>#<8 hex>   how many taps of each kind came from one page and campaign on one day (UTC): {page, campaign, call, whatsapp, email}
  tapv#<slug>#<visitor id>             what one random visitor id tapped, so a form sent later can say so: {kinds, page, utm, click}
  waref#<code>                         a WhatsApp code from a tap: {slug, page, utm, click, vid}, for REF_DAYS, used once and then emptied
  chatseen#<slug>                      when a bot with a live Save lead tool last heard a customer for this site (Coverage: "Save lead connected")
  rl#tapip#<ip hash>#<hour> / rl#tapsite#<slug>#<day>   rate counters (expire)
Tokens table: the project's `contact_links`, how many contact links its published files hold ({call, whatsapp, email, at}).
"""
import hashlib
import re

import leads
import platform_settings
import portal
from leads import DAY, HOUR, _clean, store

KINDS = ("call", "whatsapp", "email")
KEEP_DAYS = platform_settings.value("leads.tapKeepDays")
PER_IP_HOUR = platform_settings.value("leads.tapsPerIpPerHour")
PER_SITE_DAY = platform_settings.value("leads.tapsPerSiteDay")
SHOW_DAYS = 30  # the taps and leads beside each other cover this many days (fixed: "in the last 30 days")
TOP = 10  # pages and campaigns listed beside the numbers (fixed)
REF_DAYS = 7  # how long a WhatsApp code waits for its message
REF_RE = re.compile(r"^[2-9A-HJ-NP-Z]{6}$")  # no 0, 1, I or O: a person may read it out
WATCHED = ("client", "internal")  # the project tags whose contact links must be captured (store_list.TAGS)


# ---------------------------------------------------------------- the public side (called by leads_api.py)
def _vid(value):
    return re.sub(r"[^0-9a-f]", "", str(value or ""))[:leads.FIELD_MAX["vid"]]


def _campaign(body):
    """(utm, click) of a tap, cut to the same lengths as a form's."""
    utm = {k: _clean(body.get(k), leads.FIELD_MAX["utm"]) for k in leads.UTM_KEYS if _clean(body.get(k), leads.FIELD_MAX["utm"])}
    click = {k: _clean(body.get(k), leads.FIELD_MAX["click"]) for k in leads.CLICK_KEYS if _clean(body.get(k), leads.FIELD_MAX["click"])}
    return utm, click


def count(item, body, origin, ip, now):
    """Count one tap. Returns the outcome code for the log; the visitor's browser gets the same answer whatever it is."""
    if not leads.live(item, now):
        return "off"
    if (origin or "").lower() not in leads.allowed_origins(item):
        return "origin"
    kind = body.get("kind") if isinstance(body, dict) else None
    if kind not in KINDS:
        return "kind"
    slug, day = item["slug"], now // DAY
    ip_key = hashlib.sha256(str(ip or "").encode()).hexdigest()[:16]
    if not leads._rate(f"rl#tapip#{ip_key}#{now // HOUR}", PER_IP_HOUR, now + 2 * HOUR, now):
        return "rate_ip"
    if not leads._rate(f"rl#tapsite#{slug}#{day}", PER_SITE_DAY, now + 2 * DAY, now):
        return "rate_site"
    page = _clean(body.get("page"), leads.FIELD_MAX["page"])
    utm, click = _campaign(body)
    campaign = utm.get("utm_campaign", "")
    ttl = now + KEEP_DAYS * DAY
    pk = f"tap#{slug}#{day:05d}#{hashlib.sha256(f'{page}|{campaign}'.encode()).hexdigest()[:8]}"
    store().put({"pk": pk, "slug": slug, "day": day, "page": page, "campaign": campaign, "ttl": ttl}, if_absent=True)
    store().add_fields(pk, {kind: 1}, ttl=ttl, now=now)
    vid = _vid(body.get("vid"))
    if vid:
        seen = visitor(slug, vid, now)
        kinds = list(seen.get("kinds") or [])
        store().put({"pk": f"tapv#{slug}#{vid}", "kinds": kinds + [kind] if kind not in kinds else kinds, "page": page, "utm": utm, "click": click, "ttl": ttl})
    code = body.get("code")
    if kind == "whatsapp" and isinstance(code, str) and REF_RE.match(code):  # the same code is in the message the visitor may now send
        store().put({"pk": f"waref#{code}", "slug": slug, "page": page, "utm": utm, "click": click, "vid": vid, "ttl": now + REF_DAYS * DAY}, if_absent=True)
    return "counted"


def use_code(slug, code, now):
    """What the tap behind a WhatsApp message's code said: {page, utm, click, vid}, once. {} for a code that is unknown, old, used, or another site's."""
    if not (isinstance(code, str) and REF_RE.match(code)):
        return {}
    pk = f"waref#{code}"
    mark = store().get(pk)
    if not mark or mark.get("ttl", 0) <= now or mark.get("slug") != slug:
        return {}
    if store().counter_add(pk, 1, limit=1, ttl=mark["ttl"], now=now) is None:
        return {}
    store().put({"pk": pk, "count": 1, "ttl": mark["ttl"]})  # only "used" is kept
    return {k: mark.get(k) for k in ("page", "utm", "click", "vid")}


def visitor(slug, vid, now):
    """What this random visitor id tapped on this site, or {}."""
    vid = _vid(vid)
    mark = store().get(f"tapv#{slug}#{vid}") if vid else None
    return mark if mark and mark.get("ttl", 0) > now else {}


def kinds_of(slug, vid, now):
    return [k for k in visitor(slug, vid, now).get("kinds") or [] if k in KINDS]


# ---------------------------------------------------------------- the numbers beside the leads
def _rows(slugs, now):
    """The tap items of the last SHOW_DAYS days, of some sites (None: every site)."""
    first = now // DAY - SHOW_DAYS + 1
    prefix = f"tap#{slugs[0]}#" if slugs is not None and len(slugs) == 1 else "tap#"
    wanted = None if slugs is None else set(slugs)
    return [r for r in store().list_prefix(prefix) if int(r.get("day") or 0) >= first and (wanted is None or r.get("slug") in wanted)]


def _top(found):
    return [{"name": name, "count": n} for name, n in sorted(found.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP]]


def summary(slugs, now):
    """Taps of the last SHOW_DAYS days: {"days", "total", "kinds": {kind: n}, "pages", "campaigns"} over the given sites. Numbers only."""
    kinds, pages, campaigns = {k: 0 for k in KINDS}, {}, {}
    for row in _rows(slugs, now) if slugs is None or slugs else []:
        here = 0
        for kind in KINDS:
            kinds[kind] += int(row.get(kind) or 0)
            here += int(row.get(kind) or 0)
        if here:
            page = row.get("page") or "/"
            pages[page] = pages.get(page, 0) + here
            if row.get("campaign"):
                campaigns[row["campaign"]] = campaigns.get(row["campaign"], 0) + here
    return {"days": SHOW_DAYS, "total": sum(kinds.values()), "kinds": kinds, "pages": _top(pages), "campaigns": _top(campaigns)}


# ---------------------------------------------------------------- contact links in the published files
# Counted in HTML and in built scripts. A script may build the address (`tel:${phone}`, "mailto:" + email): that counts as one link. A built e-mail
# link counts only when the published files also hold a real address to put in it: a kit page's template keeps `mailto:${contactEmail}` even when the
# owner gave no address, and that is not a link anyone can use.
_JOINED = rb"(?=\$\{|[\"'`]\s*(?:\+|\.concat|,))"
LINK_PATTERNS = {
    "call": re.compile(rb"\btel:(?:(?=\+?\d)|" + _JOINED + rb")", re.I),
    "whatsapp": re.compile(rb"(?:\bwa\.me/|\bapi\.whatsapp\.com/send|\bwhatsapp://?send)", re.I),
    "email": re.compile(rb"\bmailto:(?=[\w.+%-]+@)", re.I),
}
_EMAIL_JOINED = re.compile(rb"\bmailto:" + _JOINED, re.I)
_ADDRESS = re.compile(rb"(?<![\w.+-])[\w+-](?:[\w.+-]{0,63})@(?!example\.)(?:[A-Za-z0-9-]{1,63}\.){0,4}(?:[A-Za-z]{2,24}|localhost)(?![\w.@-])")
LINK_FILES = (".html", ".htm", ".js", ".mjs")
MAX_LINK_FILE_BYTES = 5 * 1024 * 1024
MAX_LINK_FILES = 300


def has_links(path):
    return path.lower().endswith(LINK_FILES)


# The number written after tel:, wa.me/ or phone=, and what may follow a number that is written out in full.
_NUMBER = re.compile(rb"(?:%20|%2B|[+\d ().-])*", re.I)
_NOT_DIGITS = re.compile(rb"%20|%2B|\D", re.I)
_URL_REST = re.compile(rb"[^\"'`<>\s#\\]{0,2000}")
_PHONE = re.compile(rb"[?&](?:amp;)?phone=", re.I)
_END = re.compile(rb"(?P<quote>\\?[\"'`])|[?#;,/<>]|\Z")
_PHONE_END = re.compile(rb"(?P<quote>\\?[\"'`])|[&?#;,<>]|\Z")
MIN_NUMBER_DIGITS = 8  # fewer is the start of a number a script completes ("tel:+91"), or one nobody can judge: it counts


def _dialled(data, kind, link):
    """The digits of the number a Call or WhatsApp link holds as published, or "" when they cannot be read for sure."""
    at, ends = link.end(), _END
    if kind == "whatsapp" and not link.group().lower().endswith(b"wa.me/"):  # both other forms carry the number in phone=
        phone = _PHONE.search(_URL_REST.match(data, at).group())
        if not phone:
            return ""
        at, ends = at + phone.end(), _PHONE_END
    number = _NUMBER.match(data, at)
    end = ends.match(data, number.end())
    if not end or (end.group("quote") and data[end.end():end.end() + 20].lstrip().startswith((b"+", b".concat"))):
        return ""
    digits = _NOT_DIGITS.sub(b"", number.group()).decode()
    return digits if len(digits) >= MIN_NUMBER_DIGITS else ""


def count_links(files, numbers=()):
    """{call, whatsapp, email}: contact links in the given files' bytes (HTML and built scripts; a huge file is skipped). With the site's own
    `numbers`, a Call or WhatsApp link to another readable number is left out: the card ignores its taps (isOurs in lead_widget.js; the last 10
    digits are compared). A link whose number cannot be read is counted."""
    own = {re.sub(r"\D", "", str(n))[-10:] for n in numbers or ()} - {""}
    found = {k: 0 for k in KINDS}
    joined, address = 0, False
    for data in files:
        if len(data) <= MAX_LINK_FILE_BYTES:
            for kind, pattern in LINK_PATTERNS.items():
                for link in pattern.finditer(data):
                    digits = _dialled(data, kind, link) if own and kind != "email" else ""
                    found[kind] += not digits or digits[-10:] in own
            joined += len(_EMAIL_JOINED.findall(data))
            address = address or bool(_ADDRESS.search(data))
    if address:
        found["email"] += joined
    return found


def save_links(item, found, now):
    """Keep a project's counts for Coverage. Never raises: a publish or the switch must not fail for a number."""
    try:
        return portal.db().update(item["pk"], {"contact_links": {**{k: int(found.get(k) or 0) for k in KINDS}, "at": int(now)}})
    except Exception as error:  # noqa: BLE001
        leads.log("contact_links", slug=item.get("slug"), outcome="error", error=type(error).__name__)
        return item


# ---------------------------------------------------------------- Coverage: is every enquiry of every site captured?
def coverage(now):
    """One row per site that collects leads, has contact links, or is tagged client or internal. Counts and dates only, no contact details."""
    import store_list
    sites, start = {}, now - SHOW_DAYS * DAY
    for item in portal.db().list_prefix("tok#"):
        if not item.get("slug") or portal.status_of(item, now) != "active":
            continue
        links, tag, on = item.get("contact_links"), store_list.settings(item)["tag"], leads.settings(item)["enabled"]
        total = sum(int((links or {}).get(k) or 0) for k in KINDS)
        if on or tag in WATCHED or total:
            sites[item["slug"]] = {"slug": item["slug"], "id": item["pk"][len("tok#"):], "name": item.get("student_name", ""), "tag": tag, "enabled": on,
                                   "links": {k: int(links.get(k) or 0) for k in KINDS} if links else None, "links_at": int((links or {}).get("at") or 0),
                                   "taps": {k: 0 for k in KINDS}, "leads": 0, "last_lead": 0, "chat_at": 0,
                                   # a site that matters, with the card off and contact links nobody captures (or never counted): the warning
                                   "warn": tag in WATCHED and not on and (total > 0 or not links)}
    for row in _rows(None, now):
        if row.get("slug") in sites:
            for kind in KINDS:
                sites[row["slug"]]["taps"][kind] += int(row.get(kind) or 0)
    for lead in leads._all():
        site = sites.get(lead.get("slug"))
        if site and lead.get("status") != "spam":
            site["leads"] += int(lead.get("created_at") or 0) >= start
            site["last_lead"] = max(site["last_lead"], int(lead.get("created_at") or 0))
            if lead.get("chat"):  # kept by a bot's Save lead tool
                site["chat_at"] = max(site["chat_at"], int(lead.get("last_at") or lead.get("created_at") or 0))
    for mark in store().list_prefix("chatseen#"):
        site = sites.get(mark["pk"][len("chatseen#"):])
        if site:
            site["chat_at"] = max(site["chat_at"], int(mark.get("at") or 0))
    rows = sorted(sites.values(), key=lambda r: (not r["warn"], r["enabled"], r["tag"] not in WATCHED, r["slug"]))
    return {"available": True, "days": SHOW_DAYS, "sites": rows, "warnings": sum(1 for r in rows if r["warn"])}


def chat_seen(slug, now):
    """A bot with a live Save lead tool heard a customer for this site. One small item per site, for Coverage."""
    store().put({"pk": f"chatseen#{slug}", "at": int(now)})
