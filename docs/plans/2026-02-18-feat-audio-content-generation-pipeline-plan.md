---
title: "feat: Audio Content Generation Pipeline with Qwen3-TTS"
type: feat
date: 2026-02-18
brainstorm: docs/brainstorms/2026-02-18-audio-pipeline-brainstorm.md
---

# feat: Audio Content Generation Pipeline with Qwen3-TTS

## Overview

Complete the audio format pipeline from a plain-text blob to a two-phase output:
1. **Structured script** — AI generates a JSON script with per-segment word-for-word copy and embedded natural-language pacing cues, replacing the current flat `body` string
2. **Synthesised audio (WAV)** — User picks a voice and triggers Qwen3-TTS (`qwen3-tts-instruct-flash` via Alibaba DashScope) to produce a playable WAV file per segment, stored in Supabase and displayed in an in-browser audio player

`Short Audio` **skips the storyboard step**, mirroring the text format pattern. The selected angle provides sufficient creative brief (thesis, hook, emotional arc, key evidence) for the AI to generate a structured 3–5 segment script directly. This simplifies the wizard from 6 steps to 5 for audio.

**Scope for this plan:** `Short Audio` format only (< 3 min, word-for-word script). `Podcast Single-Host` and `Podcast Multi-Host` are deferred to v2 and will retain the storyboard step for long-form outline review.

---

## Problem Statement

Audio formats fall through to the generic `GENERATE_CONTENT` prompt and return a flat `content.body` string. The final output is rendered as raw `<pre>` text, with no structure and no audio file.

For `Short Audio` (< 3 min), the storyboard step adds no value over what the angle already provides — the angle contains the thesis, hook, emotional arc, key evidence, and suggested quote. This mirrors the reasoning behind text formats skipping storyboard: the angle is a sufficient creative brief for direct content generation. Keeping the storyboard step would add a redundant review stage that doesn't meaningfully constrain the script.

The fix is to add an audio-specific prompt path that uses the angle (not a storyboard) as the creative brief, outputs structured JSON with per-segment word-for-word copy and embedded pacing cues, and then connects to TTS synthesis via a user-triggered second phase.

---

## Proposed Solution

### Two-phase flow (mirrors text + carousel patterns)

**Wizard steps for `Short Audio`:** Article → Lens → Format → Angles → Generate Content *(5 steps, no storyboard)*

```
Step 5 trigger (content generation)
│
├─ PHASE 1: Script Generation (existing content route)
│   ├─ Detects format.format === 'audio'
│   ├─ Calls new getAudioFormatPrompt(spec_name)
│   ├─ AI receives: article + angle + lens + format spec (same shape as text formats)
│   ├─ AI returns: structured JSON with segments[], sound_design[], quality_checks
│   └─ Stored in content_outputs.content (versioned)
│
└─ PHASE 2: TTS Synthesis (new endpoint, user-triggered)
    ├─ User reviews script, optionally refines
    ├─ User selects voice from dropdown (9 Qwen3-TTS instruct voices)
    ├─ Clicks "Generate Audio"
    ├─ Backend: per-segment call to DashScope qwen3-tts-instruct-flash
    ├─ Each segment WAV uploaded to Supabase audio-files bucket
    ├─ Metadata stored in content_outputs.audio_file JSONB
    └─ Audio player shown in Step 5 and History
```

---

## Technical Approach

### Architecture

```
src/
├── lib/
│   ├── ai/
│   │   ├── audio-prompts.ts          NEW — GENERATE_SHORT_AUDIO, getAudioFormatPrompt()
│   │   ├── dashscope-tts.ts          NEW — synthesizeSpeech(), chunkTextForTTS()
│   │   └── index.ts                  MOD — barrel exports for audio prompts
│   └── (no new lib folder needed)
│
├── app/
│   └── api/
│       └── runs/
│           └── [id]/
│               ├── content/
│               │   └── route.ts      MOD — add audio branch (isAudioFormat)
│               └── audio/
│                   └── route.ts      NEW — TTS synthesis endpoint
│
├── components/
│   ├── content-display/
│   │   ├── AudioScriptDisplay.tsx    NEW — segment cards with pacing cue callouts
│   │   ├── AudioPlayer.tsx           NEW — multi-segment WAV player
│   │   ├── FormatContentDisplay.tsx  MOD — add isAudioScriptOutput() route
│   │   └── index.ts                  MOD — barrel export new components
│   ├── history/
│   │   └── FinalContentDisplay.tsx   MOD — replace dead-code renderer; add AudioPlayer
│   └── wizard/
│       ├── ContentWizard.tsx          MOD — skip storyboard step for audio (isAudioFormat)
│       └── Step7GenerateContent.tsx  MOD — add audio section (script display + TTS trigger)
│
└── types/
    ├── audio-content.ts              NEW — AudioScriptOutput, isAudioScriptOutput()
    └── database.ts                   MOD — AudioFileMetadata, audio_file on ContentOutput
```

---

### Phase 1 — Audio Script Generation

#### 1.1 New file: `src/lib/ai/audio-prompts.ts`

Mirrors the structure of `text-prompts.ts` exactly.

Key design decisions:
- The AI prompt receives the **angle** as the primary creative brief (same shape as text formats — no storyboard required)
- The AI independently determines segment structure (3–5 segments for Short Audio) from the angle's thesis, hook, emotional arc, and evidence
- Pacing cues are embedded **inline** in the `script` field as parenthetical NL instructions: `(PAUSE) The numbers tell a different story.` — Qwen3-TTS-Instruct-Flash interprets these natively
- The `instructions` field passed to DashScope at synthesis time is derived from segment-level pacing intent, not per-word markup

```typescript
// Prompt skeleton for GENERATE_SHORT_AUDIO (constant string export)
// System prompt — instructs AI to:
// 1. Use the selected angle's thesis, hook, emotional arc, and key evidence as the creative brief
// 2. Produce 3–5 broadcast-ready segments with word-for-word copy
// 3. Embed NL pacing cues inline as parentheticals: (PAUSE), (SLOWER), (EMPHASIZE: "word")
// 4. Match creator's lens voice exactly
// 5. Output structured JSON with segments[], sound_design[], quality_checks
// Output JSON schema: { generation_meta, script: { segments[], sound_design[] }, quality_checks }
```

Registry and router functions:
```typescript
export const AUDIO_FORMAT_PROMPTS: Record<string, string> = {
  'Short Audio': GENERATE_SHORT_AUDIO,
}

export function getAudioFormatPrompt(specName: string): string | null { ... }
export function getAudioFormatMaxTokens(specName: string): number { ... }
```

#### 1.2 New file: `src/types/audio-content.ts`

```typescript
export interface AudioScriptSegment {
  segment_name: string
  timing: string
  duration_minutes: number
  script: string           // Word-for-word with inline NL pacing: "(PAUSE) The numbers..."
  pacing_cues: string[]    // Extracted pacing directives for DashScope instructions field
  article_anchor?: string
}

export interface AudioScriptOutput {
  generation_meta: {
    format: string
    total_duration: string
    word_count: number
    segment_count: number
  }
  script: {
    segments: AudioScriptSegment[]
    sound_design: Array<{ timing: string; element: string }>
    segue_suggestions?: string[]
  }
  quality_checks: {
    angle_fidelity: string       // Does the script follow the selected angle's thesis and hook?
    lens_alignment: string
    pacing_naturalness: string
    word_count_check: string
  }
}

export function isAudioScriptOutput(data: any): data is AudioScriptOutput {
  return (
    data?.script?.segments !== undefined &&
    Array.isArray(data.script.segments) &&
    data.script.segments.length > 0 &&
    data.script.segments[0]?.script !== undefined
  )
}
```

#### 1.3 Modified: `src/app/api/runs/[id]/content/route.ts`

Add audio detection after line 63 (the `isTextFormat` assignment):

```typescript
const isTextFormat = format.format === 'text'
const isAudioFormat = format.format === 'audio'  // ADD
```

In the `else` branch (line 451+), add an audio sub-branch **before** the `textPrompt` check:

```typescript
// Check for audio format first
const audioPrompt = isAudioFormat ? getAudioFormatPrompt(format.spec_name) : null
const audioMaxTokens = audioPrompt ? getAudioFormatMaxTokens(format.spec_name) : null

if (audioPrompt && isAudioFormat) {
  // AUDIO FORMAT: Skip storyboard — use angle as creative brief (mirrors text format path)
  systemPrompt = audioPrompt

  // angleData comes from the angles artifact, same fetch as text formats (route.ts:85-99)
  userPrompt = `
## SOURCE ARTICLE
**Title:** ${news?.title || 'Untitled Article'}
${news?.deep_research_article || news?.summary || ''}

## SELECTED ANGLE
${JSON.stringify(angleData || {}, null, 2)}

## CREATOR LENS
${lensMarkdown}

## FORMAT SPECIFICATION
Format: ${format.spec_name}
${JSON.stringify(format.spec_details, null, 2)}

Using the angle as your creative brief, produce a 3–5 segment word-for-word broadcast script with embedded NL pacing cues. Return structured JSON matching the schema defined in your system prompt.
`.trim()

  maxTokens = audioMaxTokens || 8192

} else if (textPrompt && isTextFormat) {
  // existing text path...
```

The audio output is stored in `content_outputs.content` as parsed JSON (same as text formats). The angle fetch at `route.ts:85-99` is already in scope — no additional data fetching is needed.

#### 1.4 Modified: `src/components/content-display/FormatContentDisplay.tsx`

Add at top of the type guard waterfall (before the tweet thread check, since audio detection is unambiguous):

```typescript
import { isAudioScriptOutput } from '@/types/audio-content'
import { AudioScriptDisplay } from './AudioScriptDisplay'

// In the component:
if (isAudioScriptOutput(content)) return <AudioScriptDisplay data={content} />
if (isTweetThreadOutput(content)) return <TweetThreadDisplay data={content} />
// ...
```

#### 1.5 New file: `src/components/content-display/AudioScriptDisplay.tsx`

Renders the structured script as segment cards:
- Segment header: name, timing badge, duration
- Script body: rendered with inline pacing cues highlighted (e.g., text inside `(...)` styled in amber/yellow)
- Pacing cues panel: yellow callout listing extracted directives (same as storyboard's pacing cue UI in Step6)
- Sound design section: collapsed by default
- "Copy Full Script" button: concatenates all `segment.script` fields

---

### Phase 2 — TTS Synthesis

#### 2.1 New file: `src/lib/ai/dashscope-tts.ts`

Full TypeScript client for DashScope Qwen3-TTS REST API.

```
Endpoint: POST https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation
Auth:     Authorization: Bearer ${DASHSCOPE_API_KEY}
Model:    qwen3-tts-instruct-flash
Response: output.audio.url (signed temporary WAV URL — download before TTL expires)
Limit:    2000 chars per request; instructions max 1600 tokens
```

Exports:
```typescript
export type QwenTTSVoice = 'Cherry' | 'Ethan' | 'Chelsie' | 'Serena' | 'Ryan' | 'Dylan' | 'Jada' | 'Sunny' | 'Aiden'

export async function synthesizeSpeech(options: {
  text: string
  voice?: QwenTTSVoice
  language?: string
  instructions?: string        // Global pacing directive for this segment
  optimizeInstructions?: boolean
}): Promise<{ audioBuffer: ArrayBuffer; requestId: string }>

export function chunkTextForTTS(text: string, maxChars?: number): string[]
```

Key implementation notes:
- Downloads WAV binary from the signed URL before returning (URL has a short TTL)
- Retry logic: 3 attempts with exponential backoff
- Throws with a clear message if `text.length > 2000`

#### 2.2 Database changes

**Migration — add `audio_file` column:**
```sql
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS audio_file JSONB;
```

**New Supabase Storage bucket:**
- Name: `audio-files`
- Public: false (serve via signed URLs)
- RLS: path prefix `{user_id}/` — users can only read their own files
- Storage path pattern: `{user_id}/{run_id}/v{version}/{segment_index}.wav`

**New type in `src/types/database.ts`:**
```typescript
export interface AudioFileSegment {
  segment_index: number
  segment_name: string
  file_url: string          // Public or signed URL
  storage_path: string      // e.g. "user123/run456/v1/0.wav"
  duration_seconds?: number
}

export interface AudioFileMetadata {
  segments: AudioFileSegment[]
  voice_id: string           // e.g. "Cherry"
  model: string              // "qwen3-tts-instruct-flash"
  generated_at: string
  total_segments: number
  news_id: string
  content_version: number   // Which content_outputs version this was synthesised from
}

// In ContentOutput interface, add:
audio_file?: AudioFileMetadata | null
```

#### 2.3 New file: `src/app/api/runs/[id]/audio/route.ts`

```typescript
// POST /api/runs/[id]/audio
// Body: { voice: QwenTTSVoice, instructions?: string }
// 1. Auth check (createClient())
// 2. Fetch current content_output (is_current = true)
// 3. Validate: isAudioScriptOutput(currentContent.content)
// 4. For each segment:
//    a. Build DashScope instructions from segment.pacing_cues (join into a single NL directive)
//    b. Call synthesizeSpeech({ text: segment.script, voice, instructions, ... })
//    c. Upload WAV ArrayBuffer to Supabase storage: audio-files/{user_id}/{run_id}/v{version}/{i}.wav
//    d. Get public URL
// 5. Build AudioFileMetadata, store in content_outputs.audio_file
// 6. Return { success: true, audio_file: metadata }
```

Error handling:
- If any segment synthesis fails, return which segments succeeded (partial success)
- Do NOT roll back successful uploads — allow retry of failed segments

#### 2.4 Modified: `src/components/wizard/Step7GenerateContent.tsx`

After the `AudioScriptDisplay` renders (in the regular content display block), add a new audio generation section:

```tsx
{/* Audio Generation Section — shown for audio formats after script is ready */}
{isAudioFormat && content && isAudioScriptOutput(content) && (
  <div className="mt-6 p-5 bg-neutral-50 rounded-xl border border-neutral-200">
    <h4 className="font-bold text-neutral-900 mb-4">Generate Audio</h4>

    {/* Voice Picker */}
    <VoicePicker value={selectedVoice} onChange={setSelectedVoice} />

    {/* Generate button */}
    <Button onClick={handleGenerateAudio} disabled={isGeneratingAudio}>
      {isGeneratingAudio ? 'Synthesising...' : 'Generate Audio'}
    </Button>

    {/* Audio Player — shown after synthesis */}
    {audioFile && <AudioPlayer segments={audioFile.segments} voiceId={audioFile.voice_id} />}
  </div>
)}
```

New state:
```typescript
const isAudioFormat = wizardData.format?.format === 'audio'
const [selectedVoice, setSelectedVoice] = useState<QwenTTSVoice>('Cherry')
const [isGeneratingAudio, setIsGeneratingAudio] = useState(false)
const [audioFile, setAudioFile] = useState<AudioFileMetadata | null>(null)
```

#### 2.5 New file: `src/components/content-display/AudioPlayer.tsx`

Segments play sequentially using a queue:
- Segment list: click to jump to segment, current segment highlighted
- `<audio>` element: controls, updates `src` when segment changes
- Auto-advance: `onEnded` handler advances to next segment
- Voice badge: "Voice: Cherry · qwen3-tts-instruct-flash"
- Download button per segment (individual WAV)
- No server-side stitching in v1 — segments queue natively

---

### Phase 3 — History Integration

#### 3.1 Modified: `src/components/history/FinalContentDisplay.tsx`

Replace the dead-code segment renderer (lines 449–468) with a live implementation:

```tsx
{/* Audio format */}
{isAudioScriptOutput(contentData) && (
  <AudioScriptDisplay data={contentData} />
)}

{/* Audio file player — if synthesis has been run */}
{infographicImage === null && audioFile && (
  <AudioPlayer segments={audioFile.segments} voiceId={audioFile.voice_id} />
)}
```

The `audioFile` prop is added to `FinalContentDisplay`:
```typescript
interface FinalContentDisplayProps {
  // ...existing props...
  audioFile?: AudioFileMetadata | null
}
```

The history page (`src/app/dashboard/history/[id]/page.tsx`) passes `contentOutput.audio_file` to `FinalContentDisplay`.

---

## Implementation Phases

### Phase A — Script Generation (no new credentials needed)

**Deliverables:**
1. `src/lib/ai/audio-prompts.ts` — `GENERATE_SHORT_AUDIO` prompt + registry + router
2. `src/types/audio-content.ts` — types + `isAudioScriptOutput()` guard
3. `src/lib/ai/index.ts` — barrel exports for audio prompts
4. `src/app/api/runs/[id]/content/route.ts` — `isAudioFormat` branch (angle-as-brief, no storyboard)
5. `src/components/wizard/ContentWizard.tsx` — skip storyboard step when `isAudioFormat` (alongside existing `isTextFormat` check)
6. `src/components/content-display/AudioScriptDisplay.tsx` — segment display
7. `src/components/content-display/FormatContentDisplay.tsx` — add audio route
8. `src/components/content-display/index.ts` — barrel export

**Acceptance criteria for Phase A:**
- Selecting `Short Audio` in the wizard shows a 5-step flow (no storyboard step), matching the text format behaviour
- Generating content produces structured JSON with `script.segments[]`, not a flat `body` string
- `AudioScriptDisplay` renders segment cards with name, timing, script, pacing cues
- The existing 6 refinement presets (Shorter, Longer, etc.) work on audio script content via the refine route

### Phase B — TTS Synthesis

**Prerequisites:** `DASHSCOPE_API_KEY` added to `.env.local` and Vercel environment

**Deliverables:**
1. DB migration — add `audio_file` JSONB column to `content_outputs`
2. Supabase Storage — create `audio-files` bucket with RLS
3. `src/types/database.ts` — `AudioFileMetadata`, `AudioFileSegment` types; `audio_file` on `ContentOutput`
4. `src/lib/ai/dashscope-tts.ts` — DashScope client with retry + chunk utility
5. `src/app/api/runs/[id]/audio/route.ts` — TTS synthesis endpoint
6. `src/components/content-display/AudioPlayer.tsx` — multi-segment queue player
7. `src/components/wizard/Step7GenerateContent.tsx` — voice picker + "Generate Audio" section
8. `src/components/history/FinalContentDisplay.tsx` — replace dead-code; add `AudioPlayer`
9. `src/app/dashboard/history/[id]/page.tsx` — pass `audio_file` prop
10. `.env.local` + `CLAUDE.md` — document `DASHSCOPE_API_KEY`

**Acceptance criteria for Phase B:**
- "Generate Audio" button appears after script is generated for audio formats
- Voice picker shows 9 named voices with clear labels
- Clicking "Generate Audio" calls `/api/runs/[id]/audio`, shows per-segment progress
- Audio player renders with correct number of segments, plays sequentially
- History page shows both script and audio player for completed audio runs
- Refinement + re-synthesis creates a new `audio_file` version (content_version incremented)

---

## Alternative Approaches Considered

| Approach | Rejected because |
|---|---|
| Keep storyboard for Short Audio | Storyboard adds no value over the angle for < 3 min scripts — angle already contains thesis, hook, emotional arc, key evidence. Extra review step adds friction without meaningfully constraining the output. Deferred for Podcast formats (v2) where long-form outline review is genuinely valuable. |
| One-step (script + TTS inline) | Single failure point; no human review of script before TTS spend; long blocking call in content route |
| Per-run single WAV file (server stitching) | Requires ffmpeg; not available in Vercel serverless; added complexity for v1 |
| ElevenLabs / OpenAI TTS | Qwen3-TTS outperforms ElevenLabs on WER benchmarks (1.835% vs higher); already in Alibaba ecosystem given Qwen3 LLM use |
| Streaming audio to browser | 97ms latency is compelling but adds WebSocket complexity; deferred to v2 |
| Voice cloning from Brand Kit | Powerful but requires reference audio infrastructure; deferred to v2 |

---

## Acceptance Criteria

### Functional

- [ ] `Short Audio` format generates structured JSON script (not flat `body`) with `script.segments[]`
- [ ] Each segment has: `segment_name`, `timing`, `duration_minutes`, `script` (word-for-word), `pacing_cues[]`, `article_anchor?`
- [ ] Script display shows segment cards with inline pacing cue highlighting
- [ ] "Copy Full Script" concatenates all segment scripts into clipboard
- [ ] "Generate Audio" button appears after script generation for audio formats
- [ ] Voice picker shows 9 instruct-compatible voices with gender labels
- [ ] TTS synthesis calls DashScope `qwen3-tts-instruct-flash` with segment script as `input.text` and derived pacing directive as `input.instructions`
- [ ] Each segment produces a separate WAV uploaded to `audio-files/{user_id}/{run_id}/v{version}/{i}.wav`
- [ ] Audio player queues segments in order, auto-advances on `ended`
- [ ] History page shows `AudioScriptDisplay` + `AudioPlayer` for completed audio runs
- [ ] Existing refinement presets work on audio script content
- [ ] Re-running "Generate Audio" after script refinement creates a new audio version

### Non-functional

- [ ] DashScope API key is server-side only (never exposed to client)
- [ ] WAV files in Supabase are not publicly readable without auth (signed URLs or per-user RLS path)
- [ ] Segment synthesis failures return partial success (don't roll back completed segments)
- [ ] `chunkTextForTTS` splits at sentence boundaries if any segment exceeds 2000 chars
- [ ] No TypeScript `any` types in new files
- [ ] New env var `DASHSCOPE_API_KEY` documented in CLAUDE.md
- [ ] Character count shown per segment in `AudioScriptDisplay`; "Generate Audio" disabled if any segment > 1900 chars
- [ ] Sequential synthesis shows per-segment progress: "Synthesising segment N of M…"
- [ ] `handleVersionSwitch` in Step 7 loads `audio_file` for the switched-to version
- [ ] Refine route inserts new version with `audio_file: null` — stale audio not carried over
- [ ] History page shows voice picker (no audio) or AudioPlayer (audio present) based on `audio_file` nullability

---

## Edge Cases & Error Handling

| Scenario | Handling |
|---|---|
| Segment script > 2000 chars | Pre-flight validation in UI: show character count per segment, disable "Generate Audio" with inline error if any segment exceeds 1900 chars (10% safety margin). Server-side `chunkTextForTTS` as secondary guard. |
| DashScope API timeout / failure | All-or-nothing in v1: if any segment fails, no `audio_file` is saved; user sees error and can retry. |
| Signed WAV URL expires before upload | Download WAV binary immediately inside `synthesizeSpeech()` before returning — never store the ephemeral URL. |
| User refines script → new content version | `/refine` route must insert new `content_outputs` row with `audio_file: null` (explicitly null). UI shows voice picker + "Generate Audio" again — stale audio from prior version is not shown for the new version. |
| User switches version in Step 7 | `handleVersionSwitch` must load `version.audio_file` alongside `version.content`. If `audio_file` is null for that version, show voice picker. If present, show `AudioPlayer`. |
| User navigates away during TTS synthesis | TTS calls run server-side; they complete regardless of browser state. On return to Step 7, `content_outputs.audio_file` is checked — if present, show player; if null, show voice picker. |
| `Podcast Single-Host` selected (out of scope) | `getAudioFormatPrompt('Podcast Single-Host')` returns `null` → falls through to generic `GENERATE_CONTENT` (current behaviour unchanged). |

### TTS Synthesis Concurrency Model

Per-segment calls are made **sequentially** (not in parallel) to enable a step-by-step progress indicator: "Synthesising segment 1 of 3…". This matches the existing carousel image polling UX pattern and gives users early feedback. The API route streams progress via the response or the frontend polls.

### Version Switching — Audio State

Extend `handleVersionSwitch` in `Step7GenerateContent.tsx`:
```typescript
// In handleVersionSwitch:
if (version.audio_file) {
  setAudioFile(version.audio_file)
} else {
  setAudioFile(null)  // show voice picker for this version
}
```

### Refinement Route — Null Audio File

In `/api/runs/[id]/content/refine/route.ts`, the new version insert must explicitly null out audio:
```typescript
await supabase.from('content_outputs').insert({
  run_id: runId,
  content: refined,
  audio_file: null,       // ADD: new script version has no audio yet
  version_number: nextVersion,
  is_current: true,
  status: 'final',
})
```

### Storage Path Convention

```
audio-files/{user_id}/{run_id}/v{content_version}/segment-{i}.wav
```
Example: `audio-files/user123/run456/v2/segment-0.wav`

Old WAV files from prior versions are **preserved** in storage (consistent with `content_outputs` versioning — old versions are kept). Storage cleanup is a future concern.

### Audio Player Model — Sequential Playlist

The `AudioPlayer` component uses a **sequential playlist** model (not server-side concatenation):
- Segment list on the left: click to jump, current segment highlighted
- Single `<audio>` element whose `src` updates per segment
- `onEnded` handler auto-advances to next segment
- Scrubber shows position within current segment only (not total duration)
- Download: individual segment WAV download button per segment in v1

---

## Dependencies & Prerequisites

- [ ] `DASHSCOPE_API_KEY` — Alibaba Cloud account required, DashScope Model Studio activated
- [ ] Supabase `audio-files` bucket creation (can be done via Supabase Dashboard or migration)
- [ ] DB migration for `audio_file` JSONB column on `content_outputs`
- [ ] Confirm Vercel function timeout is sufficient for per-segment TTS (Vercel Pro: 60s; each DashScope call ~2–5s; 3–5 segments for Short Audio = well within limit)

---

## Risk Analysis

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| DashScope API pricing unclear | Medium | Low–Medium | Confirm per-character pricing in account dashboard before launch; add usage monitoring |
| WAV signed URL TTL too short | Low | High | `synthesizeSpeech()` downloads binary immediately, before returning |
| Segment text > 2000 chars | Low (Short Audio only) | Medium | `chunkTextForTTS` utility handles this; tested in unit tests |
| `qwen3-tts-instruct-flash` voice list changes | Low | Low | Hardcoded list; easy to update when new voices are added |
| Vercel serverless cold start adds latency | Low | Low | Per-segment calls are 2–5s each; 3-segment Short Audio = 6–15s total, acceptable |

---

## Future Considerations (v2)

- **Podcast formats** — long-form (20-60 min) with bullet-point-to-prose expansion step before TTS; streaming delivery
- **Voice cloning** — use Brand Kit AI avatar reference audio to clone creator's voice via `qwen3-tts-vc`
- **Streaming audio** — WebSocket delivery with 97ms first-packet for near-realtime preview
- **Server-side WAV stitching** — single downloadable file (requires edge function with ffmpeg or a dedicated audio processing service)
- **Background music** — mix narration with royalty-free music from a library
- **Multi-host podcast** — alternate voices per speaker in `Podcast Multi-Host` format

---

## References

### Internal

- `src/app/api/runs/[id]/content/route.ts:63` — `isTextFormat` detection to mirror for `isAudioFormat`
- `src/app/api/runs/[id]/content/route.ts:85–99` — angle artifact fetch (reused for audio; no new fetch needed)
- `src/app/api/runs/[id]/content/route.ts:457` — `getTextFormatPrompt()` call site to parallel
- `src/components/wizard/ContentWizard.tsx:49–51` — `isTextFormat()` storyboard-skip logic to extend for `isAudioFormat()`
- `src/components/wizard/ContentWizard.tsx:77` — steps memo that filters storyboard step
- `src/lib/ai/text-prompts.ts` — full pattern to mirror for `audio-prompts.ts`
- `src/types/text-content.ts:135–178` — type guard pattern for `isAudioScriptOutput()`
- `src/types/database.ts:156–174` — existing `AudioSegment` / `AudioStructure` storyboard types (reference only; not used as input)
- `src/components/content-display/FormatContentDisplay.tsx:33–50` — type guard waterfall to extend
- `src/components/history/FinalContentDisplay.tsx:449–468` — dead-code renderer to replace
- `src/lib/ai/index.ts:26` — insert point for audio barrel exports
- `docs/brainstorms/2026-02-18-audio-pipeline-brainstorm.md` — decision log

### External

- [Qwen3-TTS API Docs — Alibaba Cloud](https://www.alibabacloud.com/help/en/model-studio/qwen-tts)
- [Qwen3-TTS GitHub (open source)](https://github.com/QwenLM/Qwen3-TTS)
- [DashScope Model Pricing](https://www.alibabacloud.com/help/en/model-studio/model-pricing)
- [Real-time synthesis docs](https://www.alibabacloud.com/help/en/model-studio/qwen-tts-realtime) — reference for v2 streaming
