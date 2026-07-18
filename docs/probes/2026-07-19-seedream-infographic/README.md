# Seedream 5.0 infographic probe — evidence record (#346 / U4, 2026-07-19)

Run via `scripts/probe-seedream-infographic.ts` against live `seedream-5-0-260128`.
Images here are downscaled JPEG copies (the CDN URLs in `results.json` expire).

## Pass/fail bar (written BEFORE any result was viewed)

A sample PASSES only if: (a) every headline reads correctly (no invented glyphs /
dropped / doubled letters); (b) body text legible at mobile size for ≥~90% of words with
meaning intact; (c) numbers EXACT — a wrong digit is an automatic fail for stat-heavy.
Decision rule: ANY clearly-illegible sample fails Arm A → pivot to Arm B (operator
pre-authorized).

## Verdicts

| Sample | Verdict | Evidence |
|---|---|---|
| `legibility-sparse` | PASS | all text correct |
| `legibility-mid` | **FAIL (a)** | main headline misspelled: "Where Gulf **Capulal** Went in 2025" |
| `legibility-statheavy` | **FAIL (b)+(c)** | row-4 body is pseudo-text; **"2.1%" rendered as "21%"** (wrong digit); row-3 "versus the prior year" mangled |

**Arm decision: ARM B** — Seedream renders a text-free branded field; section text is
typeset sharp-side (`overlayInfographicText`). `armb-composed.jpg` is the end-to-end
Arm-B render of the SAME stat-heavy content: every word crisp, every digit exact.

## Size/ratio contract (supersedes the 2026-03 solution doc for this model)

- `ratio` field: **silently IGNORED** (every value returned the 2048x2048 default).
- `aspect_ratio` field: ignored (BytePlus drops unknown fields with HTTP 200).
- Exact pixel `size` strings: **accepted and honored EXACTLY** for all five wizard
  dims (2160x3840, 2160x2160, 2160x2880, 2880x2160, 3840x2160) — verified live.
- Prompt-text dimensions steer shape only approximately (1600x2848 for "9:16").

## Reference conditioning A/B

`ab-without-refs` (prompt palette: near-black + rust) vs `ab-with-refs` (same prompt +
`image: [cream/serif style reference]`): the with-refs render adopted the reference's
warm cream background, serif display type and hairline rules — `image: [urls]` is
consumed and steers style strongly.
