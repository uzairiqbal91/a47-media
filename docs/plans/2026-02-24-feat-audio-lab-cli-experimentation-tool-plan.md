---
title: "feat: Audio Lab CLI experimentation tool"
type: feat
date: 2026-02-24
brainstorm: docs/brainstorms/2026-02-24-audio-lab-brainstorm.md
---

# Audio Lab CLI Experimentation Tool

## Overview

A TypeScript CLI script (`scripts/audio-lab.ts`) for rapidly iterating on the audio content generation pipeline — both AI script generation (Phase 1) and TTS synthesis (Phase 2). Uses an existing run's data as input, supports full parameter overrides via config file + CLI flags, and saves results locally for inspection.

## Problem Statement

Improving audio content quality currently requires going through the full wizard UI (6 steps) for every prompt or voice tweak. This is slow and doesn't allow systematic A/B comparison. A CLI tool that starts from an existing run and lets you override every knob (prompt, model, voice, provider, silence gaps, etc.) enables rapid experimentation without UI friction.

## Proposed Solution

### Architecture

```
scripts/audio-lab.ts          — CLI entry point, arg parsing, orchestration
scripts/audio-lab/
  config.ts                   — Config schema (Zod), merging logic (defaults < file < CLI flags)
  fetch-run.ts                — Supabase run data fetcher
  script-generator.ts         — Phase 1: AI script generation wrapper
  tts-providers/
    types.ts                  — TTSProvider interface
    dashscope.ts              — DashScope provider (wraps existing dashscope-tts.ts)
    elevenlabs.ts             — ElevenLabs provider (new integration)
  synthesizer.ts              — Phase 2: TTS orchestration (chunking, silence, stitching)
  output.ts                   — Save results to experiments/ directory
```

### Config Resolution Order

```
Hardcoded defaults  <  Config file (--config)  <  CLI flags (--voice, --temperature, etc.)
```

### Config Schema

```json
{
  "format": null,
  "script": {
    "model": "anthropic/claude-sonnet-4.5",
    "temperature": 0.7,
    "maxTokens": null,
    "systemPromptOverride": null
  },
  "tts": {
    "provider": "dashscope",
    "voice": "Neil",
    "guestVoice": "Elias",
    "silenceGapSeconds": null,
    "chunkSize": null
  },
  "output": {
    "dir": null,
    "play": false
  }
}
```

**Key decisions:**

- `format`: `null` = use run's format_spec. If set, overrides prompt/maxTokens/silence selection but logs a warning if it conflicts with the run's actual format.
- `systemPromptOverride`: Inline string OR file path (detected by checking if value starts with `./` or `/` and ends with `.txt`/`.md`).
- `silenceGapSeconds`: `null` = use format default (0.5s podcast, 0.75s short, 1.0s essay).
- `chunkSize`: `null` = use provider default (500 for DashScope, 2000 for ElevenLabs).
- `guestVoice`: Only used for Podcast format. Default `"Elias"` matches production behavior.

## Technical Approach

### Phase 1: Core Pipeline with DashScope (MVP)

Build the full CLI with DashScope as the only TTS provider. This reuses almost all existing code.

#### 1.1 CLI Entry Point — `scripts/audio-lab.ts`

```
Usage:
  npx tsx scripts/audio-lab.ts --run-id <uuid> [options]

Options:
  --run-id <uuid>          Required. Existing run with article + storyboard.
  --config <path>          JSON config file (merged with defaults).
  --format <name>          Override audio format ("Audio Short", "Audio Essay", "Podcast").
  --voice <name>           TTS voice (stock name or "clone:<dashscope_voice_id>").
  --guest-voice <name>     Guest voice for Podcast format.
  --temperature <float>    AI temperature (0.0-2.0).
  --max-tokens <int>       AI max tokens.
  --provider <name>        TTS provider ("dashscope" or "elevenlabs").
  --silence-gap <float>    Seconds of silence between segments.
  --chunk-size <int>       Max characters per TTS chunk.
  --prompt <path|string>   System prompt override (file path or inline).
  --output-dir <path>      Custom output directory (default: experiments/<timestamp>).
  --script-only            Skip TTS synthesis, save script JSON only.
  --tts-only <path>        Skip AI generation, use existing script.json file.
  --play                   Auto-open the WAV file after generation (macOS).
  --dry-run                Show resolved config and estimated API calls, no execution.
```

**Implementation pattern** — follows existing `scripts/generate-voice-samples.ts`:
- `import { config } from 'dotenv'; config({ path: '.env.local' })`
- `createClient(url, serviceKey)` from `@supabase/supabase-js`
- `process.argv` parsing (no external dependency — use a small helper or manual parsing)
- `async main()` with `.catch(console.error)` at bottom

**Env var validation (upfront, fail-fast):**
- Always: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- If not `--tts-only`: `OPENROUTER_API_KEY`
- If provider is `dashscope`: `DASHSCOPE_API_KEY`
- If provider is `elevenlabs`: `ELEVENLABS_API_KEY`

#### 1.2 Config Module — `scripts/audio-lab/config.ts`

- Zod schema for config validation (project already has zod as dependency)
- `resolveConfig(cliArgs, configFile?, defaults)` → merged config
- Warn on unrecognized keys (catches typos like `"temparature"`)
- Warn when `maxTokens` is below format default

#### 1.3 Run Data Fetcher — `scripts/audio-lab/fetch-run.ts`

Fetches from Supabase using the same join query as the content route:

```typescript
const { data: run } = await supabase
  .from('runs')
  .select(`
    *,
    lens_versions!runs_lens_version_id_fkey (
      id, json_payload, is_definitive,
      lenses!lens_versions_lens_id_fkey ( id, name )
    ),
    format_specs!runs_format_spec_id_fkey (
      id, spec_name, format, spec_details
    ),
    news!runs_news_id_fkey (
      id, title, summary, deep_research_article
    )
  `)
  .eq('id', runId)
  .single()
```

Plus storyboard from `artifacts`:

```typescript
const { data: storyboard } = await supabase
  .from('artifacts')
  .select('id, content')
  .eq('run_id', runId)
  .eq('artifact_type', 'storyboard')
  .order('created_at', { ascending: false })
  .limit(1)
  .maybeSingle()
```

**Validation checks with clear messages:**
- Run exists
- Run's format is `audio` (or `--format` override provided)
- Article has content (`deep_research_article` or `summary`)
- Storyboard exists (warn if missing — script gen still works but quality degrades)
- Lens exists (warn if missing)

#### 1.4 Script Generator — `scripts/audio-lab/script-generator.ts`

Wraps `callOpenRouter` + `parseAIResponse` from `@/lib/ai`:

```typescript
export async function generateScript(
  runData: RunData,
  config: ResolvedConfig
): Promise<{ script: AudioScriptOutput | PodcastScriptOutput; rawResponse: string }>
```

- Selects system prompt: `config.script.systemPromptOverride` (load from file if path) or `getAudioFormatPrompt(formatName)`
- Assembles user prompt matching the production format (article + storyboard + lens + format spec)
- Calls `callOpenRouter(systemPrompt, userPrompt, { temperature, maxTokens, model })`
- Returns both parsed script AND raw response text (for debugging)
- On parse failure: saves raw response to output dir, throws with clear message

**Console output during generation:**
```
[Script] Generating with anthropic/claude-sonnet-4.5 (temp=0.7, maxTokens=4096)...
[Script] Done. 6 segments, ~320 words.
```

#### 1.5 TTS Provider Interface — `scripts/audio-lab/tts-providers/types.ts`

```typescript
export interface TTSProvider {
  name: string
  synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer>
  defaultChunkSize: number
  listVoices?(): Promise<{ id: string; name: string }[]>
}

export interface TTSOptions {
  instructions?: string
  model?: string
}
```

#### 1.6 DashScope Provider — `scripts/audio-lab/tts-providers/dashscope.ts`

Thin wrapper around existing `synthesizeSpeechWithConfig` from `@/lib/ai/dashscope-tts`:

```typescript
export class DashScopeProvider implements TTSProvider {
  name = 'dashscope'
  defaultChunkSize = 500

  async synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer> {
    const config: VoiceConfig = voiceId.startsWith('clone:')
      ? { type: 'clone', dashscopeVoiceId: voiceId.slice(6), model: 'qwen3-tts-vc-2026-01-22' }
      : { type: 'stock', voiceId: voiceId as QwenTTSVoice }
    return synthesizeSpeechWithConfig(text, config, options?.instructions)
  }
}
```

Voice convention: stock voices by name (`"Neil"`), cloned voices as `"clone:<dashscope_voice_id>"`.

#### 1.7 Synthesizer — `scripts/audio-lab/synthesizer.ts`

Orchestrates per-segment TTS, reusing existing utilities:

```typescript
export async function synthesizeAudio(
  script: AudioScriptOutput | PodcastScriptOutput,
  config: ResolvedConfig,
  provider: TTSProvider
): Promise<ArrayBuffer>
```

Flow:
1. Iterate segments
2. For each segment (or dialogue turn for Podcast):
   - `prepareTTSText(text)` → `chunkTextForTTS(text, chunkSize)` → `provider.synthesize()` per chunk
   - `concatenateWavBuffers()` for multi-chunk segments
3. `interleaveWithSilence(segmentBuffers, silenceGapSeconds)` using existing utility
4. Return final WAV buffer

**Podcast routing**: HOST segments use `config.tts.voice`, GUEST segments use `config.tts.guestVoice`. TTS instructions from `getTTSInstructions(format)` sent only for stock DashScope voices.

**Console output:**
```
[TTS] Synthesizing segment 1/6 (2 chunks)... done (1.2s)
[TTS] Synthesizing segment 2/6 (1 chunk)... done (0.8s)
...
[TTS] Stitching 6 segments with 0.75s gaps...
[TTS] Final audio: 2:34, 3.7 MB
```

#### 1.8 Output Module — `scripts/audio-lab/output.ts`

Saves to `experiments/<YYYY-MM-DD_HH-mm-ss>/` (or `--output-dir`):

| File | Contents |
|------|----------|
| `audio.wav` | Final stitched WAV |
| `script.json` | Parsed AI script output |
| `config.json` | Fully resolved config (all defaults filled in) |
| `raw-response.txt` | Raw AI response text (for debugging prompt issues) |
| `meta.json` | Run ID, format, timestamp, duration, file sizes, segment count |

#### 1.9 `.gitignore` Update

Add `experiments/` to `.gitignore` to prevent committing WAV files.

### Phase 2: ElevenLabs Provider Integration

#### 2.1 ElevenLabs Provider — `scripts/audio-lab/tts-providers/elevenlabs.ts`

```typescript
export class ElevenLabsProvider implements TTSProvider {
  name = 'elevenlabs'
  defaultChunkSize = 2000  // ElevenLabs supports longer text

  async synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer> {
    // POST https://api.elevenlabs.io/v1/text-to-speech/{voiceId}
    // Request WAV output via output_format=pcm_24000
    // Wrap PCM response in WAV header for compatibility with concatenateWavBuffers()
  }

  async listVoices(): Promise<{ id: string; name: string }[]> {
    // GET https://api.elevenlabs.io/v1/voices
    // Returns available voices for the API key
  }
}
```

**Audio format strategy**: Request `pcm_24000` from ElevenLabs (raw PCM, 24kHz). Wrap in a 44-byte WAV header to match DashScope output format. This avoids MP3 decode dependencies.

**No new npm dependencies needed** — ElevenLabs API is plain REST (`fetch`).

#### 2.2 Voice Discovery Subcommand

```
npx tsx scripts/audio-lab.ts --list-voices elevenlabs
npx tsx scripts/audio-lab.ts --list-voices dashscope
```

Lists available voices for the specified provider. Useful for finding ElevenLabs voice IDs.

### Phase 3: Quality-of-Life Features

#### 3.1 `--dry-run` Mode

Resolves config, fetches run data, displays:
- Resolved config (all values including defaults)
- Detected format and prompt name
- Estimated TTS API calls (segments x chunks)
- Whether storyboard/lens exist

No API calls made.

#### 3.2 `--script-only` Mode

Runs Phase 1 only. Saves `script.json`, `config.json`, `raw-response.txt` to output dir. Skips TTS entirely. Useful for iterating on prompts without burning TTS credits.

#### 3.3 `--tts-only <path>` Mode

Reads `script.json` from the given path (or directory). Runs Phase 2 only. Requires run ID (for format detection) OR `--format` override. Useful for testing different voices on the same script.

#### 3.4 `--play` Flag

After synthesis, runs `open <path>/audio.wav` on macOS to auto-play the result.

## Acceptance Criteria

### Functional Requirements

- [x] `npx tsx scripts/audio-lab.ts --run-id <uuid>` generates audio using production defaults
- [x] `--config <path>` loads and validates JSON config, warns on unrecognized keys
- [x] CLI flags override config values (temperature, voice, provider, etc.)
- [x] Supports all 3 audio formats: Audio Short, Audio Essay, Podcast
- [x] Podcast format routes HOST and GUEST to separate voices via `--voice` / `--guest-voice`
- [x] DashScope provider works with stock voices and cloned voices (`clone:<id>`)
- [x] ElevenLabs provider synthesizes audio and produces valid WAV output
- [x] `--script-only` skips TTS, saves script JSON only
- [x] `--tts-only <path>` skips AI generation, synthesizes from existing script
- [x] `--dry-run` shows resolved config without making API calls
- [x] Outputs saved to `experiments/<timestamp>/` with WAV, script, config, raw response, metadata
- [x] Env vars validated upfront (fail-fast before any API calls)
- [x] Clear error messages for: missing run, non-audio format, missing storyboard, API failures
- [x] Progress output shows per-segment synthesis progress with timing

### Non-Functional Requirements

- [x] No new npm dependencies except `zod` (already in project)
- [x] Script modules stay under 200 lines each
- [x] `experiments/` added to `.gitignore`

## Implementation Phases

### Phase 1: Core Pipeline (DashScope only)

**Files to create:**
- `scripts/audio-lab.ts` — Entry point
- `scripts/audio-lab/config.ts` — Config schema + resolution
- `scripts/audio-lab/fetch-run.ts` — Supabase data fetcher
- `scripts/audio-lab/script-generator.ts` — AI script generation
- `scripts/audio-lab/tts-providers/types.ts` — Provider interface
- `scripts/audio-lab/tts-providers/dashscope.ts` — DashScope wrapper
- `scripts/audio-lab/synthesizer.ts` — TTS orchestration
- `scripts/audio-lab/output.ts` — File output

**Files to modify:**
- `.gitignore` — Add `experiments/`

**Estimated scope:** ~600 lines across 8 files. Most logic is thin wrappers around existing `src/lib/ai/` code.

### Phase 2: ElevenLabs Integration

**Files to create:**
- `scripts/audio-lab/tts-providers/elevenlabs.ts` — ElevenLabs provider
- `scripts/audio-lab/tts-providers/wav-utils.ts` — PCM-to-WAV header wrapper (if not reusable from dashscope-tts)

**Estimated scope:** ~150 lines across 2 files.

### Phase 3: Quality-of-Life

**Files to modify:**
- `scripts/audio-lab.ts` — Add `--dry-run`, `--script-only`, `--tts-only`, `--play`, `--list-voices` flags
- `scripts/audio-lab/config.ts` — Add mode detection logic

**Estimated scope:** ~100 lines of additions.

## Dependencies & Risks

| Risk | Mitigation |
|------|-----------|
| ElevenLabs PCM output format may not match DashScope WAV specs exactly | Test with a single chunk first; the WAV header wrapper handles sample rate/bit depth normalization |
| Audio Essay TTS takes 5-10 min (54+ API calls) | Progress reporting per segment; `--script-only` mode for prompt-only iteration |
| `@/` path aliases may not resolve in CLI context | Test with `npx tsx` from project root; fall back to relative imports if needed |
| DashScope rate limits during rapid experimentation | Existing 3-retry with exponential backoff covers this; log retry attempts |

## References

### Internal
- [audio-prompts.ts](src/lib/ai/audio-prompts.ts) — All audio prompt definitions
- [dashscope-tts.ts](src/lib/ai/dashscope-tts.ts) — DashScope TTS client + WAV utilities
- [audio route](src/app/api/runs/[id]/audio/route.ts) — Production TTS synthesis endpoint
- [content route](src/app/api/runs/[id]/content/route.ts) — Production content generation (audio branch)
- [pipeline.ts](src/lib/automation/pipeline.ts) — Automation pipeline (synthesizeAudioForRun)
- [generate-voice-samples.ts](scripts/generate-voice-samples.ts) — Existing CLI script pattern
- [audio-content.ts](src/types/audio-content.ts) — AudioScriptOutput / PodcastScriptOutput types

### Brainstorm
- [Audio Lab brainstorm](docs/brainstorms/2026-02-24-audio-lab-brainstorm.md)
