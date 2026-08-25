# Multi-Model Video Generation (Wan 2.7 + Seedance)

**Date:** 2026-04-04
**Status:** Brainstorm complete

## What We're Building

Add Wan 2.7 video generation models alongside Seedance 1.5 in the AI Videos page (`/dashboard/ai-videos`). Users will be able to choose between multiple models and modes via tabs at the top of the generation form.

### Models & Modes

| Tab | Model ID | Provider | Description |
|-----|----------|----------|-------------|
| Seedance 1.5 | `seedance-1-5` | BytePlus ModelArk | Current default. Swap-frame, webhook, queue infrastructure. |
| Wan T2V | `wan2.7-t2v` | DashScope (Alibaba) | Text-to-video. Multi-shot support, native audio, up to 15s. |
| Wan I2V | `wan2.7-i2v` | DashScope (Alibaba) | Image-to-video. Upload image OR pick from AI Images library. |
| Wan R2V | `wan2.7-r2v` | DashScope (Alibaba) | Reference-to-video. Multi-reference (image+video+voice). Character consistency. |
| ~~Wan VideoEdit~~ | `wan2.7-videoedit` | DashScope (Alibaba) | **DEFERRED** — API docs not published yet (model in catalog but no API reference). Add when docs available. |

### API Details

**Endpoint:** `POST https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis`
**Auth:** `Authorization: Bearer $DASHSCOPE_API_KEY` + `X-DashScope-Async: enable`
**Task flow:** POST creates task -> poll `GET /api/v1/tasks/{task_id}` -> download video_url (expires 24h)

**Known parameters (from wan2.6, likely same for 2.7):**
- `size`: `"1280*720"`, `"1920*1080"` etc.
- `duration`: 2-15 seconds
- `prompt_extend`: boolean (LLM rewrites prompt)
- `shot_type`: `"single"` | `"multi"` (for T2V)
- `audio`: boolean (native audio generation)

**Note:** Wan 2.7 launched 2026-04-03. Full API specs stored at `docs/reference/wan2.7-api-specs.md`.

**Key wan2.7 API differences from wan2.6:**
- Uses `resolution` + `ratio` instead of `size` (e.g., `"resolution": "720P", "ratio": "16:9"`)
- `shot_type` param removed — describe shots in prompt text instead
- Prompt limit increased to 5,000 chars (from 1,500)
- HTTP only (no SDK support yet)

## Why This Approach

### Model tabs at top
- Clear visual separation between models
- Each tab can show mode-specific form fields (e.g., I2V shows image upload, R2V shows reference uploads)
- Users can quickly switch without losing context
- Matches common UI pattern (like Replicate, fal.ai model selectors)

### Keep both providers
- Seedance has mature infrastructure: webhook callbacks, multi-account key rotation, global queue, swap-frame pipeline
- Wan offers unique capabilities: R2V character consistency, VideoEdit, multi-shot, native audio
- Different pricing tiers give users choice
- Redundancy if one provider has downtime

## Key Decisions

1. **UI: Model tabs** — Tabs at top of the generation form: `Seedance 1.5 | Wan T2V | Wan I2V | Wan R2V | Wan VideoEdit`
2. **Both providers kept** — Seedance for its existing infrastructure, Wan for new capabilities
3. **I2V source image** — Upload + pick from AI Images library (cross-feature integration)
4. **R2V: Full support** — Multi-reference upload (images + videos + voice audio) in V1
5. **VideoEdit input** — Upload video file OR pick from video generation history
6. **Per-model pricing** — Different credit costs per model, reflecting actual API costs
7. **Cost shown before generate** — Display estimated credit cost in the form before user clicks Generate
8. **History filtering** — Filter chips above history panel: All | Seedance | Wan T2V | Wan I2V | Wan R2V | VideoEdit
9. **Multi-shot toggle** — Exposed in Wan T2V form as a toggle (sets `shot_type: "multi"`)

## Pricing Reference

| Model | 720p 5s | 720p 10s | 1080p 5s | 1080p 10s |
|-------|---------|----------|----------|-----------|
| Seedance 1.5 (no audio) | $0.13 | $0.13 | $0.29 | $0.29 |
| Seedance 1.5 (with audio) | $0.26 | $0.26 | $0.58 | $0.59 |
| Wan 2.6 (DashScope) | $0.50 | $1.00 | $0.75 | $1.50 |

Seedance is ~4-8x cheaper. Wan 2.7 pricing TBD (likely similar to 2.6).

## Architecture Considerations

### Database
- `ai_video_generations.model` CHECK constraint needs expanding for new model IDs
- Add `provider` column or derive from model ID
- R2V needs `reference_urls` (JSONB array) for multi-reference tracking
- VideoEdit needs `source_video_url` or `source_video_id` field

### API Layer
- New provider module: `src/lib/ai/dashscope-video-provider.ts` (async task submit + poll)
- Existing route (`/api/ai-videos/route.ts`) needs model-based routing to correct provider
- DashScope uses different poll endpoint (`GET /api/v1/tasks/{task_id}`) vs BytePlus
- No webhook support from DashScope — polling only

### Storage & SSRF
- DashScope video URLs expire in 24h (same pattern as BytePlus CDN)
- Reupload cron handles Supabase persistence
- SSRF allowlist needs `dashscope-intl.aliyuncs.com` and any CDN domains DashScope uses

### Credit Billing
- Per-model credit cost formulas in `ai-video-models.ts`
- Cost preview calculation on the client before submission
- Same upfront deduction + refund-on-failure pattern

## Open Questions

1. **Wan 2.7 actual API parameters** — Docs not published yet. Need to test each model ID against the DashScope endpoint to confirm supported params (size, duration, audio, shot_type). May need to fall back to wan2.6 params.
2. **R2V voice reference format** — What audio formats/durations does wan2.7-r2v accept for voice reference? Need API testing.
3. **VideoEdit input constraints** — Max video file size? Supported formats? Duration limits for source video?
4. **Wan concurrency limits** — DashScope may have per-account concurrent task limits. Need to check/test.
5. **Enhance prompt compatibility** — Current enhance-prompt is tuned for Seedance. Need separate enhancement logic for Wan prompts?

## Scope Summary

**In scope (V1):**
- Model tab selector UI (5 tabs)
- Wan T2V with multi-shot toggle + audio toggle
- Wan I2V with image upload + AI Images picker
- Wan R2V with multi-reference upload (images, videos, voice)
- Wan VideoEdit with video upload + history picker
- Per-model credit pricing with cost preview
- History panel filter chips
- DashScope async provider (submit + poll)
- DB schema updates for new models

**Out of scope (V1):**
- Wan webhook integration (polling only)
- Wan global queue management (simpler — DashScope handles queuing)
- Wan swap-frame pipeline
- Wan multi-account key rotation (single DASHSCOPE_API_KEY for now)
