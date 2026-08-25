# Brainstorm: Seedance 2.0 Multi-Model Video Generation

**Date:** 2026-04-14
**Status:** Ready for planning

## What We're Building

Adding Seedance 2.0 (standard + fast) to the AI video generation page (`/dashboard/ai-videos`), supporting all modes:

1. **Text-to-video** — prompt only
2. **Image-to-video (first frame)** — single image as starting frame
3. **Image-to-video (first + last frame)** — start and end frame images
4. **Multimodal reference** — up to 9 images + 3 videos + 3 audio as references (the "omni" mode)

### Models
- `dreamina-seedance-2-0-260128` (standard)
- `dreamina-seedance-2-0-fast-260128` (fast, ~20% cheaper)

## Why This Approach

Seedance 2.0 is a major upgrade over 1.5 with multimodal reference inputs (video + audio refs are new). The `content[]` array API format is fundamentally different from 1.5's flat params, but the async task flow (submit → poll/webhook → download → reupload) is identical.

## Key Decisions

### 1. Mode Selection: Auto-detect from roles
- No explicit mode selector in the UI
- If user sets an image role to `first_frame` or `last_frame`, it's I2V mode
- If user uploads references with `reference_image`/`reference_video`/`reference_audio` roles, it's multimodal mode
- Text-only prompt = T2V mode
- **Constraint:** first/last frame and multimodal reference are mutually exclusive per API

### 2. Upload UX: Single drop zone
- One drag-and-drop area that accepts images, videos, and audio
- Auto-detect file type and assign default role (`reference_image`, `reference_video`, `reference_audio`)
- User can change role (e.g., mark an image as `first_frame` or `last_frame`)
- Show upload counts: "Images: 2/9 | Videos: 1/3 | Audio: 0/3"
- Validation: enforce max counts, file size limits, video duration limits (each ≤15s, total ≤15s)

### 3. Provider Architecture: Extend existing BytePlus provider
- Same endpoint: `https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks`
- Same auth (Cookie-based)
- Add `buildSeedance2Content()` adapter function that builds the `content[]` array
- Conditional in submit function: if model is seedance-2.0, use content array; else use flat params

### 4. Webhook: Reuse existing endpoint
- Extend `/api/webhook/byteplus-video` to handle Seedance 2.0 callbacks
- Test to verify response format is compatible before relying on it

### 5. Credit Pricing: Unified rate for now
- Same as other models: 1 cr/s (720p), 2 cr/s (1080p — though 2.0 doesn't support 1080p)
- Effectively always 1 cr/s since max resolution is 720p
- Revisit pricing after testing actual costs

### 6. Both variants visible in UI
- Standard and Fast as separate model tab entries (like wan2.7-t2v / wan2.7-i2v)
- Fast is cheaper and faster but potentially lower quality

## API Parameter Mapping

| Parameter | Value/Range | Notes |
|-----------|------------|-------|
| `model` | `dreamina-seedance-2-0-260128` / `dreamina-seedance-2-0-fast-260128` | |
| `content` | `object[]` | Text + images + videos + audio with typed roles |
| `ratio` | `16:9`, `4:3`, `1:1`, `3:4`, `9:16`, `21:9`, `adaptive` | Default: `adaptive` |
| `duration` | 4-15 (int) or `-1` (smart) | Wider than 1.5 (4-12) |
| `resolution` | `720p` | Hardcode to 720p only (no 480p, no 1080p) |
| `generate_audio` | boolean | Default: true |
| `watermark` | boolean | Default: false (we always set false) |
| `return_last_frame` | boolean | New — for chaining videos |
| `callback_url` | string | Reuse existing webhook URL |
| `seed` | int | For reproducibility |
| `camera_fixed` | N/A | NOT supported for 2.0 |
| `safety_identifier` | string | Hash of user ID for abuse detection |

## Content Array Roles

```typescript
// Text prompt
{ type: "text", text: "prompt" }

// First frame (I2V mode)
{ type: "image_url", image_url: { url: "..." }, role: "first_frame" }

// Last frame (I2V mode)
{ type: "image_url", image_url: { url: "..." }, role: "last_frame" }

// Reference image (omni mode, up to 9)
{ type: "image_url", image_url: { url: "..." }, role: "reference_image" }

// Reference video (omni mode, up to 3)
{ type: "video_url", video_url: { url: "..." }, role: "reference_video" }

// Reference audio (omni mode, up to 3)
{ type: "audio_url", audio_url: { url: "..." }, role: "reference_audio" }
```

## Input Constraints

| Type | Max Count | Formats | Size Limit | Other |
|------|-----------|---------|------------|-------|
| Images | 9 (reference) or 1-2 (first/last frame) | jpeg, png, webp, bmp | <30MB each | Aspect ratio 0.4-2.5, 300-6000px |
| Videos | 3 | mp4, mov (H.264/H.265) | <50MB each | 2-15s each, total ≤15s, 480p/720p, 24-60fps |
| Audio | 3 | wav, mp3 | <15MB each | 2-15s each, total ≤15s |
| Request body | — | — | <64MB total | Don't base64 large files |

**Important:** Audio cannot be input alone — at least one image or video required.
**Important:** Real faces NOT supported in multimodal reference mode (omni). Seedance-generated face videos from last 30 days are trusted.

## Differences from Existing Models

### vs Seedance 1.5 (hidden)
- Content array instead of flat `firstFrameUrl`/`lastFrameUrl`
- Video + audio reference inputs (new)
- Max 720p (no 1080p)
- Duration up to 15s (was 12s)
- `21:9` ratio added
- ~3x more expensive from BytePlus
- No `camera_fixed` support
- `return_last_frame` for video chaining (new)

### vs Wan 2.7
- BytePlus provider (Cookie auth) vs DashScope (Bearer auth)
- Webhook support vs polling-only
- Different content array format
- Different resolution naming (lowercase `720p` vs uppercase `720P`)

## Open Questions

_None — all key decisions resolved._

## Files Likely Affected

- `src/lib/ai/ai-video-models.ts` — add 2 new model configs
- `src/lib/ai/byteplus-provider.ts` (or new file) — content array builder + submit logic
- `src/components/ai-videos/VideoGeneratorForm.tsx` — reference upload UI
- `src/components/ai-videos/ModelTabSelector.tsx` — new model tabs
- `src/app/api/ai-videos/route.ts` — handle new model in POST
- `src/app/api/webhook/byteplus-video/route.ts` — verify compatibility
- `src/app/api/ai-videos/upload-audio/route.ts` — may need to extend for video uploads too
