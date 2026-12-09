"""Draw the portal logo: a guiding star at the end of a winding road.

Writes two files from one set of numbers, so the SVG and the PNG icons cannot drift:
  web/logo.svg               the source (browser tab icon, and the vector master)
  web/icon-512.png           install icon (Android, desktop)
  web/icon-192.png           install icon (Android, smaller)
  web/apple-touch-icon.png   iPhone home screen icon (180 px, no transparency)

Run from the repo root:  python tools/make_logo.py
Needs Pillow (python -m pip install pillow). Re-run after changing any number below.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

DESIGN = 512          # every coordinate below is in this design space
SUPERSAMPLE = 4       # draw large, then shrink for smooth edges

# Colours
SKY_TOP = (74, 125, 255)
SKY_BOTTOM = (27, 43, 130)
ROAD = (207, 224, 255)
ROAD_MARK = (255, 255, 255)
STAR = (255, 209, 102)
HALO = (255, 236, 170)   # lighter than the star, so the glow reads as light, not mud

# The road: one cubic Bezier from the bottom edge up to the star's base
ROAD_START = (150, 452)
ROAD_C1 = (330, 400)
ROAD_C2 = (110, 300)
ROAD_END = (344, 214)
ROAD_WIDTH = 44
MARK_WIDTH = 9
MARK_DASH = 26        # length of each white dash along the road
MARK_GAP = 22

# The star
STAR_CENTRE = (346, 128)
STAR_OUTER = 58
STAR_INNER = 25
GLOW_RADIUS = 120


def bezier(t: float) -> tuple[float, float]:
    """Point on the road at parameter t (0..1)."""
    u = 1 - t
    x = (u**3) * ROAD_START[0] + 3 * (u**2) * t * ROAD_C1[0] + 3 * u * (t**2) * ROAD_C2[0] + (t**3) * ROAD_END[0]
    y = (u**3) * ROAD_START[1] + 3 * (u**2) * t * ROAD_C1[1] + 3 * u * (t**2) * ROAD_C2[1] + (t**3) * ROAD_END[1]
    return x, y


def road_samples(step: float = 0.5) -> list[tuple[float, float, float]]:
    """Points along the road as (x, y, distance from start), spaced about `step` design units apart."""
    points = []
    last = bezier(0)
    total = 0.0
    points.append((last[0], last[1], 0.0))
    samples = 4000
    for i in range(1, samples + 1):
        point = bezier(i / samples)
        total += math.dist(last, point)
        last = point
        points.append((point[0], point[1], total))
    # resample evenly by distance so the dashes are the same length everywhere
    even = []
    target = 0.0
    index = 0
    while target <= total:
        while index + 1 < len(points) and points[index + 1][2] < target:
            index += 1
        x0, y0, d0 = points[index]
        x1, y1, d1 = points[min(index + 1, len(points) - 1)]
        span = (d1 - d0) or 1.0
        f = (target - d0) / span
        even.append((x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, target))
        target += step
    return even


def star_points() -> list[tuple[float, float]]:
    """Ten vertices of the five-point star, starting at the top point."""
    cx, cy = STAR_CENTRE
    points = []
    for i in range(10):
        radius = STAR_OUTER if i % 2 == 0 else STAR_INNER
        angle = -math.pi / 2 + i * math.pi / 5
        points.append((cx + radius * math.cos(angle), cy + radius * math.sin(angle)))
    return points


def draw_png(size: int) -> Image.Image:
    """Render the logo at `size` pixels square, drawing at SUPERSAMPLE times that size first."""
    big = DESIGN * SUPERSAMPLE

    def scale(value: float) -> float:
        return value * SUPERSAMPLE

    # sky: a vertical gradient from the top colour to the bottom colour
    mask = Image.linear_gradient("L").resize((big, big))
    top = Image.new("RGBA", (big, big), SKY_TOP + (255,))
    bottom = Image.new("RGBA", (big, big), SKY_BOTTOM + (255,))
    canvas = Image.composite(bottom, top, mask)

    # soft halo behind the star
    # the halo is screen-blended: it only adds light, so it stays bright instead of greying the blue
    hx, hy = STAR_CENTRE
    halo_mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(halo_mask).ellipse(
        [scale(hx - GLOW_RADIUS), scale(hy - GLOW_RADIUS), scale(hx + GLOW_RADIUS), scale(hy + GLOW_RADIUS)],
        fill=255,
    )
    halo_mask = halo_mask.filter(ImageFilter.GaussianBlur(scale(44))).point(lambda v: int(v * 0.6))
    halo_light = Image.composite(
        Image.new("RGB", (big, big), HALO), Image.new("RGB", (big, big), (0, 0, 0)), halo_mask
    )
    canvas = ImageChops.screen(canvas.convert("RGB"), halo_light).convert("RGBA")

    # the road: stamp a round dot along the curve, so the ends and bends are round
    road = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    road_draw = ImageDraw.Draw(road)
    radius = scale(ROAD_WIDTH / 2)
    for x, y, _ in road_samples(step=0.6):
        road_draw.ellipse([scale(x) - radius, scale(y) - radius, scale(x) + radius, scale(y) + radius], fill=ROAD + (255,))

    # dashes down the middle of the road
    marks = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    mark_draw = ImageDraw.Draw(marks)
    mark_radius = scale(MARK_WIDTH / 2)
    period = MARK_DASH + MARK_GAP
    for x, y, distance in road_samples(step=0.6):
        if distance % period < MARK_DASH:
            mark_draw.ellipse(
                [scale(x) - mark_radius, scale(y) - mark_radius, scale(x) + mark_radius, scale(y) + mark_radius],
                fill=ROAD_MARK + (255,),
            )

    canvas = Image.alpha_composite(canvas, road)
    canvas = Image.alpha_composite(canvas, marks)

    # the star: a soft glow, then the filled shape
    star_glow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    ImageDraw.Draw(star_glow).polygon([(scale(x), scale(y)) for x, y in star_points()], fill=STAR + (200,))
    star_glow = star_glow.filter(ImageFilter.GaussianBlur(scale(10)))
    canvas = Image.alpha_composite(canvas, star_glow)

    star = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    star_points_scaled = [(scale(x), scale(y)) for x, y in star_points()]
    star_draw = ImageDraw.Draw(star)
    star_draw.polygon(star_points_scaled, fill=STAR + (255,))
    canvas = Image.alpha_composite(canvas, star)

    flat = canvas.convert("RGB").resize((size, size), Image.LANCZOS)
    return flat


def svg_text() -> str:
    """The same drawing as SVG, built from the same numbers."""
    star = " ".join(f"{x:.1f},{y:.1f}" for x, y in star_points())
    d = (
        f"M{ROAD_START[0]} {ROAD_START[1]} "
        f"C{ROAD_C1[0]} {ROAD_C1[1]} {ROAD_C2[0]} {ROAD_C2[1]} {ROAD_END[0]} {ROAD_END[1]}"
    )
    hx, hy = STAR_CENTRE
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {DESIGN} {DESIGN}" width="{DESIGN}" height="{DESIGN}">
  <!-- Margdarshak Deploy logo: a guiding star at the end of a winding road.
       Generated by tools/make_logo.py. Edit the numbers there, not this file. -->
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="{DESIGN}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="rgb{SKY_TOP}"/>
      <stop offset="1" stop-color="rgb{SKY_BOTTOM}"/>
    </linearGradient>
    <filter id="soft" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="44"/>
    </filter>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="10"/>
    </filter>
  </defs>
  <rect width="{DESIGN}" height="{DESIGN}" fill="url(#sky)"/>
  <circle cx="{hx}" cy="{hy}" r="{GLOW_RADIUS}" fill="rgb{HALO}" fill-opacity="0.6" filter="url(#soft)" style="mix-blend-mode:screen"/>
  <path d="{d}" fill="none" stroke="rgb{ROAD}" stroke-width="{ROAD_WIDTH}" stroke-linecap="round"/>
  <path d="{d}" fill="none" stroke="rgb{ROAD_MARK}" stroke-width="{MARK_WIDTH}" stroke-linecap="round" stroke-dasharray="{MARK_DASH} {MARK_GAP}"/>
  <polygon points="{star}" fill="rgb{STAR}" filter="url(#glow)"/>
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
