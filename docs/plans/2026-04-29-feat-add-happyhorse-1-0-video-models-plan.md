---
title: "feat: Add HappyHorse 1.0 Video Models (T2V, I2V, R2V, video-edit)"
type: feat
status: active
date: 2026-04-29
brainstorm: docs/brainstorms/2026-04-29-happyhorse-1-0-video-models-brainstorm.md
---

# feat: Add HappyHorse 1.0 Video Models

## Overview

Add all four HappyHorse 1.0 video model variants from DashScope to the AI video section. HappyHorse uses the same endpoint, async task pattern, and `media[]` input format as the existing Wan 2.7 models.

| Model ID | Variant | UI Status |
|----------|---------|-----------|
| `happyhorse-1.0-t2v` | Text-to-video | Active |
| `happyhorse-1.0-i2v` | Image-to-video (first frame) | Active |
| `happyhorse-1.0-r2v` | Reference-to-video (multi-image) | Active |
| `happyhorse-1.0-video-edit` | Video editing | `hidden: true` (placeholder only) |

## Problem Statement / Motivation

HappyHorse 1.0 is the #1 ranked model on AI video leaderboards (April 2026). It became available via DashScope's international API on April 27, 2026. It shares infrastructure with the existing Wan 2.7 integration — same endpoint, same `media[]` format — but several hardcoded model ID checks must be updated to include the new model IDs.

---

## Upload & Storage Architecture (Research Findings)

### Existing upload endpoints — fully reusable, no new endpoints needed

| Endpoint | Used for | Size limit | Returns |
|----------|---------|------------|---------|
| `POST /api/ai-videos/upload-frame` | I2V first-frame image | **4 MB** (Vercel body limit safe) | Public CDN URL |
| `POST /api/ai-videos/upload-video` | R2V video references | **50 MB** (signed URL bypass) | `{ signedUrl, publicUrl }` |
| `POST /api/ai-videos/upload-audio` | Audio input (T2V/I2V) | **15 MB** | Public CDN URL |

**Key constraint: Vercel API routes have a 4.5 MB body limit.** The `next.config.js` 100 MB limit is for Server Actions only. `/upload-frame` respects this with its 4 MB cap. `/upload-video` bypasses it via signed upload URLs (client PUTs directly to Supabase).

**DashScope requires public CDN URLs** — not signed URLs. All upload endpoints return public URLs from the public `ai_videos` bucket via `getPublicUrl()`. ✅

### Storage paths (Supabase bucket: `ai_videos`)
```
{userId}/uploads/{timestamp}.{jpg|png|webp}    ← frames/images (upload-frame)
{userId}/uploads/video-{timestamp}.{mp4|mov}   ← video refs (upload-video)
{userId}/uploads/audio-{timestamp}.{mp3|wav}   ← audio (upload-audio)
```

### `ai_video_generations` table — relevant columns
```
id               UUID     PK
publisher_id     UUID     FK → auth.users
prompt           TEXT     1–5000 chars
negative_prompt  TEXT     max 500 chars
model            TEXT     CHECK (model IN (...))  ← MUST be updated
provider         TEXT     CHECK IN ('byteplus', 'dashscope')
options          JSONB    stores ratio, duration, resolution, imgUrl, media[], etc.
status           TEXT     pending → processing → completed/failed
external_task_id TEXT     DashScope task ID
video_url        TEXT     public CDN URL (immediate serve)
credit_cost      INT      upfront deduction
credits_refunded BOOL     idempotency guard
reupload_status  TEXT     CDN fallback reuploads
```

The `options` JSONB column stores all model-specific parameters (ratio, duration, imgUrl, media[], etc.) — no schema changes needed for new models.

---

## ⚠️ Key Gotchas (from repo research)

### 1. `buildWanInput` has hardcoded Wan model ID checks
**File:** `src/lib/ai/dashscope-video-provider.ts`

```typescript
// CURRENT — blocks HappyHorse I2V/R2V:
if (model === 'wan2.7-i2v' && typeof safeOpts.imgUrl === 'string') { ... }
if (model === 'wan2.7-r2v' && Array.isArray(safeOpts.media)) { ... }
```

Fix: use model config flags instead of hardcoded IDs.

### 2. `VideoGeneratorForm.tsx` has hardcoded model ID checks in 3 places
- `isI2V = selectedModelId === 'wan2.7-i2v'` — gates upload UI visibility
- `isR2V = selectedModelId === 'wan2.7-r2v'` — gates reference upload UI visibility
- Submit options builder: `if (selectedModelId === 'wan2.7-i2v') { submitOptions.imgUrl = ... }`
- Pre-submit guards: `if (selectedModelId === 'wan2.7-i2v' && !i2vImageUrl)`

All four need to switch from hardcoded strings to config-flag reads.

### 3. DB constraint silently blocks new model IDs
Without the migration, `POST /api/ai-videos` returns a 500 with no user-facing message. Apply migration before testing.

### 4. MODEL_ORDER in ModelTabSelector is a hardcoded array
New model IDs must be manually added to `MODEL_ORDER`. Hidden models are filtered out automatically via the `hidden` flag.

---

## Files to Change (5 total)

| # | File | What changes |
|---|------|-------------|
| 1 | `src/lib/ai/ai-video-models.ts` | Add 4 model configs + MODEL_LABELS entries |
| 2 | `src/lib/ai/dashscope-video-provider.ts` | Extend `WanModel` type + fix `buildWanInput` model checks |
| 3 | `src/components/ai-videos/VideoGeneratorForm.tsx` | Refactor 4 hardcoded model ID checks to use config flags |
| 4 | `src/components/ai-videos/ModelTabSelector.tsx` | Add 3 active model IDs to `MODEL_ORDER` |
| 5 | `supabase/migrations/20260429_add_happyhorse_models.sql` | Update `ai_video_generations_model_check` constraint |

No changes needed to: API route dispatch, `submitWanJob`, `pollWanJob`, `buildWanOptions`, upload endpoints, webhook handler, drain logic.

---

## Implementation Plan

### Phase 1 — Model config & types

#### 1.1 — Add 4 model configs to `AI_VIDEO_MODELS`
**File:** `src/lib/ai/ai-video-models.ts`

Add after the `wan2.7-r2v` block:

```typescript
'happyhorse-1.0-t2v': {
  label: 'HappyHorse T2V',
  provider: 'dashscope' as const,
  modelId: 'happyhorse-1.0-t2v',
  description: 'DashScope — #1 ranked, native audio, cinematic quality',
  maxPromptChars: 5000,
  maxNegativePromptChars: 500,
  requiresImage: false as const,
  requiresReferences: false as const,
  options: {
    ratio: {
      label: 'Aspect Ratio',
      type: 'pill-group' as const,
      choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
      default: '16:9',
    },
    duration: {
      label: 'Duration',
      type: 'range' as const,
      min: 2,
      max: 15,
      step: 1,
      default: 5,
      suffix: 's',
    },
    resolution: {
      label: 'Resolution',
      type: 'pill-group' as const,
      choices: ['720P'] as const,   // expand to ['720P', '1080P'] once confirmed
      default: '720P',
    },
    quantity: {
      label: 'Videos',
      type: 'range' as const,
      min: 1,
      max: 2,
      step: 1,
      default: 1,
      suffix: '',
    },
    // No promptExtend — not present in HappyHorse API examples
  },
},

'happyhorse-1.0-i2v': {
  label: 'HappyHorse I2V',
  provider: 'dashscope' as const,
  modelId: 'happyhorse-1.0-i2v',
  description: 'DashScope — animate any image with native audio',
  maxPromptChars: 5000,
  maxNegativePromptChars: 500,
  requiresImage: true as const,    // ← gates image upload UI
  requiresReferences: false as const,
  options: {
    // No ratio — DashScope derives from input image dimensions
    duration: {
      label: 'Duration',
      type: 'range' as const,
      min: 2,
      max: 15,
      step: 1,
      default: 5,
      suffix: 's',
    },
    resolution: {
      label: 'Resolution',
      type: 'pill-group' as const,
      choices: ['720P'] as const,
      default: '720P',
    },
  },
},

'happyhorse-1.0-r2v': {
  label: 'HappyHorse R2V',
  provider: 'dashscope' as const,
  modelId: 'happyhorse-1.0-r2v',
  description: 'DashScope — multi-reference character-consistent generation',
  maxPromptChars: 5000,
  maxNegativePromptChars: 500,
  requiresImage: false as const,
  requiresReferences: true as const,  // ← gates reference upload UI
  options: {
    ratio: {
      label: 'Aspect Ratio',
      type: 'pill-group' as const,
      choices: ['16:9', '4:3', '1:1', '3:4', '9:16'] as const,
      default: '16:9',
    },
    duration: {
      label: 'Duration',
      type: 'range' as const,
      min: 2,
      max: 15,
      step: 1,
      default: 5,
      suffix: 's',
    },
    resolution: {
      label: 'Resolution',
      type: 'pill-group' as const,
      choices: ['720P'] as const,
      default: '720P',
    },
  },
},

'happyhorse-1.0-video-edit': {
  label: 'HappyHorse Video Edit',
  provider: 'dashscope' as const,
  hidden: true as const,            // placeholder — no UI implementation yet
  modelId: 'happyhorse-1.0-video-edit',
  description: 'DashScope — edit existing video with prompt + reference image',
  maxPromptChars: 5000,
  maxNegativePromptChars: 500,
  requiresImage: false as const,
  requiresReferences: false as const,
  options: {
    // No ratio, no duration — video-edit only exposes resolution
    resolution: {
      label: 'Resolution',
      type: 'pill-group' as const,
      choices: ['720P'] as const,
      default: '720P',
    },
  },
},
```

#### 1.2 — Update `MODEL_LABELS`

```typescript
'happyhorse-1.0-t2v': 'HappyHorse T2V',
'happyhorse-1.0-i2v': 'HappyHorse I2V',
'happyhorse-1.0-r2v': 'HappyHorse R2V',
'happyhorse-1.0-video-edit': 'HappyHorse Video Edit',
```

---

### Phase 2 — Provider type + input builder fix

**File:** `src/lib/ai/dashscope-video-provider.ts`

#### 2.1 — Extend `WanModel` type (line ~30)

```typescript
// Covers all DashScope video models (Wan 2.7 + HappyHorse 1.0)
export type WanModel =
  | 'wan2.7-t2v' | 'wan2.7-i2v' | 'wan2.7-r2v'
  | 'happyhorse-1.0-t2v' | 'happyhorse-1.0-i2v' | 'happyhorse-1.0-r2v' | 'happyhorse-1.0-video-edit'
```

#### 2.2 — Fix `buildWanInput` model ID checks (lines ~103–125)

Current code gates I2V/R2V logic on specific Wan model IDs. Replace with config flag reads:

```typescript
import { AI_VIDEO_MODELS } from './ai-video-models'

export function buildWanInput(
  model: WanModel,
  prompt: string,
  negativePrompt?: string,
  opts?: Record<string, unknown>
): WanInput {
  const safeOpts = opts ?? {}
  const audioUrl = typeof safeOpts.audioUrl === 'string' ? safeOpts.audioUrl : undefined
  const modelConfig = model in AI_VIDEO_MODELS
    ? AI_VIDEO_MODELS[model as keyof typeof AI_VIDEO_MODELS]
    : null

  // I2V: any model with requiresImage: true (wan2.7-i2v, happyhorse-1.0-i2v, ...)
  if (modelConfig && 'requiresImage' in modelConfig && modelConfig.requiresImage
      && typeof safeOpts.imgUrl === 'string') {
    return {
      prompt,
      negative_prompt: negativePrompt,
      ...(audioUrl && { audio_url: audioUrl }),
      media: [{ type: 'first_frame', url: safeOpts.imgUrl, name: 'input.jpg' }],
    }
  }

  // R2V: any model with requiresReferences: true (wan2.7-r2v, happyhorse-1.0-r2v, ...)
  if (modelConfig && 'requiresReferences' in modelConfig && modelConfig.requiresReferences
      && Array.isArray(safeOpts.media)) {
    const rawMedia = safeOpts.media as Array<{ type: string; url: string; name?: string }>
    const media = rawMedia.map(m => {
      const mappedType = m.type === 'image' ? 'reference_image' : m.type
      return { ...m, type: ALLOWED_R2V_TYPES.includes(mappedType) ? mappedType : 'reference_image' }
    })
    return { prompt, negative_prompt: negativePrompt, media }
  }

  // T2V fallback (all other models including happyhorse-1.0-t2v, wan2.7-t2v, etc.)
  return {
    prompt,
    negative_prompt: negativePrompt,
    ...(audioUrl && { audio_url: audioUrl }),
  }
}
```

---

### Phase 3 — Database migration

#### 3.1 — Create migration file
**File:** `supabase/migrations/20260429_add_happyhorse_models.sql`

```sql
-- Add HappyHorse 1.0 model IDs to the video generation model constraint
-- Pattern from: supabase/migrations/20260414_add_seedance2_models.sql
ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check
  CHECK (model IN (
    'seedance-1-5',
    'seedance-2-0',
    'seedance-2-0-fast',
    'wan-2-6-t2v',
    'wan2.7-t2v',
    'wan2.7-i2v',
    'wan2.7-r2v',
    'happyhorse-1.0-t2v',
    'happyhorse-1.0-i2v',
    'happyhorse-1.0-r2v',
    'happyhorse-1.0-video-edit'
  ));
```

> **Apply before testing.** Without this, `POST /api/ai-videos` returns 500 silently.
> Run: `supabase db push` (local) or apply via Supabase dashboard (production).

---

### Phase 4 — UI wiring

#### 4.1 — Add to `MODEL_ORDER`
**File:** `src/components/ai-videos/ModelTabSelector.tsx` (~line 12)

Add the 3 active HappyHorse models. Position before Wan 2.7 (or after — confirm preference):

```typescript
const MODEL_ORDER: ModelId[] = ([
  'seedance-2-0',
  'seedance-2-0-fast',
  'seedance-1-5',
  'happyhorse-1.0-t2v',    // ← new
  'happyhorse-1.0-i2v',    // ← new
  'happyhorse-1.0-r2v',    // ← new
  'wan2.7-t2v',
  'wan2.7-i2v',
  'wan2.7-r2v',
] as const).filter(id => !('hidden' in AI_VIDEO_MODELS[id] && AI_VIDEO_MODELS[id].hidden))
```

`happyhorse-1.0-video-edit` is omitted from the array (hidden, no UI).

#### 4.2 — Refactor `isI2V` / `isR2V` to use config flags
**File:** `src/components/ai-videos/VideoGeneratorForm.tsx` (~line 605)

```typescript
// BEFORE (hardcoded Wan IDs):
const isI2V = selectedModelId === 'wan2.7-i2v'
const isR2V = selectedModelId === 'wan2.7-r2v'

// AFTER (reads from shared model config — all current + future DashScope I2V/R2V models work automatically):
const modelConfig = AI_VIDEO_MODELS[selectedModelId as ModelId]
const isI2V = 'requiresImage' in modelConfig && modelConfig.requiresImage === true
const isR2V = 'requiresReferences' in modelConfig && modelConfig.requiresReferences === true
```

#### 4.3 — Fix submit options builder (~line 522)

```typescript
// BEFORE:
if (selectedModelId === 'wan2.7-i2v' && i2vImageUrl) {
  submitOptions.imgUrl = i2vImageUrl
}

// AFTER:
if (isI2V && i2vImageUrl) {
  submitOptions.imgUrl = i2vImageUrl
}
```

#### 4.4 — Fix pre-submit guards (~line 491)

```typescript
// BEFORE:
if (selectedModelId === 'wan2.7-i2v' && !i2vImageUrl) {
  toast.error('Please upload an image to animate.')
  return
}
if (selectedModelId === 'wan2.7-r2v' && r2vImageUrls.length === 0) {
  toast.error('Please upload at least one reference image.')
  return
}

// AFTER (uses the refactored isI2V / isR2V booleans):
if (isI2V && !i2vImageUrl) {
  toast.error('Please upload an image to animate.')
  return
}
if (isR2V && r2vImageUrls.length === 0) {
  toast.error('Please upload at least one reference image.')
  return
}
```

---

## Acceptance Criteria

- [ ] `happyhorse-1.0-t2v` appears in tab selector and generates videos via DashScope
- [ ] `happyhorse-1.0-i2v` shows image drop zone (4 MB limit), passes `{ type: "first_frame", url }` to DashScope
- [ ] `happyhorse-1.0-r2v` shows reference upload zone, passes `{ type: "reference_image", url }[]` to DashScope
- [ ] `happyhorse-1.0-video-edit` does not appear in tab selector (`hidden: true`)
- [ ] DB migration runs cleanly — all 4 model IDs accepted by constraint
- [ ] Existing Wan 2.7 I2V and R2V models continue working after `isI2V`/`isR2V` refactor
- [ ] `npx tsc --noEmit` passes — no type errors
- [ ] Public CDN URLs (not signed URLs) are passed to DashScope for image/video inputs
- [ ] `MODEL_LABELS` contains all 4 HappyHorse IDs for historical video card display

---

## Dependencies & Risks

| Risk | Mitigation |
|------|-----------|
| Duration / 1080P support unverified | Start with 2–15s range, 720P only — expand after API testing |
| `buildWanInput` refactor breaks Wan 2.7 | Wan models already have `requiresImage`/`requiresReferences` flags — refactor is equivalent. Verify with existing Wan 2.7 tests. |
| `isI2V`/`isR2V` refactor breaks form | `modelConfig.requiresImage` for `wan2.7-i2v` is already `true` — identical behaviour. |
| DB migration not applied before deploy | Apply via `supabase db push` before merging. 500 error is silent without logging. |
| Signed URLs from `upload-video` can't be passed to DashScope | `upload-video` returns `publicUrl` alongside `signedUrl` — always pass `publicUrl` to generation API. |

---

## References

### Internal
- Brainstorm: [docs/brainstorms/2026-04-29-happyhorse-1-0-video-models-brainstorm.md](docs/brainstorms/2026-04-29-happyhorse-1-0-video-models-brainstorm.md)
- Model config pattern: [src/lib/ai/ai-video-models.ts](src/lib/ai/ai-video-models.ts) — `wan2.7-i2v`, `wan2.7-r2v` entries
- DB migration template: [supabase/migrations/20260414_add_seedance2_models.sql](supabase/migrations/20260414_add_seedance2_models.sql)
- Provider: [src/lib/ai/dashscope-video-provider.ts](src/lib/ai/dashscope-video-provider.ts) — `WanModel` type, `buildWanInput`
- Upload — images: [src/app/api/ai-videos/upload-frame/route.ts](src/app/api/ai-videos/upload-frame/route.ts) — 4 MB, public URL
- Upload — videos: [src/app/api/ai-videos/upload-video/route.ts](src/app/api/ai-videos/upload-video/route.ts) — 50 MB, signed URL → public URL
- Upload — audio: [src/app/api/ai-videos/upload-audio/route.ts](src/app/api/ai-videos/upload-audio/route.ts) — 15 MB, public URL
- Form component: [src/components/ai-videos/VideoGeneratorForm.tsx](src/components/ai-videos/VideoGeneratorForm.tsx)
- Tab selector: [src/components/ai-videos/ModelTabSelector.tsx](src/components/ai-videos/ModelTabSelector.tsx)
- Constraint gotcha: [docs/solutions/integration-issues/seedance-2-0-model-constraint-and-multimodal-integration.md](docs/solutions/integration-issues/seedance-2-0-model-constraint-and-multimodal-integration.md)
