---
title: "fix: OpenRouter GPT Image 2 size parameter silently ignored"
type: fix
status: active
date: 2026-04-28
brainstorm: docs/brainstorms/2026-04-28-fix-openrouter-gpt-image-2-size-parameter-brainstorm.md
---

# fix: OpenRouter GPT Image 2 size parameter silently ignored

## Overview

All GPT Image 2 generations via OpenRouter return 1024x1024 squares regardless of the user's size selection. OpenRouter silently drops OpenAI-native `size: '1024x1536'` and requires its own `image_config: { aspect_ratio: '9:16', image_size: '2K' }` format. The `quality` parameter position (inside vs outside `image_config`) is also unverified.

## Problem Statement

**Root cause**: `openrouter.ts:309-311` constructs `image_config: { size: '1024x1536', quality: 'medium' }`. OpenRouter is a normalizing proxy that strips provider-specific parameters. It needs `{ aspect_ratio, image_size }` instead.

**Impact**: Every GPT Image 2 portrait/landscape generation is broken. Users see square images when they selected portrait or landscape. No error returned — the parameter is silently ignored.

**Learnings from prior bugs** (`docs/solutions/integration-issues/`):
- Seedream had the exact same class of bug — `image_urls` silently ignored, correct param was `image`
- HTTP 200 does NOT mean the parameter was used — visual verification is the only reliable check
- Always map UI values to API-specific formats via constants — never pass UI values directly

## Proposed Solution

Replace pixel-size keys with aspect ratios throughout the stack. Hardcode resolution to `2K`. Test `quality` param position empirically before committing.

### Changes by file

#### 1. `src/lib/ai/ai-image-models.ts` — Types & constants

```typescript
// BEFORE
export type GptImage2Size = '1024x1024' | '1024x1536' | '1536x1024'

export const GPT_IMAGE_2_SIZES = {
  '1024x1024': 'Square (1024x1024)',
  '1024x1536': 'Portrait (1024x1536)',
  '1536x1024': 'Landscape (1536x1024)',
} as const

export const VALID_GPT_SIZES = ['1024x1024', '1024x1536', '1536x1024'] as const

// AFTER
export type GptImage2Size = '1:1' | '9:16' | '16:9'

export const GPT_IMAGE_2_SIZES = {
  '1:1': 'Square (1:1)',
  '9:16': 'Portrait (9:16)',
  '16:9': 'Landscape (16:9)',
} as const

export const VALID_GPT_SIZES = ['1:1', '9:16', '16:9'] as const
```

Update `ImageSize` union — add new values, keep old for backwards compat:

```typescript
// BEFORE
export type ImageSize = '2K' | '1024x1024' | '1024x1536' | '1536x1024'

// AFTER
export type ImageSize = '2K' | '1:1' | '9:16' | '16:9' | '1024x1024' | '1024x1536' | '1536x1024'
```

Update `IMAGE_SIZE_LABELS` — add new entries (TypeScript enforces exhaustive keys on `Record<ImageSize, string>`):

```typescript
export const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  '2K': '2K',
  '1:1': 'Square (1:1)',
  '9:16': 'Portrait (9:16)',
  '16:9': 'Landscape (16:9)',
  // Legacy pixel labels (existing DB rows)
  '1024x1024': 'Square (1024x1024)',
  '1024x1536': 'Portrait (1024x1536)',
  '1536x1024': 'Landscape (1536x1024)',
}
```

Update `VALID_SIZES` — add new values:

```typescript
export const VALID_SIZES = new Set<string>([
  '2K',
  '1:1', '9:16', '16:9',
  '1024x1024', '1024x1536', '1536x1024',  // legacy
])
```

#### 2. `src/lib/ai/openrouter.ts` — Core fix + interface cleanup

**Merge `size` into `aspectRatio` in `ImageGenOptions`** (both Gemini and GPT Image 2 now use aspect ratios):

```typescript
// BEFORE (lines 285-291)
export interface ImageGenOptions {
  model?: string
  aspectRatio?: string     // Gemini-specific
  quality?: 'low' | 'medium' | 'high'
  size?: string            // GPT Image 2: '1024x1024' | '1024x1536' | '1536x1024'
  referenceImageBase64s?: Array<{ base64: string; mimeType: string }>
}

// AFTER
export interface ImageGenOptions {
  model?: string
  aspectRatio?: string     // Both Gemini and GPT Image 2: '1:1' | '9:16' | '16:9'
  quality?: 'low' | 'medium' | 'high'  // GPT Image 2 only
  referenceImageBase64s?: Array<{ base64: string; mimeType: string }>
}
```

**Fix `image_config` construction** (lines 306-311):

```typescript
// BEFORE
const { model = IMAGE_MODEL, aspectRatio = '9:16', quality, size, referenceImageBase64s } = options

const imageConfig = model === GPT_IMAGE_2_OPENROUTER_MODEL
  ? { ...(size && { size }), ...(quality && { quality }) }
  : { aspect_ratio: aspectRatio }

// AFTER
const { model = IMAGE_MODEL, aspectRatio = '9:16', quality, referenceImageBase64s } = options

// Both models use aspect_ratio in image_config; GPT Image 2 also gets image_size
const imageConfig = model === GPT_IMAGE_2_OPENROUTER_MODEL
  ? { aspect_ratio: aspectRatio, image_size: '2K' as const }
  : { aspect_ratio: aspectRatio }
```

**Handle `quality` in payload** (lines 328-334) — start with top-level, verify via testing:

```typescript
const payload = {
  model,
  messages: [{ role: 'user', content: contentParts }],
  modalities: ['image', 'text'],
  image_config: imageConfig,
  stream: false,
  // GPT Image 2 quality — top-level (verify position via testing)
  ...(model === GPT_IMAGE_2_OPENROUTER_MODEL && quality && { quality }),
}
```

#### 3. `src/lib/ai/gpt-image.ts` — Update type + pass aspectRatio

```typescript
// BEFORE
export async function generateGptImage2(
  prompt: string,
  quality: GptImage2Quality = 'medium',
  size: GptImage2Size = '1024x1024',
  ...
  const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, {
    model: GPT_IMAGE_2_OPENROUTER_MODEL,
    quality,
    size,
    referenceImageBase64s,
  })

// AFTER
export async function generateGptImage2(
  prompt: string,
  quality: GptImage2Quality = 'medium',
  aspectRatio: GptImage2Size = '1:1',
  ...
  const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, {
    model: GPT_IMAGE_2_OPENROUTER_MODEL,
    quality,
    aspectRatio,
    referenceImageBase64s,
  })
```

#### 4. `src/app/api/ai-images/route.ts` — Update defaults + validation

```typescript
// BEFORE (line 59)
gpt_size = '1024x1024',

// AFTER
gpt_size = '1:1',
```

Generation call (line 220-224):

```typescript
// BEFORE
const { buffer, contentType } = await generateGptImage2(
  prompt.trim(),
  quality as GptImage2Quality,
  gpt_size as GptImage2Size,
  refBase64s,
)

// AFTER
const { buffer, contentType } = await generateGptImage2(
  prompt.trim(),
  quality as GptImage2Quality,
  gpt_size as GptImage2Size,  // Now '1:1' | '9:16' | '16:9'
  refBase64s,
)
```

**Add model-scoped validation** — reject `seedream` + aspect ratio or `gpt-image-2` + `'2K'`:

```typescript
// After existing VALID_GPT_SIZES check (line 72-74)
// Add Seedream-specific validation:
if (!isGpt && effectiveSize !== '2K') {
  return NextResponse.json({ error: 'Invalid size for Seedream' }, { status: 400 })
}
```

#### 5. `src/components/ai-images/AiImageStudio.tsx` — Update default state

```typescript
// BEFORE (line 26)
const [gptSize, setGptSize] = useState<GptImage2Size>('1024x1024')

// AFTER
const [gptSize, setGptSize] = useState<GptImage2Size>('1:1')
```

#### 6. `src/components/ai-images/ImagePromptBar.tsx` — No code change needed

The size buttons iterate `GPT_IMAGE_2_SIZES` and display `label.split(' (')[0]` — they'll automatically show "Square", "Portrait", "Landscape" after the constant is updated in `ai-image-models.ts`.

#### 7. `src/components/ai-images/ImageLightbox.tsx` — No code change needed

Line 198 uses `IMAGE_SIZE_LABELS[image.size] || image.size`. After `IMAGE_SIZE_LABELS` is updated with both old and new keys, this handles all cases.

#### 8. `src/components/ai-images/ImageCard.tsx` — No code change needed

Badge shows model + quality only (line 71-73), no size display.

## Acceptance Criteria

- [ ] GPT Image 2 with "Portrait (9:16)" generates a tall image (not square)
- [ ] GPT Image 2 with "Landscape (16:9)" generates a wide image (not square)
- [ ] GPT Image 2 with "Square (1:1)" generates a square image
- [ ] All three quality tiers produce visually different results (or document as "quality not honored by OpenRouter")
- [ ] Seedream generation is unaffected (still uses `size: '2K'`)
- [ ] Old GPT Image 2 images (pixel-size DB rows) display correctly in gallery and lightbox
- [ ] New GPT Image 2 images store aspect ratio in DB `size` column
- [ ] API rejects `model: 'seedream'` with `size: '1:1'` (400 error)
- [ ] API rejects `model: 'gpt-image-2'` with `gpt_size: '1024x1024'` (400 error — old format no longer accepted)
- [ ] TypeScript compiles cleanly (`npx tsc --noEmit`)

## Pre-implementation: Quality Parameter Test

Before writing code, run a manual curl test to determine where `quality` goes:

```bash
# Test 1: quality inside image_config
curl -X POST https://openrouter.ai/api/v1/chat/completions \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "openai/gpt-5.4-image-2",
    "messages": [{"role": "user", "content": "A red circle on white background"}],
    "modalities": ["image", "text"],
    "image_config": {"aspect_ratio": "1:1", "image_size": "1K", "quality": "low"}
  }'

# Test 2: quality top-level
curl -X POST https://openrouter.ai/api/v1/chat/completions \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "openai/gpt-5.4-image-2",
    "messages": [{"role": "user", "content": "A red circle on white background"}],
    "modalities": ["image", "text"],
    "quality": "high",
    "image_config": {"aspect_ratio": "1:1", "image_size": "1K"}
  }'
```

Compare output quality. If indistinguishable, try `"quality": "low"` vs `"quality": "high"` with a complex prompt to amplify differences.

## Out of Scope (Follow-up)

- Retry restoring model/quality/size (currently only restores prompt + refs)
- Shimmer placeholder matching selected aspect ratio
- Additional aspect ratios (4:3, 3:2, 4:5, 21:9)
- DB backfill of old pixel-size rows to aspect ratios
- Showing aspect ratio on ImageCard badge

## Files Changed

| File | Change | Risk |
|---|---|---|
| `src/lib/ai/ai-image-models.ts` | Types, constants, labels, validation | Low — additive |
| `src/lib/ai/openrouter.ts` | `image_config` fix + interface cleanup | **High** — core bug fix |
| `src/lib/ai/gpt-image.ts` | Rename `size` → `aspectRatio`, update default | Low |
| `src/app/api/ai-images/route.ts` | Update default, add Seedream validation | Medium |
| `src/components/ai-images/AiImageStudio.tsx` | Update default state value | Low |

**No changes needed**: `ImagePromptBar.tsx`, `ImageLightbox.tsx`, `ImageCard.tsx`

## References

- **Brainstorm**: `docs/brainstorms/2026-04-28-fix-openrouter-gpt-image-2-size-parameter-brainstorm.md`
- **Solution doc (Seedream same bug class)**: `docs/solutions/integration-issues/seedream-5-0-reference-image-parameter-format-silent-ignore.md`
- **GPT Image 2 timeout/migration**: `docs/solutions/integration-issues/openrouter-gpt-image-2-timeout-and-db-migration.md`
- **OpenRouter image_config docs**: `https://openrouter.ai/docs/features/multimodal/image-generation`
