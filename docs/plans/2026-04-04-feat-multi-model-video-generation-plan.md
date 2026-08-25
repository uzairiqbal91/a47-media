---
title: "feat: Add Wan 2.7 Multi-Model Video Generation"
type: feat
status: active
date: 2026-04-04
deepened: 2026-04-04
---

# feat: Add Wan 2.7 Multi-Model Video Generation

## Enhancement Summary

**Deepened on:** 2026-04-04
**Research agents used:** best-practices-researcher, framework-docs-researcher, security-sentinel, performance-oracle, architecture-strategist, code-simplicity-reviewer, data-migration-expert, learnings-researcher, spec-flow-analyzer, kieran-typescript-reviewer, julik-frontend-races-reviewer

### Key Improvements
1. **28 spec gaps identified** — I2V ratio param should be removed (API ignores it), R2V combined media limit is 5 total (not 5+2+1), R2V supports 1080P (plan incorrectly restricted to 720P), DashScope may not support `quantity` param
2. **Critical security findings** — SSRF allowlist needs exact CDN hostnames (no wildcards), R2V uploads need magic-byte validation, Vercel 4.5MB body limit blocks 50MB video uploads (need direct-to-Supabase strategy), DashScope may not download Supabase URLs (same as BytePlus issue)
3. **Simplification opportunities** — Merge Phases 2/3/4 into single UI phase, drop config-driven form renderer in V1, V1 R2V images-only (defer video/audio references), drop filter chips from V1, ~200-300 LOC savings
4. **Performance patterns** — p-limit(20) for DashScope cron polling, batch completion UPDATEs, composite index for history filtering, per-provider drain dispatch
5. **Frontend race conditions** — Tab switch leaves stale frame URLs (atomic reset needed), R2V multi-upload needs per-slot state machine with AbortController, retry must call `setSelectedModel`, credit preview flashes during tab switch

### Critical Corrections from SpecFlow Analysis
- **R2V 1080P IS supported** — plan incorrectly restricts to 720P only. Remove restriction.
- **R2V combined media limit is 5 total** — not 5 images + 2 videos. Correct validation.
- **I2V ratio param** — DashScope ignores ratio for I2V (derived from input image). Remove from I2V config.
- **`quantity` param** — may not be supported by DashScope. Verify via API test or remove.
- **Voice reference** — tied to specific video reference, not standalone. R2V audio requires video.
- **`prompt_extend` + platform enhance** — double enhancement risk. Disable `prompt_extend` when user uses enhance-prompt.
- **DashScope `CANCELED`/`UNKNOWN` statuses** — not mapped in plan. `UNKNOWN` = keep polling, `CANCELED` = mark failed.
- **`watermark: false`** — should be sent explicitly in all requests.

## Overview

Add Wan 2.7 video generation models (T2V, I2V, R2V) from DashScope alongside the existing Seedance 1.5 provider in the AI Videos page (`/dashboard/ai-videos`). Users select models via tabs at the top of the generation form, each showing mode-specific fields. VideoEdit is deferred until API docs are published.

## Problem Statement / Motivation

- Seedance 1.5 is the only video generation model available — users have no choice of style, capability, or price
- Wan 2.7 offers unique capabilities not available in Seedance: image-to-video, reference-to-video (character consistency), multi-shot, native audio
- Different pricing tiers give users cost flexibility ($0.10-0.15/s Wan vs $0.03-0.05/s Seedance)
- Provider redundancy protects against single-provider downtime

## Proposed Solution

### Architecture: Provider-Dispatch Pattern

Extend the existing single-provider flow into a multi-provider system by:

1. Adding a `provider` column to `ai_video_generations` to route all downstream logic
2. Creating a `dashscope-video-provider.ts` module mirroring the Seedance provider pattern
3. Adding model tabs to the form UI with per-model field configurations
4. Extending `drain-pending-jobs.ts` to dispatch to the correct provider
5. Creating a server-side DashScope polling cron (no webhook support from DashScope)

### Model Tabs

```
┌──────────────┬──────────┬──────────┬──────────┐
│ Seedance 1.5 │ Wan T2V  │ Wan I2V  │ Wan R2V  │
└──────────────┴──────────┴──────────┴──────────┘
```

Each tab renders a different set of form fields from the model config in `ai-video-models.ts`.

## Technical Approach

### ERD: Database Changes

```mermaid
erDiagram
    ai_video_generations {
        uuid id PK
        uuid publisher_id FK
        text prompt
        text negative_prompt
        text model "CHECK IN (seedance-1-5, wan2.7-t2v, wan2.7-i2v, wan2.7-r2v)"
        text provider "byteplus | dashscope"
        text status "pending | processing | downloading | completed | failed | cancelled"
        text external_task_id
        jsonb options "All model-specific options stored here"
        text video_url
        text provider_video_url
        text storage_path
        integer duration_sec
        text ratio "16:9 | 4:3 | 1:1 | 3:4 | 9:16"
        text resolution "720P | 1080P"
        boolean audio_enabled
        jsonb reference_urls "Array of {type, url} for R2V inputs"
        integer input_duration_sec "For R2V billing (input video duration)"
        integer credit_cost
        boolean credits_refunded
        text storage_provider
        text reupload_status
        integer account_index "BytePlus only"
        text completed_via "webhook | poll"
        timestamptz created_at
        timestamptz updated_at
    }
```

### Implementation Phases

#### Phase 1: Foundation (DB + Provider + Plumbing)

**Goal:** DashScope provider works end-to-end for T2V via API, no UI changes yet.

##### 1.1 Database Migration (MUST run before any code deploy)
- `supabase/migrations/20260404_add_wan27_video_models.sql`

**BLOCKER fixes (existing constraints will reject Wan data):**
- **Expand `model` CHECK**: Current constraint only allows `('seedance-1-5', 'wan-2-6-t2v')` — all Wan inserts will fail without this
- **Raise `prompt` CHECK from 1500 → 5000**: Wan 2.7 supports 5000 char prompts. Long prompts will be silently rejected. (Seedance 1500 limit enforced at application layer instead)

**New columns:**
- `provider` (text, default `'byteplus'`) — for routing poll/drain logic. Backfill existing rows.

**NOT adding separate columns for Wan-specific fields** — use existing `options` JSONB instead (ratio, resolution, referenceUrls, audioEnabled, inputDurationSec all go in options). Less schema churn, no migration needed per new field.

**No changes needed to:** `storage_provider` CHECK (all reupload to Supabase), `credits` table (provider-agnostic), storage bucket policies (user-scoped path pattern), `account_index` (NULL for DashScope, ignored by existing index)

##### 1.2 DashScope Video Provider
- `src/lib/ai/dashscope-video-provider.ts`
- `submitWanJob(model, prompt, options)` — POST to `https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis`
  - Auth: `Authorization: Bearer $DASHSCOPE_API_KEY` + `X-DashScope-Async: enable`
  - Wan 2.7 params: `resolution` + `ratio` (NOT `size`), `prompt_extend`, `duration`, `audio`
  - I2V: `input.img_url` field
  - R2V: `input.media` array with `{type, url, name}` objects
  - Returns `output.task_id`
- `pollWanJob(taskId)` — GET `https://dashscope-intl.aliyuncs.com/api/v1/tasks/{taskId}`
  - Map DashScope statuses: `PENDING`→`pending`, `RUNNING`→`processing`, `SUCCEEDED`→`completed`, `FAILED`→`failed`
  - Video URL at `output.video_url` (confirm via real API call)
  - Returns `{ status, videoUrl?, errorMessage? }`
- Add `CANCELED`→`cancelled` and `UNKNOWN`→keep polling (do NOT mark failed) to status mapping
- Send `watermark: false` explicitly in all requests
- Returns `{ status, videoUrl?, errorMessage? }`
- Add SSRF entries: `dashscope-intl.aliyuncs.com` + DashScope CDN domains to `ALLOWED_VIDEO_HOSTS`

> **Research Insights — DashScope Provider:**
>
> **Verified CDN hostnames** (add ALL to SSRF allowlist — no wildcards):
> - `dashscope-result-sh.oss-accelerate.aliyuncs.com`
> - `dashscope-result-sh.oss-cn-shanghai.aliyuncs.com`
> - `dashscope-a717.oss-accelerate.aliyuncs.com`
>
> **Content moderation fires at TWO points:**
> 1. Submit-time (HTTP 400, no task created) — catch in `submitWanJob()`, refund immediately
> 2. Generation-time (task FAILED with `DataInspectionFailed`) — catch in poll, refund
>
> **DashScope error codes to map:** `InvalidApiKey` (401), `AccessDenied` (403), `Throttling`/`Throttling.RateQuota`/`Throttling.AllocationQuota` (429), `DataInspectionFailed` (400 or task FAILED), `InvalidParameter`, `UnsupportedOperation`
>
> **CRITICAL: DashScope may not download Supabase URLs** for I2V `img_url` and R2V `media[].url` — same issue as BytePlus swap-frame. Must test. If fails, need CDN URL passthrough or pre-signed URLs.
>
> **R2V billing trap:** DashScope bills `input_video_duration + output_video_duration`. V1 absorbs input cost (output-only billing to user) — document this for pricing review.
>
> **`wan2.7` is HTTP only** — no SDK support. All calls via fetch/axios.

> **Research Insights — Migration Safety (from data-migration-expert + learnings):**
>
> - **Verify exact constraint names** before ALTER: `SELECT conname FROM pg_constraint WHERE conrelid = 'ai_video_generations'::regclass;` — constraint names may differ from what you expect
> - **CHECK constraint must deploy BEFORE code** — if code sends `wan2.7-t2v` before migration runs, INSERT fails silently
> - **Backfill existing wan-2-6-t2v rows**: Set `provider = 'dashscope'` (NOT `byteplus`). These rows were created by the old Wan 2.6 integration.
> - **Application-layer guards block Wan even after migration** — the `isValidModelId()` check at `route.ts:139` returns "must be seedance-1-5". Update simultaneously.
> - **All operations safe at ~1100 rows** — no table locking concerns
> - **Rollback**: `ALTER TABLE ai_video_generations DROP COLUMN IF EXISTS provider; ALTER TABLE ... ADD CONSTRAINT ... CHECK (model IN ('seedance-1-5', 'wan-2-6-t2v'));`

##### 1.3 Provider Dispatch in API Routes
- `src/app/api/ai-videos/route.ts` (POST): Route to `submitWanJob()` or `submitSeedanceJob()` based on `model` prefix
- `src/app/api/ai-videos/[id]/route.ts` (GET poll): Route to `pollWanJob()` or `pollSeedanceJob()` based on row's `provider`
  - **Remove** the hardcoded `if (row.model !== 'seedance-1-5') { mark failed }` guard
- `src/lib/ai/drain-pending-jobs.ts`: Read `provider` from each pending row, dispatch to correct submit function
  - **Remove** the `.eq('model', 'seedance-1-5')` filter

##### 1.4 DashScope Server-Side Polling Cron
- `src/app/api/cron/poll-dashscope/route.ts`
- Runs every 30s via Vercel cron
- Queries `ai_video_generations` WHERE `provider = 'dashscope'` AND `status IN ('pending', 'processing')` AND `external_task_id IS NOT NULL`
- Polls each task via `pollWanJob()`, calls `handleVideoCompletion()` on success
- Uses same CAS guard pattern: `UPDATE SET status='downloading' WHERE status='processing'` + check `claimed`
  - **CRITICAL (from learnings):** CAS must transition to a DIFFERENT status (`processing → downloading`). Same-to-same CAS is a no-op in PostgreSQL.
- Stale job cleanup: >30 min in `processing` → mark `failed` + refund credits

> **Research Insights — Polling Cron (from performance-oracle + learnings):**
>
> - **Use `p-limit(20)`** to bound concurrent poll requests (don't DDoS DashScope)
> - **Batch completion UPDATEs**: `WHERE id = ANY(ARRAY[...])` instead of N individual updates
> - **Credit refund on ALL failure paths** — including content moderation, timeout, unknown errors (from learnings)
> - **Drain function is highest-risk modification** (architecture review) — it's the shared queue for ALL providers. Test thoroughly.
> - **Provider-aware drain**: Query pending jobs per provider, dispatch in parallel (not sequential)
> - **`handleVideoCompletion()` is provider-agnostic** — reuse as-is, never duplicate (from learnings)

##### 1.5 Credit Pricing for Wan Models
- `src/lib/ai/ai-video-models.ts`: Add Wan model entries with pricing
  - Wan 720P: **4 credits/sec**, Wan 1080P: **6 credits/sec** (break-even for now — **revisit before production launch**, see `docs/reference/video-model-pricing.md`)
  - R2V: `outputDuration × rate` (input duration billed by DashScope but not double-charged to user — simplify to output-only billing in V1)
- **Refactor** `calculateVideoCreditCost(duration, resolution)` → `calculateVideoCreditCost(model, duration, resolution)`:
  - Currently Seedance-only with hardcoded `RESOLUTION_MULTIPLIERS` (720p:1, 1080p:2)
  - Add per-model rate tables: Seedance stays `duration × {720p:1, 1080p:2}`, Wan uses `duration × {720P:4, 1080P:6}`
  - Update all call sites (API route, form cost preview)
- **Credit transaction descriptions**: Include model name in `p_description` param
  - Currently: `'AI Video generation'` → Change to: `'Wan T2V video generation'`, `'Seedance 1.5 video generation'`, etc.
  - Enables per-model cost auditing in credit transaction history

> **Research Insights — TypeScript Patterns (from kieran-typescript-reviewer):**
>
> - **Use `satisfies` operator** for model registry: `const AI_VIDEO_MODELS = { ... } satisfies Record<string, VideoModelConfig>` — preserves literal types while ensuring structure
> - **Separate resolution types**: `type SeedanceResolution = '720p' | '1080p'` vs `type WanResolution = '720P' | '1080P'` — different string literals, must not be conflated
> - **Discriminated union for form fields** with exhaustive `never` check in switch/case
> - **Extract to separate files**: `video-field-types.ts`, `credit-calculator.ts`, `dashscope-video-client.ts`, `wan-video-options.ts`
> - **Parse JSONB options on read** with typed guard functions (don't trust raw JSON shape)
>
> **Credit pricing — simple function (from simplicity review):**
> ```typescript
> function calculateVideoCreditCost(model: string, durationSec: number, resolution: string): number {
>   const isWan = model.startsWith('wan');
>   const is1080 = resolution === '1080P' || resolution === '1080p';
>   const rate = isWan ? (is1080 ? 6 : 4) : (is1080 ? 2 : 1);
>   return durationSec * rate;
> }
> ```

#### Phase 2: UI — Model Tabs + Wan T2V Form

**Goal:** Users can switch between Seedance and Wan T2V in the UI and generate T2V videos.

##### 2.1 Model Tab Selector Component
- `src/components/ai-videos/ModelTabSelector.tsx`
- Renders horizontal tabs from `AI_VIDEO_MODELS` keys
- Stores selected model in component state (default: `seedance-1-5`)
- Persists last selection in `localStorage('ai-video-selected-model')`
- Each tab shows model label + small price indicator

##### 2.2 Extend AI_VIDEO_MODELS Config
- `src/lib/ai/ai-video-models.ts`: Add Wan model configs
```typescript
'wan2.7-t2v': {
  label: 'Wan T2V',
  provider: 'dashscope',
  modelId: 'wan2.7-t2v',
  maxPromptChars: 5000,
  options: {
    ratio: { type: 'pill-group', choices: ['16:9','4:3','1:1','3:4','9:16'], default: '16:9' },
    duration: { type: 'range', min: 2, max: 15, step: 1, default: 5, suffix: 's' },
    resolution: { type: 'pill-group', choices: ['720P','1080P'], default: '720P' },
    quantity: { type: 'range', min: 1, max: 4, step: 1, default: 1 },
    generateAudio: { type: 'boolean', default: true },
    promptExtend: { type: 'boolean', default: true, label: 'Auto-enhance prompt' },
  },
},
```

##### 2.3 Update VideoGeneratorForm
- `src/components/ai-videos/VideoGeneratorForm.tsx`
- Accept `selectedModel` prop → render fields from `AI_VIDEO_MODELS[selectedModel].options`
- Update prompt char counter to use model's `maxPromptChars`
- Update cost preview to use model-specific pricing
- Pass `model` in submission payload

##### 2.4 Update AiVideoStudio
- `src/components/ai-videos/AiVideoStudio.tsx`
- Add `ModelTabSelector` above form in left panel
- Pass `selectedModel` to `VideoGeneratorForm`
- On retry from history: set `selectedModel` to the retried video's model

##### 2.5 History Panel — Model Badges + Credit Cost Display
- `src/components/ai-videos/VideoCard.tsx`:
  - Add model label badge using `MODEL_LABELS[video.model]` (currently exists but unused in UI)
  - Add credit cost display: `{video.credit_cost} cr` badge on completed/failed cards
  - For failed cards: show "Refunded" next to cost if `credits_refunded`
  - `MetadataBadges` currently shows duration/resolution/ratio — prepend model badge in a distinct color
- `src/components/ai-videos/VideoLightbox.tsx`:
  - Add model name in lightbox metadata header
  - Show credit cost in lightbox details
  - For I2V: show source image thumbnail in lightbox details panel
  - For R2V: show reference file list (names + types) in lightbox details
- `src/components/ai-videos/VideoHistoryList.tsx`: Add filter chips (All | Seedance | Wan T2V | Wan I2V | Wan R2V)
- Filter by `model` field on video objects

> **Research Insights — Frontend Race Conditions (from julik-frontend-races-reviewer):**
>
> - **Tab switch leaves stale state**: When switching model tabs, perform atomic reset — clear frame URLs, abort pending uploads, reset form fields in a single state update (not multiple `setState` calls)
> - **Retry doesn't switch model tab**: Retry from history prefills form but `setSelectedModel(video.model)` is missing. Add it to the prefill effect.
> - **Credit preview flashes wrong price**: During tab switch, old model's pricing shows briefly. Use `useMemo` with `selectedModel` as dependency, or defer credit calculation until form stabilizes.
> - **Lightbox should use video ID not array index** — array index shifts as new videos are added, causing wrong video to open
>
> **Simplification (from simplicity review):**
> - **Drop filter chips from V1** — model badges on cards are sufficient for visual scanning. Add chips in V2 when users actually request filtering.
> - **Drop config-driven form renderer** — hardcode 3 form layouts (T2V, I2V, R2V) directly. Config-driven adds complexity for only 4 models.

> **Research Insights — Performance (from performance-oracle):**
>
> - **Add composite index** for history queries: `CREATE INDEX idx_video_gens_user_provider_model_created ON ai_video_generations (user_id, provider, model, created_at DESC)` — supports filter chips without sequential scan
> - **Module-scope credit pricing cache** with 5-min TTL to avoid re-reading config on every request
> - **Provider-split reupload cron batches** — DashScope and BytePlus CDN URLs have different TTLs, batch separately

#### Phase 3: Wan I2V (Image-to-Video)

**Goal:** Users can upload an image or pick from AI Images library, then generate I2V video.

##### 3.1 I2V Form Fields
- `src/components/ai-videos/ImageSourcePicker.tsx`
  - Two modes: "Upload" (drag+drop / file picker) and "Library" (grid of user's AI-generated images)
  - Library mode: fetch from `ai_image_generations` WHERE `publisher_id = user.id` AND `status = 'completed'`
  - Validates: accepted formats (JPEG, PNG, WebP), max 10MB
  - Uploads to `/api/ai-videos/upload-frame` → returns permanent Supabase URL
  - Shows selected image thumbnail in the form

##### 3.2 AI_VIDEO_MODELS Config for I2V
```typescript
'wan2.7-i2v': {
  label: 'Wan I2V',
  provider: 'dashscope',
  modelId: 'wan2.7-i2v',
  maxPromptChars: 5000,
  requiresImage: true,
  options: {
    // NOTE: No ratio field — DashScope derives ratio from input image dimensions
    duration: { type: 'range', min: 2, max: 10, step: 1, default: 5, suffix: 's' },
    resolution: { type: 'pill-group', choices: ['720P','1080P'], default: '720P' },
    // NOTE: quantity may not be supported — verify via API test before shipping
    promptExtend: { type: 'boolean', default: true },
  },
},
```

> **SpecFlow correction:** I2V ratio is derived from input image, not user-selectable. Removed from config.

##### 3.3 Submit Flow for I2V
- `submitWanJob()` passes `input.img_url` from the uploaded/selected image URL
- Prompt describes desired motion (not the scene — the image already shows the scene)

#### Phase 4: Wan R2V (Reference-to-Video)

**Goal:** Users can upload multiple references (images, videos, voice) for character-consistent video generation.

##### 4.1 R2V Reference Upload Component
- `src/components/ai-videos/ReferenceUploader.tsx`
  - **V1: Images only** (defer video/audio references to V2 — simpler UX, avoids Vercel body limit issue)
  - Upload supporting: images (JPEG/PNG/WebP, max 10MB)
  - Shows uploaded references as removable chips/thumbnails
  - Each reference gets a name label (`Image1`, `Image2`, etc.) matching DashScope's naming convention
  - Max references: 5 total (combined limit per DashScope docs)
  - **Direct-to-Supabase upload** for files — Vercel 4.5MB body limit blocks large payloads

> **Security Insights (from security-sentinel):**
> - **Magic-byte validation** for all uploaded files — verify actual file type matches MIME, not just extension
> - **R2V video uploads (V2)**: 50MB MP4 exceeds Vercel 4.5MB body limit. Strategy: direct-to-Supabase upload via signed URL, then pass Supabase URL to DashScope.
> - **Provider dispatch needs strict allowlist**: validate `provider` value is exactly `'byteplus' | 'dashscope'`, not arbitrary string
>
> **Frontend races (from julik-frontend-races-reviewer):**
> - **AbortController per upload slot** — cancel in-flight uploads when user removes a reference
> - **Per-slot state machine** for R2V uploads: `idle → uploading → uploaded → error` — prevents stale URL references

##### 4.2 AI_VIDEO_MODELS Config for R2V
```typescript
'wan2.7-r2v': {
  label: 'Wan R2V',
  provider: 'dashscope',
  modelId: 'wan2.7-r2v',
  maxPromptChars: 5000,
  requiresReferences: true,
  options: {
    duration: { type: 'range', min: 2, max: 10, step: 1, default: 5, suffix: 's' },
    resolution: { type: 'pill-group', choices: ['720P','1080P'], default: '720P' },
    promptExtend: { type: 'boolean', default: true },
  },
},
```

> **SpecFlow corrections for R2V:**
> - **R2V supports 1080P** — original plan incorrectly restricted to 720P only. Added 1080P option.
> - **Combined media limit is 5 total** (not 5 images + 2 videos + 1 audio). Update validation.
> - **Voice reference requires a video reference** — audio is not standalone. UI must enforce: audio upload only enabled when at least one video reference is present.
> - **`quantity` removed** — may not be supported by DashScope for R2V.

##### 4.3 Submit Flow for R2V
- Build `input.media` array from uploaded references: `[{type:'image', url, name:'Image1'}, {type:'video', url, name:'Video1'}, ...]`
- Reference names use Wan 2.7 convention: `Image1`/`Video1`/`Audio1` (not `character1`)
- Store `reference_urls` JSONB on the DB row for history display and retry

##### 4.4 R2V Cost Preview
- V1: Bill on output duration only (simpler UX)
- DashScope bills input+output but we absorb the input cost difference for simplicity
- Show: `{duration}s × {rate}/s = {total} credits`

#### Phase 5: Enhance Prompt + Polish

**Goal:** Model-aware prompt enhancement, error handling, and UX polish.

##### 5.1 Model-Aware Prompt Limits + Enhance Prompt

**Hardcoded values that must become model-aware:**

1. `src/app/api/ai-videos/route.ts:136` — `prompt.length > 1500` hardcoded → read from `AI_VIDEO_MODELS[model].maxPromptChars`
2. `src/app/api/ai-videos/enhance-prompt/route.ts` — 5 changes:
   - Accept `model` parameter from client
   - System prompt: "Keep under 1500 characters" → use model's char limit
   - `loadSeedanceGuide()` → branch: `loadWanPromptGuide()` for Wan (from `docs/reference/wan-prompt-guide.md`)
   - `maxTokens: 600` → ~1500 for Wan (5000 chars needs more output tokens)
   - `condensePromptIfNeeded(enhanced)` → pass model limit: `condensePromptIfNeeded(enhanced, maxChars)`
   - Wan guide uses different formulas (entity+scene+motion+aesthetic+sound) vs Seedance
3. Form char counter — already model-aware via `AI_VIDEO_MODELS[model].maxPromptChars`, just set `5000` on Wan configs

> **SpecFlow insight — Double enhancement risk:**
> If user clicks "Enhance prompt" AND `promptExtend: true` is set in options, the prompt gets enhanced twice (once by our LLM, once by DashScope). **Fix:** When user uses enhance-prompt endpoint, set `prompt_extend: false` in the API request automatically. Add a note in the UI: "Auto-enhance is disabled when using AI enhancement."

##### 5.2 Refine/Swap-Frame Handling for Multi-Model

**Current flow (Seedance-only):**
1. Refine chat (`refine-prompt/route.ts`) → asks what went wrong → outputs `refinedPrompt`
2. Swap frame (`swap-frame/route.ts`) → generates corrected first frame via Seedream 5.0 → dual URLs (Supabase + CDN)
3. Re-generate → passes refined prompt + CDN frame URL as `firstFrameUrl` to Seedance

**What's hardcoded to Seedance:**
- `refine-prompt/route.ts`: System prompt says "Seedance 1.5 Pro", loads `seedance-1.5-pro-prompt-guide.md`, pipeline explanation names Seedream+Seedance, 1500 char limit
- `swap-frame/route.ts:266`: Hard gate `if (!video.model?.includes('seedance'))` → 400
- `VideoLightbox.tsx:395`: `isSwapEligible` checks `video.model?.includes('seedance')`

**V1 approach — model-aware refine chat, Seedance-only swap frame:**

| Capability | Seedance 1.5 | Wan T2V | Wan I2V | Wan R2V |
|---|---|---|---|---|
| Refine prompt chat | ✅ (Seedance guide) | ✅ (Wan guide, 5000 chars) | ✅ (Wan guide) | ✅ (Wan guide) |
| Swap frame preview | ✅ (Seedream → firstFrameUrl) | ❌ (no firstFrame support) | ❌ (user provides own image) | ❌ |
| Dual prompt (image+video) | ✅ | ❌ (single prompt) | ❌ | ❌ |

**Changes needed:**
1. `refine-prompt/route.ts`:
   - Accept `model` from client request body
   - Branch system prompt: Seedance → current, Wan → load `wan-prompt-guide.md`, 5000 char limit, remove dual-prompt pipeline explanation
   - Branch `condensePromptIfNeeded()` limit by model
2. `useRefinementChat.tsx`: Pass `video.model` in POST body to refine-prompt API
3. `swap-frame/route.ts`: Keep Seedance-only gate (correct — Wan doesn't support firstFrameUrl)
4. `VideoLightbox.tsx`: `isSwapEligible` already gates on `seedance` → Wan videos automatically skip frame preview question and show "Generate video" directly
5. `VideoCard.tsx`: Refine button visibility — show for ALL models (refine chat works for all), swap-frame auto-hidden by eligibility check

**Good news:** The existing `isSwapEligible` gate means the UI flow **already degrades gracefully** for non-Seedance models. User sees: refine chat → refined prompt → "Generate video" button (no frame preview question).

**Future V2:** Wan I2V could power a swap-frame-like flow where the refined prompt generates a reference image, then I2V animates it.

##### 5.3 DashScope Error Handling
- Map DashScope error codes to user-friendly messages:
  - Content filter → "Your prompt was flagged by content moderation. Please modify and try again."
  - Quota exceeded → "DashScope quota exceeded. Please try again later or use Seedance."
  - Invalid params → "Invalid generation settings. Please check your options."
  - Task expired → "Generation timed out. Credits have been refunded."
- All failure paths call `refundVideoCredits()`

> **Research Insights — Full DashScope Error Code Table:**
>
> | Error Code | HTTP | Meaning | User Message |
> |---|---|---|---|
> | `InvalidApiKey` | 401 | Bad API key | (internal — don't expose) |
> | `AccessDenied` | 403 | Account suspended | "Service temporarily unavailable" |
> | `Throttling` | 429 | Per-second rate limit | "Too many requests. Try again in a moment." |
> | `Throttling.RateQuota` | 429 | Per-minute quota | "Rate limit exceeded. Try Seedance or wait." |
> | `Throttling.AllocationQuota` | 429 | Daily/monthly cap | "DashScope quota exceeded. Use Seedance." |
> | `DataInspectionFailed` | 400 or task FAILED | Content moderation | "Content flagged. Please modify your prompt." |
> | `InvalidParameter` | 400 | Bad params | "Invalid settings. Check your options." |
> | `BadRequest.TooLarge` | 400 | File too large | "File exceeds size limit." |
> | Task `CANCELED` | — | Cancelled by system | "Generation cancelled. Credits refunded." |
> | Task `UNKNOWN` | — | Temporary state | **Keep polling — do NOT mark failed** |

##### 5.4 Vercel Cron Configuration
- `vercel.json`: Add DashScope polling cron
```json
{
  "crons": [
    { "path": "/api/cron/poll-dashscope", "schedule": "* * * * *" }
  ]
}
```
Note: Vercel cron minimum is 1 minute. For faster polling, the client-side 60s poll loop serves as the primary mechanism; the cron is the fallback for closed tabs.

## Acceptance Criteria

### Functional Requirements

- [ ] User can switch between Seedance 1.5, Wan T2V, Wan I2V, and Wan R2V via tabs
- [ ] Each tab shows model-specific form fields (prompt, resolution, ratio, duration, audio, image upload, reference upload)
- [ ] Wan T2V generates videos with text prompts, optional audio, 2-15s duration
- [ ] Wan I2V accepts an uploaded image or AI Images library pick, generates motion video
- [ ] Wan R2V accepts multiple references (images + videos + voice) and generates character-consistent video
- [ ] Credit cost preview updates in real-time as user changes settings
- [ ] Per-model credit pricing reflects Wan rates ($0.10/s 720P, $0.15/s 1080P)
- [ ] Credits are deducted upfront and refunded on all failure paths
- [ ] History panel shows model badge on each video card
- [ ] History filter chips work: All | Seedance | Wan T2V | Wan I2V | Wan R2V
- [ ] Retry from history repopulates correct model tab and all settings
- [ ] Enhance prompt is model-aware (Wan conventions for Wan models, Seedance for Seedance)
- [ ] Refine chat works for ALL models (model-aware system prompt); swap-frame preview is Seedance-only
- [ ] `prompt_extend` auto-disabled when user uses enhance-prompt (prevent double enhancement)
- [ ] `watermark: false` sent explicitly in all DashScope requests
- [ ] DashScope `UNKNOWN` status keeps polling (not marked failed)
- [ ] DashScope `CANCELED` status marks failed + refunds credits
- [ ] DashScope errors surface user-friendly messages
- [ ] Server-side cron polls DashScope jobs when browser is closed
- [ ] Completed videos serve CDN URL immediately, reupload to Supabase in background

### Non-Functional Requirements

- [ ] SSRF allowlist includes exact DashScope CDN hostnames (no wildcards): `dashscope-result-sh.oss-accelerate.aliyuncs.com`, `dashscope-result-sh.oss-cn-shanghai.aliyuncs.com`, `dashscope-a717.oss-accelerate.aliyuncs.com`
- [ ] R2V uploads validated with magic-byte checks (not just MIME type)
- [ ] Provider dispatch validates `provider` against strict allowlist (`'byteplus' | 'dashscope'`)
- [ ] DB migration is backwards-compatible (new columns nullable, existing rows unaffected)
- [ ] Existing Seedance flow is completely unchanged
- [ ] No secrets in code (DASHSCOPE_API_KEY in env only)
- [ ] Concurrency limits apply across both providers (shared `MAX_USER_CONCURRENT_JOBS`)

## Dependencies & Risks

### Dependencies
- `DASHSCOPE_API_KEY` env var configured on Vercel
- DashScope CDN hostnames confirmed via real API test calls
- Wan 2.7 API response shape confirmed (video_url path in poll response)

### Risks
| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| DashScope poll response shape differs from docs | Medium | High | Curl real endpoint before writing parser. Add response fixture as comment. |
| DashScope CDN uses unknown hostnames | Medium | High | Test API, capture all URLs, add to SSRF allowlist preemptively |
| Wan 2.7 generation takes >2 min (Vercel timeout) | Low | Medium | Client polls at 60s; server cron polls every 1 min. No single request needs to wait. |
| R2V input-duration billing surprises users | Medium | Medium | V1: bill output-only. Simpler UX, absorb small cost difference. |
| DashScope per-key concurrency limits | Medium | Medium | Start with single key. Monitor 429s. Add key rotation in V2 if needed. |

> **Research Insights — Architecture (from architecture-strategist):**
>
> **Recommended file modification order** (minimize regression risk):
> 1. Migration SQL (deploy first, independent)
> 2. `dashscope-video-provider.ts` (new file, no existing code touched)
> 3. `ai-video-models.ts` (add configs, extend calculator)
> 4. `ai-video-providers.ts` (SSRF allowlist — small, testable)
> 5. `route.ts` POST (provider dispatch — test with curl before UI)
> 6. `[id]/route.ts` GET (poll dispatch)
> 7. `drain-pending-jobs.ts` (highest risk — test extensively)
> 8. UI components (last — backend must work first)
>
> **Key principle from learnings:** "Curl first, code second" — test every DashScope endpoint with real curl requests before writing the TypeScript client. Capture actual response shapes as test fixtures.

## File Changes Summary

### New Files
| File | Purpose |
|------|---------|
| `src/lib/ai/dashscope-video-provider.ts` | DashScope submit + poll functions |
| `src/components/ai-videos/ModelTabSelector.tsx` | Tab selector component |
| `src/components/ai-videos/ImageSourcePicker.tsx` | I2V image upload + library picker |
| `src/components/ai-videos/ReferenceUploader.tsx` | R2V multi-reference upload |
| `src/app/api/cron/poll-dashscope/route.ts` | Server-side DashScope polling cron |
| `supabase/migrations/20260404_add_wan27_video_models.sql` | DB migration |

### Modified Files
| File | Changes |
|------|---------|
| `src/lib/ai/ai-video-models.ts` | Add Wan model configs + pricing |
| `src/lib/ai/ai-video-providers.ts` | Add DashScope CDN to SSRF allowlist |
| `src/app/api/ai-videos/route.ts` | Provider dispatch on POST |
| `src/app/api/ai-videos/[id]/route.ts` | Provider dispatch on GET poll |
| `src/lib/ai/drain-pending-jobs.ts` | Remove Seedance hardcode, add provider dispatch |
| `src/app/api/ai-videos/enhance-prompt/route.ts` | Add `model` param, Wan-specific prompt guide |
| `src/components/ai-videos/AiVideoStudio.tsx` | Add ModelTabSelector, pass selectedModel |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Render fields from model config, model-specific char limit |
| `src/components/ai-videos/VideoCard.tsx` | Add model badge, hide refine for Wan |
| `src/components/ai-videos/VideoHistoryList.tsx` | Add filter chips |
| `vercel.json` | Add DashScope polling cron |

## Open Questions (Pre-Implementation)

1. **DashScope CDN hostnames** — Must be confirmed via real API test before SSRF allowlist update. Block: Phase 1.2.
2. **DashScope poll response shape** — Confirm `output.video_url` path via real API call. Block: Phase 1.2.
3. **DashScope per-key concurrency limit** — Check docs or test empirically. Informs whether we need early key rotation.
4. **R2V accepted formats/sizes** — Confirm via DashScope docs or API testing. Block: Phase 4.1.

## References & Research

### Internal References
- Brainstorm: [brainstorm](../brainstorms/2026-04-04-multi-model-video-generation-brainstorm.md)
- Wan 2.7 API specs: [api-specs](../reference/wan2.7-api-specs.md)
- Wan prompt guide: [prompt-guide](../reference/wan-prompt-guide.md)
- Existing provider: `src/lib/ai/ai-video-providers.ts`
- Model config: `src/lib/ai/ai-video-models.ts`
- Credit billing: `src/lib/credits/refund-video-credits.ts`
- Video completion: `src/lib/storage/handle-video-completion.ts`
- Drain queue: `src/lib/ai/drain-pending-jobs.ts`

### Solution Docs (Institutional Learnings)
- Polling response path gotcha: `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md`
- SSRF allowlist lessons: `docs/solutions/integration-issues/byteplus-cdn-proxy-cors-ssrf-partial-mp4.md`
- CDN URL dual-URL pattern: `docs/solutions/integration-issues/seedance-swap-frame-supabase-url-download-failure.md`
- Immediate CDN serve: `docs/solutions/performance-issues/ai-video-immediate-cdn-serve-background-reupload.md`
- Webhook/poll race CAS: `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md`
- Concurrency/rate limits: `docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md`
- Credit billing architecture: `docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md`
