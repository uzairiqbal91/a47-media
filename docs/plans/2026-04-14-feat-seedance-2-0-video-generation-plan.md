---
title: "feat: Add Seedance 2.0 Video Generation"
type: feat
status: active
date: 2026-04-14
brainstorm: docs/brainstorms/2026-04-14-seedance-2-0-multi-model-video-brainstorm.md
branch: feat/seedance-2-0-video
---

# feat: Add Seedance 2.0 Video Generation

## Overview

Add Seedance 2.0 (standard + fast) to the AI video generation page, supporting all modes: text-to-video, image-to-video (first/last frame), and multimodal reference (up to 9 images + 3 videos + 3 audio). This uses the same BytePlus provider endpoint and webhook as Seedance 1.5 but with a fundamentally different `content[]` array request format.

## Problem Statement

Currently only Wan 2.7 models are visible (Seedance 1.5 is hidden). Seedance 2.0 adds multimodal reference capabilities (video + audio inputs) that Wan doesn't have, plus native audio generation, wider aspect ratios (21:9), and longer duration (up to 15s). Users need access to this new model.

## Proposed Solution

Extend the existing BytePlus provider with a content array builder for Seedance 2.0. Add two new model entries (standard + fast). Add a unified drag-and-drop upload zone for multimodal references. Reuse existing webhook endpoint.

## Implementation Phases

### Phase 1: Model Configuration + Provider Logic

**Goal:** Backend can accept and submit Seedance 2.0 jobs.

#### 1.1 Add model configs to `ai-video-models.ts`

Add two entries: `seedance-2-0` and `seedance-2-0-fast`.

```typescript
// src/lib/ai/ai-video-models.ts

'seedance-2-0': {
  label: 'Seedance 2.0',
  provider: 'byteplus',
  modelId: 'dreamina-seedance-2-0-260128',
  description: 'Multimodal video generation with image, video & audio references',
  maxPromptChars: 1000,  // BytePlus recommends <1000 words for English
  maxNegativePromptChars: 500,
  options: [
    { key: 'ratio', type: 'icon-grid', label: 'Aspect Ratio',
      choices: ['16:9','4:3','1:1','3:4','9:16','21:9','adaptive'],
      default: 'adaptive' },
    { key: 'duration', type: 'range', label: 'Duration',
      min: 4, max: 15, step: 1, suffix: 's', default: 5,
      smartDuration: true },  // NEW: supports -1 for smart duration
    { key: 'resolution', type: 'pill-group', label: 'Resolution',
      choices: ['720p'], default: '720p' },  // 720p only
    { key: 'generateAudio', type: 'boolean', label: 'Generate Audio',
      default: true },
    { key: 'quantity', type: 'range', label: 'Quantity',
      min: 1, max: 2, step: 1, default: 1 },
  ],
  supportsReferences: true,  // NEW flag for multimodal reference mode
  supportsFirstLastFrame: true,  // NEW flag for I2V first/last frame
  // Note: supportsAudio not needed — audio is via reference uploads, not separate field
},

'seedance-2-0-fast': {
  // Same as above except:
  label: 'Seedance 2.0 Fast',
  modelId: 'dreamina-seedance-2-0-fast-260128',
  description: 'Faster generation, ~20% cheaper',
}
```

**New model flags:**
- `supportsReferences: true` — enables multimodal upload zone (images + videos + audio)
- `supportsFirstLastFrame: true` — enables first/last frame image slots
- `smartDuration: true` — adds a "Smart" option (-1) to duration slider

**Files:** `src/lib/ai/ai-video-models.ts`

#### 1.2 Extend BytePlus provider with content array builder

Add `buildSeedance2Content()` to `ai-video-providers.ts`.

```typescript
// src/lib/ai/ai-video-providers.ts

interface Seedance2Reference {
  type: 'image' | 'video' | 'audio'
  url: string
  role?: 'first_frame' | 'last_frame' | 'reference_image' | 'reference_video' | 'reference_audio'
}

function buildSeedance2Content(
  prompt: string,
  references: Seedance2Reference[],
  negativePrompt?: string
): object[] {
  const content: object[] = []

  // Images first (BytePlus convention: media before text)
  // First frame
  const firstFrame = references.find(r => r.role === 'first_frame')
  if (firstFrame) {
    content.push({ type: 'image_url', image_url: { url: firstFrame.url }, role: 'first_frame' })
  }

  // Last frame
  const lastFrame = references.find(r => r.role === 'last_frame')
  if (lastFrame) {
    content.push({ type: 'image_url', image_url: { url: lastFrame.url }, role: 'last_frame' })
  }

  // Reference images
  for (const ref of references.filter(r => r.role === 'reference_image')) {
    content.push({ type: 'image_url', image_url: { url: ref.url }, role: 'reference_image' })
  }

  // Reference videos
  for (const ref of references.filter(r => r.role === 'reference_video')) {
    content.push({ type: 'video_url', video_url: { url: ref.url }, role: 'reference_video' })
  }

  // Reference audio
  for (const ref of references.filter(r => r.role === 'reference_audio')) {
    content.push({ type: 'audio_url', audio_url: { url: ref.url }, role: 'reference_audio' })
  }

  // Text prompt last
  const fullPrompt = negativePrompt ? `${prompt} --negative_prompt ${negativePrompt}` : prompt
  content.push({ type: 'text', text: fullPrompt })

  return content
}
```

Update `submitSeedanceJob()` to detect Seedance 2.0 models and use `content` array + top-level params (`ratio`, `duration`, `resolution`, `generate_audio`, `watermark: false`).

**Mutual exclusivity validation:** If any reference has `first_frame` or `last_frame` role, reject any `reference_image`/`reference_video`/`reference_audio` roles (API constraint).

**New top-level params for 2.0:**
- `callback_url` — reuse existing webhook URL
- `return_last_frame: false` — not needed initially
- `safety_identifier` — hash of user ID

**Files:** `src/lib/ai/ai-video-providers.ts`

#### 1.3 Update API route to handle Seedance 2.0

Extend the POST handler in `route.ts`:

- Add `references` field to request body validation (array of `{ type, url, role }`)
- Validate mutual exclusivity: first/last frame mode vs multimodal reference mode
- SSRF validate all reference URLs (images, videos, audio) via `isValidFrameUrl()` or new `isAllowedReferenceUrl()`
- Pass references to `buildSeedance2Content()` → `submitSeedanceJob()`
- Existing concurrency, rate limit, credit deduction, webhook, and queue logic all apply unchanged

**Input validation rules:**
- Images: max 9 references OR 1-2 first/last frames (mutually exclusive)
- Videos: max 3, each ≤50MB (validated at upload time)
- Audio: max 3, requires at least 1 image or video alongside
- Total references: max 12
- Request body: <64MB total

**Files:** `src/app/api/ai-videos/route.ts`

#### 1.4 SSRF allowlist — verify no new domains needed

Seedance 2.0 uses the same BytePlus endpoint and CDN. The existing allowlist (`bytepluses.com`, `volces.com`, etc.) should cover it. **Verify during testing** by checking actual CDN URLs in responses.

If new domains appear, update all 3 places simultaneously:
1. `ALLOWED_VIDEO_HOSTS` in `ai-video-providers.ts`
2. `media-src` in `next.config.js`
3. `connect-src` in `next.config.js`

**Files:** `src/lib/ai/ai-video-providers.ts`, `next.config.js`

---

### Phase 2: Video Upload Endpoint

**Goal:** Users can upload reference videos for Seedance 2.0.

#### 2.1 Create video upload endpoint

New endpoint: `POST /api/ai-videos/upload-video`

Pattern mirrors existing `upload-audio/route.ts`:

```typescript
// src/app/api/ai-videos/upload-video/route.ts

const MAX_VIDEO_SIZE = 50 * 1024 * 1024  // 50MB
const ALLOWED_VIDEO_MIME = ['video/mp4', 'video/quicktime']

// Flow:
// 1. Auth check
// 2. formData.get('file') — validate MIME + size
// 3. Magic byte detection: MP4 (ftyp box) / MOV (ftyp+qt)
// 4. Upload to ai_videos bucket: {userId}/uploads/video-{timestamp}.{ext}
// 5. Return { url: publicUrl }
```

**Important:** Vercel has a 4.5MB body limit on API routes. For 50MB videos, we need `export const config = { api: { bodyParser: false } }` and stream the upload, OR upload directly to Supabase from the client (signed URL approach).

**Recommended: Client-side direct upload to Supabase** using a signed upload URL:
1. Client calls `POST /api/ai-videos/upload-video/sign` with filename + size
2. Server validates size/type, creates signed URL via `supabase.storage.createSignedUploadUrl()`
3. Client uploads directly to Supabase using the signed URL (bypasses Vercel body limit)
4. Server returns the public URL

**Duration validation:** Extract video duration client-side via HTML5 `<video>` element `loadedmetadata` event. Validate: each video 2-15s, total across all videos ≤15s. Server-side validation is best-effort (can use ffprobe if available, otherwise trust client).

**Files:** `src/app/api/ai-videos/upload-video/route.ts` (or `upload-video/sign/route.ts` for signed URL approach)

---

### Phase 3: Frontend — Upload Zone + Form Updates

**Goal:** Users can select Seedance 2.0, upload multimodal references, and generate videos.

#### 3.1 Multimodal reference upload component

New component: `ReferenceUploadZone.tsx`

```
┌─────────────────────────────────────────────┐
│  Drop files here or click to upload         │
│  Images (0/9) · Videos (0/3) · Audio (0/3)  │
│                                             │
│  ┌─────┐ ┌─────┐ ┌─────┐                   │
│  │ img │ │ vid │ │ aud │  ← uploaded refs    │
│  │  ×  │ │  ×  │ │  ×  │                   │
│  └─────┘ └─────┘ └─────┘                   │
│                                             │
│  Each ref shows: thumbnail + role dropdown  │
│  Image roles: reference_image | first_frame │
│               | last_frame                  │
│  Video roles: reference_video (fixed)       │
│  Audio roles: reference_audio (fixed)       │
└─────────────────────────────────────────────┘
```

**Behavior:**
- Single drop zone accepts images (jpeg/png/webp/bmp), videos (mp4/mov), audio (wav/mp3)
- Auto-detect file type → assign default role (`reference_image`, `reference_video`, `reference_audio`)
- Image role is changeable via dropdown (reference_image / first_frame / last_frame)
- Only 1 first_frame and 1 last_frame allowed
- When first/last frame is set, all other roles must be first/last frame only (mutual exclusivity) — show warning and auto-clear incompatible refs
- Show running counts: "Images: 2/9 · Videos: 1/3 · Audio: 0/3"
- Show total duration for videos and audio (must each total ≤15s)
- Each ref has a remove (×) button
- Images: upload via existing `/api/ai-videos/upload-frame`
- Videos: upload via new `/api/ai-videos/upload-video` (signed URL)
- Audio: upload via existing `/api/ai-videos/upload-audio`

**Files:** `src/components/ai-videos/ReferenceUploadZone.tsx`

#### 3.2 Update VideoGeneratorForm

- When model is `seedance-2-0` or `seedance-2-0-fast`:
  - Show `ReferenceUploadZone` (replaces the separate first/last frame slots and audio section)
  - Show ratio selector with `21:9` and `adaptive` options
  - Show `generateAudio` toggle
  - Show duration slider with range 4-15 + optional "Smart" toggle (sends -1)
  - Show enhance prompt button (reuse Seedance enhance, not Wan)
  - Hide `promptExtend` toggle (Wan only)
  - No `supportsAudio` section (audio is via reference uploads)
- Submit payload: include `references[]` array with `{ type, url, role }` for each uploaded ref
- Existing first/last frame state for Seedance 1.5 remains unchanged (hidden model)

**Files:** `src/components/ai-videos/VideoGeneratorForm.tsx`

#### 3.3 Update ModelTabSelector

- `seedance-2-0` and `seedance-2-0-fast` should appear in the model dropdown (no `hidden` flag)
- Provider badge: "BytePlus" (blue) — same as Seedance 1.5
- Order: Seedance 2.0, Seedance 2.0 Fast, Wan 2.7 T2V, Wan 2.7 I2V, Wan 2.7 R2V

**Files:** `src/components/ai-videos/ModelTabSelector.tsx`

---

### Phase 4: Testing + Verification

#### 4.1 Manual E2E test matrix

| Mode | Input | Expected |
|------|-------|----------|
| T2V | Prompt only | Video generated, audio if toggled |
| T2V + smart duration | Prompt, duration=-1 | Video with auto-picked duration |
| I2V first frame | 1 image (first_frame) + prompt | Video starting from image |
| I2V first+last | 2 images (first_frame + last_frame) + prompt | Video interpolating between frames |
| Omni: images | 2-3 reference images + prompt | Video using image references |
| Omni: images + video | 1 image + 1 video + prompt | Video combining refs |
| Omni: images + audio | 1 image + 1 audio + prompt | Video with reference audio |
| Omni: full | 2 images + 1 video + 1 audio + prompt | Full multimodal generation |
| Fast variant | Same as T2V | Faster generation, same quality check |
| Mutual exclusivity | Try first_frame + reference_image | UI prevents / API rejects |
| Audio alone | Audio only, no image/video | UI prevents (API requires image or video) |
| Max refs | 9 images + 3 videos + 3 audio | Should submit successfully |
| Webhook | Any mode | Webhook fires, video completes, credits deducted |
| Credit refund | Force a failure | Credits refunded correctly |

#### 4.2 Verify webhook compatibility

Test that the existing `/api/webhook/byteplus-video` correctly handles Seedance 2.0 task callbacks. The response format (`id`, `status`, `content.video_url`) should be identical. If not, add model-aware response parsing.

#### 4.3 Verify SSRF + CDN domains

Check actual video URLs returned by Seedance 2.0 — ensure they pass the existing SSRF allowlist. Check that CDN URLs work with the existing download + reupload cron.

---

## Acceptance Criteria

### Functional
- [ ] Seedance 2.0 and 2.0 Fast appear in model dropdown
- [ ] T2V mode works with prompt + all options (ratio, duration, resolution, generateAudio)
- [ ] I2V first frame mode works
- [ ] I2V first + last frame mode works
- [ ] Multimodal reference mode works with images + videos + audio
- [ ] Mutual exclusivity enforced: first/last frame vs multimodal reference
- [ ] Audio cannot be uploaded alone (requires image or video)
- [ ] Upload counts enforced (9 images, 3 videos, 3 audio)
- [ ] Video duration validation: each ≤15s, total ≤15s
- [ ] Smart duration (-1) option works
- [ ] 21:9 aspect ratio works
- [ ] Webhook completes Seedance 2.0 jobs correctly
- [ ] Credits deducted and refunded correctly
- [ ] Existing Wan 2.7 and hidden Seedance 1.5 models unaffected

### Non-Functional
- [ ] Video uploads bypass Vercel 4.5MB limit (signed URL or streaming)
- [ ] All reference URLs SSRF-validated
- [ ] Rate limits and concurrency checks apply to Seedance 2.0
- [ ] No new security vulnerabilities (file upload validation, SSRF, auth)

## Dependencies & Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| API not actually available (docs say playground-only) | Blocker | User confirms they have API access — test immediately in Phase 1 |
| Video upload >4.5MB fails on Vercel | Upload broken | Use signed URL direct-to-Supabase approach |
| CDN URLs from 2.0 use new domains | Videos won't download | Check first response, update SSRF allowlist |
| Webhook response format differs from 1.5 | Completion breaks | Test webhook in Phase 4, add model-aware parsing if needed |
| Higher API cost (~3x) burns through credits | User complaints | Pricing to be revisited later per brainstorm decision |

## References

### Internal
- Brainstorm: `docs/brainstorms/2026-04-14-seedance-2-0-multi-model-video-brainstorm.md`
- BytePlus provider: `src/lib/ai/ai-video-providers.ts`
- Model configs: `src/lib/ai/ai-video-models.ts`
- Video form: `src/components/ai-videos/VideoGeneratorForm.tsx`
- API route: `src/app/api/ai-videos/route.ts`
- Webhook: `src/app/api/webhook/byteplus-video/route.ts`
- Audio upload: `src/app/api/ai-videos/upload-audio/route.ts`
- SSRF gotcha: `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md`
- Webhook race: `docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md`
- Reference image gotcha: `docs/solutions/integration-issues/seedance-reference-image-undocumented-api-behavior.md`
- Pricing: `docs/reference/video-model-pricing.md`
- Price calculator: https://bytedance.larkoffice.com/share/base/form/shrcnIHSU1yg0GtzCX4pyW3g3yb

### External
- BytePlus Video Generation API: https://docs.byteplus.com/en/docs/ModelArk/Video_Generation_API
- Seedance 2.0 tutorial: https://docs.byteplus.com/en/docs/ModelArk/2291680
- Seedance 2.0 prompt guide: https://docs.byteplus.com/en/docs/ModelArk/2222480
- Model list + quotas: https://docs.byteplus.com/en/docs/ModelArk/1330310
- Model billing: https://docs.byteplus.com/en/docs/ModelArk/1099320#video-generation

## Notes

- **Branch:** `feat/seedance-2-0-video` (create new branch before starting work)
- **720p only** — no 480p or 1080p for Seedance 2.0
- **Real faces NOT supported** in multimodal reference mode (platform limitation)
- **Seedance-generated face videos** from last 30 days under same account are trusted as input
