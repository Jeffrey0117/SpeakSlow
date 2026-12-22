"""Rebuild src/fonts/brand-title.woff2 from fonts-src/GenWanMin2TC-M.otf.

The brand face (.brand-title) only ever draws the app name and its subtitle,
so the app ships a subset holding just those glyphs instead of the 22 MB font.
Run this again whenever appName or settings.aboutTab.brandSub changes in src/i18n
(test/brand-font.test.js fails until you do):

    pip install fonttools brotli
    python scripts/subset-brand-font.py
"""
import re
import string
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "fonts-src" / "GenWanMin2TC-M.otf"
OUT = ROOT / "src" / "fonts" / "brand-title.woff2"
CHARS = ROOT / "src" / "fonts" / "brand-title.chars.txt"
KEYS = ("appName", "brandSub")


def brand_chars():
    found = set(string.ascii_letters + string.digits + " ")
    for path in sorted((ROOT / "src" / "i18n").glob("*.js")):
        text = path.read_text(encoding="utf-8")
        for key in KEYS:
            for value in re.findall(rf"\b{key}:\s*'([^']*)'", text):
                found.update(value)
    return "".join(sorted(found))


def main():
    chars = brand_chars()
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    font = TTFont(SOURCE)
    missing = [c for c in chars if ord(c) not in font.getBestCmap()]
    if missing:
        sys.exit(f"source font has no glyph for: {''.join(missing)}")
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=chars)
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(OUT)
    CHARS.write_text(chars + "\n", encoding="utf-8")
    print(f"{OUT.name}: {OUT.stat().st_size} bytes, {len(chars)} characters")


if __name__ == "__main__":
    main()
