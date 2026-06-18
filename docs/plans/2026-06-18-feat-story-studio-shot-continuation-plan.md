---
title: Story Studio — shot continuation (continuous / match_cut via boundary keyframes)
type: feat
status: active
date: 2026-06-18
branch: feat/story-studio-canvas
---

# Story Studio — shot continuation

## Overview
Make consecutive shots actually connect at render, driven by the per-shot `transition`
field (`cut` / `continuous` / `match_cut`) we now persist. Achieve **true seamless
continuation without extracting frames from rendered video** (no ffmpeg on Vercel) by
using the video models' **first-frame + last-frame** control with **generated boundary
keyframes** (still images from our Seedream pipeline).

## Problem / background
- `story_shots.transition` is now captured + editable (migration `20260618_add_story_shot_transition.sql`), but **nothing reads it at render** — every shot renders identically.
- The naive approach (chain the previous clip's *rendered* last frame into the next shot's first frame) needs **video frame extraction** — not available on Vercel serverless; only the VPS worker has ffmpeg, and it forces **serial rendering**.
- Insight: the "last frame" can be a **generated still** (our keyframe pipeline), not a video-extracted frame. Seedance 2.0 ✓ and Wan 2.7 ✓ support **first+last frame** generation (interpolate between two supplied stills). So we generate **boundary keyframes** and pin shots to them — no extraction, renders stay parallel.

## Core mechanism — boundary keyframes
Treat keyframes as living *at the seams*:
- A shot renders with `first_frame = opening keyframe` and (when it has one) `last_frame = ending keyframe`. Pinning both endpoints forces the model to **end exactly on the ending still** instead of drifting.
- **`continuous`**: one **shared** boundary still — shot N's `last_frame` *is* shot N+1's `first_frame`. N ends on it, N+1 starts on it → pixel-identical, seamless. (At render, N+1's `first_frame` = the previous shot's ending keyframe; no copying, just a lookup.)
- **`match_cut`**: N+1's opening is a **new** still that **echoes** N's ending *composition* (framing/shape/placement) with different content → a deliberate graphic-match cut.
- **`cut`**: unchanged — single opening keyframe, as today.

Renders stay **parallel** (the handoff is a generated still, not an extracted video frame) — no serial dependency.

## continuous vs match_cut — what differs

| Aspect | continuous | match_cut |
|---|---|---|
| Boundary frame | ONE shared still (N.last = N+1.first) | TWO different stills (N.last ≠ N+1.first) |
| N+1 opening | inherits the boundary (lookup prev.end) | new image echoing N's ending composition |
| Preserved | exact pixels → seamless motion | composition/framing only → new content |
| Image gen | one prompt (= N's end = N+1's start) | N+1 opening prompt + "match N's ending framing", conditioned on N's ending as a composition reference |
| Difficulty | simpler, deterministic | harder, fuzzy (GPT Image 2 has no layout-lock; echo is prompt-driven, approximate) |
| Payoff | everyday "make these flow" | niche, artistic |

`continuous` ≈ 60% of the value at ≈ 40% of the effort; `match_cut` is an add-on built on the same machinery.

## Technical approach

### Data model (migration — hand-run by Ken)
Add an **ending keyframe** to `story_shots` (mirrors the opening keyframe columns):
```sql
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS end_image_prompt text,
  ADD COLUMN IF NOT EXISTS end_keyframe_url text,
  ADD COLUMN IF NOT EXISTS end_keyframe_storage_path text,
  ADD COLUMN IF NOT EXISTS end_keyframe_status text NOT NULL DEFAULT 'none'
    CHECK (end_keyframe_status IN ('none','generating','ready','approved','failed'));
```
An ending keyframe is only generated where it's needed: a shot **followed by** a `continuous`/`match_cut` shot. `cut`-followed shots and the last shot stay single-keyframe.

### Ending-keyframe generation
- New endpoint `POST /shots/[id]/end-keyframe` (parallels `keyframe`): generates the ending still from `end_image_prompt`, conditioned on the same character/env refs + visual style.
- `end_image_prompt` auto-derived from the shot's **last timecoded beat** of `video_prompt` (reuse `toPanels`, take the last), editable.
- For **continuous**, the boundary is shared: N+1's `first_frame` = N's `end_keyframe` (render-time lookup; N+1 needs no separate opening keyframe).
- For **match_cut**, N+1's **opening keyframe** is generated with N's `end_keyframe` as a **leading composition reference** + directive: "new scene; match the previous frame's framing, dominant shape, and subject placement; change the content."

### Render routing (`model-routing.ts` / `submit-shot-render.ts`)
First+last frame mode when continuation applies:
- `first_frame` = (`transition==='continuous'` && prev.end_keyframe ready) ? **prev shot's ending keyframe** : this shot's opening keyframe.
- `last_frame` = this shot's ending keyframe (if ready).
- Build provider payload in **first/last mode**:
  - **Seedance 2.0**: `first_frame` + `last_frame` roles. These are **mutually exclusive with `reference_image`** — acceptable: identity is baked into the boundary stills (generated with character refs). The `@Image N` binding/`optimizeRenderPrompt` path adjusts (refs aren't passed; map first/last instead).
  - **Wan 2.7 / HappyHorse 1.0 (DashScope)**: first+last frame media. **Code change needed:** `dashscope-video-provider.ts` `ALLOWED_R2V_TYPES` must add `'last_frame'` (the type union already lists it; it's just filtered out today).
- `cut` → unchanged path (opening keyframe as first_frame/reference per current routing).

### Model support — ALL THREE support first+last frame
| Model | first+last frame | continuation? |
|---|---|---|
| Seedance 2.0 | ✓ (`first_frame`/`last_frame` roles) | yes |
| Wan 2.7 R2V | ✓ (DashScope first-last-frame) | yes |
| HappyHorse 1.0 R2V | ✓ (DashScope first/last-frame anchoring, confirmed) | yes |

No model needs to be routed away — continuation works on whichever model the shot uses. (On all three, first/last-frame is an I2V-style mode mutually exclusive with `reference_image`; identity is carried by the boundary stills, which were generated with the character refs.)

### UI
- **Ending keyframe** surfaced where transitions are set (Step 5 + canvas inspector): generate/approve the ending still, same as the opening keyframe; for `continuous` show it as the **shared boundary** with the next shot.
- Canvas: show the boundary keyframe on the edge/handle between two continuous shots so the shared frame is visible.
- Render gating: a continuation shot is renderable when its required boundary keyframe(s) are `approved`.

## Phases
- **Phase 1 — `continuous` (MVP):** ending-keyframe column + generation + render-time first/last pinning with prev.end as first_frame. Works on **all three models** (Seedance/Wan/HappyHorse) — DashScope just needs `last_frame` added to `ALLOWED_R2V_TYPES`. `cut` unchanged. The high-value, deterministic case.
- **Phase 2 — `match_cut`:** composition-echo opening-keyframe generation (conditioned on prev.end), reusing Phase 1's boundary machinery.

(There is no separate HappyHorse phase — first+last frame is confirmed on all three render models.)

## Acceptance criteria
- [ ] A `continuous` boundary renders shot N ending and shot N+1 beginning on the **same generated still** (visually seamless at the cut).
- [ ] Renders remain parallel (no serial dependency introduced).
- [ ] Character identity preserved across the boundary (frames generated with refs; no `reference_image`/`first_frame` conflict error from Seedance).
- [ ] `cut` shots render exactly as before (no regression).
- [ ] Ending keyframes only generated where needed (continuous/match_cut seams), not for every shot.
- [ ] Continuation works on all three models (Seedance/Wan/HappyHorse) — DashScope passes `last_frame` (added to `ALLOWED_R2V_TYPES`).
- [ ] (Phase 2) `match_cut` N+1 opening visibly echoes N's ending framing with new content.

## Risks / open questions
- **Approval flow:** for `continuous`, N+1's opening *is* the shared boundary — what does the user approve, and does N+1 still generate its own (now-unused) opening keyframe? (Lean: skip N+1's own opening for continuous; approve the boundary once.)
- **Seedance first/last vs reference_image exclusivity:** confirmed mutually exclusive — continuation shots drop `reference_image` and rely on identity baked into the boundary stills. Verify identity holds without the explicit refs.
- **match_cut echo fidelity:** GPT Image 2 has no ControlNet/layout-lock; the composition echo is prompt-driven and approximate. May need iteration; acceptable for an artistic cut.
- **Boundary prompt coherence:** the shared continuous boundary must read as both "N's end" and "N+1's start" — derive from the seam's beats; verify it isn't contradictory.
- **Cost:** +1 keyframe generation per continuation seam (1 credit). Bounded to seams, not all shots.
- **Editing churn:** editing a shot's `video_prompt` should restale its ending keyframe (like opening keyframe on image-prompt edit) so the boundary doesn't drift.

## References
- `src/lib/story-studio/model-routing.ts` (routeShot — add first/last mode)
- `src/lib/story-studio/submit-shot-render.ts` (assemble first/last + prev.end lookup)
- `src/app/api/story-studio/shots/[id]/keyframe/route.ts` (pattern for the new end-keyframe route)
- `src/lib/ai/ai-video-providers.ts` (buildSeedance2Content — first_frame/last_frame roles already exist)
- `docs/seedance-2.0-prompt-guide.md` (`@Image N as first/last frame constraint`)
- Wan first-last: https://www.alibabacloud.com/help/en/model-studio/image-to-video-by-first-and-last-frame-api-reference
