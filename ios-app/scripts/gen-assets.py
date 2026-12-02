#!/usr/bin/env python3
"""Regenerate the iOS AppIcon and Splash from the 1024px store icon.

    python3 ios-app/scripts/gen-assets.py [path/to/appstore-icon-1024.png]

Needs Pillow. Icon: flattened to RGB (App Store rejects an alpha channel).
Splash: 2732x2732 on the site's dark background (#09090B, --background in
client/src/index.css .dark), logo at ~28% width with rounded corners.
"""
import os
import sys
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "ios", "App", "App", "Assets.xcassets")
SRC = sys.argv[1] if len(sys.argv) > 1 else "/workspace/tikbase-appstore/appstore-icon-1024.png"
DARK = (9, 9, 11)
SPLASH = 2732

icon = Image.open(SRC)
if icon.mode != "RGB":
    bg = Image.new("RGB", icon.size, DARK)
    if "A" in icon.getbands():
        bg.paste(icon.convert("RGBA"), mask=icon.convert("RGBA").split()[3])
        icon = bg
    else:
        icon = icon.convert("RGB")
assert icon.size == (1024, 1024), f"icon must be 1024x1024, got {icon.size}"

# AppIcon: single 1024 universal entry.
d = os.path.join(ASSETS, "AppIcon.appiconset")
os.makedirs(d, exist_ok=True)
for f in os.listdir(d):
    os.remove(os.path.join(d, f))
icon.save(os.path.join(d, "AppIcon-1024.png"), "PNG")
with open(os.path.join(d, "Contents.json"), "w") as fh:
    fh.write("""{
  "images" : [
    {
      "filename" : "AppIcon-1024.png",
      "idiom" : "universal",
      "platform" : "ios",
      "size" : "1024x1024"
    }
  ],
  "info" : {
    "author" : "xcode",
    "version" : 1
  }
}
""")

# Splash: logo with rounded corners, supersampled mask for smooth edges.
logo_px = round(SPLASH * 0.28)
logo = icon.resize((logo_px, logo_px), Image.LANCZOS).convert("RGBA")
ss = 4
mask = Image.new("L", (logo_px * ss, logo_px * ss), 0)
ImageDraw.Draw(mask).rounded_rectangle(
    (0, 0, logo_px * ss - 1, logo_px * ss - 1), radius=round(logo_px * ss * 0.2237), fill=255)
logo.putalpha(mask.resize((logo_px, logo_px), Image.LANCZOS))
canvas = Image.new("RGB", (SPLASH, SPLASH), DARK)
off = (SPLASH - logo_px) // 2
canvas.paste(logo, (off, off), logo)

d = os.path.join(ASSETS, "Splash.imageset")
os.makedirs(d, exist_ok=True)
for f in os.listdir(d):
    os.remove(os.path.join(d, f))
name = "splash-2732x2732.png"
canvas.save(os.path.join(d, name), "PNG")
with open(os.path.join(d, "Contents.json"), "w") as fh:
    fh.write("""{
  "images" : [
    { "idiom" : "universal", "filename" : "%s", "scale" : "1x" },
    { "idiom" : "universal", "filename" : "%s", "scale" : "2x" },
    { "idiom" : "universal", "filename" : "%s", "scale" : "3x" }
  ],
  "info" : {
    "author" : "xcode",
    "version" : 1
  }
}
""" % (name, name, name))
print("wrote AppIcon and Splash")
