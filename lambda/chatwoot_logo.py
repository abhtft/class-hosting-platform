"""A business's logo, drawn as SVG by the business's own model (Studio's Logo card; the kit's LOGO.md is the same playbook for student apps).

Studio asks for one idea per call (`POST /admin/brand/logo`, worker kind `brand_logo`), three calls in parallel with variants 1, 2 and 3 so the ideas differ
on purpose: a picture of one object, an abstract mark, a monogram. The owner looks at them at every size in Studio and picks one; a revise call takes that
drawing and a one-line note and draws it again. One model call each, on the business's provider, counted against the business's monthly cap.

The model writes SVG text. The answer is used only when it follows the drawing rules (square viewBox, shapes only, no text, no pictures, no scripts or
handlers, no links outside the file, under MAX_SVG_BYTES); anything else is "bad_answer", never cleaned up and passed on. Nothing here stores the drawing:
Studio saves the one the owner chooses.
"""
import re

MAX_TOKENS = 4000  # an SVG logo is about 1,000 to 2,000 tokens; thinking models need room on top
MAX_SVG_BYTES = 50 * 1024
LIMITS = {"name": 60, "purpose": 300, "symbol": 120, "note": 300, "word": 20}
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
VARIANTS = {
    1: "a simple picture of the ONE object that best stands for this business (for a sweet shop a single laddoo, for a tutor an open book)",
    2: "an abstract geometric mark: two to four bold shapes that suggest what the business does, not a literal picture",
    3: "a monogram: the first letter of the name, drawn as bold geometric <path> shapes (never <text>), with one small hint of what the business does",
}
RULES = """Draw ONE logo as an SVG file and answer with the SVG only: no explanation, no markdown, no code fence.
Rules (an answer that breaks one is thrown away):
- Start with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">. Square, nothing before it.
- Only path, circle, ellipse, rect, polygon, line, g, linearGradient/radialGradient. No <text> (draw letters as paths), no <image>, no <style>, no script, no on* attributes, no links outside the file.
- Two or three flat colours, at most one gradient. One idea, big and simple: it must still read at 16 x 16 pixels as a browser tab icon. No thin lines, no small details.
- Keep everything important inside the middle 70% of the square (77 to 435). Either a full 512 x 512 background square with no rounded corners and the symbol on it, or no background at all.
- Do not copy or resemble any real brand's logo or any character."""
UNSAFE = re.compile(r"<script|<foreignObject|<iframe|<embed|<object|<image[\s>]|<text[\s>]|<style|<!DOCTYPE|<!ENTITY|javascript:|\son[a-z]+\s*=", re.I)
OUTSIDE = re.compile(r"""(?:xlink:)?href\s*=\s*["'](?!#)|url\(\s*["']?(?!#)|@import""", re.I)
SQUARE = re.compile(r"""<svg[^>]*\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']""")


class Invalid(ValueError):
    pass


def _text(value, field, limit, required=False):
    if value is None or value == "":
        if required:
            raise Invalid(f"{field} is required.")
        return ""
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise Invalid(f"{field} must be text of at most {limit} characters.")
    return " ".join(value.split())


def clean_brief(brief):
    """The brief as the model sees it: name (required), purpose, up to 3 mood words, up to 3 #rrggbb colours, a symbol idea. Raises Invalid."""
    if not isinstance(brief, dict):
        raise Invalid("brief must be an object with at least a name.")
    unknown = sorted(set(brief) - {"name", "purpose", "mood", "colors", "symbol"})
    if unknown:
        raise Invalid(f"Unknown field in brief: {unknown[0]}.")
    mood = brief.get("mood") or []
    if not isinstance(mood, list) or len(mood) > 3:
        raise Invalid("mood must be a list of up to 3 words.")
    colours = brief.get("colors") or []
    if not isinstance(colours, list) or len(colours) > 3 or not all(isinstance(c, str) and HEX.match(c) for c in colours):
        raise Invalid("colors must be a list of up to 3 colours written as #rrggbb.")
    return {
        "name": _text(brief.get("name"), "name", LIMITS["name"], required=True),
        "purpose": _text(brief.get("purpose"), "purpose", LIMITS["purpose"]),
        "mood": [_text(w, "a mood word", LIMITS["word"]) for w in mood if w],
        "colors": colours,
        "symbol": _text(brief.get("symbol"), "symbol", LIMITS["symbol"]),
    }


def check_revise(revise):
    """{svg, note} for a revision, or None. The drawing must itself follow the rules. Raises Invalid."""
    if revise is None:
        return None
    if not isinstance(revise, dict) or set(revise) - {"svg", "note"}:
        raise Invalid("revise must be {svg, note}.")
    svg = parse(revise.get("svg") if isinstance(revise.get("svg"), str) else "")
    if not svg:
        raise Invalid("revise.svg must be a logo drawing that follows the rules (one of the ideas Studio showed).")
    return {"svg": svg, "note": _text(revise.get("note"), "note", LIMITS["note"], required=True)}


def messages(brief, variant, revise=None):
    """The model's request: the rules, the brief, and either the direction of this variant or the drawing to improve with the owner's note."""
    lines = [f"Business name: {brief['name']}"]
    if brief.get("purpose"):
        lines.append(f"What it does: {brief['purpose']}")
    if brief.get("mood"):
        lines.append(f"Feeling: {', '.join(brief['mood'])}")
    if brief.get("colors"):
        lines.append(f"Colours to use: {', '.join(brief['colors'])}")
    if brief.get("symbol"):
        lines.append(f"Ideas for what it could show: {brief['symbol']}")
    if revise:
        task = f"Improve this logo. The owner says: \"{revise['note']}\". Keep what already works; change only what the note asks, and keep to the rules.\n\n{revise['svg']}"
    else:
        task = f"Make it {VARIANTS[variant]}."
    return [{"role": "system", "content": RULES}, {"role": "user", "content": "\n".join(lines) + "\n\n" + task}]


def parse(text):
    """The SVG out of the model's answer when it follows the rules, else ''. Code fences and words around it are dropped; nothing inside is changed."""
    text = str(text or "")
    start, end = text.find("<svg"), text.rfind("</svg>")
    if start < 0 or end < start:
        return ""
    svg = re.sub(r"<!--.*?-->", "", text[start:end + len("</svg>")], flags=re.S).strip()
    size = SQUARE.search(svg)
    if not size or abs(float(size.group(1)) - float(size.group(2))) > 0.01 or float(size.group(1)) <= 0:
        return ""
    if len(svg.encode()) > MAX_SVG_BYTES or UNSAFE.search(svg) or OUTSIDE.search(svg):
        return ""
    return svg + "\n"
