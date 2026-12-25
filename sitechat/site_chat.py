"""Studio chat on client sites (docs/SITE_CHAT.md), the rules. No AWS here: site_chat_api.py does the reads, the counters and the call to the worker.

A client's site gets a chat bubble (chat_widget.js) when two things are true: the teacher switched Studio chat on for the project in the portal
(the token item's `site_chat.enabled`), and the business chose a bot for that site in Studio ("Show on websites", the Chatwoot table's
`site#<slug>` item). The bubble talks to this folder's own small API, never to the portal or to the Chatwoot webhook.

This folder is packaged on its own (template SiteChatFunction, CodeUri sitechat/) and imports nothing from lambda/: the few portal rules it needs
(which addresses serve a site, when a project is active) are copied here and kept in step by tests/test_site_chat.py.

Nothing a visitor writes is stored or logged here: log lines carry the site and an outcome code. The limits come from the template's environment
(the settings registry, config/settings.json, keys siteChat.*); the numbers below are the registry's defaults, used when a variable is missing.
"""
import hashlib
import os
import re
import time
from urllib.parse import urlsplit

DAY = 86400
HOUR = 3600
DEFAULTS = {"OFFLINE_GRACE_DAYS": 3, "SITE_CHAT_PER_VISITOR_HOUR": 20, "SITE_CHAT_PER_SITE_DAY": 300, "SITE_CHAT_MAX_CHARS": 1000, "SITE_CHAT_HISTORY_TURNS": 6}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
TOKEN_ID_RE = re.compile(r"^[0-9a-f]{64}$")
AGENT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
TENANT_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
URL_MAX = 200
TITLE_MAX = 120
BOT_TURN_MAX = 2000  # one earlier bot answer in the history the browser sends back
MAX_BODY_BYTES = 48 * 1024
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

TITLE = "Chat with us"
GREETING = "Hi! Ask me anything about us."
LINES = {
    "limit": "Thanks for all your questions! We have reached the limit for now. Please leave your details and we will get back to you.",
    "off": "The chat is not available right now.",
    "contact": "Sorry, I cannot answer that here. Please contact us directly and we will be glad to help.",
    "error": "Sorry, something went wrong on our side. Please try again in a moment.",
}


class Bad(ValueError):
    """A request the API refuses; `code` is a short word for the log, the text is safe to show."""

    def __init__(self, code, text, status=400):
        super().__init__(text)
        self.code, self.status = code, status


def limit(name, environ=None):
    """One of the limits: the template's value when it is a whole number (above zero for a limit), else the registry's default."""
    raw = str((environ if environ is not None else os.environ).get(name) or "").strip()
    lowest = 0 if name == "OFFLINE_GRACE_DAYS" else 1  # no grace at all is a valid choice; a limit of zero is not
    return int(raw) if raw.isdigit() and int(raw) >= lowest else DEFAULTS[name]


def limits(environ=None):
    return {"per_visitor_hour": limit("SITE_CHAT_PER_VISITOR_HOUR", environ), "per_site_day": limit("SITE_CHAT_PER_SITE_DAY", environ),
            "max_chars": limit("SITE_CHAT_MAX_CHARS", environ), "history_turns": limit("SITE_CHAT_HISTORY_TURNS", environ)}


# ---------------------------------------------------------------- the request
def _plain(value, cap):
    return _CONTROL.sub("", str(value)).strip()[:cap]


def clean_text(value, max_chars):
    if not isinstance(value, str) or not value.strip():
        raise Bad("empty", "Type a message first.")
    if len(value) > max_chars:
        raise Bad("too_long", f"Please keep a message under {max_chars} characters.", 413)
    return _plain(value, max_chars)


def clean_history(value, turns, max_chars):
    """The earlier turns the browser sends back, [{"c": visitor, "b": bot}], checked: anything odd is dropped, never trusted; the newest `turns` only."""
    out = []
    for turn in value if isinstance(value, list) else []:
        if isinstance(turn, dict) and isinstance(turn.get("c"), str) and isinstance(turn.get("b"), str) and turn["c"].strip():
            out.append({"c": _plain(turn["c"], max_chars), "b": _plain(turn["b"], BOT_TURN_MAX)})
    return out[-turns:] if turns > 0 else []


def clean_page(value):
    """{"url": path only, "title"} of the page the visitor is on, or {}. The path loses its query and fragment (they can carry personal details)."""
    if not isinstance(value, dict):
        return {}
    out = {}
    url = value.get("url")
    if isinstance(url, str) and url.strip():
        path = urlsplit(url.strip()).path if "://" in url else url.strip().split("?", 1)[0].split("#", 1)[0]
        path = _plain(path, URL_MAX)
        if path.startswith("/"):
            out["url"] = path
    title = value.get("title")
    if isinstance(title, str) and title.strip():
        out["title"] = _plain(re.sub(r"\s+", " ", title), TITLE_MAX)
    return out


def clean_request(body, lim):
    """(site, text, history, page) from a POST /v1/chat body, or Bad."""
    if not isinstance(body, dict):
        raise Bad("bad_json", "Send the message as JSON.")
    site = body.get("site")
    if not isinstance(site, str) or not SLUG_RE.match(site):
        raise Bad("bad_site", "Unknown site.", 404)
    text = clean_text(body.get("text"), lim["max_chars"])
    return site, text, clean_history(body.get("history"), lim["history_turns"], lim["max_chars"]), clean_page(body.get("page"))


# ---------------------------------------------------------------- the site (copies of portal.status_of and leads.allowed_origins)
def status_of(item, now, environ=None):
    """portal.status_of: the grace days come from the template's Globals (OFFLINE_GRACE_DAYS, setting tokens.graceDays), as there."""
    if item.get("revoked"):
        return "revoked"
    if item.get("archived"):
        return "offline"
    if now < item["expires_at"]:
        return "active"
    if now < item["expires_at"] + limit("OFFLINE_GRACE_DAYS", environ) * DAY:
        return "expired"
    return "offline"


def allowed_origins(item, environ=None):
    env = environ if environ is not None else os.environ
    root, dist = env.get("ROOT_DOMAIN", ""), env.get("DISTRIBUTION_DOMAIN", "")
    out = set()
    if root:
        out.add(f"https://{item['slug']}.{root}".lower())
        if item.get("alias"):
            out.add(f"https://{item['alias']}.{root}".lower())
    elif dist:
        out.add(f"https://{dist}".lower())
    if item.get("domain"):
        out.add(f"https://{item['domain']}".lower())
    return out


def switched_on(item):
    return isinstance(item, dict) and isinstance(item.get("site_chat"), dict) and item["site_chat"].get("enabled") is True


def clean_link(link):
    """{"tenant_id", "agent_id", "name"} of a `site#<slug>` item, or None when it is missing or malformed."""
    if not isinstance(link, dict) or not TENANT_RE.match(str(link.get("tenant_id") or "")) or not AGENT_RE.match(str(link.get("agent_id") or "")):
        return None
    return {"tenant_id": link["tenant_id"], "agent_id": link["agent_id"], "name": str(link.get("display_name") or link["agent_id"])[:60]}


def refusal(item, link, origin, now, environ=None):
    """None when the bubble may talk for this site, else a code: no_site, origin, off, not_active, no_bot or bot_off (the agent is switched off in Studio). An unknown site and a wrong origin give
    the browser the same answer, so a stranger learns nothing about which sites exist."""
    if not isinstance(item, dict) or "expires_at" not in item:
        return "no_site"
    if str(origin or "").lower() not in allowed_origins(item, environ):
        return "origin"
    if not switched_on(item):
        return "off"
    if status_of(item, now, environ) != "active":
        return "not_active"
    if clean_link(link) is None:
        return "no_bot"
    if link.get("off") is True:
        return "bot_off"
    return None


def lead_form(item, environ=None):
    """The lead analytics address when the project's Lead card is on (the chat then offers the same form), else ""."""
    env = environ if environ is not None else os.environ
    url = str(env.get("LEADS_URL") or "").rstrip("/")
    on = isinstance(item.get("leads"), dict) and item["leads"].get("enabled") is True
    return url if url.startswith("https://") and on else ""


def public_config(item, environ=None):
    return {"enabled": True, "title": TITLE, "greeting": GREETING, "lead_form": lead_form(item, environ), "lines": {"limit": LINES["limit"], "contact": LINES["contact"]}}


# ---------------------------------------------------------------- the limits
def ip_hash(ip, slug):
    """A short hash of the visitor's connection, salted with the site, so a counter key never holds an address."""
    return hashlib.sha256(f"site-chat|{slug}|{ip}".encode()).hexdigest()[:20]


def visitor_key(slug, ip, now):
    return f"chatrate#{slug}#{ip_hash(ip, slug)}#{int(now) // HOUR}"


def day_key(slug, now):
    return f"chatday#{slug}#{time.strftime('%Y%m%d', time.gmtime(now))}"


# ---------------------------------------------------------------- the worker
def worker_event(link, site, text, history, page):
    return {"kind": "site", "agent_id": link["agent_id"], "tenant_id": link["tenant_id"], "site": site, "channel": "web_widget",
            "text": text, "history": history, "page": page}


def answer_of(result):
    """(public answer, outcome code) from what the worker returned. Only the reply text and the route go to the browser: no passages, scores or costs."""
    if not isinstance(result, dict):
        return {"reply": LINES["error"], "route": "error", "lead": True}, "worker_error"
    if "result" in result and isinstance(result["result"], dict):
        r = result["result"]
        reply = r.get("reply") if isinstance(r.get("reply"), str) and r["reply"].strip() else LINES["contact"]
        route = r.get("route") if isinstance(r.get("route"), str) and re.fullmatch(r"[a-z_]{1,30}", r["route"]) else "answer"
        handover = r.get("handover") is True
        out = {"reply": reply, "route": "handover" if handover else route}
        if handover or route == "fallback":
            out["lead"] = True
        return out, ("handover" if handover else route)
    code = result.get("error") if isinstance(result.get("error"), str) and re.fullmatch(r"[a-z_]{1,30}", result["error"]) else "worker_error"
    if code == "not_found":  # the bot is switched off or no longer answers this site: not a fault
        return {"reply": LINES["off"], "route": "off", "lead": True}, code
    if code == "cap_reached":
        return {"reply": LINES["contact"], "route": "limit", "lead": True}, code
    return {"reply": LINES["error"], "route": "error", "lead": True}, code
