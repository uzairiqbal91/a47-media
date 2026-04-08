---
title: "feat: Add audio upload for Wan 2.7 T2V and I2V"
type: feat
status: active
date: 2026-04-08
brainstorm: docs/brainstorms/2026-04-08-wan27-audio-upload-brainstorm.md
---

# feat: Add audio upload for Wan 2.7 T2V and I2V

## Overview

Allow users to upload custom audio tracks (WAV/MP3, up to 15MB) for Wan 2.7 Text-to-Video and Image-to-Video generation. DashScope syncs the audio as the soundtrack, replacing native generated audio.

## Problem Statement

Wan 2.7 supports `audio_url` in the API input, but our platform doesn't expose it. Users who want specific background music, voiceovers, or sound effects must add audio in post-production. Enabling audio upload makes our platform more complete and differentiates from competitors.

## Proposed Solution

### Architecture Decision: Client-Direct Supabase Upload

**Critical constraint:** Vercel API route body limit is **4.5MB** hard. DashScope accepts audio up to **15MB**. A WAV file at 44.1kHz/16-bit stereo is ~10MB per minute — most useful audio exceeds 4.5MB.

**Solution:** Upload audio directly from the browser to Supabase Storage using the Supabase JS client (`supabase.storage.from('ai_videos').upload()`). This bypasses Vercel entirely. The existing `upload-frame` endpoint pattern (API route) won't work for audio due to the size constraint.

**Trade-off:** Client-direct upload means SSRF validation happens at submit time (backend checks the URL points to the user's own Supabase folder) rather than at upload time. This is acceptable because:
- The `ai_videos` bucket has RLS policies scoping writes to `{userId}/uploads/`
- The backend already validates URLs match `${FRAME_URL_PREFIX}${userId}/uploads/` before forwarding to DashScope
- Same SSRF pattern as existing frame uploads

### DashScope API Integration

Both T2V and I2V use `audio_url` as a **top-level field in `input`** (alongside `prompt`):

```json
{
  "model": "wan2.7-t2v",
  "input": {
    "prompt": "...",
    "audio_url": "https://supabase-url/ai_videos/{userId}/uploads/audio-123.mp3"
  },
  "parameters": { ... }
}
```

This is NOT in the `media` array — it's a sibling to `prompt` in `input`.

## Technical Approach

### Phase 1: Upload Infrastructure

#### 1.1 Client-Side Audio Upload Helper

**New file:** `src/lib/ai/upload-audio.ts`

```typescript
// upload-audio.ts
import { createClient } from '@/lib/supabase/client'

const BUCKET = 'ai_videos'
const MAX_FILE_SIZE = 15 * 1024 * 1024  // 15MB — DashScope limit
const ALLOWED_TYPES = ['audio/mpeg', 'audio/wav', 'audio/wave', 'audio/x-wav']

interface AudioUploadResult {
  url: string
  durationSec: number
  fileName: string
  fileSizeMB: number
}

export async function uploadAudioFile(
  file: File,
  userId: string
): Promise<AudioUploadResult> {
  // 1. Validate MIME type
  if (!ALLOWED_TYPES.includes(file.type)) {
    throw new Error('File must be WAV or MP3')
  }

  // 2. Validate file size
  if (file.size > MAX_FILE_SIZE) {
    throw new Error('Audio file must be under 15 MB')
  }

  // 3. Validate duration via Web Audio API
  const durationSec = await getAudioDuration(file)
  // Note: min duration depends on model (2s T2V, 3s I2V) — caller validates

  // 4. Magic byte validation
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  if (!isValidAudioMagicBytes(header)) {
    throw new Error('File content does not match a supported audio format')
  }

  // 5. Upload directly to Supabase (bypasses Vercel 4.5MB limit)
  const ext = file.type === 'audio/mpeg' ? 'mp3' : 'wav'
  const path = `${userId}/uploads/audio-${Date.now()}.${ext}`
  const supabase = createClient()
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw new Error('Upload failed: ' + error.message)

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path)
  return {
    url: data.publicUrl,
    durationSec,
    fileName: file.name,
    fileSizeMB: +(file.size / 1024 / 1024).toFixed(1),
  }
}

async function getAudioDuration(file: File): Promise<number> {
  const ctx = new AudioContext()
  const buffer = await file.arrayBuffer()
  const decoded = await ctx.decodeAudioData(buffer)
  ctx.close()
  return Math.round(decoded.duration)
}

function isValidAudioMagicBytes(buf: Uint8Array): boolean {
  if (buf.length < 4) return false
  // MP3: starts with ID3 tag or sync word 0xFF 0xFB/0xFF 0xFA
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true  // ID3
  if (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0) return true            // MPEG sync
  // WAV: RIFF....WAVE
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
      && buf[8] === 0x57 && buf[9] === 0x41 && buf[10] === 0x56 && buf[11] === 0x45) return true
  return false
}
```

#### 1.2 Audio Duration Constants

**Modify:** `src/lib/ai/ai-video-models.ts`

Add `audioMinDuration` to T2V and I2V model configs:

```typescript
'wan2.7-t2v': {
  // ... existing config
  audioMinDuration: 2,  // seconds
  audioMaxDuration: 30,
},
'wan2.7-i2v': {
  // ... existing config
  audioMinDuration: 3,  // seconds (I2V minimum is higher)
  audioMaxDuration: 30,
},
```

### Phase 2: Backend Integration

#### 2.1 DashScope Provider Types

**Modify:** `src/lib/ai/dashscope-video-provider.ts`

Add `audio_url` to input types:

```typescript
export interface WanT2VInput {
  prompt: string
  negative_prompt?: string
  audio_url?: string          // <-- NEW
}

export interface WanI2VInput {
  prompt: string
  negative_prompt?: string
  audio_url?: string          // <-- NEW
  media: Array<{ type: 'first_frame' | 'last_frame'; url: string; name: string }>
}
```

Update `buildWanInput()` to pass `audio_url`:

```typescript
export function buildWanInput(model, prompt, negativePrompt, opts) {
  const safeOpts = opts ?? {}
  const audioUrl = typeof safeOpts.audioUrl === 'string' ? safeOpts.audioUrl : undefined

  if (model === 'wan2.7-i2v' && typeof safeOpts.imgUrl === 'string') {
    return {
      prompt, negative_prompt: negativePrompt,
      audio_url: audioUrl,                    // <-- NEW
      media: [{ type: 'first_frame', url: safeOpts.imgUrl, name: 'input.jpg' }]
    }
  }
  // ... R2V branch unchanged
  return { prompt, negative_prompt: negativePrompt, audio_url: audioUrl }  // <-- T2V
}
```

#### 2.2 Route Validation

**Modify:** `src/app/api/ai-videos/route.ts`

In the DashScope options block (~line 388-393):

```typescript
const opts: Record<string, unknown> = { ...wanOpts }
if (safeOptions.imgUrl) opts.imgUrl = safeOptions.imgUrl
if (safeOptions.img_url) opts.imgUrl = safeOptions.img_url
if (Array.isArray(safeOptions.media)) opts.media = safeOptions.media
// NEW: audio URL
if (typeof safeOptions.audioUrl === 'string') {
  const audioUrl = safeOptions.audioUrl
  if (!audioUrl.startsWith(`${FRAME_URL_PREFIX}${user.id}/uploads/`)) {
    return NextResponse.json({ error: 'Audio must be uploaded through the platform' }, { status: 400 })
  }
  opts.audioUrl = audioUrl
}
```

### Phase 3: Form UI

#### 3.1 Collapsible Advanced Section

**Modify:** `src/components/ai-videos/VideoGeneratorForm.tsx`

Add state:

```typescript
const [audioUrl, setAudioUrl] = useState<string | null>(null)
const [audioMeta, setAudioMeta] = useState<{ fileName: string; durationSec: number; sizeMB: number } | null>(null)
const [isUploadingAudio, setIsUploadingAudio] = useState(false)
const [showAdvanced, setShowAdvanced] = useState(false)
```

Audio upload zone inside a collapsible section, shown only for T2V and I2V:

```tsx
{/* Advanced Settings — T2V and I2V only */}
{(selectedModelId === 'wan2.7-t2v' || selectedModelId === 'wan2.7-i2v') && (
  <div>
    <button
      type="button"
      onClick={() => setShowAdvanced(!showAdvanced)}
      className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
    >
      <ChevronRight className={cn('h-3 w-3 transition-transform', showAdvanced && 'rotate-90')} />
      Advanced
    </button>

    {showAdvanced && (
      <div className="mt-2 space-y-3">
        {/* Audio Upload */}
        <AudioUploadZone
          audioUrl={audioUrl}
          audioMeta={audioMeta}
          isUploading={isUploadingAudio}
          onUpload={handleAudioUpload}
          onRemove={handleAudioRemove}
          minDuration={model.audioMinDuration}
          maxDuration={model.audioMaxDuration}
        />
      </div>
    )}
  </div>
)}
```

#### 3.2 AudioUploadZone Component

Small inline component (within VideoGeneratorForm.tsx or extracted if >50 lines):

- Dashed border drop zone with music icon
- Accepts `audio/mpeg, audio/wav`
- Shows: filename, duration, size, remove button after upload
- Loading spinner during upload
- Error toast for validation failures

#### 3.3 Model Switch Handling

In `handleModelChange()`: clear audio state when switching away from T2V/I2V:

```typescript
function handleModelChange(newModel: string) {
  // ... existing reset logic
  const supportsAudio = newModel === 'wan2.7-t2v' || newModel === 'wan2.7-i2v'
  if (!supportsAudio && audioUrl) {
    setAudioUrl(null)
    setAudioMeta(null)
    // Note: orphaned file in Supabase — acceptable, matches existing image upload behavior
  }
}
```

#### 3.4 Submit Integration

In `handleSubmit()`, wire `audioUrl` into `submitOptions`:

```typescript
if ((selectedModelId === 'wan2.7-t2v' || selectedModelId === 'wan2.7-i2v') && audioUrl) {
  submitOptions.audioUrl = audioUrl
}
```

Add `isUploadingAudio` to the submit-disable guard.

#### 3.5 Retry/Prefill

In the prefill restoration block: if `prefillData.options?.audioUrl`, show a note that audio was used but require re-upload (the URL may be stale).

### Phase 4: VideoCard Badge

**Modify:** `src/components/ai-videos/VideoCard.tsx`

In `MetadataBadges`:

```typescript
const hasAudio = Boolean(video.options?.audioUrl)
const badges = [
  duration && `${duration}s`,
  resolution,
  ratio,
  promptExtend ? 'Extend' : null,
  hasAudio ? 'Audio' : null,        // <-- NEW
].filter((b): b is string => Boolean(b))
```

## Acceptance Criteria

### Functional

- [ ] User can upload WAV or MP3 files (up to 15MB) for Wan T2V and I2V models
- [ ] Audio duration is validated client-side before upload (T2V: 2-30s, I2V: 3-30s)
- [ ] Magic byte validation prevents MIME spoofing
- [ ] Audio uploads directly to Supabase (bypasses Vercel 4.5MB limit)
- [ ] Backend validates audio URL belongs to user's Supabase folder (SSRF)
- [ ] DashScope receives `audio_url` in `input` object (not `media` array, not `parameters`)
- [ ] Video generates with custom audio track
- [ ] "Audio" badge shows on completed video card when audio was used
- [ ] Audio state clears when switching to a model that doesn't support it
- [ ] Submit button disabled while audio is uploading
- [ ] Audio upload zone only visible for T2V and I2V models
- [ ] Collapsible "Advanced" section contains the audio upload

### Error Handling

- [ ] Wrong file type → "File must be WAV or MP3"
- [ ] File > 15MB → "Audio file must be under 15 MB"
- [ ] Duration < min → "Audio must be at least {min}s for this model"
- [ ] Duration > 30s → "Audio must be under 30 seconds"
- [ ] Upload failure → toast error, no state change
- [ ] DashScope audio rejection → standard error flow (refund credits)

### Not in Scope

- R2V `reference_voice` (voice cloning) — separate feature
- Waveform preview / audio playback in form
- Orphaned file cleanup cron
- Audio duration preview vs video duration mismatch warning
- M4A/AAC support

## Files Changed

| File | Action | Description |
|------|--------|-------------|
| `src/lib/ai/upload-audio.ts` | **NEW** | Client-side upload helper (direct to Supabase, duration check, magic bytes) |
| `src/lib/ai/dashscope-video-provider.ts` | Modify | Add `audio_url` to `WanT2VInput`/`WanI2VInput`, update `buildWanInput()` |
| `src/app/api/ai-videos/route.ts` | Modify | SSRF validation for `audioUrl`, persist to options |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Modify | Audio state, collapsible Advanced section, AudioUploadZone, model switch handling |
| `src/lib/ai/ai-video-models.ts` | Modify | Add `audioMinDuration`/`audioMaxDuration` to T2V and I2V configs |
| `src/components/ai-videos/VideoCard.tsx` | Modify | "Audio" badge in MetadataBadges |

## Dependencies & Risks

| Risk | Mitigation |
|------|------------|
| WAV codec incompatibility (DashScope expects PCM) | Magic byte check validates RIFF/WAVE container; if DashScope rejects, standard error flow refunds credits |
| Supabase client-side upload auth | Uses user's auth session; `ai_videos` bucket RLS already scopes to `{userId}/uploads/` |
| Web Audio API browser support | Supported in all modern browsers; graceful skip on failure (upload without duration check) |
| Large WAV files (15MB) slow upload on mobile | Show upload progress; no mitigation needed beyond existing UX |

## References

- Brainstorm: `docs/brainstorms/2026-04-08-wan27-audio-upload-brainstorm.md`
- DashScope API specs: `docs/reference/wan2.7-api-specs.md` (T2V audio: line 62, I2V audio: line 194)
- Existing upload pattern: `src/app/api/ai-videos/upload-frame/route.ts`
- SSRF allowlist: `src/lib/ai/ai-video-providers.ts:15-25`
- Vercel body limit: CLAUDE.md line 100-101 (4.5MB for API routes)
