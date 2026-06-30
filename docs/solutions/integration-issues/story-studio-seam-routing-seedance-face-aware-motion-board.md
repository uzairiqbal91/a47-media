---
title: "Story Studio seams never chained — Seedance-first face-aware routing + motion board on seam"
category: integration-issues
date: 2026-06-30
tags: [story-studio, video, seedance, happyhorse, wan, dashscope, byteplus, model-routing, continuous, match_cut, seam, first-frame, last-frame, reference_image, motion-board, face-block, moderation, forensics]
components:
  - src/lib/story-studio/model-routing.ts
  - src/lib/story-studio/submit-shot-render.ts
  - src/lib/ai/ai-video-providers.ts
  - src/components/story-studio/Step6Shots.tsx
  - src/components/story-studio/StoryWizard.tsx
related_features: [story-studio, ai-videos]
symptom: "Declared continuous/match_cut shot transitions render as plain hard cuts; the per-shot motion board isn't applied to seam shots"
root_cause: "Seams need first+last-frame conditioning, which only Seedance 2.0 / Wan support — but ~96% of seams rendered on HappyHorse (first_frame-only) because it was the default for character shots (to dodge Seedance's photoreal-face block). Separately, routeShot dropped ALL reference images (incl. the motion board) on seam renders under a wrong 'first/last is mutually exclusive with reference_image' assumption."
related_docs:
  - docs/solutions/integration-issues/story-studio-shot-flow-continuation-narration-handover.md
  - docs/solutions/integration-issues/seedance-reference-image-undocumented-api-behavior.md
  - docs/solutions/integration-issues/seedance-2-0-model-constraint-and-multimodal-integration.md
  - docs/solutions/database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md
  - docs/solutions/integration-issues/story-studio-render-invalidparameter-oversized-ref-debug.md
---

# Story Studio seams never chained — Seedance-first face-aware routing + motion board on seam

## Symptom

The storyboard confidently labels shot transitions `continuous` / `match_cut` (meant to flow seamlessly into the next shot), and Step 6 even *warns* when a seam won't chain — but in the finished film the joins are **plain hard cuts**. Separately, a shot's generated **motion board** (the pose-sheet movement guide) had **no effect on seam shots**.

## The debugging journey — forensics over assumptions

This was solved by querying **live prod data**, not by reading code alone.

**Finding 1 — seams almost never chained.** Counting every rendered story shot by declared transition × render model:

| Declared transition | Rendered on a seam-capable model (Seedance/Wan) | Rendered on HappyHorse (can't chain) | Actually chained |
|---|---|---|---|
| `continuous` (24) | 1 | 23 | ~4% |
| `match_cut` (7) | 0 | 7 (only **1** had an approved `end_keyframe`) | 0% |

So ~96% of `continuous` and 100% of `match_cut` seams rendered on **HappyHorse**, which on DashScope is **`first_frame`-only** — it physically cannot accept a `last_frame`, so it can't end a clip on the next shot's opening frame. The declared seam silently degraded to a hard cut (and the handover assembly hard-cuts anyway, so `continuous`/`match_cut` were *functionally identical to `cut`* on HappyHorse).

**Finding 2 — why HappyHorse was winning.** `autoModel` routed *character shots* (refs present) to HappyHorse and only ref-less shots to Seedance. The reason HappyHorse existed at all: **Seedance 2.0's provider moderation blocks photoreal real-person faces** (`InputImageSensitiveContentDetected.PrivacyInformation`). So the default dodged the face-block by sending characters to HappyHorse — at the cost of never chaining their seams. And `match_cut` is **double-gated**: it needs *both* a seam-capable model *and* an approved `end_keyframe` (1/7 had one).

**Finding 3 — the motion board was dropped on seams.** Inspecting a real completed Seedance seam render's `ai_video_generations.options.references` showed **only** `first_frame` + `last_frame` — no `reference_image`. `routeShot`'s seam branch dropped all refs (incl. the board) under the comment *"first/last are mutually exclusive with reference_image."* But checking the **actual request builder** (`buildSeedance2Content`) and the prior API-behavior writeup proved that assumption **wrong**: Seedance 2.0's `content[]` supports `first_frame → last_frame → reference_image` **together**, and `reference_image` *influences subject/motion without constraining the pinned frames*.

## Root cause

Two independent problems, both surfaced only by checking provider reality against live data:

1. **Routing:** the default (HappyHorse for character shots) was chosen to avoid Seedance's face-block, but it sacrificed seam chaining for *every* character shot. The face-block is **inherent** — it can't be "fixed", only routed around.
2. **Motion board on seam:** a wrong "mutually exclusive" assumption in `routeShot` dropped the board (and char refs) on seam renders, even though Seedance accepts them alongside first+last.

## The fix

### 1. Seedance-first, face-aware auto-routing
Seedance 2.0 is the preferred (seam-capable) engine; HappyHorse is needed *only* for the exact case Seedance can't do — a **photoreal** shot with a **real face**. That maps cleanly to `visual_style` (only `cinematic` is photoreal) + presence of a character reference:

```ts
// src/lib/story-studio/model-routing.ts
export function autoModel(opts: { hasCharacterReference: boolean; visualStyle: string | null }): StoryRenderModel {
  const photoreal = opts.visualStyle === 'cinematic' || opts.visualStyle == null // legacy null = treat as photoreal
  return photoreal && opts.hasCharacterReference ? 'happyhorse-1.1-r2v' : 'seedance-2-0'
}
```

- **Non-photoreal projects** (anime/cartoon/comic/…) → 100% Seedance → every seam chains (illustrated faces don't trip the block).
- **Photoreal projects** → face-less shots on Seedance (seams chain); character shots on HappyHorse (face-safe, hard cut).
- Step 6 + the canvas inspector default the model picker to **"Auto"** (no override → server routes per shot). A seam does **not** force Seedance — a photoreal-character seam stays HappyHorse (face wins; it renders as a hard cut).

### 2. Layer 2 — one-click HappyHorse re-render on a face-block (no auto-fallback)
Predictive routing misses the rare incidental face. `isFaceBlockError()` (mirrors the "Real faces not supported" error category) drives a one-click *"Re-render on HappyHorse"* on the failed shot in Step 6.
**No automatic fallback** — auto-re-rendering the blocked Seedance attempt would trip the parked credit-refund bug (see [refund-credits table-scoped guard](../database-issues/refund-credits-video-gen-id-table-scoped-guard-silent-noop.md)); manual one-click keeps the user in control and avoids the silent-spend path.

### 3. `match_cut` end keyframes covered by the batch buttons
"Generate all keyframes" now generates **openings AND `match_cut` ending keyframes** (a shot with an `end_image_prompt`); a new "Approve all keyframes" approves both — so a seam-capable `match_cut` is one-click render-ready (the end-keyframe gate is no longer a per-shot chore).

### 4. Keep the motion board on a Seedance seam
The builder already supports it, so `routeShot` now keeps the refs as `reference_image` alongside the frames, and the prompt `@Image` map mirrors the order:

```ts
// model-routing.ts — Seedance seam branch
const references = lastFrameUrl
  ? [
      { type: 'image', url: keyframeUrl, role: 'first_frame' },
      { type: 'image', url: lastFrameUrl, role: 'last_frame' },
      ...refs.map(url => ({ type: 'image', url, role: 'reference_image' })), // board + char refs KEPT
    ]
  : /* …non-seam… */
```
**Wan i2v seam** is left frames-only (DashScope i2v `media` is unverified for `reference_image`). **HappyHorse** can't seam, so it always rendered non-seam with the board attached — no change needed.

## Cross-model summary

| Model | Seam-capable? | Motion board on seam | Motion board on non-seam |
|---|---|---|---|
| **Seedance 2.0** | ✅ (first+last) | ✅ now kept (`reference_image`) | ✅ |
| **Wan 2.7** | ✅ (`wan2.7-i2v` first+last) | ❌ frames-only (unverified) | ✅ |
| **HappyHorse 1.x** | ❌ (`first_frame`-only) | n/a (never seams) | ✅ |

## Prevention

- **Forensics before assumptions.** A render row's `options.references` / `model`, and an aggregate of transition × model across `story_shots`, were the decisive evidence — not the code's comments (one of which, "mutually exclusive", was simply wrong).
- **Verify a provider constraint against the actual request builder**, not a stale comment. `buildSeedance2Content` already emitted `first_frame + last_frame + reference_image` together; the restriction was self-imposed.
- **Route around inherent provider limits, don't fight them.** Seedance's face-block can't be removed; predict it (photoreal + character) and send only those shots to HappyHorse — no wasted blocked renders.
- **Don't auto-retry into a known-leaky refund path.** When the refund mechanism can silently no-op (table-scoped guard), prefer a user-initiated re-render over auto-fallback.
- **A "declared intent" that the renderer can't honor is a lie** — Step 6's `analyzeSeams` warns, but the real fix was making the seam actually render (route to a seam-capable model) rather than only warning.

## Verification
- `tsc --noEmit` clean.
- Model-routing tests cover the face-aware matrix (photoreal+char→HappyHorse, anime+char→Seedance, face-less→Seedance, photoreal-char seam→HappyHorse, override wins) + Seedance-seam-keeps-refs + `isFaceBlockError`.
- Live confirmation: a comic-style character shot auto-routed to `seedance-2-0` (`render_model` null = Auto) and completed.
