"""Bake the menu fonts and the splat into assets/font.png, src/font.blood and src/assets.blood.

Each texel holds the distance to the nearest edge, so the shader can draw sharp shapes and outlines at any size.
Needs numpy, scipy, Pillow and fontTools. Run it again after changing a font or assets/splat.svg.
"""
import base64
import io
from pathlib import Path
import re

from fontTools.ttLib import TTFont
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt

ROOT = Path(__file__).resolve().parents[1]
WIDTH, EM, SPREAD, FINE = 1024, 32, 5, 8
CELL, BASE = 46, 35     # A row of letters, and where its baseline is.
SPLAT = 128
FONTS = ["Fredoka-SemiBold.ttf", "TitanOne-Regular.ttf"]    # BODY, then LOUD.


def distances(shape):
    """Texels to the edge of a mask drawn FINE times too large, from 0 to 255 with the edge halfway."""
    inside = np.array(shape) > 127
    d = (distance_transform_edt(inside) - distance_transform_edt(~inside)) / FINE
    h, w = d.shape
    d = d.reshape(h // FINE, FINE, w // FINE, FINE).mean((1, 3))
    return np.clip(np.round((d / (2 * SPREAD) + 0.5) * 255), 0, 255).astype(np.uint8)


def splat():
    path = re.search(r' d="([^"]+)"', (ROOT/"assets/splat.svg").read_text()).group(1)
    n = [float(x) for x in re.findall(r"-?[\d.]+", path)]
    at, points = np.array(n[:2]), []
    for i in range(2, len(n), 6):
        a, b, c = (np.array(n[i + k:i + k + 2]) for k in (0, 2, 4))
        points += [tuple((1-t)**3*at + 3*(1-t)**2*t*a + 3*(1-t)*t*t*b + t**3*c) for t in np.linspace(0, 1, 24)]
        at = c
    p = np.array(points)
    low, high = p.min(0), p.max(0)
    p = ((p - (low + high) / 2) * (SPLAT - 2 * SPREAD - 2) / (high - low).max() + SPLAT / 2) * FINE
    mask = Image.new("L", (SPLAT * FINE,) * 2)
    ImageDraw.Draw(mask).polygon([tuple(q) for q in p], fill=255)
    return distances(mask)


def main():
    rows, cells = [], []
    x, y = 0, 0
    placed = []
    for name in FONTS:
        file = ROOT/"assets/fonts"/name
        drawn = ImageFont.truetype(str(file), EM * FINE)
        font = TTFont(file)
        cmap, widths, em = font.getBestCmap(), font["hmtx"], font["head"].unitsPerEm
        advance = {c: widths[cmap[c]][0] * EM / em for c in range(32, 127)}
        widest = max(advance[ord(c)] for c in "0123456789")
        for c in range(32, 127):
            # Digits share a width so that counting numbers stay still.
            move = widest if chr(c).isdigit() else advance[c]
            nudge = (move - advance[c]) / 2
            if c == 32:
                cells.append((0, 0, 0, 0.0, move))
                continue
            left, _, right, _ = drawn.getbbox(chr(c), anchor="ls")
            left = left // FINE - SPREAD
            w = int(np.ceil(right / FINE)) + SPREAD - left
            if x + w > WIDTH:
                x, y = 0, y + CELL
            mask = Image.new("L", (w * FINE, CELL * FINE))
            ImageDraw.Draw(mask).text((-left * FINE, BASE * FINE), chr(c), 255, drawn, anchor="ls")
            placed.append((x, y, distances(mask)))
            cells.append((x, y, w, left + nudge, move))
            x += w
    height = y + CELL
    sheet = np.zeros((height + SPLAT, WIDTH), np.uint8)
    for x, y, d in placed:
        sheet[y:y + d.shape[0], x:x + d.shape[1]] = d
    sheet[height:, :SPLAT] = splat()
    out = io.BytesIO()
    Image.fromarray(sheet).save(out, "PNG", optimize=True)
    (ROOT/"assets/font.png").write_bytes(out.getvalue())

    lines = ["    " + " ".join(f"[{u}.0, {v}.0, {w}.0, {o:.2f}, {a:.2f}]," for u, v, w, o, a in cells[i:i + 5]) for i in range(0, len(cells), 5)]
    (ROOT/"src/font.blood").write_text(f"""/// Where each letter is in the sheet. `tools/font.py` writes this file.
namespace aim

const SHEET_FONT_H: u32 = {height + SPLAT}
const SPLAT_TOP: f64 = {height}.0
const SPLAT_SIZE: f64 = {SPLAT}.0
/// The size of the letters, the height of a row and how far down its baseline is, in texels.
const FONT_EM: f64 = {EM}.0
const FONT_ROW: f64 = {CELL}.0
const FONT_BASE: f64 = {BASE}.0

/// Characters 32 to 126 of the small font, then of the loud one: left, top, width, how far right it is drawn, and
/// how far the next one is.
const GLYPHS: [[f64; 5]; {len(cells)}] = [
{chr(10).join(lines).rstrip(",")}
]
""")
    assets = ROOT/"src/assets.blood"
    text = re.sub(r'const FONT: str = "[^"]*"', f'const FONT: str = "{base64.b64encode(out.getvalue()).decode()}"', assets.read_text())
    assets.write_text(text)
    print(f"{WIDTH} x {height + SPLAT}, {len(out.getvalue())} bytes")


main()
