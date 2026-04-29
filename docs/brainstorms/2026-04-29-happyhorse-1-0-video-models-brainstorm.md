# Brainstorm: HappyHorse 1.0 Video Models Integration

**Date:** 2026-04-29
**Status:** Ready for planning

---

## What We're Building

Add all four HappyHorse 1.0 video model variants from DashScope to the AI video section:

| Variant | Model ID (confirmed) | Parameters | Status |
|---------|---------------------|------------|--------|
| Text-to-video | `happyhorse-1.0-t2v` | resolution, ratio, duration | Active |
| Image-to-video | `happyhorse-1.0-i2v` | resolution, duration (no ratio — derived from image) | Active |
| Reference-to-video | `happyhorse-1.0-r2v` | resolution, ratio, duration | Active |
| Video editing | `happyhorse-1.0-video-edit` | resolution only (no ratio, no duration) | `hidden: true` |

HappyHorse uses the **same DashScope endpoint** and **same async task pattern** as Wan 2.7. All model IDs confirmed from official DashScope curl examples.

---

## Input Format (confirmed from curl examples)

### T2V
```json
{
  "model": "happyhorse-1.0-t2v",
  "input": { "prompt": "..." },
  "parameters": { "resolution": "720P", "ratio": "16:9", "duration": 5 }
}
```

### I2V
```json
{
  "model": "happyhorse-1.0-i2v",
  "input": {
    "prompt": "...",
    "media": [{ "type": "first_frame", "url": "..." }]
  },
  "parameters": { "resolution": "720P", "duration": 5 }
}
```
Note: **no `ratio`** — DashScope derives it from the input image.

### R2V
```json
{
  "model": "happyhorse-1.0-r2v",
  "input": {
    "prompt": "...",
    "media": [
      { "type": "reference_image", "url": "..." },
      { "type": "reference_image", "url": "..." }
    ]
  },
  "parameters": { "resolution": "720P", "ratio": "16:9", "duration": 5 }
}
```
Note: Supports **multiple reference images** (characters, props, etc.). Same `media[]` structure as `wan2.7-r2v`.

### Video editing (`hidden: true`)
```json
{
  "model": "happyhorse-1.0-video-edit",
  "input": {
    "prompt": "...",
    "media": [
      { "type": "video", "url": "..." },
      { "type": "reference_image", "url": "..." }
    ]
  },
  "parameters": { "resolution": "720P" }
}
```
Note: **No `ratio` or `duration`**. Requires an input video URL + optional reference images. Deferred to future PR.

---

## Why This Approach

### Extend the existing DashScope provider (minimal change)

HappyHorse's request format is **identical to Wan 2.7** — same `media[]` structure for I2V and R2V, same parameter field names. The existing `buildWanInput` already handles `first_frame` and `reference_image` media types for Wan. This means:

1. **Extend `WanModel` type** in `dashscope-video-provider.ts` — add the 4 new model IDs to the union
2. **Add model configs** to `AI_VIDEO_MODELS` — same shape as `wan2.7-*` entries
3. **New DB migration** — update `ai_video_generations_model_check` constraint
4. **No changes** to `submitWanJob`, `pollWanJob`, `buildWanOptions`, or the API route

The only code difference is that `happyhorse-1.0-video-edit` has no `duration` or `ratio` — `buildWanOptions` and `buildWanInput` need to handle missing/undefined params gracefully (they likely already do).

---

## Key Decisions

### 1. Audio handling
HappyHorse generates audio natively — no opt-in toggle in any example. No `generateAudio` option in model config (same pattern as Wan 2.7).

### 2. `WanModel` type name
Keep `WanModel` name for now, add a comment noting it covers all DashScope video models. Rename in a future refactor PR — out of scope here.

### 3. Video editing entry
Add `happyhorse-1.0-video-edit` to `AI_VIDEO_MODELS` with `hidden: true` and `comingSoon: true` (or equivalent). No UI or backend implementation needed yet. The config acts as a placeholder.

### 4. I2V uses `first_frame` media type
Same structure as `wan2.7-i2v`. Reuse the existing image upload UI path — no new component needed.

### 5. R2V uses `reference_image` media type
Same structure as `wan2.7-r2v`. Reuse the existing R2V form path with multi-reference image upload.

### 6. `promptExtend` / `prompt_extend`
None of the HappyHorse curl examples include `prompt_extend`. **Omit from model config** — DashScope may not support it for these models.

---

## Files to Change

| File | Change |
|------|--------|
| `src/lib/ai/ai-video-models.ts` | Add 4 entries to `AI_VIDEO_MODELS`, update `MODEL_LABELS` |
| `src/lib/ai/dashscope-video-provider.ts` | Extend `WanModel` union type with 4 new model IDs |
| `supabase/migrations/YYYYMMDD_add_happyhorse_models.sql` | Update `ai_video_generations_model_check` constraint |

No changes needed to: API route, polling logic, drain logic, webhook handler, or UI form components.

---

## Parameters Summary

| Model | ratio | duration | resolution |
|-------|-------|----------|------------|
| `happyhorse-1.0-t2v` | ✅ 16:9, 9:16, 1:1, 4:3, 3:4 | ✅ (range TBC, example: 5s) | 720P (1080P TBC) |
| `happyhorse-1.0-i2v` | ❌ derived from image | ✅ (range TBC) | 720P (1080P TBC) |
| `happyhorse-1.0-r2v` | ✅ | ✅ | 720P (1080P TBC) |
| `happyhorse-1.0-video-edit` | ❌ | ❌ | 720P only (TBC) |

---

## Resolved Questions

- **All model IDs**: Confirmed (`t2v`, `i2v`, `r2v`, `video-edit`)
- **Input format**: Identical to Wan 2.7 — same `media[]` structure, no new builder logic needed
- **Audio**: Native, no toggle
- **Video editing scope**: `hidden: true` placeholder only
- **promptExtend**: Not present in any example — omit from config
- **Implementation approach**: Extend existing DashScope provider, not a new file

## Remaining Open Questions (verify at implementation time)

- Duration range for HappyHorse (min/max) — use 2–15 as conservative default, match Wan 2.7
- Whether 1080P is supported — start with 720P only, add 1080P once confirmed
- Ratio choices for T2V/R2V — start with Wan 2.7's set (`16:9`, `4:3`, `1:1`, `3:4`, `9:16`)
