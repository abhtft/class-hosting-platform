"""Draw the platform logo: a guiding star over a tech stack.

The badge matches the Studio logo's look (navy disc, dotted cyan ring, one amber accent): the Margdarshak guiding star
sits above three stacked layers, the platform's own tech stack.

Writes four files from one set of numbers, so the SVG and the PNG icons cannot drift:
  web/logo.svg               the source (browser tab icon, the portal's sidebar mark, and the vector master)
  web/icon-512.png           install icon (Android, desktop; also the maskable icon)
  web/icon-192.png           install icon (Android, smaller)
  web/apple-touch-icon.png   iPhone home screen icon (180 px, no transparency)

The PNG icons fill the whole square with the disc's dark edge colour, so phones can cut their own shape
(the manifest uses icon-512.png as the maskable icon) and iOS never shows black corners.

Run from the repo root:  python tools/make_logo.py
Needs Pillow (python -m pip install pillow). Re-run after changing any number below.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw

DESIGN = 512          # every coordinate below is in this design space
SUPERSAMPLE = 4       # draw large, then shrink for smooth edges

# Colours (shared with the Studio logo)
NAVY_INNER = (30, 58, 138)     # #1E3A8A, centre of the disc
NAVY_OUTER = (11, 20, 55)      # #0B1437, edge of the disc and the PNG background
CYAN = (34, 211, 238)          # #22D3EE, the dotted ring and the link to the stack
AMBER = (251, 191, 36)         # #FBBF24, the star
WHITE = (255, 255, 255)
SLATE = (148, 163, 184)        # #94A3B8, the middle layer

# The disc and its radial gradient (centre a little above the middle, like Studio's)
GRADIENT_CENTRE = (256, 230.4)
GRADIENT_RADIUS = 307.2

# The dotted ring: round dots every DOT_GAP + DOT_DASH along the circle
RING_RADIUS = 226
RING_WIDTH = 6
DOT_DASH = 2
DOT_GAP = 14

# The star and its faint halo ring
STAR_CENTRE = (256, 168)
STAR_OUTER = 74
STAR_INNER = 31
HALO_RADIUS = 100
HALO_WIDTH = 4
HALO_OPACITY = 0.35

# The short link from the star down to the stack
LINK_TOP = 236
LINK_BOTTOM = 262
LINK_WIDTH = 10

# The stack: three flat diamonds (layers seen from above), drawn bottom first so the top one sits in front
LAYER_HALF_WIDTH = 104
LAYER_HALF_HEIGHT = 34
LAYERS = ((372, CYAN), (340, SLATE), (308, WHITE))   # (centre y, colour)


def hex_colour(rgb: tuple[int, int, int]) -> str:
    return "#{:02X}{:02X}{:02X}".format(*rgb)


def star_points() -> list[tuple[float, float]]:
    """Ten vertices of the five-point star, starting at the top point."""
    cx, cy = STAR_CENTRE
    points = []
    for i in range(10):
        radius = STAR_OUTER if i % 2 == 0 else STAR_INNER
        angle = -math.pi / 2 + i * math.pi / 5
        points.append((cx + radius * math.cos(angle), cy + radius * math.sin(angle)))
    return points


def layer_points(y: float) -> list[tuple[float, float]]:
    cx = DESIGN / 2
    return [(cx, y - LAYER_HALF_HEIGHT), (cx + LAYER_HALF_WIDTH, y), (cx, y + LAYER_HALF_HEIGHT), (cx - LAYER_HALF_WIDTH, y)]


def draw_png(size: int) -> Image.Image:
    """Render the logo at `size` pixels square, drawing at SUPERSAMPLE times that size first."""
    big = DESIGN * SUPERSAMPLE

    def s(value: float) -> float:
        return value * SUPERSAMPLE

    canvas = Image.new("RGBA", (big, big), NAVY_OUTER + (255,))

    # the disc: a radial gradient from the inner navy to the outer navy, cut to a circle
    span = round(s(GRADIENT_RADIUS) * 2)
    ramp = Image.radial_gradient("L").resize((span, span), Image.BILINEAR)   # 0 at the centre, 255 at the radius
    ramp_full = Image.new("L", (big, big), 255)
    gx, gy = GRADIENT_CENTRE
    ramp_full.paste(ramp, (round(s(gx) - span / 2), round(s(gy) - span / 2)))
    gradient = Image.composite(Image.new("RGBA", (big, big), NAVY_OUTER + (255,)), Image.new("RGBA", (big, big), NAVY_INNER + (255,)), ramp_full)
    disc = Image.new("L", (big, big), 0)
    ImageDraw.Draw(disc).ellipse([0, 0, big - 1, big - 1], fill=255)
    canvas = Image.composite(gradient, canvas, disc)

    layer = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    def dot(x: float, y: float, radius: float, colour: tuple[int, ...]) -> None:
        draw.ellipse([s(x) - s(radius), s(y) - s(radius), s(x) + s(radius), s(y) + s(radius)], fill=colour)

    # the dotted ring: each dash is DOT_DASH long with round caps, so stamp dots along it
    circumference = 2 * math.pi * RING_RADIUS
    period = DOT_DASH + DOT_GAP
    start = 0.0
    while start < circumference:
        for step in (0.0, DOT_DASH / 2, DOT_DASH):
            angle = (start + step) / RING_RADIUS
            dot(256 + RING_RADIUS * math.cos(angle), 256 + RING_RADIUS * math.sin(angle), RING_WIDTH / 2, CYAN + (255,))
        start += period

    # halo ring around the star (drawn on its own layer for its opacity)
    halo = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    hx, hy = STAR_CENTRE
    ImageDraw.Draw(halo).ellipse(
        [s(hx - HALO_RADIUS - HALO_WIDTH / 2), s(hy - HALO_RADIUS - HALO_WIDTH / 2), s(hx + HALO_RADIUS + HALO_WIDTH / 2), s(hy + HALO_RADIUS + HALO_WIDTH / 2)],
        outline=AMBER + (round(255 * HALO_OPACITY),),
        width=round(s(HALO_WIDTH)),
    )

    # the link from the star down to the stack, with round ends
    draw.line([s(256), s(LINK_TOP), s(256), s(LINK_BOTTOM)], fill=CYAN + (255,), width=round(s(LINK_WIDTH)))
    dot(256, LINK_TOP, LINK_WIDTH / 2, CYAN + (255,))
    dot(256, LINK_BOTTOM, LINK_WIDTH / 2, CYAN + (255,))

    for y, colour in LAYERS:
        draw.polygon([(s(x), s(py)) for x, py in layer_points(y)], fill=colour + (255,))
    draw.polygon([(s(x), s(y)) for x, y in star_points()], fill=AMBER + (255,))

    canvas = Image.alpha_composite(canvas, halo)
    canvas = Image.alpha_composite(canvas, layer)
    return canvas.convert("RGB").resize((size, size), Image.LANCZOS)


def svg_text() -> str:
    """The same drawing as SVG, built from the same numbers."""
    star = " ".join(f"{x:.1f},{y:.1f}" for x, y in star_points())
    layers = "\n".join(
        f'  <polygon points="{" ".join(f"{x:g},{y:g}" for x, y in layer_points(cy))}" fill="{hex_colour(colour)}"/>' for cy, colour in LAYERS
    )
    gx, gy = GRADIENT_CENTRE
    hx, hy = STAR_CENTRE
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {DESIGN} {DESIGN}" width="{DESIGN}" height="{DESIGN}">
  <!-- Platform logo: a guiding star over a tech stack, in the Studio logo's style.
       Generated by tools/make_logo.py. Edit the numbers there, not this file. -->
  <defs>
    <radialGradient id="g" cx="{gx / DESIGN:.0%}" cy="{gy / DESIGN:.0%}" r="{GRADIENT_RADIUS / DESIGN:.0%}">
      <stop offset="0%" stop-color="{hex_colour(NAVY_INNER)}"/>
      <stop offset="100%" stop-color="{hex_colour(NAVY_OUTER)}"/>
    </radialGradient>
  </defs>
  <circle cx="256" cy="256" r="256" fill="url(#g)"/>
  <circle cx="256" cy="256" r="{RING_RADIUS}" fill="none" stroke="{hex_colour(CYAN)}" stroke-width="{RING_WIDTH}" stroke-dasharray="{DOT_DASH} {DOT_GAP}" stroke-linecap="round"/>
  <path d="M256 {LINK_TOP} V{LINK_BOTTOM}" stroke="{hex_colour(CYAN)}" stroke-width="{LINK_WIDTH}" stroke-linecap="round"/>
{layers}
  <polygon points="{star}" fill="{hex_colour(AMBER)}"/>
  <circle cx="{hx}" cy="{hy}" r="{HALO_RADIUS}" fill="none" stroke="{hex_colour(AMBER)}" stroke-width="{HALO_WIDTH}" opacity="{HALO_OPACITY}"/>
</svg>
"""


def main() -> None:
    repo = Path(__file__).resolve().parent.parent
    web = repo / "web"
    (web / "logo.svg").write_text(svg_text(), encoding="utf-8")
    draw_png(512).save(web / "icon-512.png", optimize=True)
    draw_png(192).save(web / "icon-192.png", optimize=True)
    draw_png(180).save(web / "apple-touch-icon.png", optimize=True)
    print(f"wrote logo.svg and three PNG icons into {web}")


if __name__ == "__main__":
    main()
