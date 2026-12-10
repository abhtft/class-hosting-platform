"""Publish-time touches for apps built from the kit's app baseline (docs/future/APP_BASELINE_PLAN.md, phase C).

When a site's index.html carries the kit's share tags (`<meta property="og:...">`), the publish step
  - turns the relative share picture (/og-image.png) into an absolute address (WhatsApp and other crawlers need one),
  - adds a canonical address and og:url for the home page,
  - writes robots.txt and sitemap.xml when the site does not ship its own (the sitemap comes from the build's _routes.json).
A site without those tags (a hand-written page, an older app) is published exactly as it was uploaded. Nothing here may fail a publish:
the caller wraps it, and every function returns its input unchanged when it is unsure.
"""
import json
import re
from xml.sax.saxutils import escape as xml_escape

MAX_ROUTES = 500
MAX_ROUTES_BYTES = 64 * 1024
ROUTE_RE = re.compile(r"^/[A-Za-z0-9._~!$&'()+,;=:@%/-]*$")
OG_IMAGE_RE = re.compile(r"""(<meta\s+property=["']og:image["']\s+content=["'])(/(?!/)[^"']*)(["'])""", re.I)


def is_baseline_page(html):
    """True for a page that carries the kit's share tags: the sign that the app asked for the baseline."""
    return bool(re.search(r"""<meta\s+property=["']og:""", html, re.I))


def parse_routes(data):
    """The build's _routes.json ({"routes": ["/", "/help", ...]}) as a clean list; [] when missing or not usable. A path with a star is not a page."""
    if not data or len(data) > MAX_ROUTES_BYTES:
        return []
    try:
        raw = json.loads(data.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return []
    items = raw.get("routes") if isinstance(raw, dict) else None
    if not isinstance(items, list):
        return []
    clean = []
    for item in items:
        if isinstance(item, str) and len(item) <= 200 and ROUTE_RE.match(item) and "*" not in item and item not in clean:
            clean.append(item)
        if len(clean) >= MAX_ROUTES:
            break
    return clean


def patch_index(html_bytes, site_url):
    """index.html with an absolute share picture, a canonical address and og:url (only for a page that has the share tags)."""
    try:
        html = html_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return html_bytes
    if not is_baseline_page(html):
        return html_bytes
    base = site_url.rstrip("/")
    out = OG_IMAGE_RE.sub(lambda m: f"{m.group(1)}{base}{m.group(2)}{m.group(3)}", html)
    additions = []
    if not re.search(r"""<link[^>]+rel=["']canonical["']""", out, re.I):
        additions.append(f'<link rel="canonical" href="{base}/" />')
    if not re.search(r"""<meta\s+property=["']og:url["']""", out, re.I):
        additions.append(f'<meta property="og:url" content="{base}/" />')
    if additions and re.search(r"</head>", out, re.I):
        out = re.sub(r"([ \t]*)</head>", lambda m: "".join(f"{m.group(1)}  {a}\n" for a in additions) + m.group(0), out, count=1, flags=re.I)
    return out.encode("utf-8") if out != html else html_bytes


def robots_txt(site_url, with_sitemap):
    lines = ["User-agent: *", "Allow: /"]
    if with_sitemap:
        lines.append(f"Sitemap: {site_url.rstrip('/')}/sitemap.xml")
    return ("\n".join(lines) + "\n").encode("utf-8")


def sitemap_xml(site_url, routes):
    base = site_url.rstrip("/")
    urls = "".join(f"  <url><loc>{xml_escape(base + (r if r != '/' else '/'))}</loc></url>\n" for r in routes)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "</urlset>\n").encode("utf-8")


def extra_files(site_url, index_html_bytes, routes, existing):
    """{path: bytes} the platform adds: robots.txt and sitemap.xml, unless the site ships its own or did not ask for the baseline."""
    try:
        html = index_html_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return {}
    if not is_baseline_page(html):
        return {}
    out = {}
    if "robots.txt" not in existing:
        out["robots.txt"] = robots_txt(site_url, bool(routes) or "sitemap.xml" in existing)
    if routes and "sitemap.xml" not in existing:
        out["sitemap.xml"] = sitemap_xml(site_url, routes)
    return out
