"""The preview side of a student project (docs/PREVIEW.md).

Off for the whole platform until the teacher sets the stack parameter PreviewEnabled (which also needs a RootDomain and a certificate that covers
*.preview.<RootDomain>). When it is on, a project has a second, private address next to its live one:

  live     https://<slug>.<RootDomain>/            files in sites/<slug>/       (unchanged)
  preview  https://<slug>.preview.<RootDomain>/    files in previews/<slug>/    (this module)

A preview publish takes the student's zip from uploads/preview/<slug>.zip and writes previews/<slug>/. It never touches sites/<slug>/, never
adds the lead card or the Studio chat bubble, never copies to a public name (alias) and never makes share tags, a robots.txt or a sitemap. Every
page gets a "noindex" line and a small Preview label instead; the CloudFront router answers /robots.txt on a preview host itself with
"Disallow: /". Custom domains never serve previews: only the main distribution may read previews/.

When a site goes offline its preview moves to archive/_previews/<slug>/ and comes back with it (a slug never starts with "_", so that folder
can't meet a project's own archive). Making a preview live is a later step and lives elsewhere.
"""
import os
import re

UPLOAD_PREFIX = "uploads/preview/"
PREFIX = "previews/"
ARCHIVE_PREFIX = "archive/_previews/"

MARK_START = b"<!-- class-platform-preview -->"
MARK_END = b"<!-- /class-platform-preview -->"
_BLOCK_RE = re.compile(re.escape(MARK_START) + rb".*?" + re.escape(MARK_END), re.S)
_HEAD_RE = re.compile(rb"<head(\s[^>]*)?>", re.I)

NOINDEX = b'<meta name="robots" content="noindex, nofollow">'
# A label in the corner, never in the way: it takes no clicks (pointer-events: none) and sits under the app's own dialogs.
RIBBON = (b'<div role="note" aria-label="Preview, not the live site" style="position:fixed;left:8px;bottom:8px;z-index:2147483000;'
          b'pointer-events:none;padding:3px 8px;border-radius:6px;background:rgba(17,17,17,.78);color:#fff;'
          b'font:600 12px/1.4 system-ui,sans-serif;letter-spacing:.02em">Preview</div>')


def enabled():
    """The platform switch: the stack parameter PreviewEnabled, which only takes effect with a RootDomain."""
    return os.environ.get("PREVIEW_ENABLED") == "true" and bool(os.environ.get("ROOT_DOMAIN"))


def site_url(slug):
    return f"https://{slug}.preview.{os.environ.get('ROOT_DOMAIN', '')}/"


def upload_key(slug):
    return f"{UPLOAD_PREFIX}{slug}.zip"


def folder(slug):
    return f"{PREFIX}{slug}/"


def archive_folder(slug):
    return f"{ARCHIVE_PREFIX}{slug}/"


def cdn_paths(slug):
    """The cache keys a preview publish clears (the router rewrites a preview host to /previews/<slug>/...)."""
    return [f"/{PREFIX}{slug}/*"]


def mark(data):
    """Give one HTML page the noindex line (in <head>) and the Preview label (before </body>). Repeating it gives the same bytes."""
    data = _BLOCK_RE.sub(b"", data)
    head = _HEAD_RE.search(data)
    meta = MARK_START + NOINDEX + MARK_END
    data = data[:head.end()] + meta + data[head.end():] if head else meta + data
    label = MARK_START + RIBBON + MARK_END
    at = data.lower().rfind(b"</body>")
    return data[:at] + label + data[at:] if at >= 0 else data + label
