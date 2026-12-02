#!/usr/bin/env python3
"""
generate-og-image.py — social sharing preview (1200×630).

Composed from the REAL canonical neutral portrait (frame index 189,
the verified front-facing photograph — see
src/features/portrait/neutral.js) on the project's near-black
background, with restrained letterspaced typography in the same
register as the site's captions. No synthetic or substitute face.

Run from the repo root:

    python3 scripts/generate-og-image.py

Output: public/og-image.jpg
"""
from PIL import Image, ImageDraw, ImageFont
import os

ROOT = os.path.join(os.path.dirname(__file__), "..")
NEUTRAL_WEBP = os.path.join(
    ROOT, "public", "frames",
    "Abdul-Saboor_189_9_9_yaw-1.1_pitch-1.1_px-0.8_py0.8.webp",
)
OUT = os.path.join(ROOT, "public", "og-image.jpg")
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
W, H = 1200, 630
BG = (5, 5, 5)


def tracked(draw, xy, text, font, fill, tracking):
    """Draw uppercase text with manual letter tracking; returns width."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + tracking
    return x - tracking - xy[0]


def main():
    canvas = Image.new("RGB", (W, H), BG)

    portrait = Image.open(NEUTRAL_WEBP).convert("RGBA")
    # Portrait at full height, right side; its own alpha composites
    # onto the near-black field exactly as on the site.
    portrait = portrait.resize((H, H), Image.LANCZOS)
    canvas.paste(portrait, (W - H, 0), portrait)

    d = ImageDraw.Draw(canvas)
    name_f = ImageFont.truetype(FONT_BOLD, 44)
    sub_f = ImageFont.truetype(FONT, 25)
    small_f = ImageFont.truetype(FONT, 19)
    x = 84
    tracked(d, (x, 218), "ABDUL SABOOR", name_f, (235, 235, 235), 10)
    tracked(d, (x, 292), "INTERACTIVE PORTRAIT", sub_f, (150, 150, 150), 7)
    d.line([x + 2, 356, x + 118, 356], fill=(90, 90, 90), width=2)
    tracked(d, (x, 384), "340 FRAMES · ONE CANVAS", small_f, (110, 110, 110), 5)

    canvas.save(OUT, quality=88)
    print("og image written to", os.path.normpath(OUT))


if __name__ == "__main__":
    main()
