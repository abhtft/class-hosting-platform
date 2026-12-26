"""Studio chat on client sites, the portal's side (docs/SITE_CHAT.md). The chat itself lives in sitechat/ (its own function and API); this module is
only what the portal and a publish need: the teacher's switch per project, the one script line in the pages, and the chat's address in the page's
security policy. A site gets the bubble only when the teacher switches it on here AND a business's agent lists the site in Studio (the site# link
in the Chatwoot table, written by chatwoot_admin). Nothing here reads or keeps what visitors write."""
import json
import os
import re

import portal
from portal import PortalError

MARK_START = b"<!-- class-platform-site-chat -->"
MARK_END = b"<!-- /class-platform-site-chat -->"
_BLOCK_RE = re.compile(re.escape(MARK_START) + rb".*?" + re.escape(MARK_END), re.S)
_CSP_META_RE = re.compile(rb"<meta\b[^>]*http-equiv\s*=\s*[\"']?content-security-policy[\"']?[^>]*>", re.I)
_SCRIPT_SRC_RE = re.compile(rb"(script-src)([^;\"]*)")
_OPT_OUT_RE = re.compile(rb"<meta[^>]*name=[\"']studio-chat[\"'][^>]*content=[\"']off[\"']|<meta[^>]*content=[\"']off[\"'][^>]*name=[\"']studio-chat[\"']", re.I)
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
from leads import MAX_HTML_BYTES  # noqa: E402  (the same page size limit as the lead card's line)
MAX_SITE_JSON_BYTES = 64 * 1024
NO_AUDIENCE = "No audience information found for this site, so it is treated as a site for adults."

# app.py and the tests plug these in: the site# link from the Chatwoot table, and the site's live site.json (bytes or None).
read_link = None
read_site_json = None


def available():
    """The chat is installed on this platform (the template gives the portal the chat's address only when Chatwoot is on)."""
    return bool(os.environ.get("SITE_CHAT_URL"))


def settings(item):
    return {"enabled": (item.get("site_chat") or {}).get("enabled") is True}


def link_of(slug):
    """{tenant_id, agent_id, name, off} of the agent that answers this site's bubble, or None. Never raises: a table that cannot be read shows as no bot."""
    if not SLUG_RE.match(slug or ""):
        return None
    try:
        raw = (read_link or _read_link)(slug)
    except Exception as error:
        portal.log("site_chat_link_unreadable", slug=slug, error=type(error).__name__)
        return None
    if not isinstance(raw, dict) or not isinstance(raw.get("tenant_id"), str) or not isinstance(raw.get("agent_id"), str):
        return None
    return {"tenant_id": raw["tenant_id"], "agent_id": raw["agent_id"], "name": str(raw.get("display_name") or raw["agent_id"])[:60], "off": raw.get("off") is True}


def _read_link(slug):
    table = os.environ.get("CHATWOOT_TABLE")
    if not table:
        return None
    import boto3
    return boto3.resource("dynamodb").Table(table).get_item(Key={"pk": f"site#{slug}"}).get("Item")


def audience(slug):
    """(under18: True, False or None when unknown, note for the teacher). From the live site's site.json when the site publishes one."""
    try:
        raw = (read_site_json or _read_site_json)(slug)
        data = json.loads(raw) if raw and len(raw) <= MAX_SITE_JSON_BYTES else None
    except Exception:
        data = None
    flag = ((data or {}).get("audience") or {}).get("under18") if isinstance(data, dict) and isinstance(data.get("audience"), dict) else None
    if flag is True:
        return True, "This site says people under 18 may use it."
    if flag is False:
        return False, "This site says it is for adults."
    return None, NO_AUDIENCE


def _read_site_json(slug):
    import boto3
    from botocore.exceptions import ClientError
    try:
        return boto3.client("s3").get_object(Bucket=os.environ["BUCKET"], Key=f"sites/{slug}/site.json", Range=f"bytes=0-{MAX_SITE_JSON_BYTES}")["Body"].read()
    except ClientError:
        return None


def view(item):
    """What the token view carries (no reads: the drawer asks for status when it opens)."""
    return {"available": available(), **settings(item)}


def status(item):
    """The drawer's card: the switch, the linked bot (read only) and what the site says about its audience."""
    under18, note = audience(item["slug"])
    link = link_of(item["slug"])
    return {"available": available(), **settings(item), "bot": {"name": link["name"], "business": link["tenant_id"], **({"off": True} if link["off"] else {})} if link else None,
            "under18": under18, "audience_note": note}


def set_switch(item, body, now, apply_site=None):
    """Switch the bubble on or off for a project. On needs: the chat installed, an agent linked to the site in Studio, and a site that does not say it is for
    people under 18. The published pages get or lose the script line at once (apply_site, app.py). Returns (item, pages changed)."""
    if not available():
        raise PortalError(409, "Studio chat is not installed on this platform. It comes with the Chatwoot part: update with  plan --enable chatwoot  and  apply <id>.")
    if not isinstance(body, dict) or not isinstance(body.get("enabled"), bool):
        raise PortalError(400, "Send {\"enabled\": true} or {\"enabled\": false}.")
    on, before = body["enabled"], settings(item)["enabled"]
    if on:
        under18, _ = audience(item["slug"])
        if under18 is True:
            raise PortalError(409, "This site says people under 18 may use it, so Studio chat cannot be switched on for it.")
        if link_of(item["slug"]) is None:
            raise PortalError(409, "No bot answers this site yet. In Studio, open the business's agent and add this site under Show on websites, then switch it on here.")
    item = portal.db().update(item["pk"], {"site_chat": {"enabled": on, "updated_at": now}})
    changed = apply_site(item["slug"], item.get("tenant_id"), on) if apply_site and on != before else 0
    portal.log("site_chat_switch", slug=item["slug"], enabled=on, pages=changed, at=now)
    return item, changed


# ---------------------------------------------------------------- publishing: the one script line
def script_tag(slug):
    url = os.environ.get("SITE_CHAT_URL", "").rstrip("/")
    if not url or not SLUG_RE.match(slug or "") or not re.match(r"^https://[^/?#\s\"'<>;]+$", url):
        return b""
    return f'<script src="{url}/v1/chat.js" data-site="{slug}" defer></script>'.encode()


def _origin():
    m = re.match(r"^(https://[^/?#\s\"';]+)", os.environ.get("SITE_CHAT_URL", ""))
    return m.group(1).encode() if m else b""


def _allow_in_policy(data, on):
    """Add the chat's address to script-src of the page's security policy (on), or take it out (off). No policy: unchanged. Other sources are kept as they are."""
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
    """Remove the chat's block from an HTML page and, with a tag, add it again before </body>. A page with <meta name="studio-chat" content="off">
    is left without it. The chat's address is in script-src only while the block is there. Pure bytes in, bytes out."""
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
    """The tag a publish adds for this project, or None when the chat is off for it (or not installed)."""
    return script_tag(item["slug"]) or None if available() and settings(item)["enabled"] else None
