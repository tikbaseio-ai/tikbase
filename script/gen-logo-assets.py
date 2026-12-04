#!/usr/bin/env python3
"""Regenerate the logo raster assets in client/public from the final mark.

    python3 script/gen-logo-assets.py [path/to/tikbase-logo-final.png]

White mark on pure black, so each output is a black tile with the mark centred.
Needs Pillow. The Inter variable font is used for the OG wordmark if present.
"""
import sys, os
from PIL import Image, ImageDraw, ImageFont

SRC = sys.argv[1] if len(sys.argv) > 1 else '/workspace/tikbase-logos/tikbase-logo-final.png'
OUT = os.path.join(os.path.dirname(__file__), '..', 'client', 'public')
src = Image.open(SRC).convert('L')
bbox = src.point(lambda v: 255 if v > 100 else 0).getbbox()
mark = src.crop(bbox)  # tight crop, white on black (grey levels)
mw, mh = mark.size

def tile(size, frac):
    """Black square, mark height = frac * size, supersampled then reduced."""
    ss = 4
    big = size * ss
    h = round(big * frac)
    w = round(h * mw / mh)
    m = mark.resize((w, h), Image.LANCZOS)
    t = Image.new('L', (big, big), 0)
    t.paste(m, ((big - w) // 2, (big - h) // 2))
    return t.resize((size, size), Image.LANCZOS).convert('RGB')

def save(img, name, **kw):
    p = os.path.join(OUT, name)
    img.save(p, optimize=True, **kw)
    print(name, os.path.getsize(p), 'bytes')

# In-app mark (sidebar, nav, footer). Rounded by CSS. 2x for a 32px slot.
save(tile(96, 0.64), 'logo-mark.png')
# Favicons: full bleed, mark large so it reads at 16px.
f16, f32, f48 = tile(16, 0.78), tile(32, 0.78), tile(48, 0.78)
save(f32, 'favicon-32.png'); save(f16, 'favicon-16.png')
save(tile(64, 0.78), 'favicon.png')
f48.save(os.path.join(OUT, 'favicon.ico'), format='ICO', sizes=[(16, 16), (32, 32), (48, 48)], append_images=[])
print('favicon.ico', os.path.getsize(os.path.join(OUT, 'favicon.ico')), 'bytes')
# Apple and Android: padded so a maskable circle never clips the mark.
save(tile(180, 0.58), 'apple-touch-icon.png')
save(tile(192, 0.58), 'icon-192.png')
save(tile(512, 0.58), 'icon-512.png')

# Social card 1200x630: mark centred, wordmark below.
W, H = 1200, 630
card = Image.new('RGB', (W, H), (0, 0, 0))
mh2 = 290
mw2 = round(mh2 * mw / mh)
m = mark.resize((mw2, mh2), Image.LANCZOS)
fp = '/usr/share/fonts/truetype/sand-box/google/Inter/Inter-VariableFont_opsz,wght.ttf'
font = ImageFont.truetype(fp, 72)
try: font.set_variation_by_axes([28, 600])
except Exception:
    try: font.set_variation_by_name('SemiBold')
    except Exception: pass
d = ImageDraw.Draw(card)
tb = d.textbbox((0, 0), 'TikBase', font=font)
tw, th = tb[2] - tb[0], tb[3] - tb[1]
gap = 44
total = mh2 + gap + th
y0 = (H - total) // 2
card.paste(Image.merge('RGB', (m, m, m)), ((W - mw2) // 2, y0))
d.text(((W - tw) // 2 - tb[0], y0 + mh2 + gap - tb[1]), 'TikBase', font=font, fill=(255, 255, 255))
save(card, 'og-image.png')
