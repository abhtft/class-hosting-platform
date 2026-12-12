"""Teacher exports: spreadsheet files of the portal's essential data (plan: docs/future/EXPORTS_PLAN.md; guide: docs/EXPORTS.md).

  GET /api/admin/exports                                        the list of exports (name, what is in it, columns, personal data, last exported)
  GET /api/admin/exports/sites-status[?offset&limit&live=0|1]   one page of the sites status file: every project, is it deployed and working, and why not
  GET /api/admin/exports/leads-short[?slug&status&q&offset]     one page of the short leads file (9 columns, for calling people back)
  GET /api/admin/exports/leads-sites[?offset]                   one page of the leads-per-site summary (counts only, no contact details)

Every answer is `{name, csv, rows, total, next}`: `csv` is one page as CSV text (the header only on the first page), `next` is the offset of the next page or null.
The browser joins the pages, adds a byte-order mark so Excel reads UTF-8, and saves the file; nothing is kept in S3. Teacher session only.

Safety: no file holds a token, a token hint, a master-token field, a signing nonce, an environment value or an AI key (the columns are fixed lists below).
Every cell is guarded so a spreadsheet never runs it. A page is checked, counted and logged; the last page also writes a history item (`exp#...`, newest 100) and the
rate limit is `exports.perHour` exports an hour. The live "is it working" check only requests the address the platform made for the project (or its custom domain
when that is live), never an address a student typed into a lead or a request.
"""
import concurrent.futures
import csv
import datetime
import io
import json
import os
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

import platform_settings
import portal
from portal import PortalError

PAGE_ROWS = platform_settings.value("exports.pageRows")
MAX_ROWS = platform_settings.value("exports.maxRows")
CHECK_BATCH = platform_settings.value("exports.checkBatch")
PER_HOUR = platform_settings.value("exports.perHour")
CHECK_TIMEOUT = 5
SLOW_MS = 3000
HISTORY_KEEP = 100
DAY = 86400
HOST_RE = re.compile(r"^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$")

SITES_COLUMNS = ("project", "student_name", "kind", "site_url", "custom_domain", "domain_state", "token_status", "created", "expires", "days_left", "last_deploy",
                 "published", "status", "reason", "http_code", "response_ms", "checked_at", "backend", "backend_deployed", "features_on", "renewal_request", "team_size")
LEADS_SHORT_COLUMNS = ("date", "site", "name", "phone", "email", "interest", "status", "marketing_ok", "source")
LEADS_SITES_COLUMNS = ("site", "student_name", "lead_card_on", "total", "last_7_days", "last_30_days", "new", "contacted", "qualified", "won", "lost", "spam",
                       "marketing_ok_share", "top_source", "last_lead")

CATALOGUE = [
    {"name": "sites-status", "title": "Sites status", "personal": False, "columns": SITES_COLUMNS,
     "about": "Every project: deployed or not, working or not, and why not. Checks each site's page live (up to 5 seconds each), so it takes a moment."},
    {"name": "leads-short", "title": "Leads, short", "personal": True, "columns": LEADS_SHORT_COLUMNS,
     "about": "Nine columns for calling people back: date, site, name, phone, e-mail, interest, status, marketing OK, source. The file holds names and phone numbers."},
    {"name": "leads-sites", "title": "Leads per site", "personal": False, "columns": LEADS_SITES_COLUMNS,
     "about": "One row per site: how many leads, this week and month, by status, best source. Counts only, no contact details."},
]
NAMES = {e["name"] for e in CATALOGUE}


# ---------- csv ----------
def cell(value):
    """A spreadsheet must not run a cell: a text that starts with = + - or @ gets a leading quote (a plain +91 phone number is left alone)."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@") and not re.fullmatch(r"\+\d+", text) else text


def to_csv(columns, rows, header):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    if header:
        writer.writerow(columns)
    for row in rows:
        writer.writerow([cell(v) for v in row])
    return out.getvalue()


def _day(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%d") if ts else ""


def _stamp(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC") if ts else ""


# ---------- the live check ----------
def _s3():
    import backends
    return backends.client("s3")


class _SameHost(urllib.request.HTTPRedirectHandler):
    """Follows a redirect only inside the same host (https://site/ to https://site/index.html): the check never wanders to another address."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).hostname != urllib.parse.urlsplit(req.full_url).hostname:
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _fetch(url):
    """(http code, content type, milliseconds); reads at most 64 KB. Raises on a network failure."""
    opener = urllib.request.build_opener(_SameHost)
    request = urllib.request.Request(url, headers={"user-agent": "class-platform-site-check"})
    start = time.monotonic()
    try:
        with opener.open(request, timeout=CHECK_TIMEOUT) as response:  # noqa: S310 (https addresses the platform made, checked in _targets)
            response.read(65536)
            return response.status, response.headers.get("content-type", ""), int((time.monotonic() - start) * 1000)
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("content-type", "") if e.headers else "", int((time.monotonic() - start) * 1000)


fetch = _fetch  # tests put a fake here


def _probe(url):
    """One address: {ok, code, ms, reason}. An answer of 200 with HTML is working; anything else says why not."""
    try:
        code, ctype, ms = fetch(url)
    except (TimeoutError, urllib.error.URLError, OSError) as e:
        reason = getattr(e, "reason", e)
        return {"ok": False, "code": "", "ms": "", "reason": "Timed out (over 5 seconds)" if "timed out" in str(reason).lower() else f"Cannot connect ({type(reason).__name__})"}
    if code != 200:
        return {"ok": False, "code": code, "ms": ms, "reason": f"Site returns {code}"}
    if "html" not in (ctype or "").lower():
        return {"ok": False, "code": code, "ms": ms, "reason": f"Answers with {ctype.split(';')[0] or 'no type'}, not a web page"}
    return {"ok": True, "code": code, "ms": ms, "reason": ""}


def _index_stored(slug):
    """Is sites/<slug>/index.html in the bucket? True, False, or None when the bucket cannot be asked."""
    try:
        _s3().head_object(Bucket=os.environ.get("BUCKET", ""), Key=f"sites/{slug}/index.html")
        return True
    except Exception as e:  # noqa: BLE001 (botocore's ClientError, or a missing bucket in a test)
        code = str(getattr(e, "response", {}).get("Error", {}).get("Code", ""))
        return False if code in ("404", "NoSuchKey", "NotFound") else None


def _custom_host(item):
    domain = str(item.get("domain") or "").lower()
    state = "removing" if item.get("domain_removing") else item.get("domain_state") or "waiting_dns"
    return domain, state


def check_site(item, site_url):
    """The live checks for a published project, cheapest first. Returns the facts the classification needs."""
    facts = {"index": _index_stored(item["slug"])}
    if facts["index"] is False:
        return {**facts, "live": None, "domain": None}
    facts["live"] = _probe(site_url(item["slug"]))
    domain, state = _custom_host(item)
    facts["domain"] = _probe(f"https://{domain}/") if domain and state == "live" and HOST_RE.match(domain) else None
    return facts


# ---------- the status of one project ----------
def classify(item, now, facts, view):
    """(status, reason). `facts` is what check_site returned, or None when the project is not checked (offline, not published)."""
    token = portal.status_of(item, now)
    if token == "revoked":
        return "Offline (expected)", "Token revoked"
    if token == "offline":
        when = item.get("archived_at") or (item["expires_at"] + portal.GRACE_DAYS * DAY)
        return "Offline (expected)", f"Taken offline on {_day(when)}" if item.get("archived") else f"Expired and offline since {_day(when)}"
    if not item.get("last_deploy_at"):
        return "Not published", "No deploy yet"
    if facts is None:
        return "Working, attention", "Not checked"
    if facts["index"] is False:
        return "Not working", "No index.html in storage"
    live = facts["live"]
    if not live["ok"]:
        return "Not working", live["reason"]
    notes = []
    if token == "expired":
        notes.append(f"Token expired, site goes offline on {_day(item['expires_at'] + portal.GRACE_DAYS * DAY)}")
    elif item["expires_at"] - now <= 7 * DAY:
        notes.append(f"Expires in {max(0, int((item['expires_at'] - now) // DAY))} days")
    if live["ms"] and live["ms"] > SLOW_MS:
        notes.append(f"Slow ({live['ms']} ms)")
    if facts["domain"] is not None and not facts["domain"]["ok"]:
        notes.append(f"Custom domain: {facts['domain']['reason']}")
    domain, state = _custom_host(item)
    if domain and state != "live":
        notes.append(f"Custom domain not live ({state})")
    backend = view.get("backend") or {}
    if backend.get("enabled") and backend.get("state") == "error":
        notes.append(f"Backend error: {backend.get('error') or 'see the project'}"[:120])
    return ("Working, attention", "; ".join(notes)) if notes else ("Working", "")


def _features(view):
    on = [name for name, key in (("ai", "ai"), ("storage", "storage"), ("knowledge", "knowledge"), ("leads", "leads"), ("playground", "playground"), ("backend", "backend"))
          if (view.get(key) or {}).get("enabled")]
    return " ".join(on)


def site_row(item, now, site_url, facts, checked_at):
    view = portal.view(item, now, site_url)
    token = view["status"]
    pending = (item.get("regen") or {}).get("state") == "pending"
    status, reason = classify(item, now, facts, view)
    live = (facts or {}).get("live") or {}
    domain, state = _custom_host(item)
    people = len(set(item.get("members") or {}) | ({item["owner_sub"]} if item.get("owner_sub") else set()))
    backend = view.get("backend") or {}
    return [item["slug"], item.get("student_name", ""), item.get("kind", "universal"), site_url(item["slug"]), domain, state if domain else "", token, _day(item["created_at"]),
            _day(item["expires_at"]), int((item["expires_at"] - now) // DAY), _stamp(item.get("last_deploy_at")), "yes" if item.get("last_deploy_at") else "no", status, reason,
            live.get("code", ""), live.get("ms", ""), _stamp(checked_at) if facts is not None else "",
            ("ready" if backend.get("state") == "ready" else backend.get("state") or "off") if backend.get("enabled") else "off",
            _stamp(backend.get("deployed_at")), _features(view), "pending" if pending else "none", people]


def sites_status(query, now, site_url):
    offset, limit = _page(query, CHECK_BATCH)
    live = query.get("live", "1") != "0"
    items = sorted(portal.db().list_prefix("tok#"), key=lambda i: i["slug"])
    total = len(items)
    chunk = items[offset:offset + limit]
    todo = [i for i in chunk if live and portal.status_of(i, now) in ("active", "expired") and i.get("last_deploy_at")]
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        checks = dict(zip((i["slug"] for i in todo), pool.map(lambda i: check_site(i, site_url), todo)))
    rows = [site_row(i, now, site_url, checks.get(i["slug"]), now) for i in chunk]
    return rows, total, offset + len(chunk)


# ---------- leads ----------
def _leads():
    import leads
    if not leads.available():
        raise PortalError(409, "Lead analytics is not set up on this server. Install it with  plan --enable leads  and then  apply <id>.")
    return leads


def _source(lead):
    utm = lead.get("utm") or {}
    click = lead.get("click") or {}
    ref = urllib.parse.urlsplit(lead.get("ref") or "").hostname or (lead.get("ref") or "")
    return utm.get("utm_source") or ("meta" if click.get("fbclid") else "google" if click.get("gclid") else ref or "direct")


def leads_short(query, now):
    leads = _leads()
    slug = query.get("slug") or None
    if slug and not portal.SLUG_RE.match(slug):
        raise PortalError(400, "That site name is not valid.")
    status = query.get("status") or None
    if status and status not in leads.STATUSES:
        raise PortalError(400, f"status is one of {', '.join(leads.STATUSES)}.")
    q = leads._clean(query.get("q"), leads.FIELD_MAX["name"])
    found = [x for x in leads._all(slug) if leads._matches(x, status, q)]
    found.sort(key=lambda x: -x.get("created_at", 0))
    offset, limit = _page(query, PAGE_ROWS)
    found = found[:MAX_ROWS]
    rows = []
    for item in found[offset:offset + limit]:
        lead = leads._lead_view(item)
        rows.append([_stamp(lead["created_at"]), lead["slug"], lead["name"], lead["phone"], lead["email"], lead["interest"], lead["status"],
                     "yes" if lead["marketing"] else "no", _source(lead)])
    return rows, len(found), offset + len(rows)


def leads_sites(query, now):
    leads = _leads()
    names = {i["slug"]: i for i in portal.db().list_prefix("tok#")}
    sites = {}
    for lead in leads._all():
        s = sites.setdefault(lead["slug"], {"total": 0, "w": 0, "m": 0, "by": {}, "mk": 0, "src": {}, "last": 0})
        at = lead.get("created_at", 0)
        s["total"] += 1
        s["w"] += at >= now - 7 * DAY
        s["m"] += at >= now - 30 * DAY
        s["by"][lead.get("status")] = s["by"].get(lead.get("status"), 0) + 1
        s["mk"] += bool((lead.get("consent") or {}).get("marketing"))
        source = _source(lead)
        s["src"][source] = s["src"].get(source, 0) + 1
        s["last"] = max(s["last"], at)
    for slug, item in names.items():
        if leads.settings(item)["enabled"]:
            sites.setdefault(slug, {"total": 0, "w": 0, "m": 0, "by": {}, "mk": 0, "src": {}, "last": 0})
    rows = []
    for slug in sorted(sites, key=lambda s: (-sites[s]["total"], s)):
        s = sites[slug]
        item = names.get(slug) or {}
        rows.append([slug, item.get("student_name", ""), "yes" if item and leads.settings(item)["enabled"] else "no", s["total"], s["w"], s["m"],
                     *(s["by"].get(st, 0) for st in ("new", "contacted", "qualified", "won", "lost", "spam")),
                     f"{round(100 * s['mk'] / s['total'])}%" if s["total"] else "", max(s["src"], key=lambda k: (s["src"][k], k)) if s["src"] else "", _day(s["last"])])
    offset, limit = _page(query, PAGE_ROWS)
    return rows[offset:offset + limit], len(rows), offset + len(rows[offset:offset + limit])


# ---------- the route ----------
def _page(query, default_limit):
    def number(key, fallback):
        raw = str(query.get(key) or "")
        return int(raw) if raw.isdigit() else fallback
    return number("offset", 0), max(1, min(number("limit", default_limit), default_limit))


def _history(now):
    return sorted(portal.db().list_prefix("exp#"), key=lambda i: -i["at"])


def export_list(now):
    last = {}
    for entry in _history(now):
        last.setdefault(entry["name"], {"at": entry["at"], "rows": entry["rows"]})
    return {"exports": [{**e, "columns": list(e["columns"]), "last": last.get(e["name"])} for e in CATALOGUE],
            "limits": {"max_rows": MAX_ROWS, "per_hour": PER_HOUR}}


def export_page(name, query, now, site_url):
    if name not in NAMES:
        raise PortalError(404, "Unknown export.")
    first = not query.get("offset") or query.get("offset") == "0"
    if first and portal.db().counter_add(f"exprate#{int(now // 3600)}", 1, limit=PER_HOUR, ttl=int(now + 3600), now=now) is None:
        raise PortalError(429, f"At most {PER_HOUR} exports an hour. Try again later.")
    if name == "sites-status":
        rows, total, nxt = sites_status(query, now, site_url)
        columns = SITES_COLUMNS
    elif name == "leads-short":
        rows, total, nxt = leads_short(query, now)
        columns = LEADS_SHORT_COLUMNS
    else:
        rows, total, nxt = leads_sites(query, now)
        columns = LEADS_SITES_COLUMNS
    done = nxt >= total
    filters = {k: query[k] for k in ("slug", "status") if query.get(k)}
    portal.log("export", name=name, rows=len(rows), total=total, offset=int(query.get("offset") or 0), done=done, filters=filters)
    if done:  # the last page: one history line (no personal data) so the Exports tab can say when it was last downloaded
        portal.db().put({"pk": f"exp#{int(now)}#{secrets.token_hex(3)}", "at": int(now), "name": name, "rows": total, "filters": filters, "ttl": int(now + 365 * DAY)})
        for old in _history(now)[HISTORY_KEEP:]:
            portal.db().delete(old["pk"])
    return {"name": name, "csv": to_csv(columns, rows, first), "rows": len(rows), "total": total, "next": None if done else nxt}


def admin_route(method, path, query, now, site_url):
    """Returns (status, data) or None."""
    if method != "GET":
        return None
    if path == "/api/admin/exports":
        return 200, export_list(now)
    one = re.fullmatch(r"/api/admin/exports/([a-z-]{1,30})", path)
    if one:
        return 200, export_page(one.group(1), query, now, site_url)
    return None
