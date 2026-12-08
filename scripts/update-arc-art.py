"""Replace the small arc icons with sharper copies, and add large arc card art for the bot and the Mini App.

The site's arc icons (dist/assets/arcs/N.webp) are 120x120. Icy Veins, which the arc entries already link to as
their stats source, hosts the same in-game icons at 256x256 and the arcs' card art at 1024x1024 (transparent
around a portrait illustration). This script saves:
  dist/assets/arcs/N.webp        the 256x256 icon (same picture as before, sharper)
  dist/assets/arcs/cards/N.webp  the card art, trimmed to its visible part

The arc number N and the Icy Veins page come from worker/catalog-curated.json, so nothing is hard-coded.
Run by .github/workflows/arc-art.yml. Usage: python scripts/update-arc-art.py
"""

from __future__ import annotations

import io
import json
import re
import sys
import urllib.request
from pathlib import Path

from PIL import Image

BASE = "https://static.icy-veins.com/images/neverness-to-everness/arc/"
OUT_DIR = Path("dist/assets/arcs")
CARD_DIR = OUT_DIR / "cards"
CARD_MAX_HEIGHT = 1200


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "nteuzb-site-art-updater/1.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        return response.read()


def load(data: bytes) -> Image.Image:
    with Image.open(io.BytesIO(data)) as source:
        source.load()
        return source.convert("RGBA")


def webp(image: Image.Image, quality: int) -> bytes:
    out = io.BytesIO()
    image.save(out, "WEBP", quality=quality, method=6)
    return out.getvalue()


def icon(data: bytes) -> bytes:
    image = load(data)
    if image.width < 200 or image.width != image.height:
        raise ValueError(f"unexpected icon size {image.width}x{image.height}")
    return webp(image, 90)


def card(data: bytes) -> bytes:
    image = load(data)
    # the cards are the illustration on the left with an empty (transparent or black) band on the right: trim it
    visible = Image.eval(image.convert("RGB").convert("L"), lambda v: 255 if v > 14 else 0)
    alpha = image.getchannel("A").point(lambda a: 255 if a > 8 else 0)
    box = Image.composite(visible, Image.new("L", image.size, 0), alpha).getbbox()
    if not box:
        raise ValueError("empty card")
    image = image.crop(box)
    if image.width < 200 or image.height < 300:
        raise ValueError(f"card too small {image.width}x{image.height}")
    if image.height > CARD_MAX_HEIGHT:
        scale = CARD_MAX_HEIGHT / image.height
        image = image.resize((round(image.width * scale), CARD_MAX_HEIGHT), Image.Resampling.LANCZOS)
    return webp(image, 86)


def arcs() -> list[tuple[str, str]]:
    catalog = json.loads(Path("worker/catalog-curated.json").read_text(encoding="utf-8"))
    found = []
    for item in catalog["arcs"]:
        markup = item.get("markup") or ""
        number = re.search(r"/assets/arcs/(\d+)\.webp", markup)
        slug = re.search(r"icy-veins\.com/neverness-to-everness/weapons/([a-z0-9-]+)", markup)
        if number and slug:
            found.append((number.group(1), slug.group(1)))
    return found


def main() -> int:
    CARD_DIR.mkdir(parents=True, exist_ok=True)
    items = arcs()
    icons = cards = 0
    for number, slug in items:
        try:
            (OUT_DIR / f"{number}.webp").write_bytes(icon(fetch(f"{BASE}icons/{slug}.webp")))
            icons += 1
        except Exception as error:  # noqa: BLE001 - keep the old icon
            print(f"SKIP icon {number} {slug}: {error}")
        try:
            (CARD_DIR / f"{number}.webp").write_bytes(card(fetch(f"{BASE}cards/{slug}.webp")))
            cards += 1
        except Exception as error:  # noqa: BLE001 - no card: the bot falls back to the icon
            print(f"SKIP card {number} {slug}: {error}")
    print(f"done: {len(items)} arcs, {icons} icons, {cards} cards")
    return 1 if icons == 0 and cards == 0 else 0


if __name__ == "__main__":
    sys.exit(main())
