#!/usr/bin/env python3
"""Draws the Acadivo launcher icon (white graduation cap on an emerald tile)
and writes every size Android and iOS need, plus the splash logo.
Run from apps/mobile:  python3 tool/make_icons.py   (needs Pillow)"""
import json, pathlib
from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
SS = 4  # supersampling for smooth edges
TOP, BOTTOM = (16, 140, 114), (9, 94, 78)  # emerald gradient (brand seed 0E7C66)
WHITE = (255, 255, 255, 255)


def gradient(size):
    img = Image.new('RGBA', (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * (size - 1))
            px[x, y] = tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)) + (255,)
    return img


def cap(size, scale=1.0, color=WHITE):
    """Graduation cap centred on a transparent square of `size` px."""
    s = size * SS
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx, cy = s / 2, s / 2 + s * 0.015 * scale
    w, h = s * 0.62 * scale, s * 0.26 * scale  # mortarboard (diamond)
    board = [(cx, cy - h / 2 - h * 0.25), (cx + w / 2, cy - h * 0.25), (cx, cy + h / 2 - h * 0.25), (cx - w / 2, cy - h * 0.25)]
    # skull cap under the board
    bw, top, bot = w * 0.54, cy - h * 0.02, cy + h * 0.66
    d.polygon([(cx - bw / 2, top), (cx + bw / 2, top), (cx + bw / 2, bot - h * 0.2), (cx - bw / 2, bot - h * 0.2)], fill=color)
    d.pieslice([cx - bw / 2, bot - h * 0.5, cx + bw / 2, bot + h * 0.1], 0, 180, fill=color)
    d.polygon(board, fill=color)
    # thin gap between board and cap for definition
    gap = [(cx - w * 0.33, cy - h * 0.04), (cx, cy + h * 0.33), (cx + w * 0.33, cy - h * 0.04)]
    d.line(gap, fill=(0, 0, 0, 0), width=max(1, round(s * 0.012 * scale)))
    # tassel
    tx = cx + w / 2 - w * 0.035
    tw = max(2, round(s * 0.022 * scale))
    d.line([(tx, cy - h * 0.25), (tx, cy + h * 0.62)], fill=color, width=tw)
    r = s * 0.028 * scale
    d.ellipse([tx - r, cy + h * 0.62 - r, tx + r, cy + h * 0.62 + r], fill=color)
    return img.resize((size, size), Image.LANCZOS)


def tile(size, radius=0.225, cap_scale=1.0, opaque=False):
    """Full icon: gradient tile (rounded unless `opaque`) + cap."""
    base = gradient(size)
    if not opaque:
        mask = Image.new('L', (size * SS, size * SS), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size * SS - 1, size * SS - 1], radius=size * SS * radius, fill=255)
        base.putalpha(mask.resize((size, size), Image.LANCZOS))
    base.alpha_composite(cap(size, cap_scale))
    return base.convert('RGB') if opaque else base


def save(img, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)


def main():
    res = ROOT / 'android/app/src/main/res'
    # Source artwork (also handy for the stores: 1024 px, no transparency).
    save(tile(1024, opaque=True), ROOT / 'assets/branding/app_icon_1024.png')

    # Android: legacy icons + adaptive icon (foreground on a solid colour).
    for name, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
        save(tile(px), res / f'mipmap-{name}/ic_launcher.png')
        fg = px * 108 // 48
        save(cap(fg, 0.62), res / f'mipmap-{name}/ic_launcher_foreground.png')  # stays inside the 66 dp safe zone
        save(cap(px * 2, 0.9), res / f'drawable-{name}/splash_logo.png')  # 96 dp splash mark

    # iOS: every size listed in the asset catalogue, opaque (App Store rule).
    icons = ROOT / 'ios/Runner/Assets.xcassets/AppIcon.appiconset'
    for entry in json.loads((icons / 'Contents.json').read_text())['images']:
        pt = float(entry['size'].split('x')[0])
        px = round(pt * int(entry['scale'][0]))
        save(tile(px, opaque=True), icons / entry['filename'])
    # iOS launch image: the cap in brand green on a transparent square.
    launch = ROOT / 'ios/Runner/Assets.xcassets/LaunchImage.imageset'
    for suffix, px in {'': 120, '@2x': 240, '@3x': 360}.items():
        save(cap(px, 1.2, color=BOTTOM + (255,)), launch / f'LaunchImage{suffix}.png')
    print('icons written')


if __name__ == '__main__':
    main()
