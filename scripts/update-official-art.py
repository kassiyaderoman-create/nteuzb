"""Replace dist/assets/characters/*.webp with higher-resolution copies of the official character art.

The site's character pictures are the posters from the official NTE website (nte.perfectworld.com), saved at
970x546 or 1150x647. The official files are 1920x1080 or 2560x1440, so this script downloads them and saves
1600x900 WebP files with the same framing (16:9), which keeps the width/height attributes in the pages valid.

Run by .github/workflows/official-art.yml (GitHub Actions has internet access). Usage: python scripts/update-official-art.py
"""

from __future__ import annotations

import io
import sys
import urllib.request
from pathlib import Path

from PIL import Image

BASE = "https://nte.perfectworld.com/public/images/"
# site file slug -> official poster (matched by comparing the pictures; "exe" is left out: the site uses a portrait)
POSTERS = {
    "akane-rin": "main261021/role-poster-mingyin.png",
    "baicang": "main260402/role-poster-baicang.jpg",
    "blackbird": "main260930/role-poster-heiyu.png",
    "chaos": "main260618/role-poster-ka.jpg",
    "chiz": "main260402/role-poster-xiaozhi.jpg",
    "daffodill": "main260402/role-poster-dfde.jpg",
    "elyms": "main261111/role-poster-yem.png",
    "fadia": "main260402/role-poster-fadiya.jpg",
    "hathor": "main260402/role-poster-hasuoer.jpg",
    "hotori": "main260513/role-poster-xun.jpg",
    "iroi": "main260729/role-poster-yi.png",
    "jiuyuan": "main260402/role-poster-jiuyuan.jpg",
    "lacrimosa": "main260603/role-poster-an.jpg",
    "linko": "main260909/role-poster-lingke.png",
    "mint": "main260402/role-poster-mint.jpg",
    "nanally": "main260402/role-poster-nanally.jpg",
    "sakiri": "main260402/role-poster-zaowu.jpg",
    "shinku": "main260729/role-poster-zhen.png",
    "zankou": "main260819/role-poster-canhong.jpg",
    "zero": "main260402/role-poster-zero-male.jpg",
    "zero-female": "main260402/role-poster-zero-female.jpg",
}
TARGET = (1600, 900)
OUT_DIR = Path("dist/assets/characters")


def convert(data: bytes) -> bytes:
    with Image.open(io.BytesIO(data)) as source:
        source.load()
        image = source.convert("RGB")
    if image.width < TARGET[0] or abs(image.width / image.height - TARGET[0] / TARGET[1]) > 0.02:
        raise ValueError(f"unexpected size {image.width}x{image.height}")
    image = image.resize(TARGET, Image.Resampling.LANCZOS)
    out = io.BytesIO()
    image.save(out, "WEBP", quality=84, method=6)
    return out.getvalue()


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "nteuzb-site-art-updater/1.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        if response.status != 200:
            raise ValueError(f"HTTP {response.status}")
        return response.read()


def main() -> int:
    failed = []
    for slug, path in POSTERS.items():
        target = OUT_DIR / f"{slug}.webp"
        try:
            data = convert(fetch(BASE + path))
        except Exception as error:  # noqa: BLE001 - report and keep the old picture
            failed.append(slug)
            print(f"SKIP {slug}: {error}")
            continue
        target.write_bytes(data)
        print(f"OK   {slug}: {len(data) // 1024} KB")
    print(f"done: {len(POSTERS) - len(failed)} updated, {len(failed)} skipped")
    return 1 if len(failed) == len(POSTERS) else 0


if __name__ == "__main__":
    sys.exit(main())
