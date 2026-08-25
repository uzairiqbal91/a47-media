---
title: "Seedream 5.0 Reference Image Parameter: image_urls Silently Ignored, image Array Works"
date: 2026-03-30
category: integration-issues
tags: [seedream-5-0, reference-images, byteplus-api, parameter-format, silent-failure]
severity: high
component: AI Image Generator (src/app/api/ai-images/route.ts, src/lib/ai/ai-image-models.ts)
symptoms:
  - Reference images accepted by API (200 response) but silently ignored in output
  - image_urls parameter silently dropped by Seedream 5.0
  - Generated images show no influence from reference images
  - Model quality degraded after accidental endpoint ID change
root_cause: |
  BytePlus Seedream 5.0 only recognizes reference images via `image: [array]`.
  The `image_urls: [array]` parameter is silently ignored despite third-party docs claiming it works.
  Additionally, negative_prompt is not supported and model endpoint IDs differ from model names.
---

# Seedream 5.0 Reference Image Parameter: Silent Ignore

## Problem

Reference images uploaded by users were not influencing generated output. The API returned HTTP 200 for all parameter formats, making the issue invisible from error logs. Users reported poor results when using reference images for style transfer and character consistency.

## Investigation

1. **Third-party docs claimed `image_urls: [array]`** — Multiple sources (apiyi, evolink, aimlapi) documented this as the correct format for up to 14 reference images.

2. **Created test script with 5 parameter formats:**
   - `image_urls: [url1, url2]` — documented format
   - `image: [url1, url2]` — array in legacy field
   - `image: "url1"` — single string (original working format)
   - `image_urls + image` combined
   - No reference (baseline)

3. **All 5 returned HTTP 200** — BytePlus API accepts unknown parameters without validation errors. No way to detect the issue from response codes.

4. **Visual comparison revealed the answer** — Only `image: [array]` produced output that visually matched the reference images. All other formats produced generic output identical to the no-reference baseline.

5. **Secondary discovery: Model ID regression** — `SEEDREAM_MODEL` was changed from `seedream-5-0-260128` to `ep-20260327150625-hdf7h` (a custom endpoint ID), causing quality degradation.

6. **Tertiary discovery: `negative_prompt` unsupported** — Not in official parameter list, silently ignored. Official params: `model`, `prompt`, `image`, `size`, `response_format`, `watermark`, `sequential_image_generation`, `stream`.

## Root Cause

BytePlus API silently accepts and ignores unknown request body fields. The `image_urls` parameter name from third-party documentation is incorrect for the direct BytePlus ModelArk endpoint. The actual parameter is `image`, which accepts both a single URL string and an array of URL strings.

## Solution

### Parameter Fix (`src/app/api/ai-images/route.ts`)

```typescript
// WRONG — silently ignored, no error
...(referenceImageUrls?.length > 0 ? { image_urls: referenceImageUrls } : {})

// CORRECT — actually influences output
...(referenceImageUrls?.length > 0 ? { image: referenceImageUrls } : {})
```

### Model ID Revert (`src/lib/ai/ai-image-models.ts`)

```typescript
// WRONG — custom endpoint, lower quality
export const SEEDREAM_MODEL = 'ep-20260327150625-hdf7h'

// CORRECT — official model name
export const SEEDREAM_MODEL = 'seedream-5-0-260128'
```

### Seedance Model Revert (`src/lib/ai/ai-video-models.ts`)

```typescript
// WRONG
modelId: 'ep-20260327151345-cgh2r'

// CORRECT
modelId: 'seedance-1-5-pro-251215'
```

### UI Changes

- **Hidden negative prompt field** — Not supported by Seedream 5.0
- **Enhance prompt preview** — Shows diff with accept/dismiss instead of auto-replacing user's prompt

## Key Insight: BytePlus Silent Parameter Acceptance

BytePlus ModelArk API does NOT validate request body field names. Any unknown field is silently ignored with a 200 response. This means:

- You cannot rely on HTTP status codes to verify parameter correctness
- Visual output comparison is the only reliable way to verify reference images are being used
- Third-party documentation may reference wrapper API parameter names that differ from the direct BytePlus endpoint

## Supported Parameters (Seedream 5.0, Direct BytePlus Endpoint)

| Parameter | Type | Description |
|-----------|------|-------------|
| `model` | string | Model ID (e.g., `seedream-5-0-260128`) |
| `prompt` | string | Text description |
| `image` | string or string[] | Reference image URL(s), max 14 |
| `size` | string | Output size (e.g., `"2K"`) |
| `response_format` | string | `"url"` or `"b64_json"` |
| `watermark` | boolean | Add watermark |
| `sequential_image_generation` | string | `"disabled"` |
| `stream` | boolean | Stream response |

**NOT supported:** `image_urls`, `negative_prompt`, `aspect_ratio`, `ratio`, `quality`, `n`

## Prevention

1. **Always test with visual output comparison** when integrating image generation APIs — HTTP 200 does not mean parameters were used
2. **Use official model name strings** (`seedream-5-0-260128`), not custom endpoint IDs (`ep-*`)
3. **Verify parameter names against the direct API**, not third-party wrappers that may rename fields
4. **Add debug logging** that logs the full request body to catch parameter format issues early

## Related Documentation

- [Seedream 5.0 Size/Ratio Parameter Format](seedream-5-0-size-keyword-ratio-parameter-format.md) — `size: "2K"` required, not dimensions
- [Seedream 5.0 Negative Prompt Text Hallucination](seedream-5-0-negative-prompt-text-hallucination-workaround.md) — negative_prompt ignored
- [Seedance Reference Image Undocumented Behavior](seedance-reference-image-undocumented-api-behavior.md) — similar silent-ignore pattern
- [AI Image Studio Implementation](byteplus-seedream-ai-image-studio-implementation.md) — full integration guide
- [AI Image Studio PR #121 P1/P2 Fixes](../code-review/ai-image-studio-pr121-p1-p2-fixes.md) — SSRF, rate limit fixes
