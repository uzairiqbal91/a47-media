# Audio Lab: CLI Experimentation Tool for Audio Content Generation

**Date**: 2026-02-24
**Status**: Brainstorm Complete
**Next**: `/workflows:plan`

---

## What We're Building

A CLI script (`scripts/audio-lab.ts`) that lets you experiment with the full audio content generation pipeline — from AI script generation (Phase 1) through TTS synthesis (Phase 2) — without going through the wizard UI. It uses an existing run's data (article + lens + storyboard) as input and lets you override every knob: prompts, voice, TTS provider, temperature, max tokens, silence gaps, and chunking parameters.

### Core Loop
1. Point at an existing run ID (already has article + lens + storyboard)
2. Optionally override the script generation prompt, AI model, temperature, max tokens
3. Generate the broadcast script JSON via OpenRouter
4. Optionally override the TTS provider (DashScope or ElevenLabs), voice, silence gaps, chunk size
5. Synthesize audio WAV
6. Save everything to `experiments/<timestamp>/` — WAV file, script JSON, and config snapshot

### Interface
- Config file (JSON) as the base configuration for reproducible experiments
- CLI flags override individual config values for quick one-off tweaks
- Example: `npx tsx scripts/audio-lab.ts --run-id abc123 --config experiments/podcast-test.json --voice Neil --temperature 0.9`

---

## Why This Approach

- **CLI + config file** is the fastest iteration loop — no UI to load, no browser refreshes
- **Config files** make experiments reproducible and diffable in git
- **CLI flag overrides** let you do quick A/B tweaks without editing the config
- **Local file output** keeps it simple — no DB writes to clean up, just inspect files
- **Reuses existing run data** means no need to re-run the full wizard pipeline (angle creation, selection, storyboard) just to test audio quality

---

## Key Decisions

1. **Interface**: CLI script with config file + flag overrides (Approach C)
2. **Input source**: Existing run ID — fetches article, lens, storyboard from Supabase
3. **Output**: Local `experiments/<timestamp>/` directory with WAV + script JSON + config snapshot
4. **Variables**: Everything configurable — prompt, voice, provider (DashScope/ElevenLabs), temperature, max tokens, silence gaps, chunk size
5. **TTS providers**: DashScope (existing) + ElevenLabs (new integration)
6. **No DB writes**: Purely local experimentation, doesn't pollute content_outputs

---

## Scope

### In Scope
- Fetch run data (article, lens, storyboard) from Supabase via service client
- Script generation with configurable prompt, model, temperature, max tokens
- TTS synthesis with configurable provider (DashScope/ElevenLabs), voice, silence gaps, chunk size
- Support all three audio formats: Audio Short, Audio Essay, Podcast
- Local file output with config snapshot for reproducibility
- Default config that matches current production behavior (baseline)

### Out of Scope
- Dashboard UI / web page
- Angle creation, selection, or storyboard generation
- Saving results to Supabase
- Batch/parallel experiment runs (can be added later)
- Other TTS providers beyond DashScope and ElevenLabs

---

## Open Questions

1. **ElevenLabs voice mapping**: Which ElevenLabs voices to use as defaults? Need to explore their voice library.
2. **ElevenLabs model selection**: v1 vs v2 vs turbo — quality vs speed tradeoff for experimentation.
3. **Prompt override granularity**: Should you be able to override just the system prompt, or also the user prompt template (the article/storyboard/lens assembly)?
4. **Audio playback**: Should the script auto-open the WAV file after generation (e.g., `open experiments/.../audio.wav` on macOS)?

---

## Architecture Notes

### Existing Pipeline (for reference)
- **Phase 1 (Script)**: `callOpenRouter(systemPrompt, userPrompt, { temperature, maxTokens })` → JSON script
- **Phase 2 (TTS)**: Per-segment synthesis → `chunkTextForTTS()` → `synthesizeSpeechWithConfig()` → `concatenateWavBuffers()` → WAV
- **Prompts**: `getAudioFormatPrompt(specName)` from `audio-prompts.ts`
- **Voices**: Stock (9 Qwen voices) + Clone (user-registered DashScope voices)
- **Key files**: `src/lib/ai/audio-prompts.ts`, `src/lib/ai/dashscope-tts.ts`, `src/app/api/runs/[id]/audio/route.ts`

### New: Provider Abstraction
The script needs a thin TTS provider interface so DashScope and ElevenLabs can be swapped:
```
interface TTSProvider {
  synthesize(text: string, voiceId: string, options?: object): Promise<ArrayBuffer>
}
```

### Config File Structure (draft)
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
    "silenceGapSeconds": 0.75,
    "chunkSize": 500
  }
}
```
