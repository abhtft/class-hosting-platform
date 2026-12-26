"""Meta lead ads into the Leads tab (docs/LEADS.md, "Leads from Meta lead ads"). Off unless the stack has LeadsMetaEnabled='true'.

Meta calls one address on the public leads API when someone sends a lead ad's instant form:

  GET  /v1/meta   Meta's one-time check when the webhook is set up: answers hub.challenge when hub.verify_token matches
  POST /v1/meta   the notice: checked with the app secret (X-Hub-Signature-256), then each lead's answers are read from the
                  Graph API with that Page's token and kept like a form lead (leads.keep_lead), with channel "meta_ad"

Everything Meta-specific lives in one secret, leads-meta/<stack name> in Secrets Manager (written by the owner, read only here):

  {"app_secret": "...", "verify_token": "...", "graph_version": "v25.0",
   "pages": {"<page id>": {"token": "<page access token>", "site": "<project's site name>"}}}

A Page not listed is ignored. The same lead is kept once, however often Meta repeats the notice (a metalead# marker; two repeats at the same instant merge into one lead). Lead answers, tokens and the secret are
never logged: a log line has the site, a lead id and an outcome code.
"""
import hashlib
import hmac
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

import leads
import platform_settings

FETCH_TIMEOUT = platform_settings.value("leads.metaFetchTimeoutSeconds")
GRAPH_VERSION = "v25.0"  # used when the secret names none; Meta keeps each version for about two years
GRAPH_HOST = "https://graph.facebook.com"
SECRET_CACHE_SECONDS = 300
MAX_CHANGES = 20  # leads handled from one notice; Meta batches only a few
ID_RE = re.compile(r"^\d{1,32}$")
VERSION_RE = re.compile(r"^v\d{1,3}\.\d$")
NAME_FIELDS = ("full_name", "name")
FIRST_LAST = ("first_name", "last_name")
PHONE_FIELDS = ("phone_number", "phone")
EMAIL_FIELDS = ("email",)
NOTE_MAX = leads.FIELD_MAX["note"]

_secret = {"value": None, "at": 0}


class MetaError(Exception):
    """The notice or its lead could not be handled; Meta will send it again later."""


def enabled():
    return bool(os.environ.get("META_SECRET_NAME")) and leads.available()


def read_secret(name):
    """One of the leads function's own secrets, as JSON (this one, and leads_calls.py's)."""
    import boto3
    return json.loads(boto3.client("secretsmanager").get_secret_value(SecretId=name)["SecretString"])


def config(now=None):
    """The Meta secret as a dict, cached for a few minutes so a burst of notices reads it once."""
    now = now if now is not None else time.time()
    if _secret["value"] is not None and now - _secret["at"] < SECRET_CACHE_SECONDS:
        return _secret["value"]
    value = read_secret(os.environ["META_SECRET_NAME"])
    if not isinstance(value, dict):
        raise MetaError("secret_shape")
    _secret.update(value=value, at=now)
    return value


def verify_challenge(query, cfg):
    """Meta's setup check: the challenge text when the mode and token match, else None."""
    query = query or {}
    token = str(cfg.get("verify_token") or "")
    if query.get("hub.mode") != "subscribe" or not token:
        return None
    if not hmac.compare_digest(str(query.get("hub.verify_token") or ""), token):
        return None
    challenge = str(query.get("hub.challenge") or "")
    return challenge if re.fullmatch(r"[A-Za-z0-9_-]{1,200}", challenge) else None


def signature_ok(raw, header, app_secret):
    """True when X-Hub-Signature-256 is the HMAC-SHA256 of the exact body bytes with the app secret."""
    if not app_secret or not isinstance(header, str) or not header.startswith("sha256="):
        return False
    expected = hmac.new(str(app_secret).encode(), raw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(header[len("sha256="):].strip().lower(), expected)


def leadgen_changes(payload):
    """The leadgen notices in a webhook body: [{page_id, leadgen_id, form_id, ad_id, created_time}], ids checked, at most MAX_CHANGES."""
    out = []
    if not isinstance(payload, dict) or payload.get("object") != "page":
        return out
    for entry in payload.get("entry") or []:
        for change in (entry or {}).get("changes") or []:
            if (change or {}).get("field") != "leadgen":
                continue
            value = change.get("value") or {}
            page_id, leadgen_id = str(value.get("page_id") or entry.get("id") or ""), str(value.get("leadgen_id") or "")
            if not ID_RE.match(page_id) or not ID_RE.match(leadgen_id):
                continue
            out.append({"page_id": page_id, "leadgen_id": leadgen_id,
                        "form_id": str(value.get("form_id") or "") if ID_RE.match(str(value.get("form_id") or "")) else "",
                        "ad_id": str(value.get("ad_id") or "") if ID_RE.match(str(value.get("ad_id") or "")) else "",
                        "created_time": value.get("created_time")})
            if len(out) >= MAX_CHANGES:
                return out
    return out


def http_get(url, timeout):
    """GET a Graph API address and return the JSON body (a test replaces this)."""
    request = urllib.request.Request(url, headers={"accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # nosec B310: fixed https host, ids checked by ID_RE
            return json.loads(response.read(200_000).decode("utf8", "replace"))
    except urllib.error.HTTPError as error:
        raise MetaError(f"graph_{error.code}") from None
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise MetaError("graph_unreachable") from None


def fetch_lead(leadgen_id, page_token, version):
    """The lead's answers from the Graph API (field_data, ad and form ids)."""
    if not ID_RE.match(leadgen_id) or not page_token:
        raise MetaError("lead_id")
    version = version if isinstance(version, str) and VERSION_RE.match(version) else GRAPH_VERSION
    query = urllib.parse.urlencode({"fields": "created_time,field_data,ad_id,form_id,campaign_id", "access_token": page_token})
    return http_get(f"{GRAPH_HOST}/{version}/{leadgen_id}?{query}", FETCH_TIMEOUT)


def _first(answers, names):
    for name in names:
        if answers.get(name):
            return answers[name]
    return ""


def map_answers(field_data):
    """Name, phone, e-mail and a short note (the other answers) from a lead's field_data."""
    answers, extra = {}, []
    for field in field_data or []:
        if not isinstance(field, dict):
            continue
        key = re.sub(r"[^a-z0-9_]", "", str(field.get("name") or "").lower())[:60]
        values = [str(v) for v in (field.get("values") or []) if isinstance(v, (str, int, float))]
        if not key or not values:
            continue
        answers[key] = " ".join(values)
    name = _first(answers, NAME_FIELDS) or " ".join(answers.get(k, "") for k in FIRST_LAST).strip()
    known = set(NAME_FIELDS + FIRST_LAST + PHONE_FIELDS + EMAIL_FIELDS)
    for key, value in answers.items():
        if key not in known:
            extra.append(f"{key.replace('_', ' ')}: {value}")
    return {"name": name, "phone": _first(answers, PHONE_FIELDS), "email": _first(answers, EMAIL_FIELDS), "note": "; ".join(extra)}


def keep(change, lead, page, now):
    """Keep one Meta lead on its Page's site. Returns an outcome code."""
    item = leads.site_item(page.get("site"))
    if not leads.live(item, now):
        return "site_off"
    marker = f"metalead#{change['leadgen_id']}"
    if leads.store().get(marker):
        return "repeat"
    answers = map_answers(lead.get("field_data"))
    name = leads._clean(answers["name"], leads.FIELD_MAX["name"]) or "Meta lead"
    phone = leads.normalise_phone(answers["phone"]) if answers["phone"] else None
    email = leads._clean(answers["email"], leads.FIELD_MAX["email"]).lower()
    if email and not leads.EMAIL_RE.match(email):
        email = ""
    if not phone and not email:
        return "no_contact"
    note = leads._clean(answers["note"], NOTE_MAX)
    meta = {k: str(lead.get(k) or change.get(k) or "") for k in ("ad_id", "form_id", "campaign_id") if ID_RE.match(str(lead.get(k) or change.get(k) or ""))}
    source = {"page": "", "ref": "facebook.com", "utm": {"utm_source": "meta", "utm_medium": "lead_ad"}, "click": {}, "vid": "", "lang": "", "meta": meta}
    # The person agreed to Meta's lead form, which shows the advertiser's privacy policy; the platform's own notice was not shown.
    consent = {"version": "meta_lead_form", "adult": False, "marketing": False, "at": now, "form_id": meta.get("form_id", "")}
    status, _, outcome = leads.keep_lead(item, name=name, phone=phone, email=email, interest="", note=note, source=source, consent=consent,
                                         channel="meta_ad", now=now)
    if status < 400:  # kept (or merged into the same person's lead): a repeat of this notice is now ignored
        leads.store().put({"pk": marker, "at": now, "ttl": now + leads.RETENTION_DAYS * leads.DAY})
    return outcome


def handle_notice(raw, headers, now, cfg=None):
    """A POST from Meta. Returns (http status, list of (site, outcome)). 200 tells Meta to stop sending this notice."""
    cfg = cfg if cfg is not None else config(now)
    if not signature_ok(raw, headers.get("x-hub-signature-256"), cfg.get("app_secret")):
        return 403, [("", "signature")]
    try:
        payload = json.loads(raw.decode("utf8"))
    except ValueError:
        return 400, [("", "shape")]
    pages = cfg.get("pages") if isinstance(cfg.get("pages"), dict) else {}
    results, retry = [], False
    for change in leadgen_changes(payload):
        page = pages.get(change["page_id"])
        if not isinstance(page, dict):
            results.append(("", "page_unknown"))
            continue
        try:
            lead = fetch_lead(change["leadgen_id"], page.get("token"), cfg.get("graph_version"))
            results.append((page.get("site") or "", keep(change, lead, page, now)))
        except MetaError as error:
            results.append((page.get("site") or "", str(error)))
            retry = True
    return (503 if retry else 200), results
