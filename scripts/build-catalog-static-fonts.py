#!/usr/bin/env python3
"""Build the static faces the font finder draws its specimen sheets with (ENG-1552).

WHY: the finder shows a vision model the brand's own words set in every catalog family, and
satori's opentype parser cannot read a variable font's `fvar` table (see build-fraunces-static.py).
Most `system_font_catalog` rows are variable files, so each family gets a static 400 and 700 here.

They live under `public/fonts/catalog-static/` (traced into the suggestions route), NOT in the JS
module graph: only the finder reads them, and only the finder's function should carry them.

Subset to Latin + punctuation, like the Fraunces face: the finder reads Latin headlines; a brand
whose posts are in another script gets no sample to match (it is skipped, never guessed).

Reads the catalog's own files, so the sheets show exactly the faces a brand can pick. Needs the
staging Supabase URL and service key (they hold the same catalog files as production):

  NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… python3 scripts/build-catalog-static-fonts.py

Upstream faces are OFL-licensed Google Fonts; each family's licence goes next to its files.
"""
from __future__ import annotations

import io
import json
import os
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT_DIR = Path("public/fonts/catalog-static")
# ENG-2204: carousels and captions draw with these faces too, so they keep the whole Latin script
# (Polish, Turkish, Romanian, Vietnamese...), not only Latin-1: a missing letter fell back mid-word.
UNICODES = "U+0020-007E,U+00A0-024F,U+0300-036F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF"
# ENG-2204: the compositor measures lines with Montserrat's advances. Each face records how much
# wider it sets than Montserrat at the same weight (the wider of capitals and lower case), and the
# layout scales by it, so a wide face (Libre Baskerville capitals) does not run past its box.
WIDTH_SAMPLES = ("The quick brown fox jumps over the lazy dog 0123456789", "THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG 0123456789")
WEIGHTS = (400, 700)


def get(url: str, key: str) -> bytes:
    request = urllib.request.Request(url, headers={"apikey": key, "authorization": f"Bearer {key}"})
    with urllib.request.urlopen(request) as response:
        return response.read()


def static_face(source: bytes, variable: bool, weight: int) -> TTFont | None:
    font = TTFont(io.BytesIO(source))
    if variable and "fvar" in font:
        axis = next((a for a in font["fvar"].axes if a.axisTag == "wght"), None)
        if axis is None:
            return None
        pinned = {a.axisTag: a.defaultValue for a in font["fvar"].axes}
        pinned["wght"] = max(axis.minValue, min(axis.maxValue, weight))
        font = instantiateVariableFont(font, pinned)
    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(UNICODES))
    subsetter.subset(font)
    return font


def text_width(font: TTFont, text: str) -> float:
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    upem = font["head"].unitsPerEm
    return sum(hmtx[cmap[ord(ch)]][0] for ch in text if ord(ch) in cmap) / upem


def width_ratio(font: TTFont, reference: TTFont) -> float:
    return round(max(text_width(font, sample) / text_width(reference, sample) for sample in WIDTH_SAMPLES), 3)


def set_names(font: TTFont, family: str, weight: int) -> None:
    """ENG-2204: name each face as what it is. An instance cut from a variable file kept the file's
    default names ("Libre Franklin Thin", "Regular" on a 700 face), and libass, which burns ad
    captions with these files, finds a face by its family name."""
    style = "Bold" if weight >= 700 else "Regular"
    table = font["name"]
    for name_id in (1, 2, 4, 6, 16, 17, 21, 22, 25):
        table.removeNames(nameID=name_id)
    for name_id, value in ((1, family), (2, style), (4, f"{family} {style}"), (6, f"{family.replace(' ', '')}-{style}")):
        table.setName(value, name_id, 3, 1, 0x409)
        table.setName(value, name_id, 1, 0, 0)
    font["OS/2"].usWeightClass = weight
    bold = weight >= 700
    font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~0b1100001) | (0b100000 if bold else 0b1000000)
    font["head"].macStyle = (font["head"].macStyle & ~0b11) | (0b1 if bold else 0)


def main() -> None:
    url = os.environ["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    rows = json.loads(get(
        f"{url}/rest/v1/system_font_catalog?status=eq.active&font_style=eq.normal"
        "&select=family_key,family_name,category,font_weight,storage_path,validation_metadata&order=family_key,font_weight",
        key,
    ))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    families: dict[str, list[dict]] = {}
    for row in rows:
        families.setdefault(row["family_key"], []).append(row)
    manifest: dict[str, dict] = {}
    built: dict[tuple[str, int], TTFont] = {}
    for family_key, faces in families.items():
        entry = {"family": faces[0]["family_name"], "category": faces[0]["category"], "weights": []}
        variable = next((f for f in faces if (f.get("validation_metadata") or {}).get("variable")), None)
        for weight in WEIGHTS:
            # A variable file serves every weight; else the nearest static row, within one step.
            face = variable or min(faces, key=lambda f: abs(f["font_weight"] - weight))
            if not variable and abs(face["font_weight"] - weight) > 100:
                continue
            font = static_face(get(f"{url}/storage/v1/object/brand-fonts/{face['storage_path']}", key), bool(variable), weight)
            if font is None:
                continue
            set_names(font, faces[0]["family_name"], weight)
            font.save(OUT_DIR / f"{family_key}-{weight}.ttf")
            built[(family_key, weight)] = font
            entry["weights"].append(weight)
        if entry["weights"]:
            manifest[family_key] = entry
            try:
                with urllib.request.urlopen(f"https://raw.githubusercontent.com/google/fonts/main/ofl/{family_key}/OFL.txt") as response:
                    text = response.read().decode("utf-8").replace("\r\n", "\n")
                    (OUT_DIR / f"OFL-{family_key}.txt").write_text("\n".join(line.rstrip() for line in text.split("\n")).rstrip("\n") + "\n")
            except OSError as error:
                print(f"no licence file for {family_key}: {error}")
    for (family_key, weight), font in built.items():
        reference = built.get(("montserrat", weight))
        if reference is not None and family_key in manifest:
            manifest[family_key].setdefault("widthRatio", {})[str(weight)] = width_ratio(font, reference)
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print(f"{len(manifest)} families -> {OUT_DIR}")


if __name__ == "__main__":
    main()
