# Audio Generation Pipeline

End-to-end documentation of how audio content is generated in A47 Media Workbench — from storyboard approval to final synthesized WAV output.

Version 1.0
Last updated: 24 Feb 2026, 13:44 

## Pipeline Overview

```
┌─────────────┐     ┌──────────────────┐     ┌──────────────────┐     ┌──────────────┐
│  Storyboard  │────▶│  Script Generation │────▶│  TTS Synthesis   │────▶│  Final Audio  │
│  (approved)  │     │  (AI via OpenRouter)│     │  (DashScope/     │     │  (WAV file)   │
│              │     │                    │     │   ElevenLabs)    │     │              │
└─────────────┘     └──────────────────┘     └──────────────────┘     └──────────────┘
     Phase 0              Phase 1                   Phase 2               Output
```

**Three entry points run the same pipeline:**

| Entry Point | Code Path | Use Case |
|---|---|---|
| Wizard UI (Step 6-7) | `Step6GenerateContent.tsx` → API routes | Interactive content creation |
| Automation engine | `pipeline.ts` → `synthesizeAudioForRun()` | Scheduled automated runs |
| Audio Lab CLI | `scripts/audio-lab.ts` | Local experimentation |

---

## Phase 0: Inputs (What Goes In)

Before audio generation starts, the wizard has already produced:

1. **Article** — Source news article (title + deep research content or summary)
2. **House Lens** — Brand voice filter (tone, values, formatting rules, content signals)
3. **Format** — One of three audio formats (see below)
4. **Storyboard** — AI-generated narrative outline (segments, flow, structure)
5. **Voice selection** — Stock voice or cloned voice (see [Voice System](#voice-system))

### Audio Formats

| Format | Duration | Segments | Words | Use Case |
|---|---|---|---|---|
| Audio Short | 1–3 min | 3–5 | 150–450 | Quick news clip, social media |
| Audio Essay | 10–30 min | 6–12 | 1500–4500 | Documentary-style deep dive |
| Podcast (2-person) | 5–10 min | 4–6 | 750–1500 | Conversational HOST + GUEST |

---

## Phase 1: Script Generation

**What happens:** An AI model writes a word-for-word broadcast script based on the article, storyboard, lens, and format.

**Model:** Claude Sonnet 4.5 via OpenRouter (configurable in Audio Lab CLI)

### User Prompt Assembly

The user prompt sent to the AI is identical across all three entry points:

```
## SOURCE ARTICLE
**Title:** <article title>
<article content — deep_research_article or summary>

---
## APPROVED STORYBOARD
<storyboard JSON>

---
## CREATOR LENS
<lens as markdown — brand voice, tone, values, formatting rules>

---
## FORMAT SPECIFICATION
Format: <format name>
<format spec_details JSON>

---
Using the storyboard as your narrative outline, produce a word-for-word
broadcast script following the segment count and duration targets specified
in your system prompt. Return structured JSON matching the schema defined
in your system prompt.
```

### System Prompts

Each format has its own system prompt with format-specific rules:

| Format | Prompt Constant | File |
|---|---|---|
| Audio Short | `GENERATE_AUDIO_SHORT` | `src/lib/ai/audio-prompts.ts` |
| Audio Essay | `GENERATE_AUDIO_ESSAY` | `src/lib/ai/audio-prompts.ts` |
| Podcast | `GENERATE_PODCAST_SCRIPT` | `src/lib/ai/audio-prompts.ts` |

All prompts include shared rule blocks:
- **Writing Quality Rules** — Banned AI vocabulary, sentence rhythm, reading level
- **Lens Alignment Rules** — Match creator's voice, respect red lines
- **TTS Formatting Rules** — How to use punctuation as pacing (line breaks = breathing, ellipsis = pauses, etc.)
- **TTS Delivery Instructions** — Per-segment `tts_instructions` generation (pitch, speed, emotion, characteristics)

### Script Output Schema

**Audio Short / Audio Essay** — Single narrator:
```json
{
  "generation_meta": {
    "format": "Audio Short",
    "total_duration": "2 min 15 sec",
    "word_count": 340,
    "segment_count": 5
  },
  "script": {
    "segments": [
      {
        "segment_name": "Hook",
        "timing": "0:00–0:30",
        "duration_minutes": 0.5,
        "script": "Here's something that might surprise you...\nThe fastest-growing economy...",
        "tts_instructions": "Medium-high pitch, fast-paced, crisp articulation. Energetic and urgent tone.",
        "article_anchor": "opening paragraph"
      }
    ],
    "sound_design": [
      { "timing": "0:00", "element": "THEME MUSIC: upbeat, fade under" }
    ]
  },
  "quality_checks": {
    "angle_fidelity": "pass",
    "lens_alignment": "pass",
    "pacing_naturalness": "pass",
    "word_count_check": "pass — 340/150-450"
  }
}
```

**Podcast** — Two speakers (HOST + GUEST):
```json
{
  "generation_meta": {
    "format": "Podcast",
    "speakers": [
      { "role": "HOST", "name": "Alex", "personality": "Curious, drives conversation" },
      { "role": "GUEST", "name": "Sam", "personality": "Analytical, provides depth" }
    ]
  },
  "script": {
    "segments": [
      {
        "segment_name": "Opening",
        "dialogue": [
          {
            "speaker": "HOST",
            "text": "Welcome back... Today we're diving into something fascinating.",
            "tts_instructions": "Medium pitch, medium-paced, warm tone. Cheerful and welcoming."
          },
          {
            "speaker": "GUEST",
            "text": "Yeah, and the numbers here are staggering...",
            "tts_instructions": "Medium pitch, medium-paced, lively tone. Engaged and enthusiastic."
          }
        ]
      }
    ]
  }
}
```

### Per-Segment TTS Instructions

Each segment (or dialogue turn) includes a `tts_instructions` field — a natural-language description telling the TTS engine how to deliver that segment. Generated by the AI alongside the script content.

Instructions follow Alibaba's recommended four dimensions:

| Dimension | Examples |
|---|---|
| Pitch | high, medium-high, medium, low |
| Speed | fast-paced, medium-paced, slow-paced |
| Emotion | energetic, calm, cheerful, serious, gentle, composed, urgent |
| Characteristics | crisp, mellow, warm, deep, powerful, magnetic, smooth |

If a segment lacks `tts_instructions` (e.g., older scripts), the system falls back to a format-level default.

---

## Phase 2: TTS Synthesis

**What happens:** Each segment's script text is converted to audio using a Text-to-Speech API, then all segments are stitched into a single WAV file.

### Step-by-Step Process

```
For each segment in the script:
  1. Read tts_instructions (or use format-level fallback)
  2. Clean text with prepareTTSText()
     - Convert (PAUSE)/(BEAT) → "..."
     - Remove unsupported cues (SLOWER, LOUDER, etc.)
     - Add line breaks after sentences (breathing pauses)
     - Add ellipsis before em dashes
  3. Split into chunks with chunkTextForTTS(text, maxChars)
     - DashScope default: 500 chars per chunk
     - ElevenLabs default: 2000 chars per chunk
     - Splits at sentence boundaries (. ! ?) to avoid mid-sentence cuts
  4. Synthesize each chunk → TTS API call → WAV buffer
  5. Concatenate chunk WAVs → single segment WAV (no gaps between chunks)

After all segments:
  6. Interleave silence between segment WAVs
     - Audio Short: 0.75s gaps
     - Audio Essay: 1.0s gaps
     - Podcast: 0.5s gaps
  7. Concatenate everything → final audio.wav
```

### Text Processing Pipeline

Before text reaches the TTS API, it passes through `prepareTTSText()`:

```
Raw script text from AI
  ↓ Convert (PAUSE)/(BEAT) → "..."
  ↓ Remove (SLOWER)/(LOUDER)/(EMPHASIZE) — TTS reads these as literal words
  ↓ Add \n after sentence-ending . ! ?  — creates natural breathing points
  ↓ Add "..." before em dashes — enhances mid-sentence pauses
  ↓ Collapse excessive ellipses and newlines
  ↓ Clean up double spaces
  = TTS-ready text
```

### Chunking

TTS APIs have character limits per request. Long segments are split into chunks:

```
Segment "Context" (1200 chars, chunk size = 500)

Chunk 1 (480 chars) → API call → WAV
Chunk 2 (490 chars) → API call → WAV
Chunk 3 (230 chars) → API call → WAV
                               ↓
                  concatenateWavBuffers()
                               ↓
                    Single segment WAV (no gaps)
```

The chunker (`chunkTextForTTS`) splits at sentence boundaries (`.`, `!`, `?`) when possible. Only falls back to word boundaries if no sentence break exists within 30% of the chunk size.

### Silence Generation

Between segments, silence WAVs are generated dynamically:

- `generateSilence()` reads the sample rate, channels, and bit depth from a reference WAV
- Creates a zero-filled WAV buffer matching the exact format
- Inserted between each pair of segment WAVs by `interleaveWithSilence()`

### Final Stitching

```
Segment 1 WAV + Silence WAV + Segment 2 WAV + Silence WAV + ... + Segment N WAV
                                    ↓
                        concatenateWavBuffers()
                                    ↓
                              final audio.wav
```

`concatenateWavBuffers()` strips the 44-byte WAV header from all but the first buffer, concatenates the raw PCM data, and rewrites the RIFF/data size fields in the header.

---

## Voice System

### Stock Voices (DashScope)

Pre-built voices from Alibaba's Qwen3-TTS. No setup required.

| Voice | Description | Gender |
|---|---|---|
| Neil | Professional news anchor | Male |
| Cherry | Sunny, friendly, natural | Female |
| Ethan | Warm and energetic | Male |
| Serena | Gentle young woman | Female |
| Elias | Academic storytelling style | Female |
| Arthur | Earthy, time-worn storyteller | Male |
| Eldric Sage | Calm, wise elder | Male |
| Kai | Soothing | Male |
| Maia | Intellect and gentleness | Female |

**Model:** `qwen3-tts-instruct-flash`

Stock voices support `instructions` — the per-segment TTS delivery instructions are sent directly to the API to control pitch, speed, emotion, and expressiveness.

### Cloned Voices

User-registered voices that replicate a specific person's voice from an audio sample.

**Model:** `qwen3-tts-vc-2026-01-22`

> **Note:** Cloned voices do **not** support the `instructions` parameter. The per-segment `tts_instructions` are ignored for cloned voices — the voice profile itself determines delivery characteristics.

#### Voice Cloning Flow

```
┌────────────────┐     ┌──────────────┐     ┌───────────────────┐     ┌──────────────┐
│  Upload audio   │────▶│  Store in     │────▶│  Register with    │────▶│  Ready to use │
│  (Voice Manager │     │  Supabase     │     │  DashScope API    │     │  in synthesis │
│   UI)           │     │  Storage      │     │  (voice enrollment│     │              │
└────────────────┘     └──────────────┘     └───────────────────┘     └──────────────┘
```

**Step 1: Upload** (`POST /api/voices`)
- User uploads an audio sample via the Voice Manager UI (`/dashboard` → House Lens section)
- Requirements: max 60 seconds, ≥24kHz sample rate, <10MB
- Accepted formats: WAV, MP3, M4A, WEBM
- Optional: reference text (transcript of the audio) improves quality

**Step 2: Store**
- Audio saved to Supabase `voice-samples` bucket at `{user_id}/clones/{voice_id}/original.{ext}`
- Database row created in `cloned_voices` table with status `registering`

**Step 3: Register**
- `registerVoiceClone()` sends the audio as base64 to DashScope's customization endpoint
- DashScope returns a persistent `voice_id` (e.g., `cosyvoice-v2-abc123`)
- Database updated: `dashscope_voice_id` stored, status → `ready`

**Step 4: Use**
- When generating audio, user selects their cloned voice from a dropdown
- The `dashscope_voice_id` is passed as the `voice` parameter in synthesis requests
- Uses `qwen3-tts-vc-2026-01-22` model instead of `qwen3-tts-instruct-flash`

#### Voice Config Routing

The system uses a `VoiceConfig` discriminated union to route synthesis:

```typescript
type VoiceConfig =
  | { type: 'stock'; voiceId: 'Neil' | 'Cherry' | ... }    // → qwen3-tts-instruct-flash
  | { type: 'clone'; dashscopeVoiceId: string }             // → qwen3-tts-vc-2026-01-22
```

`synthesizeSpeechWithConfig()` checks `config.type` and calls the appropriate function:
- `stock` → `synthesizeSpeech()` (with instructions support)
- `clone` → `synthesizeCloneSpeech()` (no instructions support)

#### Podcast Voice Routing

For Podcast format, two voices are needed:

| Speaker | Config | Default |
|---|---|---|
| HOST | `voiceConfig` (host) | Cherry (stock) |
| GUEST | `guestVoiceConfig` (guest) | Neil (stock) |

Each can independently be stock or cloned. The synthesizer alternates voice configs per dialogue turn based on the `speaker` field.

---

## Output & Storage

### Production (Wizard UI + Automation)

```
Synthesis complete
  → Upload WAV to Supabase storage: audio-files/{user_id}/{run_id}/v{N}/audio.wav
  → Create signed URL (1 hour expiry) for playback
  → Insert new content_outputs row (version N, is_current = true)
  → Store audio_file metadata: { file_url, storage_path, voice_id, model, total_segments }
```

Each re-synthesis creates a new version — old versions are preserved for history.

### Audio Lab CLI

```
Synthesis complete
  → Save to experiments/{YYYY-MM-DD_HH-mm-ss}/
     ├── audio.wav          Final stitched audio
     ├── script.json        Parsed AI script (structured JSON)
     ├── raw-response.txt   Raw AI response before parsing
     ├── config.json        Fully resolved config snapshot
     └── meta.json          Run metadata (timing, counts, format)
```

No database writes — everything stays local.

---

## Error Handling & Retries

### DashScope API
- 3 retries with exponential backoff (1s, 2s, 4s)
- DashScope returns a temporary audio URL (24h TTL) — the system downloads the WAV immediately after each synthesis call

### ElevenLabs API (Audio Lab CLI only)
- 3 retries with exponential backoff
- Returns raw PCM (24kHz, 16-bit, mono) — wrapped in a 44-byte WAV header for compatibility with the existing `concatenateWavBuffers` pipeline

### Script Generation
- If JSON parsing fails, the raw AI response is saved for debugging (`raw-response.txt`)
- `parseAIResponse()` has fallback regex to extract the first `{...}` or `[...]` from responses with surrounding text

---

## Key Files Reference

| File | Role |
|---|---|
| `src/lib/ai/audio-prompts.ts` | System prompts, TTS instructions, format configs |
| `src/lib/ai/dashscope-tts.ts` | DashScope API client (synthesis, chunking, WAV manipulation, voice cloning) |
| `src/lib/ai/openrouter.ts` | AI model calls via OpenRouter |
| `src/types/audio-content.ts` | TypeScript types and type guards for script JSON |
| `src/app/api/runs/[id]/content/route.ts` | Production script generation API |
| `src/app/api/runs/[id]/audio/route.ts` | Production TTS synthesis API |
| `src/app/api/voices/route.ts` | Voice cloning API (upload, register, list) |
| `src/lib/automation/pipeline.ts` | Automation engine (script + synthesis) |
| `src/components/wizard/Step6GenerateContent.tsx` | Wizard UI (voice selection, synthesis trigger) |
| `src/components/voices/VoiceManager.tsx` | Voice cloning UI |
| `scripts/audio-lab.ts` | CLI experimentation tool |
| `scripts/audio-lab/` | CLI modules (config, fetch, script-gen, synthesizer, output, providers) |
