---
title: "GPT Image 2 via OpenRouter — Timeout Tuning, DB Migration & Batch Limits"
date: 2026-04-22
category: integration-issues
tags:
  - openrouter
  - gpt-image-2
  - timeout
  - streaming
  - database-schema
  - ai-images
  - reference-images
  - base64
  - quality-parameter
affected_components:
  - src/app/api/ai-images/route.ts
  - src/lib/ai/openrouter.ts
  - src/lib/ai/gpt-image.ts
  - src/lib/ai/image-storage.ts
  - src/lib/ai/ai-image-models.ts
  - supabase/migrations-archive/20260422_add_model_to_ai_image_generations.sql
severity: high
root_cause_type: provider-latency-mismatch
---

# GPT Image 2 via OpenRouter — Timeout Tuning, DB Migration & Batch Limits

## Problem

Adding `openai/gpt-5.4-image-2` (via OpenRouter) as a second image generation model on `/dashboard/ai-images` failed silently — every generation attempt timed out with "Failed to generate image after 3 attempts. The operation was aborted due to timeout".

## Symptoms

- Shimmer placeholder appears, spins for ~4.5 minutes, then shows error
- DB row stuck in `processing` status indefinitely (no update to `completed` or `failed`)
- Console shows 500 Internal Server Error on POST `/api/ai-images`
- Credit deducted but never refunded (function died before refund logic)

## Root Cause

**Three layered issues:**

### 1. OpenRouter GPT Image 2 takes 60-130s per image

Even "low" quality with a trivial prompt ("A red dot") takes **125 seconds** on OpenRouter. The existing 90s `AbortSignal.timeout` kills the fetch before the response body arrives.

OpenRouter sends HTTP 200 immediately, then streams whitespace keep-alive bytes while GPT Image 2 generates. The actual JSON body (with base64 image data) arrives only after generation completes. `AbortSignal.timeout` counts from `fetch()` call, NOT from body start — keep-alive bytes don't reset the timer.

### 2. Retry logic amplifies the problem

Original code: `MAX_RETRIES = 3` with 90s timeout each = **270s total** before failing. Each retry was doomed to timeout identically. For GPT Image 2, a single long attempt is better than multiple short ones.

### 3. Missing DB columns

The `ai_image_generations` table had no `model` or `quality` columns. Inserting rows with these fields caused a 500 error before any generation attempt.

## Solution

### Timeout tuning per model (openrouter.ts)

```typescript
const isGptImage = model === GPT_IMAGE_2_OPENROUTER_MODEL
const timeoutMs = timeoutOverride ?? (isGptImage ? 270_000 : 90_000)   // 270s for GPT Image 2 (observed p99 ~164s), 90s for Gemini
const maxRetries = retriesOverride ?? (isGptImage ? 2 : MAX_RETRIES)   // 2 retries for GPT (502s come back fast, worth retrying once)
```

**Why 270s and 2 attempts?** The original tuning here was 280s with a single attempt. It is now 270s with 2, because the failures worth retrying (OpenRouter 502s) come back in seconds — a retry does not buy a second full 270s of wall clock. Both are per-call overridable (`timeoutMs` / `maxRetries` on `ImageGenOptions`), because inside an agent chat turn the image call is not the whole request and the caller knows how much of the 300s budget is left.

### Vercel maxDuration (route.ts)

```typescript
export const maxDuration = 300  // GPT Image 2 via OpenRouter takes 60-130s per image
```

### Batch limit (route.ts)

```typescript
const maxBatch = maxBatchFor(model as ImageModelId)  // ai-image-models.ts — GPT Image 2: 1 per request
const batchCount = Math.min(Math.max(Math.floor(count), 1), maxBatch)
```

A single GPT Image 2 generation fills the entire time budget. Batching 4 images would require 500s+ — impossible even with 300s maxDuration.

### DB migration

```sql
ALTER TABLE ai_image_generations
  ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT 'seedream-5-0-260128';
ALTER TABLE ai_image_generations
  ADD COLUMN IF NOT EXISTS quality TEXT
  CHECK (quality IS NULL OR quality IN ('low', 'medium', 'high'));
-- Expanded size CHECK to include GPT sizes: 1024x1536, 1536x1024
```

### New files

- **`gpt-image.ts`**: Provider wrapper — calls `callOpenRouterImageGen` with GPT model, validates base64 response (mimeType allowlist + magic-byte check), returns `{ buffer, contentType }`.
- **`image-storage.ts`**: Shared Supabase upload utility used by both Seedream (post-download) and GPT Image 2 (post-base64-decode) paths.

### Signature refactor (backwards-compatible)

```typescript
// Old callers still work (string = aspectRatio)
callOpenRouterImageGen(prompt, '9:16')

// New callers pass options object
callOpenRouterImageGen(prompt, {
  model: GPT_IMAGE_2_OPENROUTER_MODEL,
  quality: 'medium',
  aspectRatio: '1:1',   // `size` was removed 2026-04-29 — OpenRouter silently ignored it
})
```

## Reference Image Support (base64 data URIs)

GPT Image 2 supports up to **10 input images** per request for img2img editing/style transfer.

**Critical**: Images must be sent as **base64 data URIs** (`data:image/png;base64,...`), NOT as URLs. OpenAI cannot download from Supabase — returns 400 "Error while downloading".

### How it works

1. User uploads reference images via `/api/ai-images/upload-reference` → stored in Supabase `ai-generated-images` bucket
2. On generation, API route downloads each reference from Supabase → converts to base64 server-side
3. Base64 images injected as `image_url` content parts in the OpenRouter messages array, before the text prompt:

```typescript
contentParts.push({
  type: 'image_url',
  image_url: { url: `data:${ref.mimeType};base64,${ref.base64}` },
})
```

### Limits

| Constraint | GPT Image 2 | Seedream |
|-----------|-------------|----------|
| Max references | 10 (OpenAI limit) | 14 |
| Upload size | 4.5MB/file (Vercel hard limit) | 4.5MB/file |
| Formats | JPEG, PNG, WebP | JPEG, PNG, WebP |
| How sent | Base64 data URIs in messages | URLs in `image` body field |

### Quality parameter

The `quality` param (low/medium/high) controls **rendering fidelity** — detail sharpness, texture quality, text accuracy — NOT resolution. Resolution is controlled by `size`.

| Quality | Use case | Text rendering |
|---------|---------|---------------|
| Low | Drafts, rapid prototyping | Poor — often garbled |
| Medium | Everyday use, iteration | Good |
| High | Production, infographics, text-heavy | Best — sharpest |

### Verified test matrix (all pass)

| Quality | Size | Ref Image | Time | Status |
|---------|------|-----------|------|--------|
| Low | 1024x1024 | No | 164s | ✅ |
| Medium | 1024x1024 | No | 155s | ✅ |
| High | 1024x1024 | No | 158s | ✅ |
| Low | 1024x1536 | No | 143s | ✅ |
| Low | 1536x1024 | No | 149s | ✅ |
| Low | 1024x1024 | Yes | 155s | ✅ |
| Low | 1024x1536 | Yes | 201s | ✅ |
| High | 1536x1024 | Yes | 199s | ✅ |

Reference images add ~40-50s to generation time. All within the 270s timeout.

### Content policy refusals

GPT Image 2 refuses certain prompts (e.g., real political figures in sensitive contexts). When this happens, the model returns text instead of an image. The error message now surfaces the actual refusal reason from `message.refusal` or `message.content` to the user, instead of the generic "No image data in OpenRouter response".

## Key Insight: AbortSignal.timeout Semantics

`AbortSignal.timeout(ms)` starts counting from the `fetch()` call. It does **not** reset when:
- HTTP 200 response headers arrive
- Keep-alive bytes (whitespace) are received
- The response body starts streaming

This means for providers that return 200 immediately but take 60-130s to deliver the body, the timeout must cover the **entire duration** from fetch start to body completion.

## Prevention

1. **Benchmark actual API response times** before setting timeouts — don't assume similar providers have similar latency. Use `curl --max-time -w "%{time_total}s"` with production-like prompts.
2. **Calculate retry impact**: `retries × timeout` must fit within Vercel maxDuration *for the failure modes that actually spend the timeout*. Prefer few long attempts over many short ones — the GPT path allows 2 × 270s against a 300s budget only because its retryable failure (an OpenRouter 502) returns in seconds, so the real wall clock is one long attempt plus change. If a slow provider's retryable failures were also slow, this config would be a hard overrun.
3. **Run DB migrations before testing** — verify columns exist by querying the live table, not just reading migration files.
4. **Validate batch assumptions per provider**: 4 concurrent images works for Seedream (~15s each) but not GPT Image 2 (~125s each).

## Related Documentation

- Plan: `docs/plans/2026-04-22-feat-gpt-image-2-ai-images-model-plan.md`
- Brainstorm: `docs/brainstorms/2026-04-22-gpt-image-2-ai-images-integration-brainstorm.md`
- Seedream implementation: `docs/solutions/integration-issues/byteplus-seedream-ai-image-studio-implementation.md`
- Prior timeout issue: `docs/solutions/performance-issues/retry-amplification-timeout-enhance-prompt.md`
- OpenRouter model format: `docs/solutions/integration-issues/openrouter-model-format-mismatch.md`
