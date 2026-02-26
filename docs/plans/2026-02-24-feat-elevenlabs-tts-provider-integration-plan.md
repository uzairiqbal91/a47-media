---
title: "feat: Add ElevenLabs TTS Provider"
type: feat
date: 2026-02-24
brainstorm: docs/brainstorms/2026-02-24-elevenlabs-tts-integration-brainstorm.md
---

# feat: Add ElevenLabs TTS Provider

## Overview

Add ElevenLabs as a second TTS provider alongside the existing Qwen3-TTS (DashScope) system. Users choose between providers via the voice picker in the wizard and Templates voices tab. The existing `TTSProvider` interface in `scripts/audio-lab/tts-providers/` is lifted into production code, and the existing `ElevenLabsProvider` implementation is adapted for the production audio route.

## Problem Statement

The current Qwen3-TTS (DashScope) voices don't meet broadcast-quality expectations. Stakeholders have specifically requested ElevenLabs support for higher-quality, more natural-sounding voices. Voice cloning quality via DashScope is also subpar compared to ElevenLabs (deferred to follow-up).

## Proposed Solution

Lift the `TTSProvider` abstraction from `scripts/audio-lab/` into production, extend `VoiceConfig` with an `elevenlabs` variant, and add provider routing to the audio synthesis pipeline. ElevenLabs pre-made voices are curated into the `voice_samples` table and the Templates voices tab shows voices grouped by provider.

## Scope Boundaries

**In scope:**
- ElevenLabs pre-made stock voices (curated ~10-15 English broadcast voices)
- Provider selection in wizard voice picker (Step 7)
- Provider sections in Templates voices tab
- Batch (non-streaming) synthesis via `eleven_multilingual_v2`
- Provider field on `AudioFileMetadata`
- Provider-aware text preparation
- Voice preview via pre-seeded sample files

**Out of scope (follow-up):**
- ElevenLabs voice cloning
- ElevenLabs Voice Design (synthetic voice generation)
- Streaming audio playback during generation
- Automation support for ElevenLabs voices (automations continue using DashScope)
- Mixed-provider podcast (both speakers must use same provider)
- ElevenLabs model selection (hardcoded to `eleven_multilingual_v2`)

## Technical Approach

### Architecture

The production audio pipeline currently calls DashScope directly via `synthesizeSpeechWithConfig()`. This is replaced with a provider-aware dispatch using the `TTSProvider` interface.

```
Before:
  Audio Route → synthesizeSpeechWithConfig() → DashScope API

After:
  Audio Route → getProvider(voiceConfig) → TTSProvider.synthesize() → DashScope API
                                                                    → ElevenLabs API
```

The `VoiceConfig` discriminated union is extended:

```typescript
// Current
type VoiceConfig =
  | { type: 'stock'; voiceId: QwenTTSVoice }
  | { type: 'clone'; dashscopeVoiceId: string; model?: string }

// New
type VoiceConfig =
  | { type: 'stock'; voiceId: QwenTTSVoice }
  | { type: 'clone'; dashscopeVoiceId: string; model?: string }
  | { type: 'elevenlabs'; voiceId: string }
```

### Implementation Phases

#### Phase 1: Provider Abstraction + ElevenLabs Client

Lift the `TTSProvider` interface and `ElevenLabsProvider` from the audio-lab CLI into production code. Wrap the existing DashScope synthesis functions in a `DashScopeProvider` class.

**Tasks:**

- [x] Create `/src/lib/ai/tts-provider.ts` — Copy `TTSProvider` and `TTSOptions` interfaces from `scripts/audio-lab/tts-providers/types.ts`
- [x] Create `/src/lib/ai/elevenlabs-tts.ts` — Adapt `scripts/audio-lab/tts-providers/elevenlabs.ts` for production (reads `ELEVENLABS_API_KEY`, returns WAV-wrapped PCM, 3-retry with backoff, curated voice catalog constant `ELEVENLABS_VOICES`)
- [x] Create `DashScopeProvider` class in `/src/lib/ai/dashscope-tts.ts` — Wrap existing `synthesizeSpeechWithConfig()` to implement `TTSProvider` interface (analogous to `scripts/audio-lab/tts-providers/dashscope.ts`)
- [x] Add provider factory function `getProvider(config: VoiceConfig): TTSProvider` to `/src/lib/ai/tts-provider.ts`
- [x] Extend `VoiceConfig` type in `/src/lib/ai/dashscope-tts.ts` with `{ type: 'elevenlabs'; voiceId: string }` variant
- [x] Create `prepareElevenLabsText(text: string): string` utility — Strip `(PAUSE)`/`(BEAT)` cues only; no ellipsis injection or line break additions (ElevenLabs handles prosody natively)
- [x] Add `ELEVENLABS_API_KEY` to `.env.example` and Vercel environment variables
- [ ] Install `@elevenlabs/elevenlabs-js` SDK: `npm install @elevenlabs/elevenlabs-js` (skipped — using raw REST API instead)

**Key file references:**
- Source: [types.ts](scripts/audio-lab/tts-providers/types.ts) (interface to copy)
- Source: [elevenlabs.ts](scripts/audio-lab/tts-providers/elevenlabs.ts) (implementation to adapt)
- Source: [dashscope.ts](scripts/audio-lab/tts-providers/dashscope.ts) (wrapper pattern)
- Modify: [dashscope-tts.ts](src/lib/ai/dashscope-tts.ts) (extend VoiceConfig, add DashScopeProvider class)

#### Phase 2: Audio Route Integration

Update the production audio synthesis route to use the provider abstraction. The route receives a `VoiceConfig` in the request body and dispatches to the correct provider.

**Tasks:**

- [x] Update `/src/app/api/runs/[id]/audio/route.ts`:
  - Import `getProvider` from `tts-provider.ts`
  - Replace direct `synthesizeSpeechWithConfig()` calls with `provider.synthesize()`
  - Use `provider.defaultChunkSize` instead of hardcoded 500 in `chunkTextForTTS()`
  - Apply `prepareElevenLabsText()` when provider is ElevenLabs, `prepareTTSText()` for DashScope
  - Add guard: if both host and guest voices are different providers, return 400 error ("Both speakers must use the same TTS provider")
- [x] Extend `AudioFileMetadata` type in `/src/types/database.ts`:
  - Add `provider: 'dashscope' | 'elevenlabs'` field
  - Update metadata construction in audio route to set `provider` and correct `model` string
- [x] Update `/src/lib/ai/index.ts` barrel exports to include new ElevenLabs client and provider utilities

**Key file references:**
- Modify: [audio route](src/app/api/runs/[id]/audio/route.ts)
- Modify: [database.ts](src/types/database.ts) (AudioFileMetadata)
- Modify: [index.ts](src/lib/ai/index.ts) (barrel exports)

#### Phase 3: Voice Catalog + Preview Samples

Seed ElevenLabs voices into the `voice_samples` table and generate preview audio samples.

**Tasks:**

- [x] Define curated ElevenLabs voice catalog as `ELEVENLABS_VOICES` constant in `/src/lib/ai/elevenlabs-tts.ts` (~10-15 English broadcast voices with `id`, `label`, `description`, `gender`)
- [x] Create seed script `/scripts/seed-elevenlabs-voices.ts`:
  - Insert curated voices into `voice_samples` table with `provider = 'elevenlabs'`
  - For each voice, synthesize a short sample phrase via ElevenLabs API
  - Upload samples to `voice-samples/previews/elevenlabs-{voiceId}.wav` in Supabase storage
  - Set `public_url` on each `voice_samples` row
- [ ] Run seed script against local and production Supabase

**Key file references:**
- Modify: [elevenlabs-tts.ts](src/lib/ai/elevenlabs-tts.ts) (voice catalog constant)
- Create: `scripts/seed-elevenlabs-voices.ts`

#### Phase 4: UI — Templates Voices Tab

Update the Templates voices tab to show voices grouped by provider in separate sections.

**Tasks:**

- [x] Update `/src/components/voices/VoicesHub.tsx`:
  - Render two `StockVoiceCatalog` instances, one per provider
  - Each section has a header: "DashScope (Qwen3-TTS)" and "ElevenLabs"
  - Or use Tabs component to toggle between providers
- [x] Update `/src/components/voices/StockVoiceCatalog.tsx`:
  - Accept a `provider` filter prop
  - Filter `voice_samples` query by provider
  - Show provider badge on each voice card
- [x] Update `/src/app/api/voices/stock/route.ts`:
  - Accept optional `?provider=elevenlabs` query parameter to filter results

**Key file references:**
- Modify: [VoicesHub.tsx](src/components/voices/VoicesHub.tsx)
- Modify: [StockVoiceCatalog.tsx](src/components/voices/StockVoiceCatalog.tsx)
- Modify: [stock route](src/app/api/voices/stock/route.ts)

#### Phase 5: UI — Wizard Voice Picker (Step 7)

Update the wizard's voice selection in Step 6/7 to support ElevenLabs voices alongside DashScope voices.

**Tasks:**

- [x] Update `/src/components/wizard/Step6GenerateContent.tsx`:
  - Change `selectedVoice` type from `QwenTTSVoice` to `string` (generic voice ID)
  - Add `selectedProvider` state: `'dashscope' | 'elevenlabs'`
  - Add provider toggle/tabs above voice dropdown
  - Filter displayed voices by selected provider
  - Construct full `VoiceConfig` object when calling audio generation
  - For podcast: enforce both host and guest use same provider (disable cross-provider selection)
- [x] Update `/src/components/wizard/hooks/useAudioGeneration.ts`:
  - Change `selectedVoice` prop type from `QwenTTSVoice` to `string`
  - Accept `voiceConfig: VoiceConfig` instead of separate voice ID
  - Send `{ voiceConfig, guestVoiceConfig }` format (not legacy `{ voice, guestVoice }`) to audio route
- [x] Update voice preview to work with ElevenLabs preview URLs from `voice_samples.public_url`

**Key file references:**
- Modify: [Step6GenerateContent.tsx](src/components/wizard/Step6GenerateContent.tsx)
- Modify: [useAudioGeneration.ts](src/components/wizard/hooks/useAudioGeneration.ts)

#### Phase 6: Documentation + Environment

- [x] Update `CLAUDE.md`:
  - Add `ELEVENLABS_API_KEY` to Environment Variables section
  - Add ElevenLabs to AI System Reference > Models section
  - Note provider abstraction pattern in Code Patterns
- [ ] Add `ELEVENLABS_API_KEY` to Vercel project environment variables (manual step)

## Acceptance Criteria

### Functional Requirements

- [ ] User can see ElevenLabs voices in a separate section in Templates voices tab
- [ ] User can preview ElevenLabs voice samples (play/pause)
- [ ] User can select an ElevenLabs voice in the wizard (Step 7) for audio generation
- [ ] Audio Short, Audio Essay, and Podcast formats all work with ElevenLabs voices
- [ ] For podcasts, both speakers must use the same provider (enforced in UI and API)
- [ ] Generated audio plays back correctly (WAV format, proper headers)
- [ ] `AudioFileMetadata` records correct `provider` and `model` values
- [ ] When `ELEVENLABS_API_KEY` is not set, ElevenLabs synthesis fails with a clear error message
- [ ] ElevenLabs API errors (429, 402, 500) surface meaningful messages to the user
- [ ] DashScope continues to work exactly as before (no regression)
- [ ] Automations continue using DashScope (no ElevenLabs path in automation pipeline)

### Non-Functional Requirements

- [ ] ElevenLabs synthesis uses batch API (no streaming)
- [ ] Text chunking respects ElevenLabs' 2000-char limit (not DashScope's 500)
- [ ] Text preparation is provider-aware (no DashScope-specific ellipsis injection for ElevenLabs)
- [ ] 3-retry with exponential backoff for ElevenLabs API calls

## Dependencies & Risks

| Risk | Mitigation |
|---|---|
| ElevenLabs per-character billing could be expensive for long audio | Audio format word count limits already constrain length; monitor usage |
| WAV sample rate mismatch between providers (DashScope vs ElevenLabs 24kHz) | Enforce same provider for both podcast speakers; single-narrator formats unaffected |
| ElevenLabs rate limits vary by plan tier | 3-retry with backoff; clear error messaging on quota exceeded |
| `ELEVENLABS_API_KEY` missing in some environments | Guard at function entry; fail fast with descriptive error |

## References

### Internal References
- Brainstorm: [docs/brainstorms/2026-02-24-elevenlabs-tts-integration-brainstorm.md](docs/brainstorms/2026-02-24-elevenlabs-tts-integration-brainstorm.md)
- Existing provider interface: [scripts/audio-lab/tts-providers/types.ts](scripts/audio-lab/tts-providers/types.ts)
- Existing ElevenLabs implementation: [scripts/audio-lab/tts-providers/elevenlabs.ts](scripts/audio-lab/tts-providers/elevenlabs.ts)
- Production TTS client: [src/lib/ai/dashscope-tts.ts](src/lib/ai/dashscope-tts.ts)
- Audio route: [src/app/api/runs/[id]/audio/route.ts](src/app/api/runs/[id]/audio/route.ts)
- Audio pipeline docs: [docs/audio-generation-pipeline.md](docs/audio-generation-pipeline.md)

### External References
- ElevenLabs JS SDK: https://github.com/elevenlabs/elevenlabs-js
- ElevenLabs TTS API docs: https://elevenlabs.io/docs/api-reference/text-to-speech
- ElevenLabs voice settings: https://elevenlabs.io/docs/best-practices/prompting/controls
