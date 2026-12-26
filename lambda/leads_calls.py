"""Phone calls into the Leads tab (docs/LEADS.md, "Real caller numbers"; plan docs/plans/F-lead-capture.md, P4). Off unless LeadsCallsEnabled='true'.

A virtual number from a phone provider forwards to the business's phone. After each call the provider calls one address on the public leads API:

  GET or POST /v1/call/<key>   one call: who called, which number, and whether somebody answered

Each number rented is a "line" in one secret, leads-calls/<stack name> in Secrets Manager (written by the owner, read only here):

  {"lines": {"<any short name>": {"key": "<32 or more random letters and digits>", "site": "<project's site name>", "numbers": ["<the virtual number>"],
                                  "fields": {"caller": "...", "called": "...", "status": "...", "id": "...", "direction": "..."}}}}

The key in the address is the only proof (the Indian providers looked at do not document a signature), so each line has its own: it opens one site and
nothing else. "numbers" and "fields" are optional. The names below cover Exotel, MyOperator, Tata Smartflo, CallerDesk and Twilio; "fields" names them
for any other provider. No provider is chosen here.

Every call of a person makes or joins one lead, with channel "call". A missed one puts the lead first on the client's Follow up now list until a later
call is answered or the team changes it. Numbers, keys and recordings' addresses are never logged; a recording's address is not kept either.
"""
import hashlib
import hmac
import json
import os
import re
import time
import urllib.parse

import leads
import leads_meta
import platform_settings

PER_SITE_DAY = platform_settings.value("leads.callsPerSiteDay")
SECRET_CACHE_SECONDS = 300
KEY_RE = re.compile(r"^[A-Za-z0-9_-]{32,128}$")
MARK_DAYS = 7  # how long a call's id is remembered, so the same call told twice counts once
CONSENT_VERSION = "phone_call"  # the person rang the business; no notice was shown and nothing was ticked
CHANNEL = "call"

FIELDS = {  # the providers' own names, in lower case, the most exact one first
    "caller": ("callfrom", "from", "caller_id_number", "sourcenumber", "_cl", "_cr", "caller"),
    "called": ("callto", "to", "call_to_number", "destinationnumber", "called"),
    "status": ("dialcallstatus", "_su", "call_status", "calltype", "status", "callstatus"),
    "id": ("callsid", "call_id", "_ai", "uuid"),
    "direction": ("direction", "_ev"),
}
ANSWERED = ("answered", "answer", "connected")
MISSED = ("no-answer", "no answer", "noanswer", "not answered", "unanswered", "busy", "failed", "cancel", "canceled", "cancelled", "client-hangup",
          "incomplete", "voicemail", "call-attempt", "abandoned")
RUNNING = ("queued", "initiated", "ringing", "in-progress", "started")
# "completed" says only that a call ended, except in these two, where it is about the business's phone picking up.
COMPLETED_IS_ANSWERED = ("dialcallstatus", "calltype")
WORDS = {"answered": "Answered call", "missed": "Missed call", "unknown": "Phone call, not known if it was answered"}

_secret = {"value": None, "at": 0}


def enabled():
    return bool(os.environ.get("CALLS_SECRET_NAME")) and leads.available()


def config(now=None):
    """The secret as a dict, cached for a few minutes."""
    now = now if now is not None else time.time()
    if _secret["value"] is not None and now - _secret["at"] < SECRET_CACHE_SECONDS:
        return _secret["value"]
    value = leads_meta.read_secret(os.environ["CALLS_SECRET_NAME"])
    if not isinstance(value, dict) or not isinstance(value.get("lines"), dict):
        raise ValueError("secret_shape")
    _secret.update(value=value, at=now)
    return value


def line_for(key, cfg):
    """The line whose key is in the address, or None. Every line is compared, in constant time; a key that is too short never opens anything."""
    if not KEY_RE.match(key or ""):
        return None
    found = None
    for line in cfg["lines"].values():
        own = line.get("key") if isinstance(line, dict) else None
        if isinstance(own, str) and KEY_RE.match(own) and hmac.compare_digest(own, key):
            found = found or line
    return found


def read_fields(query, raw):
    """One flat {name: text} from the address, a form body or a JSON body. Names in lower case, without the "$" some providers show them with."""
    out = {}

    def add(pairs, depth=0):
        for name, value in pairs.items():
            if isinstance(value, str) and value.lstrip().startswith("{") and depth < 2:
                try:
                    value = json.loads(value)  # MyOperator sends its whole call log as JSON text in one form field
                except ValueError:
                    pass
            if isinstance(value, dict):
                if depth < 2:
                    add(value, depth + 1)
            elif isinstance(value, (str, int, float)) and not isinstance(value, bool):
                out[str(name).lower().lstrip("$")] = str(value).strip().strip('"')[:200]
    add(query or {})
    if raw:
        try:
            body = json.loads(raw)
        except ValueError:
            try:
                body = dict(urllib.parse.parse_qsl(raw, max_num_fields=200))
            except ValueError:
                body = None
        if isinstance(body, dict):
            add(body)
    return out


def _names(line, what):
    own = line.get("fields") if isinstance(line.get("fields"), dict) else {}
    return (own[what].lower().lstrip("$"),) if isinstance(own.get(what), str) and own[what] else FIELDS[what]


def _values(line, fields, what):
    return [(name, fields[name]) for name in _names(line, what) if fields.get(name)]


def result_of(line, fields):
    """answered, missed, unknown (the call ended, nobody says how) or running (it has not ended: another notice follows)."""
    running = False
    for name, value in _values(line, fields, "status"):
        word = value.lower().replace("_", "-")
        if name == "_su":  # MyOperator: 1 connected, 2 missed, 3 voicemail
            word = {"1": "answered", "2": "missed", "3": "voicemail"}.get(word, word)
        if word in MISSED or word.startswith("missed"):
            return "missed"
        if word in ANSWERED or word.startswith("answered") or (word == "completed" and name in COMPLETED_IS_ANSWERED):
            return "answered"
        running = running or word in RUNNING
    return "running" if running else "unknown"


def _outgoing(line, fields):
    for name, value in _values(line, fields, "direction"):
        word = value.lower()
        if "out" in word or "click" in word or (name == "_ev" and word == "2"):
            return True
    return False


def caller_number(raw):
    """The caller with a country code. Providers write +91..., 91..., 0... or ten digits, and a landline may call too. None: withheld or no number."""
    if not re.fullmatch(r"\+?[\d\s().-]{8,24}", raw or ""):
        return None
    usual = leads.normalise_phone(raw)
    if usual:
        return usual
    digits = re.sub(r"\D", "", raw)
    if digits.startswith("00"):
        digits = digits[2:]
    elif len(digits) == 11 and digits[0] == "0":  # an Indian landline with its area code
        digits = "91" + digits[1:]
    elif len(digits) == 10:
        digits = "91" + digits
    return "+" + digits if 11 <= len(digits) <= 15 and digits[0] != "0" else None


def _same(a, b):
    """The same phone, however each side writes it."""
    a, b = re.sub(r"\D", "", str(a or "")), re.sub(r"\D", "", str(b or ""))
    return len(a) >= 8 and len(b) >= 8 and a[-10:].lstrip("0") == b[-10:].lstrip("0")


def handle(line, fields, now):
    """Keep one call. Returns (site, outcome code): new, merged, repeat, answered_later, or why nothing was kept."""
    item = leads.site_item(line.get("site"))
    if not item:
        return "", "site_unknown"
    slug = item["slug"]
    if not leads.live(item, now):
        return slug, "site_off"
    if _outgoing(line, fields):
        return slug, "outgoing"
    result = result_of(line, fields)
    if result == "running":
        return slug, "running"
    own = [n for n in line["numbers"] if isinstance(n, str)] if isinstance(line.get("numbers"), list) else []
    called = [value for _, value in _values(line, fields, "called")]
    if own and called and not any(_same(n, c) for n in own for c in called):
        return slug, "other_number"
    phone = caller_number(next((value for _, value in _values(line, fields, "caller")), ""))
    if not phone:
        return slug, "no_number"  # withheld, or sent under a name we do not know: "fields" in the secret names it
    if any(_same(n, phone) for n in own):
        return slug, "own_number"
    who = leads.person_key(phone, "")
    call = next((value for _, value in _values(line, fields, "id")), "") or f"{phone}|{now // 120}"  # no id: two notices within two minutes are one call
    marker = "callmark#" + hashlib.sha256(f"{slug}|{call}".encode()).hexdigest()[:32]
    before = leads.store().get(marker)
    if before:
        if result == "answered" and before.get("result") != "answered":
            return slug, _answered_later(slug, who, before, now)
        return slug, "repeat"
    if not leads._rate(f"rl#callsite#{slug}#{leads._day(now)}", PER_SITE_DAY, now + 2 * leads.DAY, now):
        return slug, "rate_site"
    outcome = _keep(item, who, phone, result, now)
    leads.store().put({"pk": marker, "at": now, "result": result, "ttl": now + MARK_DAYS * leads.DAY})
    return slug, outcome


def _keep(item, who, phone, result, now):
    missed_call = 0 if result == "answered" else now
    level = "interested" if result == "answered" else "hot"  # somebody who rang and reached nobody is waiting for a call
    entry = {"at": now, "note": WORDS[result], "channel": CHANNEL}
    existing = leads.find_person(item["slug"], who, now)
    if existing:
        # Not as a message: the last thing the person wrote stays on the list, and the call joins the history.
        leads.merge_lead(existing, now, channel=CHANNEL, level=level, missed_call=missed_call, history=[*leads.history_of(existing), entry][-leads.MAX_HISTORY:])
        return "merged"
    source = {"page": "", "ref": "", "utm": {}, "click": {}, "vid": "", "lang": ""}
    lead = leads.new_lead(item, who, now, name="", phone=phone, email="", interest="", note="", source=source, channel=CHANNEL, level=level,
                          consent={"version": CONSENT_VERSION, "adult": None, "marketing": False, "at": now}, missed_call=missed_call, history=[entry])
    leads.alert_new_lead(item, lead, now)
    return "new"


def _answered_later(slug, who, before, now):
    """The same call told again, now as answered (a provider may send one notice while it rings and one at the end)."""
    lead = leads.find_person(slug, who, now)
    at = int(before.get("at") or 0)
    if lead:
        fields = {"history": [{**m, "note": WORDS["answered"]} if m.get("channel") == CHANNEL and int(m.get("at") or 0) == at else m for m in leads.history_of(lead)]}
        if int(lead.get("missed_call") or 0) == at:
            fields["missed_call"] = 0
        leads.store().update(lead["pk"], fields)
    leads.store().update(before["pk"], {"result": "answered"})
    return "answered_later"
