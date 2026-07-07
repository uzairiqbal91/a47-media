# Seedance 2.0 Video Modes — Surfacing the Under-Used Capabilities (incl. Map-Path Drone Shots)

*Date: 2026-07-07 · Status: DRAFT (not started) · Owner: Ken · Companion research: `ai-video-camera-modes-research.md`*

## Context

Research (2026-07-07) found that Seedance 2.0 exposes several generation **modes** our product doesn't surface, and that **map-path drone fly-bys are achievable on our current stack** without adopting a competitor model. This plan scopes turning that latent capability into product. It is a **separate track** from the prompt-consistency plan (`...-001-...`); they share the camera-vocabulary work but nothing else.

## The mode gap (capability → in Ark API → surfaced in our product)

Ground truth for the schema is our own working integration (`src/lib/ai/ai-video-providers.ts`, `buildSeedance2Content`), not third-party guides. References bind via a **`role` field** in the `content[]` array — `first_frame` / `last_frame` / `reference_image` / `reference_video` / `reference_audio` — plus a trailing `text`. Order: images → videos → audio → text. First/last-frame roles are mutually exclusive with `reference_*`.

| Mode | In Ark API? | Our code supports? | Surfaced to users? | Gap |
|---|---|---|---|---|
| Text-to-video | ✅ | ✅ | ✅ AI Videos | — |
| Image-to-video (first frame) | ✅ | ✅ | ✅ | — |
| **First + last frame** (A→B morph) | ✅ | ✅ (`role:last_frame`) | ⚠️ Story Studio seams only | **Not in AI Videos UI** |
| **Reference image** (character/style) | ✅ | ✅ (`reference_image`) | ⚠️ partial | Limited exposure |
| **Reference VIDEO** (replicate camera/motion) | ✅ | ✅ (`reference_video`) | ❌ | **Not surfaced — this is the map-drone lever** |
| **Reference audio** | ✅ | ✅ (`reference_audio`) | ❌ | Not surfaced |
| **Camera-move presets** | ✅ prompt tokens (~8-10) | ❌ (free-text only) | ❌ | **No preset UI** |
| Native audio co-gen | ✅ | ✅ (`generateAudio`) | ✅ | — |
| Video extend (≤15s) | ✅ | ~ | ❌ | Unused on Seedance |
| **Drawn trajectory / motion-path** | ❌ Seedance | ❌ | ❌ | **Seedance can't; Wan-ATI can (not integrated)** |

## Proposed features (ranked by value ÷ effort)

1. **Camera-move preset dropdown** — a picker that injects Seedance's documented move tokens (dolly in/out, pan, tilt, orbit, crane, zoom + drone push-in) into the prompt. Higgsfield-style presets for near-zero cost; reuses the validated `CAMERA_VOCAB` from plan `-001-`. *Cheapest win.*
2. **First+last-frame mode in AI Videos** — two uploads → morph/transition. Code path already exists (Story Studio uses it); this is UI exposure + wiring.
3. **Video-reference mode** ("upload a clip, match its camera/motion") — surfaces `reference_video`. Unlocks "make it move like this" for b-roll **and** the map-drone hybrid below.
4. **Native-audio toggle for b-roll** — already have `generateAudio`; expose per-clip ambient beds where useful.
5. **Wan-ATI "draw-a-path" advanced mode** — freehand trajectory Seedance can't do, routed to our existing Wan/ComfyUI VPS. Largest effort; do last.

## Feature: Map-path drone shots (the original ask)

Three in-stack routes, no competitor model needed:
1. **Recommended — Earth Studio → Seedance reference-to-video.** User keyframes the drone route over the real location in Google Earth Studio (free), renders 9:16 → we pass it as `reference_video`; Seedance replicates the camera path frame-by-frame while restyling + adding atmosphere/audio. Depends on Feature 3 above. Best for news location establishers.
2. **Fast — satellite still → i2v** with a camera-move prompt, or **first+last frame** with two map framings (depends on Feature 2). Camera invented, not route-tracked.
3. **Freehand — Wan-ATI** (depends on Feature 5) for a literal drawn route.

## Dependencies / open items

- **Verify the live Ark reference caps** (research disputed 9 vs 5 images) and confirm `reference_video` behaves as "replicate camera work" on the account tier — our code supports the role, but we haven't exercised the video-reference path in production. One targeted test generation.
- Camera-preset tokens should draw from plan `-001-`'s Phase-0-validated `CAMERA_VOCAB` (don't duplicate the list).

## Non-goals

- Not adopting Kling/Runway/Veo. The gap is fillable in-stack (Seedance + Wan-ATI).
- Not building a geospatial map editor — Earth Studio / route-map apps are the upstream tool; we consume their render.
- Not a big-bang release — Features 1–2 are independently shippable; 3→map-drone→5 is the deeper arc.

## Success criteria

- Users can pick a camera-move preset without writing prompt tokens by hand.
- First+last-frame and video-reference modes are usable from the AI Videos UI.
- A documented, working map-path drone recipe (Earth Studio → reference-to-video) produces a news-grade location establisher end-to-end.
