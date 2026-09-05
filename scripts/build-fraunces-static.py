#!/usr/bin/env python3
"""Build the static Fraunces face the 70/30 clip-reel still typesets with (ENG-535).

WHY this script exists at all: the playbook's T8 reel band calls for a white SERIF title-case
headline, and the house serif is Fraunces. The app loads Fraunces through `next/font/google`
(`src/app/fonts.ts`), which serves a VARIABLE font — and satori's opentype parser cannot read a
variable font's `fvar` table (it throws `parseFvarAxis` TypeError; the same landmine that keeps
`Newsreader-Variable.ttf` out of the shared overlay cache, see `carousel-satori-fonts.ts`). So the
reel still needs a STATIC instance, built here and embedded by `scripts/generate-overlay-fonts.ts`.

ONE weight only (700). Every embedded face is gzip+base64 text inside the JS module graph of every
serverless function that imports it, so a second weight is a second permanent cost for a surface
that draws exactly one kind of text. The credit line is Inter/Montserrat, not Fraunces.

Subset to Latin + punctuation: the reel headline is the pick's headline, which the routine writes
in the workspace's language; non-Latin scripts already resolve down `OVERLAY_FONT_STACK` to the
embedded Noto faces (Fraunces has no coverage for them anyway).

Run:  python3 scripts/build-fraunces-static.py   (then `npx tsx scripts/generate-overlay-fonts.ts`)
Upstream is OFL-licensed; the licence file is written next to the TTF.
"""
from __future__ import annotations

import io
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT_DIR = Path("public/fonts/carousel")

# ASCII + Latin-1 + general punctuation — same COMMON range the Noto builder uses, so a headline
# with a curly quote or an em dash never tofus.
UNICODES = "U+0020-007E,U+00A0-00FF,U+2000-206F,U+2026,U+20AC"

SOURCE_URL = "https://github.com/google/fonts/raw/main/ofl/fraunces/Fraunces%5BSOFT%2CWONK%2Copsz%2Cwght%5D.ttf"
LICENCE_URL = "https://github.com/google/fonts/raw/main/ofl/fraunces/OFL.txt"

# The instanced location. `wght=700` is the headline weight; `opsz=72` is the display optical size
# (the reel headline is set at 60-86px); SOFT/WONK stay at their defaults (0) — the plain,
# un-wonky Fraunces the brand uses.
LOCATION = {"wght": 700, "opsz": 72, "SOFT": 0, "WONK": 0}


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "a47-newsroom-font-builder"})
    with urllib.request.urlopen(request) as response:
        return response.read()


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    print(f"downloading {SOURCE_URL}")
    raw = fetch(SOURCE_URL)
    print(f"  variable source: {len(raw)}B")

    font = TTFont(io.BytesIO(raw))
    # Instance to a single static master. `inplace=True` + `updateFontNames` gives the face a
    # non-variable name record, so `validateFontFile`/satori read it as a plain static TTF.
    instantiateVariableFont(font, LOCATION, inplace=True, updateFontNames=True)
    assert "fvar" not in font, "instancing left an fvar table — satori would throw on this face"

    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.recalc_bounds = True
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=subset.parse_unicodes(UNICODES))
    subsetter.subset(font)

    out = OUT_DIR / "Fraunces-Bold.ttf"
    font.save(out)
    print(f"wrote {out} ({out.stat().st_size}B)")

    licence = OUT_DIR / "Fraunces-OFL.txt"
    licence.write_bytes(fetch(LICENCE_URL))
    print(f"wrote {licence}")


if __name__ == "__main__":
    main()
