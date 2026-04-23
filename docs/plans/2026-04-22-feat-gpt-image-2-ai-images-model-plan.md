---
title: "feat: Add GPT Image 2 as second model on AI Images page"
type: feat
status: active
date: 2026-04-22
---

# feat: Add GPT Image 2 as Second Model on AI Images Page

## Enhancement Summary

**Deepened on:** 2026-04-22
**Sections enhanced:** 8
**Research agents used:** security-sentinel, performance-oracle, kieran-typescript-reviewer, code-simplicity-reviewer, architecture-strategist, julik-frontend-races-reviewer, data-integrity-guardian, framework-docs-researcher

### Key Improvements
1. **Security**: All body params must be validated against closed enums _before_ `deduct_credits` RPC fires. Base64 payload requires size bound (20MB), mimeType allowlist, and magic-byte check before Supabase upload.
2. **Performance / Timeouts**: `callOpenRouterImageGen` timeout reduced from 120s → 90s to leave headroom before Vercel's 120s `maxDuration` hard kill. Batch loop needs a shared deadline guard so late images don't start near the edge.
3. **Simplified scope**: Cut `ImageModelSelector.tsx` and `GptImage2Options.tsx` (inline selectors — too small for standalone components). Cut separate `uploadBufferToSupabase` helper from `seedream.ts`. New files reduced from 4 → 2: `gpt-image.ts` + `image-storage.ts`.
4. **Architecture**: Provider layer normalises to `{ buffer: Buffer; contentType: string }` — API route doesn't touch raw base64. `image-storage.ts` is the single upload path for all models.
5. **Frontend races**: Lock model/quality/size selectors during generation (`disabled={isGenerating}`). Capture model in `opts` object at click time, not from closure, to prevent stale state.
6. **Data integrity**: Migration wrapped in `BEGIN/COMMIT` transaction. Pre-flight query added to verify constraint name before dropping.
7. **API params**: GPT Image 2 quality/size go inside `image_config` object for OpenRouter — not top-level. `background: "transparent"` is NOT supported by `gpt-image-2` and should be removed from the plan.
8. **TypeScript**: Derive UI option arrays from `as const` objects using `keyof`. Fix two existing `any` casts in `callOpenRouterImageGen`. Refactor function signature to options object.

### New Considerations Discovered
- `background: "transparent"` returns 400 from `gpt-image-2` via OpenRouter — remove entirely from scope.
- The existing `image_config.aspect_ratio` in `callOpenRouterImageGen` is Gemini-specific; for GPT Image 2, pass `image_config.size` directly instead of aspect ratio.
- `callOpenRouterImageGen` has 5 call sites — signature change must be backwards-compatible (options object with defaults).
- Existing `ai_image_generations_size_check` constraint name should be verified with `SELECT conname FROM pg_constraint` before migration drops it.
- Low quality GPT Image 2 (~$0.003/img) is _cheaper_ than Seedream — no cost blocker for broad rollout.

---

## Overview

Add `openai/gpt-5.4-image-2` (via OpenRouter) as a second image generation model alongside Seedream 5.0 on `/dashboard/ai-images`. Users switch between models via a tab selector. GPT Image 2 supports multiple quality tiers (low/medium/high) and three sizes — features Seedream doesn't have.

**Key insight**: GPT Image 2 is available on OpenRouter (`openai/gpt-5.4-image-2`, released Apr 21 2026) using the existing `OPENROUTER_API_KEY`. No new credentials required.

---

## Cost Analysis & Credit Impact

### Provider Cost Per Image

| Model | Quality | Size | API Cost | Credits Charged |
|-------|---------|------|----------|-----------------|
| Seedream 5.0 | — | 2K (~1536×1536) | ~$0.012–0.020 | 1 credit |
| GPT Image 2 (OpenRouter) | Low | 1024×1024 | ~$0.003 | 1 credit |
| GPT Image 2 (OpenRouter) | Medium | 1024×1024 | ~$0.027 | 1 credit |
| GPT Image 2 (OpenRouter) | High | 1024×1024 | ~$0.106 | 1 credit |
| GPT Image 2 (OpenRouter) | Low | 1024×1536 | ~$0.002 | 1 credit |
| GPT Image 2 (OpenRouter) | Medium | 1024×1536 | ~$0.021 | 1 credit |
| GPT Image 2 (OpenRouter) | High | 1024×1536 | ~$0.083 | 1 credit |

> **OpenRouter pricing**: $8/M input + $15/M output (confirmed from screenshot, Apr 21 2026).
> Output token estimates derived from direct OpenAI rates ($30/M), halved for OpenRouter's $15/M.

### Key Observations

- **Low quality is cheaper than Seedream** (~$0.003 vs ~$0.015). A47 actually saves money if users pick low.
- **Medium quality is 1.5–2× Seedream cost** — reasonable.
- **High quality is 5–7× Seedream cost** — significant. Default should be `medium`, not `high`.
- **Decision: Default to `medium`** in the UI. Users can choose low (faster/cheaper) or high (best quality).
- With 1 credit = 1 image across all models/quality, A47 absorbs the cost variance. Monitor if high-quality usage spikes.

---

## Database & Storage Infrastructure

### Current State vs What's Needed

| Aspect | AI Images (current) | AI Videos (reference) | Change needed |
|--------|--------------------|-----------------------|---------------|
| `model` column | ❌ None | ✅ NOT NULL with CHECK | ✅ Add via migration |
| Model CHECK constraint | ❌ None | ✅ `ai_video_generations_model_check` | ✅ Add `ai_image_generations_model_check` |
| `quality` column | ❌ None | N/A | ✅ Add nullable |
| `size` CHECK constraint | ⚠️ Only 4 values — missing GPT sizes | N/A | ✅ Must expand or INSERT fails |
| Storage bucket | ✅ `ai-generated-images` (public) | ✅ `ai_videos` (public) | No change needed |
| RLS policies | ✅ 4 user-scoped policies | ✅ 4 user-scoped policies | No change needed |
| Storage path | ✅ `{uid}/{imageId}.{ext}` | ✅ `{uid}/{videoId}.mp4` | No change needed |

**The `size` CHECK constraint is the critical gotcha**: current values are `('1024x1024', '1440x720', '720x1440', '2K')`. GPT Image 2 needs `1024x1536` and `1536x1024` — both missing. Without expanding the constraint, all GPT Image 2 inserts will throw a DB error.

---

## Technical Context

### Key Files

| File | Role |
|------|------|
| `src/app/dashboard/ai-images/page.tsx` | Server component — auth gate, initial data fetch |
| `src/components/ai-images/AiImageStudio.tsx` | Top-level client shell, holds generation state |
| `src/components/ai-images/ImagePromptBar.tsx` | Left panel form — prompt, settings, generate button |
| `src/lib/ai/openrouter.ts:281` | `callOpenRouterImageGen()` — already handles base64 image gen (used by editorial pipeline) |
| `src/lib/ai/seedream.ts` | `generateSingleImage()` — current image gen provider |
| `src/lib/ai/ai-image-models.ts` | Model constants, size types, SSRF allowlist |
| `src/app/api/ai-images/route.ts` | POST route — generation orchestration |
| `src/components/ai-videos/ModelTabSelector.tsx` | Reference pattern for model tab UI |
| `supabase/migrations/20260316_create_ai_image_generations.sql` | Table schema — no `model` column yet |

### Existing Pattern: `callOpenRouterImageGen()`

Already in `openrouter.ts:281`. Currently hardcoded to `google/gemini-3-pro-image-preview`. Returns `{ base64Data, mimeType, textResponse }`. GPT Image 2 via OpenRouter returns images in the same base64 path: `choices[0].message.images[0].image_url.url`.

**Critical param placement for OpenRouter**: GPT Image 2's quality/size go inside the `image_config` object, not top-level:
```json
{
  "model": "openai/gpt-5.4-image-2",
  "messages": [...],
  "modalities": ["image", "text"],
  "image_config": {
    "quality": "medium",
    "size": "1024x1024"
  }
}
```
The existing `image_config.aspect_ratio` is Gemini-specific. For GPT Image 2, use `image_config.size` instead.

### DB Gap

`ai_image_generations` has no `model` column. Migration required following the `ai_video_generations` pattern.

---

## Implementation Plan

### Phase 1: Backend Foundation

#### 1.1 DB Migration

**File**: `supabase/migrations/20260422_add_model_to_ai_image_generations.sql`

**Critical**: The existing `size` column has a CHECK constraint. GPT Image 2 sizes (`1024x1536`, `1536x1024`) are NOT in this list — inserts will fail. Follows the pattern from `20260414_add_seedance2_models.sql`.

**Pre-flight**: Before running the migration, verify the constraint name matches:
```sql
SELECT conname FROM pg_constraint
WHERE conrelid = 'ai_image_generations'::regclass
  AND contype = 'c'
  AND conname LIKE '%size%';
-- Expected: ai_image_generations_size_check
```

```sql
BEGIN;

-- 1. Add model column (follows ai_video_generations pattern)
ALTER TABLE ai_image_generations
  ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT 'seedream-5-0-260128';

-- 2. Add model CHECK constraint
ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_model_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_model_check
  CHECK (model IN ('seedream-5-0-260128', 'gpt-image-2'));

-- 3. Add quality column (NULL for Seedream, set for GPT Image 2)
ALTER TABLE ai_image_generations
  ADD COLUMN IF NOT EXISTS quality TEXT
  CHECK (quality IS NULL OR quality IN ('low', 'medium', 'high'));

-- 4. Expand size CHECK to include GPT Image 2 sizes
--    Verify constraint name above before running
ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_size_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_size_check
  CHECK (size IN ('1024x1024', '1440x720', '720x1440', '2K', '1024x1536', '1536x1024'));

COMMENT ON COLUMN ai_image_generations.model IS 'Model used: seedream-5-0-260128 | gpt-image-2';
COMMENT ON COLUMN ai_image_generations.quality IS 'GPT Image 2 only: low | medium | high. NULL for Seedream.';

COMMIT;
```

**Storage**: `ai-generated-images` bucket and RLS policies already exist in `20260316_ai_images_storage_policies.sql`. No storage changes needed.

Run migration on Supabase dashboard after merging.

#### 1.2 Update `ai-image-models.ts`

**File**: `src/lib/ai/ai-image-models.ts`

Add GPT Image 2 constants and types. Use `as const` objects so TypeScript can derive types from them rather than declaring parallel type aliases and arrays:

```typescript
export const GPT_IMAGE_2_MODEL = 'openai/gpt-5.4-image-2'  // OpenRouter model ID

export const GPT_IMAGE_2_QUALITIES = {
  low: 'Low — fastest, cheapest',
  medium: 'Medium — balanced',
  high: 'High — best quality',
} as const

export const GPT_IMAGE_2_SIZES = {
  '1024x1024': 'Square (1024×1024)',
  '1024x1536': 'Portrait (1024×1536)',
  '1536x1024': 'Landscape (1536×1024)',
} as const

export type GptImage2Quality = keyof typeof GPT_IMAGE_2_QUALITIES
export type GptImage2Size = keyof typeof GPT_IMAGE_2_SIZES
export type ImageModelId = 'seedream' | 'gpt-image-2'

// Update AiImageGeneration interface to include new columns
export interface AiImageGeneration {
  // ... existing fields ...
  model: string
  quality: GptImage2Quality | null
}

// Model display config (mirrors AI_VIDEO_MODELS pattern from ai-video-models.ts)
export const AI_IMAGE_MODELS: Record<ImageModelId, {
  label: string
  provider: string
  description: string
}> = {
  'seedream': {
    label: 'Seedream 5.0',
    provider: 'BytePlus',
    description: 'Fast, high-res. Supports reference images.',
  },
  'gpt-image-2': {
    label: 'GPT Image 2',
    provider: 'OpenAI',
    description: 'Multiple quality tiers. Strong prompt following.',
  },
}
```

#### 1.3 Update `callOpenRouterImageGen()` in `openrouter.ts`

**File**: `src/lib/ai/openrouter.ts`

Refactor to an options object for backwards-compatibility (5 existing call sites still work with no argument change). Reduce timeout from 120s to 90s to avoid Vercel kill boundary. Fix existing `any` casts.

```typescript
export const GPT_IMAGE_2_MODEL = 'openai/gpt-5.4-image-2'

interface ImageGenOptions {
  model?: string           // defaults to Gemini (no regression for existing callers)
  aspectRatio?: string     // Gemini-specific — ignored for GPT Image 2
  quality?: 'low' | 'medium' | 'high'  // GPT Image 2 only
  size?: string            // GPT Image 2: '1024x1024' | '1024x1536' | '1536x1024'
}

export async function callOpenRouterImageGen(
  prompt: string,
  options: ImageGenOptions = {}
): Promise<{ base64Data: string; mimeType: string; textResponse?: string }> {
  const { model = IMAGE_MODEL, aspectRatio = '9:16', quality, size } = options

  // For GPT Image 2: use image_config.size. For Gemini: use image_config.aspect_ratio.
  const imageConfig = model === GPT_IMAGE_2_MODEL
    ? { ...(size && { size }), ...(quality && { quality }) }
    : { aspect_ratio: aspectRatio }

  const payload = {
    model,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    modalities: ['image', 'text'],
    image_config: imageConfig,
    stream: false,
  }

  // Reduced from 120s to 90s — leaves 30s margin before Vercel's maxDuration=120 hard kill
  const TIMEOUT_MS = 90_000

  // ... existing retry loop, unchanged ...
  // Fix existing any casts on message.images and message.content:
  // message.images: Array<{ image_url?: { url?: string } }>
  // message.content: Array<{ type: string; text?: string }> | string
}
```

> **Backwards compatibility**: Existing callers pass `callOpenRouterImageGen(prompt, '9:16')` — update these to `callOpenRouterImageGen(prompt, { aspectRatio: '9:16' })`. There are 5 call sites; update all.

#### 1.4 New Provider Function

**File**: `src/lib/ai/gpt-image.ts` (new)

Thin wrapper that calls `callOpenRouterImageGen` with GPT Image 2 specifics and normalises the response to a `{ buffer, contentType }` shape — the same shape `image-storage.ts` expects, and the same shape the Seedream path will also produce.

```typescript
import { GPT_IMAGE_2_MODEL, callOpenRouterImageGen } from './openrouter'
import type { GptImage2Quality, GptImage2Size } from './ai-image-models'

export async function generateGptImage2(
  prompt: string,
  quality: GptImage2Quality = 'medium',
  size: GptImage2Size = '1024x1024',
): Promise<{ buffer: Buffer; contentType: string }> {
  const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, {
    model: GPT_IMAGE_2_MODEL,
    quality,
    size,
  })

  // Security: validate before decoding
  validateBase64Image(base64Data, mimeType)

  return {
    buffer: Buffer.from(base64Data, 'base64'),
    contentType: mimeType,
  }
}

/** Guard against oversized or unexpected payloads from the provider. */
function validateBase64Image(base64Data: string, mimeType: string): void {
  const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error(`Unexpected image mimeType from provider: ${mimeType}`)
  }

  // Base64-encoded 20MB ≈ 27.3MB string length
  const MAX_BASE64_CHARS = 28 * 1024 * 1024
  if (base64Data.length > MAX_BASE64_CHARS) {
    throw new Error('Provider returned image exceeding 20MB limit')
  }

  // Magic-byte check: first bytes of the decoded buffer
  const header = Buffer.from(base64Data.slice(0, 16), 'base64')
  const isPng = header[0] === 0x89 && header[1] === 0x50  // PNG: \x89P
  const isJpeg = header[0] === 0xff && header[1] === 0xd8  // JPEG: \xFF\xD8
  const isWebp = header[8] === 0x57 && header[9] === 0x45  // WebP: WEBP at offset 8
  if (!isPng && !isJpeg && !isWebp) {
    throw new Error('Provider image failed magic-byte check')
  }
}
```

> **Note**: `background: "transparent"` is NOT in scope — it returns 400 from `gpt-image-2` via OpenRouter.

#### 1.5 New Shared Upload Utility

**File**: `src/lib/ai/image-storage.ts` (new)

Extract the Supabase buffer-upload logic that currently lives inline in `seedream.ts:downloadAndReupload`. Both the Seedream path (after download) and the GPT Image 2 path (after base64 decode) funnel through this function. Single upload path = single place to change bucket name, contentType handling, or error handling.

```typescript
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Upload an image buffer to Supabase storage and return the permanent public URL.
 * Used by both Seedream (post-download) and GPT Image 2 (post-base64-decode) paths.
 */
export async function uploadImageToStorage(
  buffer: Buffer,
  contentType: string,
  storagePath: string,
  serviceClient: SupabaseClient,
  bucket: string,
): Promise<string> {
  const { error } = await serviceClient.storage
    .from(bucket)
    .upload(storagePath, buffer, { contentType, upsert: false })

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`)
  }

  const { data: publicUrlData } = serviceClient.storage
    .from(bucket)
    .getPublicUrl(storagePath)

  return publicUrlData.publicUrl
}
```

#### 1.6 Update API Route

**File**: `src/app/api/ai-images/route.ts`

**Security-first ordering**: Validate ALL body params against closed enum lists _before_ calling `deduct_credits`. If validation fails, return 400 without touching credits. This prevents any credit side-effects from malformed requests.

Add to POST body destructuring:
```typescript
const {
  prompt,
  size = '2K',
  count = 1,
  negative_prompt,
  reference_image_url,
  reference_image_urls,
  watermark = false,
  model = 'seedream',     // new
  quality = 'medium',     // new — GPT Image 2 only
  gpt_size = '1024x1024', // new — GPT Image 2 only
} = body
```

Validate immediately after destructuring, before `deduct_credits`:
```typescript
// Validate model param — closed enum, never trust client
const VALID_MODELS = ['seedream', 'gpt-image-2'] as const
type ValidModel = typeof VALID_MODELS[number]
if (!VALID_MODELS.includes(model)) {
  return NextResponse.json({ error: 'Invalid model' }, { status: 400 })
}

// GPT Image 2 specific validation — also before credit deduction
if (model === 'gpt-image-2') {
  const VALID_QUALITIES = ['low', 'medium', 'high']
  const VALID_GPT_SIZES = ['1024x1024', '1024x1536', '1536x1024']
  if (!VALID_QUALITIES.includes(quality)) {
    return NextResponse.json({ error: 'Invalid quality' }, { status: 400 })
  }
  if (!VALID_GPT_SIZES.includes(gpt_size)) {
    return NextResponse.json({ error: 'Invalid size' }, { status: 400 })
  }
}
```

Add a shared deadline guard to the batch generation loop to prevent starting a new image generation when less than 30s remains (avoids generating an image that can't be uploaded before Vercel kills the function):
```typescript
const ROUTE_START = Date.now()
const DEADLINE_MS = 90_000  // 90s — matches reduced callOpenRouterImageGen timeout

// Inside the per-image loop:
if (model === 'gpt-image-2' && Date.now() - ROUTE_START > DEADLINE_MS) {
  // Refund remaining credits and break
  break
}
```

Inside the per-image generation loop, branch on model:
```typescript
if (model === 'gpt-image-2') {
  const { buffer, contentType } = await generateGptImage2(
    prompt.trim(),
    quality as GptImage2Quality,
    gpt_size as GptImage2Size,
  )
  const ext = contentType.includes('png') ? 'png' : 'jpg'
  permanentUrl = await uploadImageToStorage(
    buffer, contentType, `${user.id}/${row.id}.${ext}`, serviceClient, STORAGE_BUCKET
  )
} else {
  // Existing Seedream path — unchanged
  const { tempUrl } = await generateSingleImage(...)
  // downloadAndReupload still calls the same upload logic internally
  permanentUrl = await downloadAndReupload(tempUrl, ...)
}
```

Store `model` and `quality` in pending rows (DB columns added by migration):
```typescript
const pendingRows = Array.from({ length: batchCount }, () => ({
  publisher_id: user.id,
  prompt: prompt.trim(),
  negative_prompt: negative_prompt?.trim() || null,
  size: model === 'gpt-image-2' ? gpt_size : size,
  model: model === 'gpt-image-2' ? 'gpt-image-2' : 'seedream-5-0-260128',
  quality: model === 'gpt-image-2' ? quality : null,
  status: 'pending' as const,
  reference_image_url: model === 'seedream' && refUrls.length > 0
    ? JSON.stringify(refUrls) : null,
}))
```

**Error messages**: Do not return raw provider error text to the client. Log the full error server-side and return a sanitised message:
```typescript
} catch (err) {
  console.error('[ai-images] GPT Image 2 generation failed:', err)
  // Refund credit
  // Return generic message — never leak provider response body
  return NextResponse.json({ error: 'Image generation failed. Please try again.' }, { status: 500 })
}
```

---

### Phase 2: Frontend

#### 2.1 Model Selector (Inline in `AiImageStudio.tsx`)

Do NOT create a separate `ImageModelSelector.tsx` component — inline the two-tab selector directly in `AiImageStudio.tsx`. It's 10 lines of JSX and not reused anywhere.

**File**: `src/components/ai-images/AiImageStudio.tsx`

Add state:
```typescript
const [selectedModel, setSelectedModel] = useState<ImageModelId>('seedream')
const [gptQuality, setGptQuality] = useState<GptImage2Quality>('medium')
const [gptSize, setGptSize] = useState<GptImage2Size>('1024x1024')
```

Add model tab selector above `<ImagePromptBar>`:
```tsx
<div className="flex gap-2 mb-3">
  {(Object.keys(AI_IMAGE_MODELS) as ImageModelId[]).map((modelId) => (
    <button
      key={modelId}
      onClick={() => !isGenerating && setSelectedModel(modelId)}
      disabled={isGenerating}
      className={cn(
        'px-3 py-1.5 rounded-md text-sm font-medium transition-colors',
        selectedModel === modelId
          ? 'bg-primary text-white'
          : 'bg-muted text-muted-foreground hover:bg-muted/80',
        isGenerating && 'opacity-50 cursor-not-allowed'
      )}
    >
      {AI_IMAGE_MODELS[modelId].label}
    </button>
  ))}
</div>
```

**Lock all model/quality/size controls during generation** — capture the model in the submission `opts` object at click time to avoid stale closure reads:
```typescript
const handleGenerate = useCallback(async (promptText: string, ...) => {
  // Capture model state at submission time — prevents stale closure
  const opts = {
    model: selectedModel,
    quality: gptQuality,
    gpt_size: gptSize,
  }

  setIsGenerating(true)
  const res = await fetch('/api/ai-images', {
    method: 'POST',
    body: JSON.stringify({ prompt: promptText, ...existingFields, ...opts }),
  })
  // ...
}, [selectedModel, gptQuality, gptSize, ...])
```

#### 2.2 GPT Image 2 Options (Inline in `ImagePromptBar.tsx`)

Do NOT create a separate `GptImage2Options.tsx` — inline quality/size controls directly in `ImagePromptBar.tsx` behind a conditional. They're small enough and won't be reused.

**File**: `src/components/ai-images/ImagePromptBar.tsx`

Add `model: ImageModelId` prop. When `model === 'gpt-image-2'`:
- Hide reference image upload section (not supported by GPT Image 2)
- Hide watermark toggle (not applicable)
- Show quality pill selector (Low / Medium / High) and size pill selector

```tsx
{model === 'gpt-image-2' && (
  <div className="space-y-2">
    <div>
      <label className="text-xs text-muted-foreground mb-1 block">Quality</label>
      <div className="flex gap-1.5">
        {(Object.entries(GPT_IMAGE_2_QUALITIES) as [GptImage2Quality, string][]).map(([q, label]) => (
          <button
            key={q}
            onClick={() => onQualityChange(q)}
            disabled={isGenerating}
            className={cn('px-2.5 py-1 rounded text-xs', gptQuality === q ? 'bg-primary text-white' : 'bg-muted')}
          >
            {label.split(' — ')[0]}
          </button>
        ))}
      </div>
    </div>
    <div>
      <label className="text-xs text-muted-foreground mb-1 block">Size</label>
      <div className="flex gap-1.5">
        {(Object.entries(GPT_IMAGE_2_SIZES) as [GptImage2Size, string][]).map(([s, label]) => (
          <button
            key={s}
            onClick={() => onSizeChange(s)}
            disabled={isGenerating}
            className={cn('px-2.5 py-1 rounded text-xs', gptSize === s ? 'bg-primary text-white' : 'bg-muted')}
          >
            {label.split(' (')[0]}
          </button>
        ))}
      </div>
    </div>
  </div>
)}

{model === 'seedream' && (
  // Existing reference image upload and watermark controls — unchanged
)}
```

Props additions to `ImagePromptBar`:
```typescript
interface ImagePromptBarProps {
  // ... existing props ...
  model: ImageModelId
  gptQuality: GptImage2Quality
  gptSize: GptImage2Size
  onQualityChange: (q: GptImage2Quality) => void
  onSizeChange: (s: GptImage2Size) => void
}
```

#### 2.3 Update `ImageCard.tsx`

Display model badge on generated images. Seedream rows have `model = 'seedream-5-0-260128'` or `null` (legacy); GPT Image 2 rows have `model = 'gpt-image-2'` and a `quality` value.

```tsx
{image.model === 'gpt-image-2' && (
  <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded text-[10px] bg-black/60 text-white">
    GPT {image.quality ?? 'medium'}
  </span>
)}
```

---

### Phase 3: Validation & Polish

#### Checklist

- [ ] Verify `openai/gpt-5.4-image-2` model ID still active on OpenRouter before shipping
- [ ] Run pre-flight constraint name query before applying migration
- [ ] Test all three quality tiers return valid images
- [ ] Test all three sizes: square, portrait, landscape
- [ ] Confirm base64 → Supabase upload path works end-to-end
- [ ] Confirm existing Seedream path is unaffected (no regression)
- [ ] `model` and `quality` columns populated correctly in DB
- [ ] Model selector and quality/size controls are disabled during generation
- [ ] Concurrency limit still applies to GPT Image 2 (same `MAX_USER_CONCURRENT_IMAGES=4` check)
- [ ] Credit deduction fires before generation for GPT Image 2
- [ ] Credit refund fires on GPT Image 2 failure
- [ ] Raw provider error text is never returned to client
- [ ] Update all 5 existing `callOpenRouterImageGen` call sites to new options object signature

---

## Acceptance Criteria

- [ ] Model selector tab appears at top of AI Images form with `Seedream 5.0` and `GPT Image 2` options
- [ ] Selecting GPT Image 2 shows quality (Low/Medium/High, default Medium) and size controls; hides reference image upload and watermark
- [ ] All selectors disabled while generation is in progress
- [ ] Generating with GPT Image 2 calls OpenRouter `openai/gpt-5.4-image-2`, uploads to Supabase, stores completed row
- [ ] `model` column records `gpt-image-2` vs `seedream-5-0-260128`; `quality` is set for GPT images, NULL for Seedream
- [ ] Seedream path fully unchanged — all existing behaviour passes
- [ ] Image card shows model/quality badge for GPT Image 2 images
- [ ] 1 credit deducted per image regardless of model or quality
- [ ] Base64 payload validated (mimeType allowlist + magic-byte check) before upload
- [ ] Invalid `model`/`quality`/`size` params return 400 without touching credits

---

## Cost Comparison Summary

| Model | Quality | Cost/image (OpenRouter) | vs. 1 credit |
|-------|---------|------------------------|--------------|
| Seedream 5.0 | — | ~$0.012–0.020 | baseline |
| GPT Image 2 | Low | ~$0.003 | **cheaper** than Seedream |
| GPT Image 2 | Medium | ~$0.027 | ~1.5–2× Seedream |
| GPT Image 2 | High | ~$0.106 | ~5–7× Seedream |

**Default quality = Medium**. Users who need best results select High; cost-conscious users select Low.

---

## Files to Create / Modify

| Action | File | Notes |
|--------|------|-------|
| **Create** | `supabase/migrations/20260422_add_model_to_ai_image_generations.sql` | Wrapped in BEGIN/COMMIT |
| **Create** | `src/lib/ai/gpt-image.ts` | `generateGptImage2()` + `validateBase64Image()` |
| **Create** | `src/lib/ai/image-storage.ts` | `uploadImageToStorage()` — shared by both providers |
| **Modify** | `src/lib/ai/openrouter.ts` | Options object signature, 90s timeout, fix `any` casts, add `GPT_IMAGE_2_MODEL` export |
| **Modify** | `src/lib/ai/ai-image-models.ts` | Add `ImageModelId`, `AI_IMAGE_MODELS`, GPT constants with `as const`, update `AiImageGeneration` type |
| **Modify** | `src/app/api/ai-images/route.ts` | Model branching, enum validation before credit deduction, deadline guard, sanitised errors |
| **Modify** | `src/components/ai-images/AiImageStudio.tsx` | Inline model tabs, model/quality/size state, capture opts at submit time |
| **Modify** | `src/components/ai-images/ImagePromptBar.tsx` | Add model prop, inline GPT quality/size controls, hide ref upload for GPT |
| **Modify** | `src/components/ai-images/ImageCard.tsx` | Model/quality badge for GPT Image 2 images |

> **Not creating**: `ImageModelSelector.tsx`, `GptImage2Options.tsx` — inlined instead. No standalone component for features used exactly once.

---

## References

- Brainstorm: [docs/brainstorms/2026-04-22-gpt-image-2-ai-images-integration-brainstorm.md](../brainstorms/2026-04-22-gpt-image-2-ai-images-integration-brainstorm.md)
- OpenRouter model: `openai/gpt-5.4-image-2` — $8/M input, $15/M output (confirmed Apr 22 2026)
- Existing OpenRouter image gen: `src/lib/ai/openrouter.ts:281` (`callOpenRouterImageGen`)
- Model selector pattern reference: `src/components/ai-videos/ModelTabSelector.tsx`
- DB migration pattern: `supabase/migrations/20260414_add_seedance2_models.sql`
- Prior art (Seedream implementation): `docs/solutions/integration-issues/byteplus-seedream-ai-image-studio-implementation.md`
- Security checklist: `docs/solutions/code-review/ai-image-studio-pr121-p1-p2-fixes.md`
