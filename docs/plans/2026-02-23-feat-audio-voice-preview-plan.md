---
title: "feat: Audio Voice Preview in Step 7"
type: feat
date: 2026-02-23
brainstorm: docs/brainstorms/2026-02-23-audio-voice-preview-brainstorm.md
---

# feat: Audio Voice Preview in Step 7

## Overview

Add play/stop preview buttons to each voice card in the Step 7 voice selector so users can audition pre-recorded DashScope voice samples before committing to TTS generation. Follows the existing HeyGen `VoiceStep.tsx` pattern with `new Audio()` ephemeral playback.

## Problem Statement

Users currently select from 9 Qwen TTS voices based only on a name and 3-word description (e.g., "Professional news anchor"). They have no way to hear what a voice sounds like before generating audio — a process that takes 10-30 seconds and costs API credits. This leads to trial-and-error voice selection, wasted time, and wasted credits.

## Proposed Solution

1. **Pre-record** a ~5-second sample for each of the 9 voices using a one-time DashScope synthesis script
2. **Upload** samples to a public Supabase Storage bucket (`voice-samples`)
3. **Add `preview_url`** field to `QWEN_TTS_VOICES` config pointing to public URLs
4. **Render a play/stop button** on each voice card in Step 7, using the `new Audio()` pattern from `VoiceStep.tsx`
5. **Enforce one-at-a-time** playback globally (across both host and guest columns in podcast mode)

## Technical Approach

### Phase 1: Generate & Upload Voice Samples

**One-time script** (`scripts/generate-voice-samples.ts`):

```typescript
// scripts/generate-voice-samples.ts
import { synthesizeSpeech, QWEN_TTS_VOICES } from '../src/lib/ai/dashscope-tts'
import { createServiceClient } from '../src/lib/supabase/server'
import fs from 'fs'

const SAMPLE_TEXT = 'Welcome to A47 News. Here is your daily briefing on the stories that matter most, delivered with clarity and insight.'

async function generateSamples() {
  const supabase = createServiceClient()

  for (const voice of QWEN_TTS_VOICES) {
    console.log(`Generating sample for ${voice.id}...`)
    const { audioBuffer } = await synthesizeSpeech({
      text: SAMPLE_TEXT,
      voice: voice.id,
    })

    // Slugify voice ID for filename: "Eldric Sage" → "eldric-sage"
    const slug = voice.id.toLowerCase().replace(/\s+/g, '-')
    const path = `previews/${slug}.wav`

    const { error } = await supabase.storage
      .from('voice-samples')
      .upload(path, audioBuffer, {
        contentType: 'audio/wav',
        upsert: true,
      })

    if (error) console.error(`Failed: ${voice.id}`, error)
    else console.log(`Uploaded: ${path}`)
  }
}

generateSamples()
```

**Supabase bucket setup:**
- Bucket name: `voice-samples`
- Access: **Public** (no signed URLs needed — samples contain no user data)
- Path convention: `previews/{slug}.wav` where slug = kebab-case voice ID

**Tasks:**
- [ ] Create `voice-samples` Supabase bucket with public access policy
- [ ] Write and run `scripts/generate-voice-samples.ts`
- [ ] Verify all 9 samples uploaded and publicly accessible

### Phase 2: Update Voice Config

**File:** `src/lib/ai/dashscope-tts.ts`

Add `preview_url` field to each voice entry:

```typescript
// src/lib/ai/dashscope-tts.ts

const VOICE_SAMPLES_BASE = process.env.NEXT_PUBLIC_SUPABASE_URL
  + '/storage/v1/object/public/voice-samples/previews'

export const QWEN_TTS_VOICES = [
  { id: 'Neil',        label: 'Neil',        description: 'Professional news anchor',      gender: 'male',   preview_url: `${VOICE_SAMPLES_BASE}/neil.wav` },
  { id: 'Cherry',      label: 'Cherry',      description: 'Sunny, friendly, natural',      gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/cherry.wav` },
  { id: 'Ethan',       label: 'Ethan',       description: 'Warm and energetic',             gender: 'male',   preview_url: `${VOICE_SAMPLES_BASE}/ethan.wav` },
  { id: 'Serena',      label: 'Serena',      description: 'Gentle young woman',             gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/serena.wav` },
  { id: 'Elias',       label: 'Elias',       description: 'Academic storytelling style',    gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/elias.wav` },
  { id: 'Arthur',      label: 'Arthur',      description: 'Earthy, time-worn storyteller',  gender: 'male',   preview_url: `${VOICE_SAMPLES_BASE}/arthur.wav` },
  { id: 'Eldric Sage', label: 'Eldric Sage', description: 'Calm, wise elder',               gender: 'male',   preview_url: `${VOICE_SAMPLES_BASE}/eldric-sage.wav` },
  { id: 'Kai',         label: 'Kai',         description: 'Soothing',                       gender: 'male',   preview_url: `${VOICE_SAMPLES_BASE}/kai.wav` },
  { id: 'Maia',        label: 'Maia',        description: 'Intellect and gentleness',       gender: 'female', preview_url: `${VOICE_SAMPLES_BASE}/maia.wav` },
] as const
```

**Tasks:**
- [x] Add `preview_url` field to each voice in `QWEN_TTS_VOICES` (`src/lib/ai/dashscope-tts.ts`)
- [x] Add `NEXT_PUBLIC_SUPABASE_URL` base URL construction (already available as env var)
- [x] Update `QwenTTSVoice` type if needed (currently derived from `id` field only — no type change needed)

### Phase 3: Add Preview Playback to Step 7

**File:** `src/components/wizard/Step7GenerateContent.tsx`

Follow the `VoiceStep.tsx` pattern (lines 26-57) exactly:

```typescript
// New state + ref (add near existing voice state, ~line 68)
const [previewingVoice, setPreviewingVoice] = useState<string | null>(null)
const previewAudioRef = useRef<HTMLAudioElement | null>(null)

// Playback handler (add as new callback)
const playVoicePreview = useCallback((previewUrl: string, voiceId: string) => {
  if (!previewUrl) return

  // Stop current audio
  if (previewAudioRef.current) {
    previewAudioRef.current.pause()
    previewAudioRef.current = null
  }

  // Toggle off if same voice
  if (previewingVoice === voiceId) {
    setPreviewingVoice(null)
    return
  }

  const audio = new Audio(previewUrl)
  previewAudioRef.current = audio
  setPreviewingVoice(voiceId)

  audio.onended = () => {
    setPreviewingVoice(null)
    previewAudioRef.current = null
  }
  audio.onerror = () => {
    setPreviewingVoice(null)
    previewAudioRef.current = null
  }

  audio.play().catch(() => {
    setPreviewingVoice(null)
    previewAudioRef.current = null
  })
}, [previewingVoice])

// Cleanup on unmount (add to existing useEffect cleanup, ~line 99)
useEffect(() => {
  return () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause()
      previewAudioRef.current = null
    }
  }
}, [])
```

**Voice card button update** — single-voice grid (~line 1203):

```tsx
<div className="grid grid-cols-3 gap-1.5">
  {QWEN_TTS_VOICES.map((v) => (
    <button
      key={v.id}
      onClick={() => setSelectedVoice(v.id)}
      className={`p-2 rounded-lg border text-left transition-all ${
        selectedVoice === v.id
          ? 'border-primary bg-primary/5 ring-1 ring-primary'
          : 'border hover:border-foreground/20'
      }`}
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-semibold text-foreground">{v.label}</div>
          <div className="text-[10px] text-muted-foreground">{v.description}</div>
        </div>
        {v.preview_url && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              playVoicePreview(v.preview_url, v.id)
            }}
            className="p-1.5 rounded-full hover:bg-muted transition-colors flex-shrink-0"
            aria-label={`Preview ${v.label} voice`}
          >
            {previewingVoice === v.id ? (
              <Pause className="w-3.5 h-3.5 text-primary" />
            ) : (
              <Play className="w-3.5 h-3.5 text-muted-foreground" />
            )}
          </button>
        )}
      </div>
    </button>
  ))}
</div>
```

**Podcast dual-column** (~line 1163): Same pattern applied to both host and guest columns. The `previewingVoice` state and `previewAudioRef` are shared — clicking play in either column stops any currently playing preview.

**Stop preview before generation:** Add `previewAudioRef.current?.pause()` at the top of the `handleGenerateAudio` function (~line 750) to stop any playing preview when the user clicks "Generate Audio".

**Tasks:**
- [x] Add `previewingVoice` state and `previewAudioRef` ref to Step7GenerateContent.tsx
- [x] Add `playVoicePreview` callback (following VoiceStep.tsx pattern)
- [x] Add cleanup `useEffect` for unmount
- [x] Update single-voice grid to include play/stop button with `e.stopPropagation()`
- [x] Update podcast dual-column grid with shared preview state
- [x] Stop preview audio in `handleGenerateAudio` before triggering synthesis
- [x] Import `Play` and `Pause` icons from `lucide-react`

### Phase 4: CSP Update

**File:** `next.config.js`

Verify `media-src` CSP directive includes Supabase domain for audio playback. Per the learnings from `docs/solutions/security-issues/video-studio-monolith-security-refactor.md`, missing CSP causes silent audio failures.

The Supabase domain (`https://*.supabase.co`) should already be in `media-src` (added for video playback in Feb 21). Verify this covers the `voice-samples` bucket — it should since it's the same Supabase project.

**Tasks:**
- [x] Verify `media-src` in `next.config.js` includes `https://*.supabase.co` (already present)

## Acceptance Criteria

- [ ] All 9 voices have a working play button in the single-voice grid
- [ ] All 9 voices have a working play button in both podcast host and guest columns
- [ ] Clicking play stops any other currently playing preview (one-at-a-time, global)
- [ ] Clicking play on the same voice again stops it (toggle behavior)
- [ ] Audio finishes naturally → icon resets to Play
- [ ] Play button uses `e.stopPropagation()` — clicking play does NOT select the voice
- [ ] Navigating away from Step 7 stops any playing preview (cleanup)
- [ ] Clicking "Generate Audio" stops any playing preview
- [ ] Preview works on first page load (no auth required — public bucket)

## Edge Cases

| Scenario | Expected Behavior |
|---|---|
| Slow connection (>1s to first byte) | Play icon shows immediately; audio starts when buffered |
| Network error / missing sample file | Icon resets to Play silently (matches VoiceStep pattern) |
| Double-click on play button | Second click toggles off (idempotent via `previewingVoice === voiceId` check) |
| Same voice for host + guest in podcast | Allowed (no validation change — out of scope) |
| Component unmounts during playback | Cleanup `useEffect` pauses and nulls the ref |
| `audioFile` set (picker hidden) → re-generate → picker reshown | Fresh state, no stale audio (ref is paused in cleanup) |

## Files Changed

| File | Change |
|---|---|
| `src/lib/ai/dashscope-tts.ts` | Add `preview_url` field to `QWEN_TTS_VOICES` |
| `src/components/wizard/Step7GenerateContent.tsx` | Add preview state, playback handler, play/stop buttons, cleanup |
| `scripts/generate-voice-samples.ts` | **New** — one-time script to generate and upload samples |
| `next.config.js` | Verify CSP `media-src` (likely no change needed) |

## Dependencies

- Supabase `voice-samples` bucket must be created with public access before the script runs
- `DASHSCOPE_API_KEY` must be available for the generation script
- `NEXT_PUBLIC_SUPABASE_URL` env var (already exists)

## References

- **Pattern source:** [VoiceStep.tsx](src/components/video/steps/VoiceStep.tsx) — HeyGen voice preview with `new Audio()` + `playingId` state
- **Voice config:** [dashscope-tts.ts](src/lib/ai/dashscope-tts.ts) — `QWEN_TTS_VOICES` definitions
- **Target file:** [Step7GenerateContent.tsx](src/components/wizard/Step7GenerateContent.tsx) — voice selector grid (~lines 1160-1230)
- **CSP learnings:** [video-studio-monolith-security-refactor.md](docs/solutions/security-issues/video-studio-monolith-security-refactor.md)
- **Brainstorm:** [2026-02-23-audio-voice-preview-brainstorm.md](docs/brainstorms/2026-02-23-audio-voice-preview-brainstorm.md)
