# ElevenLabs TTS Integration

**Date**: 2026-02-24
**Status**: Brainstorm complete
**Next**: `/workflows:plan`

---

## What We're Building

Add ElevenLabs as a second TTS provider alongside the existing Qwen3-TTS (DashScope) system. Users can choose between providers when generating audio content, with voice management configured in the Templates voices tab.

**Scope**: ElevenLabs pre-made voices via batch (non-streaming) API. Voice cloning and Voice Design are out of scope for the initial build.

## Why This Approach

### Motivations
- **Voice quality**: Qwen3-TTS isn't meeting broadcast-ready expectations; ElevenLabs voices sound more natural
- **Voice cloning quality**: DashScope cloning is subpar compared to ElevenLabs (future consideration)
- **Stakeholder request**: Specific ask from clients/stakeholders to support ElevenLabs

### Architecture: Provider Abstraction Layer
Chosen over direct conditional branching or microservice patterns because:
- Clean separation of concerns via a `TTSProvider` interface
- Minimal changes to existing audio route logic (router delegates to selected provider)
- Easy to add more providers later without growing conditional branches
- Moderate effort with good long-term payoff

## Key Decisions

1. **Both providers coexist** — Qwen3-TTS and ElevenLabs are both available; users choose per generation. Neither is removed.

2. **Provider abstraction** — A unified `TTSProvider` interface that both providers implement. `synthesizeSpeechWithConfig()` becomes a router.

3. **Voice management in Templates tab** — Provider + voice selection lives in the Templates voices tab (existing voice management UI), not inline in the wizard.

4. **Separate voice sections** — Voices grouped by provider in separate tabs/sections within the voice picker (not a unified list).

5. **Batch API only** — No streaming. Generate full audio file and return, matching the existing Qwen3-TTS flow.

6. **Pre-made voices only (initial)** — Start with ElevenLabs' stock voice library. Voice cloning via ElevenLabs is a future enhancement.

## Technical Notes

### Current Audio Architecture
- TTS client: `/src/lib/ai/dashscope-tts.ts` (Qwen3-TTS)
- Audio route: `/src/app/api/runs/[id]/audio/route.ts`
- Automation pipeline: `/src/lib/automation/pipeline.ts` (`synthesizeAudioForRun`)
- Frontend hook: `/src/components/wizard/hooks/useAudioGeneration.ts`
- Voice management: `/src/app/api/voices/route.ts`
- Voice UI: Templates voices tab

### ElevenLabs API Considerations
- REST API: `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}`
- Returns audio file (mp3/wav/pcm) in response body
- Rate limits vary by plan tier
- Per-character billing model (vs DashScope per-request)
- Requires `ELEVENLABS_API_KEY` env var

### Provider Interface (Conceptual)
```typescript
interface TTSProvider {
  id: 'dashscope' | 'elevenlabs'
  synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<AudioBuffer>
  listVoices(): Promise<Voice[]>
  getVoicePreview(voiceId: string): string | null  // preview URL
}
```

### What Changes
- New file: `/src/lib/ai/elevenlabs-tts.ts` (ElevenLabs client)
- New file: `/src/lib/ai/tts-provider.ts` (provider interface + router)
- Modified: `/src/app/api/runs/[id]/audio/route.ts` (use provider router)
- Modified: `/src/lib/automation/pipeline.ts` (use provider router)
- Modified: Voice picker UI in Templates tab (add provider sections)
- Modified: `useAudioGeneration.ts` hook (pass provider selection)
- New env var: `ELEVENLABS_API_KEY`

## Open Questions

1. **Voice mapping**: Should we curate a subset of ElevenLabs voices or expose their full library?
2. **Cost visibility**: Should users see cost-per-generation differences between providers?
3. **Audio format**: ElevenLabs supports mp3_44100_128 natively — convert to WAV for consistency, or store as mp3?
4. **TTS instructions**: ElevenLabs doesn't support per-segment instructions like Qwen3-TTS does. How to handle the `tts_instructions` field? Ignore for ElevenLabs, or map to stability/similarity_boost params?
5. **Automation default**: Should automations default to a specific provider, or inherit from brand kit settings?
