---
title: "OpenRouter GPT Image 2 size parameter silently ignored — use aspect_ratio in image_config"
date: 2026-04-29
category: integration-issues
tags:
  - openrouter
  - gpt-image-2
  - image-generation
  - aspect-ratio
  - db-constraint
  - migration
severity: high
component:
  - src/lib/ai/openrouter.ts
  - src/lib/ai/ai-image-models.ts
  - src/lib/ai/gpt-image.ts
  - src/app/api/ai-images/route.ts
  - src/components/ai-images/AiImageStudio.tsx
  - supabase/migrations-archive/20260428_gpt_image_aspect_ratio_sizes.sql
symptoms:
  - "All GPT Image 2 generations returned 1024x1024 squares regardless of user-selected size"
  - "No error thrown — size parameter silently dropped by OpenRouter proxy layer"
  - "DB constraint ai_image_generations_size_check rejected new aspect ratio string values on insert (500)"
root_cause: "OpenRouter is a normalizing proxy that strips OpenAI-native size: '1024x1536' from image_config. Requires its own image_config: { aspect_ratio: '9:16', image_size: '2K' } format instead."
fix: "Replace size with aspect_ratio + image_size in image_config for GPT Image 2. Switch UI/types from pixel sizes to aspect ratio strings. Update DB CHECK constraint to include new values — and query live data first to catch undocumented legacy rows."
verified: true
---

# OpenRouter GPT Image 2: `size` silently ignored — use `aspect_ratio` in `image_config`

## What Failed

OpenRouter's GPT Image 2 integration silently ignored the `size` parameter. All generations returned 1024x1024 squares regardless of user selection. No error, no warning — HTTP 200 with a valid image, just wrong dimensions.

**Code sending this (broken):**
```typescript
image_config: { size: '1024x1536', quality: 'medium' }
// OpenRouter strips `size` silently → always returns 1024x1024
```

**Secondary failure**: When fixing the DB, the `ALTER TABLE ADD CONSTRAINT` failed with:
> `check constraint "ai_image_generations_size_check" of relation "ai_image_generations" is violated by some row`

The DB contained rows with `720x1440` and `1440x720` that had never appeared in application code — written by an earlier integration and not tracked in migrations.

## Root Cause

OpenRouter is a **normalizing proxy**, not a transparent passthrough. It strips provider-specific parameters during request normalization. OpenAI's native `size` parameter is not forwarded.

| What you want | OpenAI param (stripped) | OpenRouter param (correct) |
|---|---|---|
| Image dimensions | `size: '1024x1536'` | `image_config: { aspect_ratio: '9:16' }` |
| Resolution tier | (implicit in size) | `image_config: { image_size: '2K' }` |
| Quality | (same field name) | `image_config: { quality: 'medium' }` |

The pattern `image_config: { size: ... }` looks correct but is ignored — OpenRouter expects `aspect_ratio`, not `size`, inside `image_config`.

## Working Solution

### 1. `src/lib/ai/openrouter.ts` — Core fix

Remove `size` from `ImageGenOptions`. Both Gemini and GPT Image 2 now share `aspectRatio`. Fix `image_config` construction:

```typescript
// BEFORE (broken):
interface ImageGenOptions {
  aspectRatio?: string     // Gemini-specific
  size?: string            // GPT Image 2 — silently ignored by OpenRouter
  quality?: 'low' | 'medium' | 'high'
}

const imageConfig = model === GPT_IMAGE_2_OPENROUTER_MODEL
  ? { ...(size && { size }), ...(quality && { quality }) }  // ← size dropped
  : { aspect_ratio: aspectRatio }

// AFTER (working):
interface ImageGenOptions {
  aspectRatio?: string     // Both Gemini and GPT Image 2
  quality?: 'low' | 'medium' | 'high'
}

const imageConfig = model === GPT_IMAGE_2_OPENROUTER_MODEL
  ? { aspect_ratio: aspectRatio, image_size: '2K' as const, ...(quality && { quality }) }
  : { aspect_ratio: aspectRatio }
```

### 2. `src/lib/ai/ai-image-models.ts` — Types and constants

```typescript
// BEFORE:
type GptImage2Size = '1024x1024' | '1024x1536' | '1536x1024'
const GPT_IMAGE_2_SIZES = {
  '1024x1024': 'Square (1024×1024)',
  '1024x1536': 'Portrait (1024×1536)',
  '1536x1024': 'Landscape (1536×1024)',
}
const VALID_GPT_SIZES = ['1024x1024', '1024x1536', '1536x1024'] as const

// AFTER:
type GptImage2Size = '1:1' | '9:16' | '16:9'
const GPT_IMAGE_2_SIZES = {
  '1:1':  'Square (1:1)',
  '9:16': 'Portrait (9:16)',
  '16:9': 'Landscape (16:9)',
}
const VALID_GPT_SIZES = ['1:1', '9:16', '16:9'] as const
```

`ImageSize` union — extend additively (keep old values for existing DB rows):
```typescript
type ImageSize =
  | '2K'                    // Seedream
  | '1:1' | '9:16' | '16:9' // GPT Image 2 (new)
  | '1024x1024' | '1024x1536' | '1536x1024'  // legacy
  | '720x1440'  | '1440x720'                 // undocumented legacy DB rows
```

`IMAGE_SIZE_LABELS` — must be exhaustive since it's `Record<ImageSize, string>`:
```typescript
const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  '2K': '2K',
  '1:1': 'Square (1:1)', '9:16': 'Portrait (9:16)', '16:9': 'Landscape (16:9)',
  // Legacy pixel labels for existing DB rows:
  '1024x1024': 'Square (1024×1024)', '1024x1536': 'Portrait (1024×1536)',
  '1536x1024': 'Landscape (1536×1024)', '720x1440': 'Portrait (720×1440)',
  '1440x720': 'Landscape (1440×720)',
}
```

### 3. `src/lib/ai/gpt-image.ts` — Rename param

```typescript
// BEFORE:
export async function generateGptImage2(
  prompt: string, quality: GptImage2Quality = 'medium', size: GptImage2Size = '1024x1024', ...
) {
  return callOpenRouterImageGen(prompt, { model, quality, size, ... })
}

// AFTER:
export async function generateGptImage2(
  prompt: string, quality: GptImage2Quality = 'medium', aspectRatio: GptImage2Size = '1:1', ...
) {
  return callOpenRouterImageGen(prompt, { model, quality, aspectRatio, ... })
}
```

### 4. `src/app/api/ai-images/route.ts` — Default + Seedream guard

```typescript
// Default:
gpt_size = '1:1',   // was '1024x1024'

// Seedream-specific guard (prevents cross-model size confusion):
const isGpt = model === 'gpt-image-2'
const effectiveSize = isGpt ? gpt_size : size

if (!isGpt && effectiveSize !== '2K') {
  return NextResponse.json({ error: 'Invalid size for model' }, { status: 400 })
}
```

### 5. `src/components/ai-images/AiImageStudio.tsx` — Default state

```typescript
const [gptSize, setGptSize] = useState<GptImage2Size>('1:1')  // was '1024x1024'
```

### 6. DB Migration — `supabase/migrations-archive/20260428_gpt_image_aspect_ratio_sizes.sql`

*(Applied, then rotated into `supabase/migrations-archive/` by the pre-baseline restructure in #315. `supabase/migrations/` holds post-baseline deltas only; the live nine-value constraint is in `supabase/baseline/0001_public_schema.sql:1554`.)*

**Critical**: Query live data BEFORE writing the migration to catch undocumented legacy values:

```sql
-- Run this FIRST to see what's actually stored:
SELECT size, COUNT(*) FROM ai_image_generations GROUP BY size ORDER BY count DESC;
-- Result revealed: 720x1440 (6 rows), 1440x720 (2 rows) — not in any migration file
```

Then run the constraint update (wrapped in transaction for safety):

```sql
BEGIN;

ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_size_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_size_check
  CHECK (size IN (
    '2K',
    '1:1', '9:16', '16:9',
    '1024x1024', '1024x1536', '1536x1024',
    '720x1440', '1440x720'
  ));

COMMIT;
```

## Output Dimensions Reference

Verified via curl before implementation:

| `aspect_ratio` | `image_size: '2K'` output |
|---|---|
| `'1:1'` | 1024 × 1024 |
| `'9:16'` | 720 × 1280 |
| `'16:9'` | 1280 × 720 |

## Prevention Strategies

### 1. Always validate output dimensions, not just status codes

HTTP 200 does NOT mean parameters were honored. Check actual pixel dimensions:

```python
from PIL import Image
img = Image.open(output_path)
assert img.size[0] < img.size[1], f"Expected portrait, got {img.size}"
```

Or in TypeScript, check via `image-size` package or PNG header bytes.

### 2. Query live DB data before any CHECK constraint migration

Never write a constraint based only on what you see in application code. Direct inserts, old code versions, n8n webhooks, and admin tools all produce values that don't appear in TypeScript:

```sql
SELECT DISTINCT size, COUNT(*) FROM ai_image_generations GROUP BY size;
-- Paste result as comment in migration file before submitting
```

### 3. Read the aggregator's docs, not the provider's

When using OpenRouter, LiteLLM, or similar proxies, treat them as **distinct APIs**. "OpenAI compatible" means the request envelope matches — it does NOT mean every provider-specific parameter passes through.

### 4. Encapsulate provider-specific param mapping

Never let provider-native parameter names leak into call sites. Map internal representation to provider format in one place:

```typescript
// One function maps internal → OpenRouter format
const imageConfig = {
  aspect_ratio: aspectRatio,   // not 'size'
  image_size: '2K',
  ...(quality && { quality }),
}
```

### 5. Wrap constraint migrations in transactions

```sql
BEGIN;
ALTER TABLE ... DROP CONSTRAINT IF EXISTS ...;
ALTER TABLE ... ADD CONSTRAINT ... CHECK (...);
COMMIT;
-- If ADD fails (e.g., existing rows violate it), DROP is also rolled back
```

## Related Documentation

- [`openrouter-gpt-image-2-timeout-and-db-migration.md`](openrouter-gpt-image-2-timeout-and-db-migration.md) — Prior GPT Image 2 integration: timeout tuning (270s), DB migration pattern, batch limits
- [`seedream-5-0-reference-image-parameter-format-silent-ignore.md`](seedream-5-0-reference-image-parameter-format-silent-ignore.md) — Same class of silent-ignore bug on BytePlus: `image_urls` ignored, `image` is correct
- [`seedream-5-0-size-keyword-ratio-parameter-format.md`](seedream-5-0-size-keyword-ratio-parameter-format.md) — Seedream requires `size: '2K'` keyword, not pixel dimensions
- [`supabase-check-constraint-missing-cas-status.md`](../database-issues/supabase-check-constraint-missing-cas-status.md) — Pattern for safely adding values to existing CHECK constraints
