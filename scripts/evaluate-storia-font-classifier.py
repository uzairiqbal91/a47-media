#!/usr/bin/env python3
"""Offline-only Storia font classifier spike against captured carousel text boxes."""

from __future__ import annotations

import argparse
import html
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
import yaml
from PIL import Image


MEAN = np.asarray([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.asarray([0.229, 0.224, 0.225], dtype=np.float32)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--captures", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--top-k", type=int, default=5)
    return parser.parse_args()


def preprocess(image: Image.Image, size: int) -> np.ndarray:
    image = image.convert("RGB")
    width, height = image.size
    ratio = size / max(width, height)
    resized = image.resize(
        (max(1, int(width * ratio)), max(1, int(height * ratio))),
        Image.Resampling.BILINEAR,
    )
    canvas = Image.new("RGB", (size, size), "white")
    canvas.paste(resized, ((size - resized.width) // 2, (size - resized.height) // 2))
    values = np.asarray(canvas, dtype=np.float32) / 255.0
    values = (values - MEAN) / STD
    return np.expand_dims(np.transpose(values, (2, 0, 1)), axis=0)


def crop_box(image: Image.Image, box: dict[str, float]) -> Image.Image:
    width, height = image.size
    left = max(0, round(box["x"] * width))
    top = max(0, round(box["y"] * height))
    right = min(width, round((box["x"] + box["width"]) * width))
    bottom = min(height, round((box["y"] + box["height"]) * height))
    return image.crop((left, top, max(left + 1, right), max(top + 1, bottom)))


def softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits)
    exponentials = np.exp(shifted)
    return exponentials / exponentials.sum()


def normalized_font_name(value: str) -> str:
    return "".join(character.lower() for character in value if character.isalnum())


def write_report(output: Path, summary: dict[str, object]) -> None:
    cards = []
    for result in summary["results"]:
        candidates = "".join(
            f"<li><strong>{html.escape(candidate['font'])}</strong> "
            f"{candidate['confidence'] * 100:.1f}%</li>"
            for candidate in result["candidates"]
        )
        best_installed = result.get("bestInstalledCandidate")
        installed = (
            f"{html.escape(best_installed['font'])} · rank {best_installed['rank']} · "
            f"{best_installed['confidence'] * 100:.2f}%"
            if best_installed
            else "No installed font exists in the model catalogue"
        )
        cards.append(
            f"""
            <article>
              <img src="{html.escape(result['crop'])}" alt="text crop">
              <h2>{html.escape(result['account'])} · {result['slide']:02d} · {result['role']}</h2>
              <ol>{candidates}</ol>
              <p><b>Best installed:</b> {installed}</p>
            </article>
            """
        )
    (output / "report.html").write_text(
        """<!doctype html><html><head><meta charset="utf-8"><title>Storia font spike</title>
        <style>body{font:14px system-ui;background:#111;color:#eee;margin:24px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px}article{background:#1d1d1d;padding:16px;border-radius:10px}img{width:100%;max-height:240px;object-fit:contain;background:#fff}h2{font-size:15px}ol{padding-left:22px;line-height:1.5}p{color:#bbb}</style>
        </head><body><h1>Storia font classifier — offline spike</h1><p>Evaluation only; upstream has no declared licence.</p><main>"""
        + "".join(cards)
        + "</main></body></html>"
    )


def main() -> None:
    args = parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    crop_dir = args.output / "crops"
    crop_dir.mkdir(exist_ok=True)

    config = yaml.safe_load(args.config.read_text())
    size = int(config["size"])
    classnames = list(config["classnames"])
    session = ort.InferenceSession(str(args.model), providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name

    installed_fonts = sorted(
        path.stem for path in Path("public/fonts/carousel").glob("*.*") if path.is_file()
    )
    installed_normalized = {
        normalized_font_name(font): font for font in installed_fonts
    }

    results: list[dict[str, object]] = []
    for analysis_path in sorted(args.captures.glob("*/component-analysis.json")):
        account = analysis_path.parent.name
        analysis = json.loads(analysis_path.read_text())
        for slide in analysis.get("slides", []):
            position = int(slide["position"])
            image_path = analysis_path.parent / "reference" / f"{position:02d}.png"
            if not image_path.exists():
                continue
            image = Image.open(image_path)
            for component in slide.get("components", []):
                role = component.get("role")
                if role not in {"headline", "body"} or not component.get("textPresent"):
                    continue
                crop = crop_box(image, component["box"])
                crop_name = f"{account}-{position:02d}-{role}.png"
                crop.save(crop_dir / crop_name)
                logits = session.run(None, {input_name: preprocess(crop, size)})[0][0]
                probabilities = softmax(logits)
                ranked_indices = np.argsort(probabilities)[::-1]
                indices = ranked_indices[: args.top_k]
                candidates = []
                for index in indices:
                    font = classnames[int(index)]
                    normalized = normalized_font_name(font)
                    installed_match = next(
                        (
                            installed
                            for key, installed in installed_normalized.items()
                            if key in normalized or normalized in key
                        ),
                        None,
                    )
                    candidates.append(
                        {
                            "font": font,
                            "confidence": round(float(probabilities[index]), 6),
                            "installedMatch": installed_match,
                        }
                    )
                installed_candidates = []
                for rank, index in enumerate(ranked_indices, start=1):
                    font = classnames[int(index)]
                    normalized = normalized_font_name(font)
                    installed_match = installed_normalized.get(normalized)
                    if installed_match:
                        installed_candidates.append(
                            {
                                "font": font,
                                "installedFont": installed_match,
                                "rank": rank,
                                "confidence": round(float(probabilities[index]), 6),
                            }
                        )
                results.append(
                    {
                        "account": account,
                        "slide": position,
                        "role": role,
                        "crop": str((crop_dir / crop_name).relative_to(args.output)),
                        "cropSize": {"width": crop.width, "height": crop.height},
                        "candidates": candidates,
                        "bestInstalledCandidate": installed_candidates[0]
                        if installed_candidates
                        else None,
                    }
                )

    summary = {
        "status": "evaluation_only_unlicensed_upstream",
        "model": str(args.model),
        "sampleCount": len(results),
        "installedFonts": installed_fonts,
        "results": results,
    }
    output_path = args.output / "results.json"
    output_path.write_text(json.dumps(summary, indent=2) + "\n")
    write_report(args.output, summary)
    print(output_path)
    print(f"evaluated {len(results)} text crops")


if __name__ == "__main__":
    main()
