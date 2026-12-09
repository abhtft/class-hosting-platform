"""Logo ideas from a vector image model: an optional fourth idea for the kit's logo step (LOGO.md step 3, `npm run icons -- --idea "..."`).

Off for every student until the teacher switches it on (item["ai"]["logo_ideas"], in the Class AI card). It runs only for a student whose
class AI is on and uses OpenRouter, because the call is made with the STUDENT'S OWN capped key: every idea is paid from, and stopped by, the
student's AI cap, exactly like their app's own AI calls. A daily count on top (PER_DAY) keeps one student from spending the whole cap on logos.

  POST /api/student/logo-ideas   {prompt, colors?: ["#rrggbb", ...]}   ->  {svg, model, ideas_left_today}

The model is a vector model that answers with real SVG (default recraft/recraft-v4-vector; AI_LOGO_MODEL overrides it). The answer is
checked like any drawing on a student site before it is returned: an SVG with a script, an event handler, javascript:, <foreignObject>, an
outside link or a DOCTYPE is refused, never cleaned up and passed on. The prompt and the drawing are not stored or logged.
"""
import base64
import json
import os
import re
import urllib.error
import urllib.request

import ai
import backends
from portal import PortalError, db

PER_DAY = 10
MAX_PROMPT = 600
MAX_SVG_BYTES = 400_000
TIMEOUT_SECONDS = 25  # the portal's own request limit is about 29 s
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
UNSAFE = re.compile(r"<script|<foreignObject|<iframe|<embed|<object|<!DOCTYPE|<!ENTITY|javascript:|\son[a-z]+\s*=", re.I)
OUTSIDE = re.compile(r"""(?:xlink:)?href\s*=\s*["'](?!#)|url\(\s*["']?(?!#)|@import""", re.I)

transport = None  # tests: fake(url, key, body) -> (status, json)

GUIDE = ("A flat vector logo mark for a small web app. {idea}. One simple, bold symbol made of a few geometric shapes, centred in a square, "
         "two or three flat colours{colours}, no gradients or only one, no text, no letters, no words, no photo, no fine detail: it must still read "
         "as a 16 pixel browser icon. Plain background.")


def model():
    return os.environ.get("AI_LOGO_MODEL", "").strip() or "recraft/recraft-v4-vector"


def offered(item):
    """Can this student ask for logo ideas right now? (the teacher's switch, class AI on, and OpenRouter: the call needs the student's own key)"""
    s = ai.settings(item)
    return bool(ai.available() and s.get("logo_ideas") and ai.is_on(item) and ai.provider(item) == "openrouter")


def refusal(item):
    s = ai.settings(item)
    if not ai.available() or not ai.is_on(item):
        return "Logo ideas use your class AI, which is switched off for you. Ask your teacher, or draw the ideas without it (LOGO.md)."
    if ai.provider(item) != "openrouter":
        return "Logo ideas need the class AI on OpenRouter; yours uses another provider. Draw the ideas without it (LOGO.md), or ask your teacher."
    if not s.get("logo_ideas"):
        return "Logo ideas are switched off for you. Your teacher can switch them on in the Class AI card. Draw the ideas without them (LOGO.md)."
    return ""


def _parse(body):
    prompt = body.get("prompt")
    if not isinstance(prompt, str) or not 3 <= len(prompt.strip()) <= MAX_PROMPT:
        raise PortalError(400, f"prompt must be text of 3 to {MAX_PROMPT} characters: what the logo should show, for example 'a leaf on an open notebook'.")
    colours = body.get("colors", [])
    if not isinstance(colours, list) or len(colours) > 3 or not all(isinstance(c, str) and HEX.match(c) for c in colours):
        raise PortalError(400, "colors must be a list of up to 3 colours written as #rrggbb.")
    return prompt.strip(), colours


def _post(key, body):
    url = ai.base_url().rstrip("/") + "/images"
    if transport is not None:
        return transport(url, key, body)
    request = urllib.request.Request(url, method="POST", data=json.dumps(body).encode(),
                                     headers={"Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "student-deploy/1"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return response.status, json.loads(response.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except ValueError:
            return e.code, {}
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise PortalError(502, f"The image model did not answer in time ({type(e).__name__}). Try again in a minute.")


def check_svg(svg):
    """The drawing, if it is a safe SVG; otherwise a PortalError. Nothing is cleaned up: an unsafe answer is refused whole."""
    # The rules read the drawing as written (comments are not removed first), so nothing hidden around a comment can slip past them.
    text = re.sub(r"^\s*<\?xml[^>]*\?>", "", svg).strip()
    at = 0
    while text.startswith("<!--", at):  # comments before <svg>, skipped with a plain loop (a regex can backtrack for a very long time)
        end = text.find("-->", at + 4)
        if end < 0:
            break
        at = end + 3
        while at < len(text) and text[at].isspace():
            at += 1
    if not text.startswith("<svg", at) or "</svg>" not in text:
        raise PortalError(502, "The image model did not answer with a drawing. Try again with a simpler idea.")
    if len(text.encode()) > MAX_SVG_BYTES:
        raise PortalError(502, "The drawing is too detailed to be a logo. Try again with a simpler idea.")
    if UNSAFE.search(text) or OUTSIDE.search(text):
        raise PortalError(502, "The drawing contained something that is not allowed in a logo (a script or an outside link), so it was not used. Try again.")
    return text[text.index("<svg"):] + "\n"  # a part of what was checked: the comments before <svg> are left out


def generate(item, body, now):
    why = refusal(item)
    if why:
        raise PortalError(403, why)
    prompt, colours = _parse(body)
    period_id, resets_at = backends.period_info("day", now)
    pk = f"logo#{item['slug']}#{period_id}"
    count = db().counter_add(pk, 1, limit=PER_DAY, ttl=(resets_at + 86400) if resets_at else None, now=now)
    if count is None:
        raise PortalError(429, f"You have used today's {PER_DAY} logo ideas. Draw the ideas yourself (LOGO.md), or try again tomorrow.")
    request = {
        "model": model(), "n": 1, "aspect_ratio": "1:1",
        "prompt": GUIDE.format(idea=prompt.rstrip("."), colours=f" (use {', '.join(colours)})" if colours else ""),
    }
    status, data = _post(ai.settings(item)["key"], request)
    if status in (402, 403):
        raise PortalError(402, "Your AI allowance is used up for now, so no logo idea was made. It resets by itself, or ask your teacher.")
    if status == 429:
        raise PortalError(429, "The image model is busy. Try again in a minute.")
    if status >= 400:
        message = ((data or {}).get("error") or {}).get("message") if isinstance(data, dict) else None
        raise PortalError(502, f"The image model refused the request: {message or f'HTTP {status}'}.")
    picture = ((data or {}).get("data") or [{}])[0] if isinstance(data, dict) else {}
    if picture.get("media_type") not in (None, "image/svg+xml") or not picture.get("b64_json"):
        raise PortalError(502, f"The model {model()} did not answer with an SVG drawing. Ask your teacher to check the logo model.")
    try:
        svg = base64.b64decode(picture["b64_json"]).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        raise PortalError(502, "The image model's answer could not be read. Try again.")
    return {"svg": check_svg(svg), "model": model(), "ideas_left_today": max(PER_DAY - count, 0)}
