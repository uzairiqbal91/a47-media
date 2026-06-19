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

## Core mechanism — pin to a still at the seam
A shot renders with `first_frame = its opening keyframe` and, when the seam calls for it, `last_frame = a still`. Pinning the last frame forces the model to **end exactly on that still** instead of drifting.
- **`continuous`**: the seam still is **the NEXT shot's existing opening keyframe** — no new keyframe generated. Render shot N `first=N.keyframe, last=N+1.keyframe`; N+1 starts on its own keyframe → the boundary frame is identical → seamless. (Driven by the **successor's** transition: when N's next shot is `continuous`, pin N's last frame to it.)
- **`match_cut`**: N+1's opening is a **new** still that **echoes** N's *ending* composition (framing/shape/placement) with different content → a deliberate graphic-match cut. This is the only mode that needs a generated ending keyframe for N.
- **`cut`**: unchanged — single opening keyframe, as today.

Renders stay **parallel** (the handoff is an already-generated still, not an extracted video frame) — no serial dependency.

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

### How the first & last frame prompts are decided (audit-corrected)
- **First frame** = the shot's existing **`image_prompt`** (the opening keyframe). The storyboard LLM already writes it as a *static* opening-frame description. Nothing new.
- **`continuous` last frame** = **the NEXT shot's opening keyframe** (its `image_prompt` still), reused. A continuous shot flows into the next shot, which already has a clean opening keyframe — so the shared boundary is that still. **No new prompt, no new keyframe, no new column.** Render shot N with `first=N.keyframe, last=N+1.keyframe`.
- **`match_cut` last frame** = a **dedicated static `endImagePrompt`** the storyboard LLM emits (alongside `imagePrompt`) — NOT a recycled `video_prompt` motion beat (those describe movement, not a final composition, so they make poor image prompts). Only `match_cut` needs this.

### Data model
- **Phase 1 (`continuous`): NO migration.** It reuses existing opening keyframes; the only new field already exists (`transition`).
- **Phase 3 (`match_cut`) migration** — the ending keyframe + its prompt, generated only for shots a `match_cut` follows:
```sql
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS end_image_prompt text,
  ADD COLUMN IF NOT EXISTS end_keyframe_url text,
  ADD COLUMN IF NOT EXISTS end_keyframe_storage_path text,
  ADD COLUMN IF NOT EXISTS end_keyframe_status text NOT NULL DEFAULT 'none'
    CHECK (end_keyframe_status IN ('none','generating','ready','approved','failed'));
```
Plus add `endImagePrompt` to `storyboardSceneResponseSchema` so the LLM produces a static ending-frame description.

### Ending-keyframe generation (match_cut only — Phase 3)
- `POST /shots/[id]/end-keyframe` (parallels `keyframe`): generates N's ending still from `endImagePrompt`, conditioned on character/env refs + visual style.
- N+1's **opening keyframe** is then generated with N's `end_keyframe` as a **leading composition reference** + directive: "new scene; match the previous frame's framing, dominant shape, and subject placement; change the content."

### Render routing (`model-routing.ts` / `submit-shot-render.ts`)
First+last frame mode when continuation applies. **The pin is driven by the SUCCESSOR, not the predecessor:**
- When rendering shot N, **look up the NEXT shot** (narrative order: scene_number, then shot_number). `submitShotRender` selects only the single shot today → NEW query (episode shot+scene ordering, find the immediately-following shot).
- If `next.transition === 'continuous'` and `next.keyframe` is ready → set **N's `last_frame` = next shot's opening keyframe** (the shared boundary). N renders `first=N.keyframe, last=next.keyframe`. Otherwise N renders single-keyframe as today.
- (Phase 3 `match_cut`: N's `last_frame` = N's own `end_keyframe`.)
- **`ShotRouteInput` must be extended** with `firstFrameUrl` / `lastFrameUrl` (today: only `keyframeUrl` + `referenceUrls`), and `routeShot` needs a **continuation branch** building first/last mode instead of the R2V reference path.
- If the next shot's keyframe isn't ready yet, skip the pin and render normally (graceful — never block on the successor).
- Build provider payload in **first/last mode**:
  - **Seedance 2.0 — ALREADY IMPLEMENTED & PROVEN.** `buildSeedance2Content` handles `first_frame`+`last_frame` roles and `ai-videos/route.ts` already ships `firstFrameUrl`/`lastFrameUrl`. Reuse it. Roles are **mutually exclusive with `reference_image`** — fine: identity is baked into the boundary stills. The `optimizeRenderPrompt`/`@Image N` path adjusts (map first/last instead of refs).
  - **Wan 2.7 (DashScope) — VERIFIED & IMPLEMENTED (Phase 2).** Not a `flf2v` model (that id returns "Model not exist" on our account). First+last is the **`wan2.7-i2v`** model with `input.media:[{type:'first_frame'},{type:'last_frame'}]` — confirmed by a live call that interpolated to the supplied last frame. `routeShot` maps a continuous Wan seam to `wan2.7-i2v`; `buildWanInput` short-circuits to first+last when media contains a `last_frame`. **No migration** (`wan2.7-i2v` already in the model CHECK).
  - **HappyHorse 1.0 (DashScope) — NOT POSSIBLE.** `happyhorse-1.0-i2v` media `type` is `Literal['first_frame']` — it rejects `last_frame` ("Input should be 'first_frame'"). DashScope exposes no last-frame for HappyHorse, so a continuous HappyHorse seam renders **without** the chain (or pick Seedance/Wan).
- `cut` → unchanged path (opening keyframe as first_frame/reference per current routing).

### Model support — VERIFIED against the live API
| Model | first+last contract | status |
|---|---|---|
| Seedance 2.0 | `content[]` first_frame/last_frame roles | ✅ Phase 1 |
| Wan 2.7 | `wan2.7-i2v` + `input.media:[{first_frame},{last_frame}]` | ✅ Phase 2 (verified, no migration) |
| HappyHorse 1.0 | i2v media is `first_frame`-only — rejects `last_frame` | ❌ not supported by DashScope |

(On Seedance/Wan, first/last is mutually exclusive with `reference_image`; identity is carried by the two keyframe stills, generated with character refs.)

### UI
- **Ending keyframe** surfaced where transitions are set (Step 5 + canvas inspector): generate/approve the ending still, same as the opening keyframe; for `continuous` show it as the **shared boundary** with the next shot.
- Canvas: show the boundary keyframe on the edge/handle between two continuous shots so the shared frame is visible.
- Render gating: a continuation shot is renderable when its required boundary keyframe(s) are `approved`.

## Phases (re-scoped after code audit)
- **Phase 1 — `continuous` on Seedance (NO migration):** `submitShotRender` successor lookup → when next shot is `continuous`, set `last_frame = next.keyframe`; extend `ShotRouteInput` + `routeShot` continuation branch; reuse Seedance's **already-proven** first+last (`buildSeedance2Content`). Reuses existing opening keyframes → no new column, no ending-keyframe generation. Lowest risk; seamless continuation on the default model.
- **Phase 2 — `continuous` on Wan: ✅ DONE.** Verified the DashScope contract live (`wan2.7-i2v` + media[first,last]); a continuous Wan seam maps to it. **HappyHorse: not possible** (DashScope rejects last_frame) — those seams render without the chain or use Seedance/Wan. No migration.
- **Phase 3 — `match_cut`: ✅ DONE.** Migration applied (`end_keyframe_*`); `endImagePrompt` in the storyboard schema + stored. Shipped: `POST /shots/[id]/end-keyframe` (ending still from `end_image_prompt`, conditioned on the shot's refs + its opening keyframe) + `approveEndKeyframe`; composition-echo opening keyframe (a `match_cut` shot's opening is conditioned on the PREDECESSOR's ending frame with a graphic-match directive, via the shared `shot-neighbors` narrative-order helper); successor-driven render pin extended so a shot whose successor match-cuts ends on its OWN ending keyframe (Seedance roles / Wan i2v media); UI to generate/approve the ending keyframe in Step 5 + the canvas inspector (shown only when `end_image_prompt` is set).

`cut` is unchanged throughout. Note the big shift from the first draft: `continuous` reuses the next shot's opening keyframe, so the ending-keyframe machinery is **only** needed for `match_cut`.

## Acceptance criteria
- [ ] A `continuous` boundary renders shot N ending and shot N+1 beginning on the **same generated still** (visually seamless at the cut).
- [ ] Renders remain parallel (no serial dependency introduced).
- [ ] Character identity preserved across the boundary (frames generated with refs; no `reference_image`/`first_frame` conflict error from Seedance).
- [ ] `cut` shots render exactly as before (no regression).
- [x] Ending keyframes only generated where needed (match_cut seams — shots with an `end_image_prompt`), not for every shot.
- [ ] (Phase 1) `continuous` works on Seedance (reusing proven first+last). (Phase 2) Wan + HappyHorse first+last branch built in `buildWanInput` + DashScope request format verified.
- [ ] `submitShotRender` correctly resolves the predecessor shot in narrative order (incl. across scene boundaries).
- [x] (Phase 3) `match_cut` N+1 opening visibly echoes N's ending framing with new content.

## Risks / open questions
- **Approval flow (continuous): resolved** — N+1's opening keyframe (already approved in the storyboard step) *is* the boundary. Nothing extra to generate or approve; N is simply pinned to end on it.
- **Motion vs boundary coherence:** shot N's `video_prompt` motion must plausibly end at N+1's opening composition. For a `continuous` seam the storyboard intends this, but verify the interpolation doesn't fight N's described motion. Mitigation: only auto-pin when the storyboard marked it `continuous`; user can override.
- **Seedance first/last vs reference_image exclusivity:** confirmed mutually exclusive — continuation shots drop `reference_image` and rely on identity baked into the keyframe stills (generated with refs). Verify identity holds without the explicit refs.
- **Successor readiness:** if the next shot's keyframe isn't approved yet, skip the pin and render normally (no blocking). Re-rendering N after the next keyframe exists applies the pin.
- **match_cut echo fidelity (Phase 3):** GPT Image 2 has no ControlNet/layout-lock; the composition echo is prompt-driven and approximate. Acceptable for an artistic cut.
- **Cost:** Phase 1 `continuous` adds **zero** extra keyframes (reuses existing). Only `match_cut` (Phase 3) adds +1 keyframe per match seam.

## UX notes to revisit (flagged 2026-06-18)
- **Two overlapping "follows previous" controls** on a shot: "Continue from previous shot" (`continuity_anchor` — keyframe-look anchoring) and "Transition from previous shot" (`transition` — render continuation). They can visibly contradict (e.g. Continue=OFF + Transition=Continuous), and the toggle only shows on non-first shots while the dropdown shows on all. Consider **merging/deriving**: e.g. `transition === 'continuous'` could imply/own the keyframe-anchor, or collapse both into one "how this shot follows the previous" control.
- **Transition is AI-recommended by default** (captured from the storyboard LLM per shot) — confirmed working. No change needed, just documented.

## References
- `src/lib/story-studio/model-routing.ts` (routeShot — add first/last mode)
- `src/lib/story-studio/submit-shot-render.ts` (assemble first/last + prev.end lookup)
- `src/app/api/story-studio/shots/[id]/keyframe/route.ts` (pattern for the new end-keyframe route)
- `src/lib/ai/ai-video-providers.ts` (buildSeedance2Content — first_frame/last_frame roles already exist)
- `docs/seedance-2.0-prompt-guide.md` (`@Image N as first/last frame constraint`)
- Wan first-last: https://www.alibabacloud.com/help/en/model-studio/image-to-video-by-first-and-last-frame-api-reference
