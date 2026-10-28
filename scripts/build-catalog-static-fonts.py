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
UNICODES = "U+0020-007E,U+00A0-00FF,U+2000-206F,U+2026,U+20AC"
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
            font.save(OUT_DIR / f"{family_key}-{weight}.ttf")
            entry["weights"].append(weight)
        if entry["weights"]:
            manifest[family_key] = entry
            try:
                with urllib.request.urlopen(f"https://raw.githubusercontent.com/google/fonts/main/ofl/{family_key}/OFL.txt") as response:
                    text = response.read().decode("utf-8").replace("\r\n", "\n")
                    (OUT_DIR / f"OFL-{family_key}.txt").write_text("\n".join(line.rstrip() for line in text.split("\n")).rstrip("\n") + "\n")
            except OSError as error:
                print(f"no licence file for {family_key}: {error}")
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print(f"{len(manifest)} families -> {OUT_DIR}")


if __name__ == "__main__":
    main()
