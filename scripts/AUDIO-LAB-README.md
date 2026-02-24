# Audio Lab CLI

CLI tool for experimenting with audio content generation. Runs the full audio pipeline (AI script generation + TTS synthesis) against an existing run's data, with configurable overrides for every parameter.

No database writes — all output is saved locally to `experiments/`.

## Prerequisites

- Node.js 24+
- `.env.local` with the following keys:

| Key | Required for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Always |
| `SUPABASE_SERVICE_ROLE_KEY` | Always |
| `OPENROUTER_API_KEY` | Script generation (Phase 1) |
| `DASHSCOPE_API_KEY` | DashScope TTS |
| `ELEVENLABS_API_KEY` | ElevenLabs TTS |

## Quick Start

```bash
# Full pipeline (script + TTS)
npx tsx scripts/audio-lab.ts --run-id <uuid>

# Generate script only (no TTS)
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only

# Preview config without API calls
npx tsx scripts/audio-lab.ts --run-id <uuid> --dry-run

# List available voices
npx tsx scripts/audio-lab.ts --list-voices dashscope
npx tsx scripts/audio-lab.ts --list-voices elevenlabs
```

The `--run-id` is a UUID from an existing run in Supabase that has an article, lens, and (ideally) a storyboard already created through the wizard.

## Modes

| Mode | Flag | Description |
|---|---|---|
| Full | *(default)* | Script generation → TTS synthesis → save all |
| Script-only | `--script-only` | AI script generation only, skip TTS |
| TTS-only | `--tts-only <script.json>` | Skip AI, use existing script JSON file |
| Dry run | `--dry-run` | Fetch run data, show resolved config, no API calls |
| List voices | `--list-voices <provider>` | List available voices (no `--run-id` needed) |

## CLI Flags

```
--run-id <uuid>          Existing run with article + storyboard
--config <path>          JSON config file (merged with defaults)
--format <name>          Override audio format
--voice <name>           TTS voice name or ID
--guest-voice <name>     Guest voice for Podcast format
--temperature <float>    AI temperature (0.0–2.0)
--max-tokens <int>       AI max tokens
--provider <name>        TTS provider ("dashscope" or "elevenlabs")
--silence-gap <float>    Seconds of silence between segments
--chunk-size <int>       Max characters per TTS chunk
--prompt <path|string>   System prompt override (file path or inline)
--output-dir <path>      Custom output directory
--play                   Auto-open WAV after synthesis (macOS)
--help                   Show help
```

## Config File

Use `--config <path>` to load a JSON config file. CLI flags override config file values, which override defaults.

**Resolution order:** hardcoded defaults → config file → CLI flags

Copy the example to get started:

```bash
cp audio-lab.config.example.json audio-lab.config.json
```

### Config schema

```json
{
  "format": "Audio Short",
  "script": {
    "model": "anthropic/claude-sonnet-4.5",
    "temperature": 0.7,
    "maxTokens": 4096,
    "systemPromptOverride": null
  },
  "tts": {
    "provider": "dashscope",
    "voice": "Neil",
    "guestVoice": "Elias",
    "silenceGapSeconds": 0.75,
    "chunkSize": 500
  },
  "output": {
    "dir": null,
    "play": false
  }
}
```

### Field reference

| Field | Type | Default | Description |
|---|---|---|---|
| `format` | string \| null | From run data | `"Audio Short"`, `"Audio Essay"`, `"Podcast (2-person, 5-10 min)"` |
| `script.model` | string | `anthropic/claude-sonnet-4.5` | Any [OpenRouter model ID](https://openrouter.ai/models) |
| `script.temperature` | number | `0.7` | 0.0 (deterministic) – 2.0 (creative) |
| `script.maxTokens` | number \| null | Per-format default | Max tokens for AI response |
| `script.systemPromptOverride` | string \| null | `null` | Custom system prompt (see below) |
| `tts.provider` | string | `dashscope` | `"dashscope"` or `"elevenlabs"` |
| `tts.voice` | string | `Neil` | Voice for narrator / HOST speaker |
| `tts.guestVoice` | string | `Elias` | Voice for GUEST speaker (Podcast only) |
| `tts.silenceGapSeconds` | number \| null | Per-format default | Silence between segments |
| `tts.chunkSize` | number \| null | Per-provider default | Max chars per TTS API call |
| `output.dir` | string \| null | `experiments/<timestamp>` | Custom output directory |
| `output.play` | boolean | `false` | Auto-open WAV after synthesis |

## Customizing Prompts

Set `script.systemPromptOverride` to replace the default system prompt used during AI script generation.

### From a file (recommended for long prompts)

```json
{
  "script": {
    "systemPromptOverride": "./prompts/my-custom-audio-prompt.md"
  }
}
```

File detection: paths starting with `./` or `/` and ending with `.txt` or `.md` are read as files. Everything else is treated as an inline string.

### Inline via CLI

```bash
npx tsx scripts/audio-lab.ts --run-id <uuid> --prompt "You are a radio host..."
```

### Starting from production prompts

The default prompts live in `src/lib/ai/audio-prompts.ts`:

| Format | Prompt constant |
|---|---|
| Audio Short (1–3 min) | `GENERATE_SHORT_AUDIO` |
| Audio Essay (10–30 min) | `GENERATE_AUDIO_ESSAY` |
| Podcast (2-person, 5–10 min) | `GENERATE_PODCAST_SCRIPT` |

Copy one into a `.md` file, modify it, and point `systemPromptOverride` to it.

## Voices

### DashScope (default)

Stock voices (pass name directly): `Neil`, `Cherry`, `Elias`, `Serena`, `Benjamin`, `Prestige`, `Ethan`, `Elara`, `Asteria`

Cloned voices (prefix with `clone:`):
```bash
--voice "clone:cosyvoice-v2-your_voice_id"
```

Default chunk size: **500 chars**

### ElevenLabs

Pass the voice ID directly (find via `--list-voices elevenlabs`):
```bash
--provider elevenlabs --voice "JBFqnCBsd6RMkjVDRZzb"
```

Default chunk size: **2000 chars**

## Output

Each run saves to `experiments/<YYYY-MM-DD_HH-mm-ss>/`:

| File | Contents |
|---|---|
| `audio.wav` | Final stitched WAV (full pipeline / tts-only) |
| `script.json` | Parsed AI script (structured JSON) |
| `raw-response.txt` | Raw AI response before parsing |
| `config.json` | Fully resolved config snapshot |
| `meta.json` | Run metadata (runId, format, timing, counts) |

The `experiments/` directory is gitignored.

## Examples

### A/B test two AI models

```bash
# Run A: Claude Sonnet
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only

# Run B: GPT-4o
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only \
  --prompt "anthropic/claude-sonnet-4.5" # wait this is model not prompt

# Correct: override model
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only \
  --temperature 0.5
```

### A/B test two AI models with config files

```bash
# config-a.json — Claude Sonnet, temp 0.7
# config-b.json — GPT-4o, temp 0.5 (set "model": "openai/gpt-4o")
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only --config config-a.json
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only --config config-b.json
```

### Compare TTS providers on the same script

```bash
# Generate script once
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only

# Synthesize with DashScope
npx tsx scripts/audio-lab.ts --run-id <uuid> \
  --tts-only experiments/2026-02-24_10-55-32/script.json \
  --provider dashscope --voice Cherry --play

# Synthesize with ElevenLabs
npx tsx scripts/audio-lab.ts --run-id <uuid> \
  --tts-only experiments/2026-02-24_10-55-32/script.json \
  --provider elevenlabs --voice "JBFqnCBsd6RMkjVDRZzb" --play
```

### Iterate on prompt quality

```bash
# 1. Copy production prompt
mkdir -p prompts
# Copy GENERATE_SHORT_AUDIO from src/lib/ai/audio-prompts.ts into prompts/v1.md

# 2. Run with custom prompt
npx tsx scripts/audio-lab.ts --run-id <uuid> --script-only \
  --prompt ./prompts/v1.md

# 3. Review output in experiments/<timestamp>/script.json, adjust prompt, repeat
```

### Podcast with custom voices

```bash
npx tsx scripts/audio-lab.ts --run-id <uuid> \
  --format "Podcast (2-person, 5-10 min)" \
  --voice Cherry --guest-voice Benjamin \
  --silence-gap 0.3 --play
```

## Architecture

```
scripts/audio-lab.ts              CLI entry point
scripts/audio-lab/
  config.ts                       Zod schema + CLI arg parsing
  fetch-run.ts                    Supabase run data fetcher
  script-generator.ts             Phase 1: AI script generation (OpenRouter)
  synthesizer.ts                  Phase 2: TTS orchestration + stitching
  output.ts                       File output (experiments/)
  tts-providers/
    types.ts                      TTSProvider interface
    dashscope.ts                  DashScope Qwen3-TTS wrapper
    elevenlabs.ts                 ElevenLabs TTS (PCM → WAV)
```

**Pipeline flow:**

```
Supabase (run data) → AI Script Generation → TTS Synthesis → WAV Output
       ↑                      ↑                    ↑
  fetch-run.ts         script-generator.ts    synthesizer.ts
                    (uses audio-prompts.ts)   (uses tts-providers/)
```

The script generator uses the same user prompt structure as the production content route (`src/app/api/runs/[id]/content/route.ts`), so experiments are representative of production output quality.
