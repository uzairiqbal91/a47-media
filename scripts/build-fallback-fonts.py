#!/usr/bin/env python3
"""Build the Noto fallback faces for the overlay text layer (U3 of the on-brand-visual plan):
download the upstream fonts, instance static weights from the variable fonts, subset them to
the scripts the product serves, and write the final TTFs into `public/fonts/carousel/`, where
`scripts/generate-overlay-fonts.ts` picks them up and embeds them as gzipped-base64 modules.

WHY subsets: the full NotoSansSC variable font is 17.7MB — embedding it whole would bloat every
serverless function that imports the overlay. The SC faces are subset to the GB2312 charset
(~7.4k chars, incl. kana/Greek/Cyrillic/fullwidth) + CJK punctuation; the Indic/Arabic faces to
their Unicode blocks + ASCII. GSUB layout features are KEPT — satori shapes Arabic/Indic through
opentype.js, so contextual forms break if GSUB is stripped.

Coverage follows `src/lib/i18n/content-languages.ts`: zh (SC), ta (Tamil), ar+ur (Arabic),
hi (Devanagari), bn (Bengali) + Symbols2 for ✓★→-style glyphs Montserrat lacks.

Run:  python3 scripts/build-fallback-fonts.py   (then `npx tsx scripts/generate-overlay-fonts.ts`)
Sources are re-downloaded each run (pinned upstream URLs); upstreams are OFL-licensed.
"""
from __future__ import annotations

import io
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT_DIR = Path("public/fonts/carousel")

# ASCII + Latin-1 + general punctuation rides in every face so mixed-script lines never tofu.
COMMON = "U+0020-007E,U+00A0-00FF,U+2000-206F,U+2026,U+20AC"

FACES = [
    {
        "key": "NotoSansSC",
        "url": "https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf",
        "weights": [400, 700],
        # GB2312 charset is appended from the codec below; ranges add CJK punctuation/fullwidth.
        "unicodes": COMMON + ",U+3000-303F,U+FF00-FF65",
        "gb2312": True,
    },
    {
        "key": "NotoSansArabic",
        "url": "https://github.com/google/fonts/raw/main/ofl/notosansarabic/NotoSansArabic%5Bwdth%2Cwght%5D.ttf",
        "weights": [400, 700],
        # Arabic + supplements + presentation forms (some legacy glyphs route through them).
        "unicodes": COMMON + ",U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF",
        "gb2312": False,
        # opentype.js (satori's shaper) CRASHES on GSUB lookup type 5 format 3, which Noto's
        # `rlig`/`ccmp` carry — and its Bidi path calls `rlig` for every Arabic run. Keep ONLY
        # the positional features Bidi applies (all type 1/2, supported): contextual forms still
        # shape; lam-alef renders unligated (readable). Indic faces keep `*` — their 5/6-format-3
        # features are never invoked on opentype.js's code path (verified by render tests).
        "features": ["init", "medi", "fina"],
    },
    {
        "key": "NotoSansBengali",
        "url": "https://github.com/google/fonts/raw/main/ofl/notosansbengali/NotoSansBengali%5Bwdth%2Cwght%5D.ttf",
        "weights": [400, 700],
        "unicodes": COMMON + ",U+0980-09FF",
        "gb2312": False,
    },
    {
        "key": "NotoSansDevanagari",
        "url": "https://github.com/google/fonts/raw/main/ofl/notosansdevanagari/NotoSansDevanagari%5Bwdth%2Cwght%5D.ttf",
        "weights": [400, 700],
        "unicodes": COMMON + ",U+0900-097F,U+A8E0-A8FF",
        "gb2312": False,
    },
    {
        "key": "NotoSansTamil",
        "url": "https://github.com/google/fonts/raw/main/ofl/notosanstamil/NotoSansTamil%5Bwdth%2Cwght%5D.ttf",
        "weights": [400, 700],
        "unicodes": COMMON + ",U+0B80-0BFF",
        "gb2312": False,
    },
    {
        "key": "NotoSansSymbols2",
        "url": "https://github.com/google/fonts/raw/main/ofl/notosanssymbols2/NotoSansSymbols2-Regular.ttf",
        "weights": [400],  # Symbols2 ships Regular only; satori uses it for any weight's symbols.
        "unicodes": COMMON + ",U+2190-21FF,U+2200-22FF,U+2300-23FF,U+2500-259F,U+25A0-25FF,U+2600-26FF,U+2700-27BF,U+2B00-2BFF",
        "gb2312": False,
    },
]

WEIGHT_NAME = {400: "Regular", 700: "Bold"}


def gb2312_charset() -> str:
    """Every character the GB2312 codec decodes (~7.4k: 6.7k hanzi + kana/Greek/Cyrillic/etc.)."""
    chars = []
    for b1 in range(0xA1, 0xF8):
        for b2 in range(0xA1, 0xFF):
            try:
                chars.append(bytes([b1, b2]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    return "".join(chars)


def download(url: str) -> bytes:
    print(f"  download {url}")
    with urllib.request.urlopen(url, timeout=180) as res:
        return res.read()


def build_face(spec: dict, weight: int, charset: str) -> bytes:
    raw = download(spec["url"])
    font = TTFont(io.BytesIO(raw))
    if "fvar" in font:
        # Pin EVERY axis to a static instance — a partially-instanced font keeps its variation
        # stores, which crashes the subsetter (KeyError on variation glyph entries).
        axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
        axes["wght"] = weight
        font = instantiateVariableFont(font, axes, inplace=False, optimize=True)
    opts = subset.Options()
    opts.no_hinting = True
    opts.desubroutinize = True
    # Keep GSUB (shaping dies without it) — except faces whose features carry lookup types the
    # bundled opentype.js cannot execute (see the Arabic entry above).
    opts.layout_features = spec.get("features", ["*"])
    opts.name_IDs = ["*"]
    opts.drop_tables += ["DSIG", "FFTM"]
    subsetter = subset.Subsetter(opts)
    unicodes = spec["unicodes"]
    text = charset if spec["gb2312"] else ""
    subsetter.populate(unicodes=parse_unicodes(unicodes), text=text)
    subsetter.subset(font)
    buf = io.BytesIO()
    font.save(buf)
    return buf.getvalue()


def parse_unicodes(ranges: str) -> list[int]:
    cps: list[int] = []
    for part in ranges.split(","):
        part = part.strip().removeprefix("U+")
        if "-" in part:
            lo, hi = part.split("-")
            cps.extend(range(int(lo, 16), int(hi, 16) + 1))
        else:
            cps.append(int(part, 16))
    return cps


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    charset = gb2312_charset()
    print(f"GB2312 charset: {len(charset)} chars")
    for spec in FACES:
        for weight in spec["weights"]:
            out = OUT_DIR / f"{spec['key']}-{WEIGHT_NAME[weight]}.ttf"
            data = build_face(spec, weight, charset)
            out.write_bytes(data)
            print(f"  wrote {out} ({len(data):,} bytes)")
    print("Done. Now run: npx tsx scripts/generate-overlay-fonts.ts")


if __name__ == "__main__":
    sys.exit(main())
