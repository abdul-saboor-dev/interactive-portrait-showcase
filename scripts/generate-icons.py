#!/usr/bin/env python3
"""
generate-icons.py — favicon system for the Interactive Portrait.

The mark is the project's gaze motif, reduced to what survives at
16 px: a thin ring (the pose grid / the eye) with a centred pupil —
the subject looking straight at you, i.e. the canonical neutral
pose. It sits on a near-black tile (#050505, the experience's own
background) so it reads identically on light and dark browser tabs.

Source of truth is public/favicon.svg (same geometry, hand-written);
this script rasterises the same design for the formats SVG cannot
cover. Run from the repo root:

    python3 scripts/generate-icons.py

Outputs (into public/):
    favicon.ico          (16 / 32 / 48)
    favicon-16x16.png
    favicon-32x32.png
    apple-touch-icon.png (180×180, full-bleed tile — iOS rounds it)
"""
from PIL import Image, ImageDraw
import os

PUBLIC = os.path.join(os.path.dirname(__file__), "..", "public")
SS = 1024  # supersample


def render(size, *, full_bleed=False):
    img = Image.new("RGBA", (SS, SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if full_bleed:
        d.rectangle([0, 0, SS, SS], fill=(5, 5, 5, 255))
    else:
        d.rounded_rectangle([0, 0, SS, SS], radius=int(SS * 0.22), fill=(5, 5, 5, 255))
    c = SS / 2
    r_out = SS * 0.265
    w = max(2, int(SS * 0.032))
    d.ellipse([c - r_out, c - r_out, c + r_out, c + r_out],
              outline=(255, 255, 255, 235), width=w)
    r_in = SS * 0.082
    d.ellipse([c - r_in, c - r_in, c + r_in, c + r_in], fill=(255, 255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(PUBLIC, exist_ok=True)
    render(180, full_bleed=True).save(os.path.join(PUBLIC, "apple-touch-icon.png"))
    render(32).save(os.path.join(PUBLIC, "favicon-32x32.png"))
    render(16).save(os.path.join(PUBLIC, "favicon-16x16.png"))
    base = render(256)
    base.save(os.path.join(PUBLIC, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])
    print("icons written to", os.path.normpath(PUBLIC))


if __name__ == "__main__":
    main()
