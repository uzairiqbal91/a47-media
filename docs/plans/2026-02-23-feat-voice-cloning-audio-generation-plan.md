---
title: "feat: Voice Cloning for Audio Content Generation"
type: feat
date: 2026-02-23
brainstorm: docs/brainstorms/2026-02-23-voice-cloning-brainstorm.md
---

# feat: Voice Cloning for Audio Content Generation

## Overview

Add voice cloning capabilities to the audio content generation pipeline, allowing publishers to create custom TTS voices from short audio samples. Cloned voices integrate into the wizard voice picker (auto-select when lens is linked) and automation pipeline (replaces hard-coded defaults), completing the brand consistency story alongside the existing House Lens system.

**Provider**: DashScope Qwen3-TTS Voice Clone API (same vendor, zero onboarding)
**Architecture**: Standalone `cloned_voices` table with FK link from `brand_kits`
**UI**: New "Voices" tab on the Templates page (alongside existing Brand Kit tab)

## Problem Statement / Motivation

The House Lens ensures *written* content matches the brand voice. But audio content uses generic stock voices (Neil, Cherry, etc.) — breaking brand consistency at the last mile. Publishers want their audio to *sound like their brand*, not like a random TTS preset.

Additionally, automations hard-code `Neil`/`Elias` defaults with no per-publisher configuration, meaning all automated audio sounds identical regardless of brand.

## Proposed Solution

A two-part system:

1. **Voice Management** — Upload or record a voice sample → register with DashScope → store reusable voice clone prompt
2. **Dual-Model Routing** — At synthesis time, route to the clone model or stock model based on voice selection

```
User/automation selects voice
  ├─ Cloned voice selected
  │   → load cached voice_clone_prompt from DB
  │   → call generate_voice_clone(text, prompt)
  │   → uses Qwen3-TTS-12Hz-1.7B-Base
  │
  └─ Stock voice selected (Neil, Cherry, etc.)
      → call synthesizeSpeech(text, voiceId)
      → uses qwen3-tts-instruct-flash (unchanged)
```

## Technical Approach

### Architecture

#### Data Model

```mermaid
erDiagram
    publishers ||--o{ brand_kits : "has"
    publishers ||--o{ cloned_voices : "owns"
    brand_kits ||--o| cloned_voices : "links to"
    cloned_voices {
        uuid id PK
        uuid publisher_id FK
        text name "user-given label"
        text dashscope_voice_id "reusable voice ID from DashScope"
        text dashscope_model "qwen3-tts-vc-2026-01-22"
        text preferred_name "DashScope preferred_name (max 16 chars)"
        text status "registering | ready | failed"
        text ref_audio_path "Supabase storage path"
        text ref_text "transcript of reference audio (optional)"
        float sample_duration_seconds
        text error_message "null unless status=failed"
        timestamptz created_at
        timestamptz updated_at
    }
    brand_kits {
        uuid cloned_voice_id FK "nullable, new column"
    }
```

**Key decisions (validated via prototype 2026-02-23)**:
- `dashscope_voice_id` stores the reusable voice ID returned by DashScope (e.g., `qwen-tts-vc-myvoice-voice-20260223...`). No embeddings or cached prompts needed — DashScope stores the voice server-side.
- **Synthesis uses the same endpoint as stock TTS** — just with `model: 'qwen3-tts-vc-2026-01-22'` and `voice: dashscope_voice_id` instead of a stock voice name.
- `ref_audio_path` stores the permanent Supabase storage path, so we can re-register if the DashScope voice is deleted.
- `ref_text` is optional per DashScope API (improves quality if provided).
- `preferred_name` must be ≤16 chars, letters/digits/underscores only (DashScope constraint).
- Registration is synchronous (~2-5 seconds) — no polling needed.
- `brand_kits.cloned_voice_id` is a nullable FK with `ON DELETE SET NULL`.

#### Voice Type Discrimination

```typescript
// src/lib/ai/dashscope-tts.ts — simplified after API validation

type VoiceConfig =
  | { type: 'stock'; voiceId: QwenTTSVoice }
  | { type: 'clone'; dashscopeVoiceId: string; model: string }

// No separate synthesizeCloneSpeech() needed — same API shape as stock TTS.
// Just pass different model + voice values to the existing synthesizeSpeech().
```

#### DashScope API Endpoints (validated)

| Operation | Endpoint | Model |
|---|---|---|
| Create voice | `POST /api/v1/services/audio/tts/customization` | `qwen-voice-enrollment` |
| List voices | Same endpoint, `action: 'list'` | `qwen-voice-enrollment` |
| Delete voice | Same endpoint, `action: 'delete'` | `qwen-voice-enrollment` |
| Synthesize | `POST /api/v1/services/aigc/multimodal-generation/generation` | `qwen3-tts-vc-2026-01-22` |

Audio input for create: base64 data URI (`data:audio/wav;base64,...`), max 60s, ≥24kHz, <10MB.

#### Supabase Storage

- **Bucket**: `voice-samples` (already exists for stock voice previews)
- **Path**: `{publisher_id}/clones/{voice_id}/original.{ext}` for uploaded samples
- **RLS**: Path-scoped — publishers can only read/write their own `{publisher_id}/` prefix

### Implementation Phases

#### Phase 1: Database & Storage Foundation

**Goal**: Schema, RLS, storage bucket policies — no UI yet.

**Tasks**:
- [x] Create `cloned_voices` table with columns defined above
- [x] Add RLS policies: `SELECT/INSERT/UPDATE/DELETE WHERE publisher_id = auth.uid()`
- [x] Add `cloned_voice_id` nullable FK column to `brand_kits` with `ON DELETE SET NULL`
- [x] Update `voice-samples` bucket RLS to allow publisher-scoped writes under `{publisher_id}/clones/`
- [x] Update TypeScript types in `src/types/database.ts`:
  - Add `ClonedVoice` interface
  - Add `cloned_voice_id` to `BrandKit` type

**Files**:
- `supabase/migrations/YYYYMMDDHHMMSS_create_cloned_voices.sql`
- `src/types/database.ts`
- `src/types/brand-kit.ts`

**Success criteria**: Migration runs clean, types compile, RLS prevents cross-publisher access.

---

#### Phase 2: DashScope Voice Clone Integration

**Goal**: Server-side registration and synthesis functions.

**Tasks**:
- [x] Add `synthesizeCloneSpeech()` function to `src/lib/ai/dashscope-tts.ts`
  - Uses `qwen3-tts-vc-2026-01-22` model (not Base — DashScope hosted model)
  - Accepts `dashscopeVoiceId` (server-stored voice ID) + `text`
  - Shares `synthesizeTTS()` retry logic with stock path (3 retries, exponential backoff)
- [x] Add `registerVoiceClone()` function to `src/lib/ai/dashscope-tts.ts`
  - Accepts audio buffer (base64 data URI) + preferred name + optional transcript
  - Calls DashScope customization endpoint with `action: 'create'`
  - Returns the voice ID string for storage
- [x] Add `VoiceConfig` discriminated union type
- [x] Add `synthesizeSpeechWithConfig()` routing function
- [x] Add `listDashScopeVoices()` and `deleteDashScopeVoice()` management functions
- [ ] Validate WAV output format compatibility between models (sample rate, bit depth, channels)
  - If formats differ, add a resampling step before `concatenateWavBuffers()`

**Files**:
- `src/lib/ai/dashscope-tts.ts` (extend)

**Critical validation**: Generate one stock WAV + one clone WAV, pass both through `concatenateWavBuffers()`, verify output plays correctly. This must pass before proceeding to Phase 4 (podcast mixed-voice).

---

#### Phase 3: Voice Management API & UI

**Goal**: Users can upload/record voice samples and manage cloned voices.

**API Routes**:
- [x] `POST /api/voices` — Upload audio file + transcript, register with DashScope, create `cloned_voices` row
- [x] `GET /api/voices` — List user's cloned voices
- [x] `DELETE /api/voices/[id]` — Delete voice + DashScope registration + storage file
- [ ] `POST /api/voices/[id]/preview` — Generate a fresh signed URL (deferred — not blocking)
- [x] `PATCH /api/voices/[id]/link` — Link/unlink voice to a brand kit

**UI (Voices Tab on Templates page)**:
- [x] Add "Voices" tab to Templates page using `useSearchParams()` pattern (`?tab=voices`)
- [x] Create `VoiceManager.tsx` — Main tab content with empty state, voice cards, link/delete actions
- [x] Create `VoiceUploader.tsx` — Upload + in-app recording + transcript input + DashScope registration
- [x] Recording integrated into VoiceUploader (no separate VoiceRecorder component needed)

**Files**:
- `src/app/api/voices/route.ts` (GET, POST)
- `src/app/api/voices/[id]/route.ts` (DELETE)
- `src/app/api/voices/[id]/preview/route.ts` (POST)
- `src/app/api/voices/[id]/link/route.ts` (PATCH)
- `src/components/voices/VoiceManager.tsx`
- `src/components/voices/VoiceUploader.tsx`
- `src/components/voices/VoiceRecorder.tsx`
- `src/app/dashboard/templates/page.tsx` (add tab)

---

#### Phase 4: Wizard Voice Picker Integration

**Goal**: Cloned voices appear in Step 6 picker, auto-select when lens is linked.

**Tasks**:
- [x] Fetch user's cloned voices (`status = 'ready'`) on wizard mount
- [x] Extend voice picker grid in `Step6GenerateContent.tsx`:
  - "Your Voices" section at top (if any exist) — visually distinct from stock voices
  - Show cloned voice card: name, "Cloned" badge, play preview, select
  - Stock voices section below (unchanged)
- [x] Auto-select logic:
  - When lens is selected (Step 2), resolve: lens → publisher → brand_kit → `cloned_voice_id`
  - If found, set `selectedVoice` to the cloned voice ID on picker render
  - If user overrides to stock, don't re-auto-select on navigation (store override in wizard state)
- [x] Podcast dual-voice picker:
  - Both Host and Guest columns show "Your Voices" section + stock voices
  - User can assign cloned voice to either role (or both, or neither)
- [x] Update `handleGenerateAudio()` to pass `VoiceConfig` instead of plain voice ID string
- [x] Update `POST /api/runs/[id]/audio` route:
  - Accept `voiceConfig: VoiceConfig` in request body (discriminated union)
  - Route to `synthesizeSpeechWithConfig()` for each segment/dialogue turn

**Files**:
- `src/components/wizard/Step6GenerateContent.tsx` (extend voice picker)
- `src/app/api/runs/[id]/audio/route.ts` (accept VoiceConfig, route synthesis)

---

#### Phase 5: Automation Pipeline Integration

**Goal**: Automated runs use cloned voices when available.

**Tasks**:
- [x] Update `synthesizeAudioForRun()` in `src/lib/automation/pipeline.ts`:
  - Before using `DEFAULT_VOICE`, look up: automation → `lens_id` → publisher → `brand_kits` → `cloned_voice_id` → `cloned_voices`
  - If cloned voice exists and `status = 'ready'`, build `VoiceConfig { type: 'clone', dashscopeVoiceId }`
  - If not, fall back to stock `VoiceConfig { type: 'stock', voiceId: 'Neil' }`
  - For podcasts: clone voice as host, stock as guest (or configurable later)
- [x] Update `AudioFileMetadata.model` field to reflect actual model used (`qwen3-tts-instruct-flash` or `qwen3-tts-vc-2026-01-22`)

**Files**:
- `src/lib/automation/pipeline.ts` (extend `synthesizeAudioForRun()`)
- `src/types/database.ts` (update `AudioFileMetadata` if needed)

---

## Alternative Approaches Considered

| Approach | Why Rejected |
|---|---|
| **ElevenLabs** | Best quality but most expensive; adds new vendor dependency. Overkill for current scale. |
| **Fish Audio S1** | Top quality + cost balance, but new vendor onboarding. Good fallback if DashScope quality disappoints. |
| **Voice in Brand Kit table** | Embedding voice data in brand_kits JSONB couples it too tightly. Standalone table supports future multi-voice. |
| **Voice on Lens** | Lens represents *writing* voice; mixing audio voice muddies the concept. Lens versioning complicates voice ID management. |
| **Skip podcasts in V1** | User wanted full format support including role assignment for podcasts. |

## Acceptance Criteria

### Functional Requirements

- [ ] User can upload an audio file (WAV/MP3/M4A/WEBM, 10s-2min, max 20MB) and register a cloned voice
- [ ] User can record audio in-browser and register a cloned voice
- [ ] User must provide a transcript (`ref_text`) alongside the audio sample
- [ ] Cloned voice appears in wizard Step 6 voice picker under "Your Voices" section
- [ ] When a lens with a linked brand kit + cloned voice is selected, the voice auto-selects in the picker
- [ ] User can override auto-selected voice to any stock voice
- [ ] Podcast format: user can assign cloned voice to host or guest role
- [ ] Automated runs use cloned voice when available, fall back to stock defaults when not
- [ ] User can preview, delete cloned voices from the Voices tab
- [ ] Deleting a voice unlinks it from the brand kit (no orphaned references)
- [ ] Voice picker shows only `status = 'ready'` voices (not registering/failed)

### Non-Functional Requirements

- [ ] RLS enforced on `cloned_voices` table — publishers only access their own voices
- [ ] Storage bucket path-scoped to `{publisher_id}/`
- [ ] Clone synthesis has same retry logic as stock (3 retries, exponential backoff)
- [ ] No degradation to existing stock voice pipeline (regression safe)
- [ ] Mixed stock + clone WAVs concatenate correctly (validated in Phase 2)

### Quality Gates

- [ ] `cloned_voices` migration runs clean on both local and production Supabase
- [ ] DashScope registration + synthesis round-trip tested with real audio sample
- [ ] WAV format compatibility validated between both TTS models
- [ ] Voice picker renders correctly with 0, 1, and multiple cloned voices
- [ ] Automation pipeline falls back gracefully when no cloned voice exists

## Dependencies & Prerequisites

- **DashScope API**: Qwen3-TTS Voice Clone API must support the `create_voice_clone_prompt` → cached prompt → `generate_voice_clone` flow via REST. Needs validation with a prototype call before Phase 2.
- **Ref Text**: Voice cloning requires a transcript. Plan assumes users provide it manually (textarea input). If this is too much friction, a Qwen3-ASR transcription step could be added later.
- **WAV Compatibility**: Both models must produce compatible WAV formats for podcast mixed-voice scenarios. If they differ, a resampling utility is needed.

## Risk Analysis & Mitigation

| Risk | Impact | Mitigation |
|---|---|---|
| DashScope clone API doesn't support prompt caching via REST | High — would need to send `ref_audio` every synthesis call (signed URL expiration issues) | Prototype API call in Phase 2 before building UI. If no caching, store audio in permanent storage and generate fresh signed URLs at synthesis time. |
| Stock + clone WAVs have different formats | Medium — corrupted audio in mixed podcasts | Validate in Phase 2 before proceeding. Add resampling step if needed. |
| Clone voice quality insufficient for broadcast | Medium — feature underdelivers | Test with multiple sample lengths/qualities. Document minimum quality guidelines for users. Fish Audio S1 as fallback provider. |
| User uploads noisy/short audio | Low — poor clone quality | Client-side duration validation (10s min). Server-side format validation. Show quality tips in upload UI. |
| Concurrent deletion + synthesis race condition | Low — automation uses deleted voice | `ON DELETE SET NULL` on FK + null check before synthesis. Automation falls back to stock. |

## Open Questions (from Brainstorm)

1. **CosyVoice upgrade**: Should we also upgrade stock voices from `qwen3-tts-instruct-flash` (600-char limit) to CosyVoice (2,000-char limit) as part of this work? **Recommendation**: Do it as a separate follow-up — keeps this PR focused.

2. **Credit cost**: Should clone TTS cost more credits than stock? **Recommendation**: Same cost in V1. Revisit if DashScope pricing differs significantly.

3. **Signed URL refresh**: Existing audio files have 1-hour signed URLs with no refresh mechanism. **Recommendation**: Out of scope — address separately. Clone voice samples use permanent storage paths, not signed URLs.

4. **`ref_text` via ASR**: Auto-transcribe uploaded audio instead of requiring manual transcript? **Recommendation**: V2 enhancement. Qwen3-ASR is available on DashScope and could be integrated later.

## References & Research

### Internal References
- Brainstorm: `docs/brainstorms/2026-02-23-voice-cloning-brainstorm.md`
- Current TTS client: `src/lib/ai/dashscope-tts.ts`
- Audio synthesis route: `src/app/api/runs/[id]/audio/route.ts`
- Wizard voice picker: `src/components/wizard/Step6GenerateContent.tsx:66-111, 1188-1404`
- Automation TTS: `src/lib/automation/pipeline.ts:755-909`
- Brand Kit types: `src/types/brand-kit.ts`
- Templates page (tab pattern): `src/app/dashboard/templates/page.tsx`
- Audio pipeline brainstorm: `docs/brainstorms/2026-02-18-audio-pipeline-brainstorm.md`
- Voice preview brainstorm: `docs/brainstorms/2026-02-23-audio-voice-preview-brainstorm.md`

### External References
- Qwen3-TTS Voice Clone docs: https://github.com/QwenLM/Qwen3-TTS
- DashScope Voice Clone API: https://www.alibabacloud.com/help/en/model-studio/qwen-tts-voice-cloning
- MediaRecorder API: https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder

### Institutional Learnings Applied
- `publishers` table uses `.eq('id', user.id)` not `.eq('publisher_id', user.id)` (from `docs/solutions/logic-errors/`)
- Supabase returns success for 0-row updates — always check count (from `docs/solutions/logic-errors/`)
- `createServiceClient()` is async — must await (from `docs/solutions/ui-bugs/`)
- UPSERT pattern for brand kit updates: `.upsert(data, { onConflict: 'publisher_id' })` (from settings patterns)
- Path-scoped RLS for storage buckets: `{user_id}/*` prefix (from existing `audio-files` bucket)
