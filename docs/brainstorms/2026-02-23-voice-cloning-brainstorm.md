# Voice Cloning for Audio Content Generation

**Date**: 2026-02-23
**Status**: Brainstorm Complete
**Next**: `/workflows:plan`

---

## What We're Building

A voice cloning feature that lets users create custom TTS voices from short audio samples (30s-2min), stored in a standalone Voice Library. Cloned voices integrate into the existing audio generation pipeline so all audio content — wizard and automated — sounds like the user's brand.

### Core User Story

> As a publisher, I want my audio content (shorts, essays, podcasts) to use my brand's actual voice so that listeners get a consistent, recognizable audio identity across all my content.

### Scope (V1)

- **Upload or record** a voice sample (30s-2min recommended)
- **Register** the voice with DashScope's Qwen3-TTS Voice Clone API
- **Store** cloned voices in a standalone `cloned_voices` table (supports multiple voices per user in future)
- **Select** cloned voice in Step 6 wizard voice picker (auto-selects when lens is linked)
- **Use** cloned voice in automated runs (replaces hard-coded Neil/Elias defaults)
- **Podcast support**: User chooses whether cloned voice plays host or guest role

### Out of Scope (V1)

- Multiple cloned voices per user (data model supports it, UI is single-voice)
- Voice fine-tuning / professional cloning (extended training)
- Voice cloning for video pipeline (presenter TTS)
- Real-time voice preview during cloning process

---

## Why This Approach

### Provider: DashScope Qwen3-TTS Voice Clone API

**Decision**: Stay on DashScope rather than switching to ElevenLabs, Fish Audio, or others.

**Rationale**:
- Zero new vendor onboarding — same API key, same billing, same infrastructure
- Qwen3-TTS VC API released Jan 2026, supports cloning from 3-15s of audio
- Cheapest per-character rate (~$0.013/1k chars)
- Voice clone registration is free; only synthesis is billed
- Upgrading to CosyVoice's 2,000-char limit also improves stock voice pipeline
- Quality is competitive (not leaderboard-topping like Fish Audio S1, but sufficient for news audio)

**Rejected alternatives**:
| Provider | Reason |
|---|---|
| ElevenLabs | Best quality but most expensive; overkill for current scale |
| Fish Audio S1 | Top quality + cost balance, but adds new vendor dependency |
| Cartesia | 500-char/request limit is worse than current 600-char Qwen3 setup |
| PlayHT | Quality/reliability concerns in reviews |

### Architecture: Standalone Voice Library (Approach C)

**Decision**: Cloned voices as independent entities in a `cloned_voices` table, not embedded in brand kits or lenses.

**Rationale**:
- Future multi-voice support — data model is ready from day one even though V1 is single-voice
- Voices can be reused across different lenses/brand kits without duplication
- Clean separation of concerns (voices are not a brand kit property or a lens property)

### UI: Tab in Existing Section

**Decision**: Add a "Voices" tab to an existing page (e.g., Templates page alongside Brand Kit tab, or House Lens page) rather than a new sidebar item.

**Rationale**: Avoids sidebar bloat (currently 7 items). Voice management is a setup-once activity, not a frequent destination.

---

## Key Decisions

| # | Decision | Choice | Alternatives Considered |
|---|---|---|---|
| 1 | Primary motivation | Brand voice consistency | Differentiation, automation reliability |
| 2 | Voice input method | Upload + in-app recording | Upload only, record only |
| 3 | Voices per brand kit | One (V1), data model supports multiple | Multiple from day one, start with one expand later |
| 4 | Wizard integration | Auto-select when lens has cloned voice + visible in picker | Auto-select only, picker entry only |
| 5 | Podcast handling | User chooses cloned voice role (host or guest) | Host only, skip podcasts in V1 |
| 6 | Automation integration | Auto-use cloned voice when lens has one | Stock only, configurable per automation |
| 7 | TTS provider | DashScope Qwen3-TTS VC (stay on current vendor) | ElevenLabs, Fish Audio, Cartesia, PlayHT |
| 8 | Data architecture | Standalone `cloned_voices` table | Brand Kit column, Lens column |
| 9 | UI location | New tab in existing section | New sidebar item, inside Brand Kit |

---

## Open Questions

1. **Which existing page gets the Voices tab?** Templates page (has Brand Kit tab already) vs House Lens page (conceptually closer to "voice") — decide during planning.

2. **CosyVoice upgrade**: Should we also upgrade stock voices from `qwen3-tts-instruct-flash` (600-char limit) to CosyVoice (2,000-char limit) as part of this work? Would improve all audio, not just cloned.

3. **Voice sample storage**: Store raw audio samples in Supabase bucket (for potential re-registration) or discard after DashScope registration?

4. **Credit cost**: Should voice cloning synthesis cost the same credits as stock TTS, or is it a premium feature with higher credit cost?

5. **Voice deletion**: When a user deletes a cloned voice, do we also deregister it from DashScope, or just soft-delete locally?

6. **Signed URL refresh**: Existing audio files have 1-hour signed URLs with no refresh. Should we address this as part of voice cloning work or leave as a separate issue?

---

## Technical Context

### Current Audio Pipeline
1. **Script generation**: Claude Sonnet 4.5 via OpenRouter (lens-aware prompts)
2. **TTS synthesis**: Qwen3-TTS-Instruct-Flash via DashScope (600-char limit, sentence-boundary chunking)
3. **Assembly**: WAV buffers → silence interleaving → concatenation → Supabase upload
4. **Formats**: Audio Short (1-3 min), Audio Essay (10-30 min), Podcast (5-10 min, 2-person)

### DashScope Voice Clone Model (`Qwen3-TTS-12Hz-1.7B-Base`)
- **Not a drop-in replacement** for the stock TTS model — works fundamentally differently
- Requires `ref_audio` (reference audio clip) + `ref_text` (transcript) at synthesis time
- No preset voice IDs — clones the voice on-the-fly from the reference each request
- **Optimization**: `create_voice_clone_prompt` pre-computes a reusable embedding from the reference audio, avoiding re-processing on every call. We'd cache this at upload time.
- Minimum sample: 3 seconds (recommended: 30s+ for quality)
- Two modes: ICL mode (ref_audio + ref_text, higher quality) vs x-vector only (ref_audio only, lower quality)
- Stock voices (Neil, Cherry, etc.) are NOT available on this model

### Dual-Model Routing Logic
Both models coexist in the pipeline. The decision is driven entirely by voice selection:

```
User/automation selects voice
  ├─ Cloned voice selected
  │   → load cached voice_clone_prompt from storage
  │   → call generate_voice_clone(text, prompt)
  │   → uses Qwen3-TTS-12Hz-1.7B-Base
  │
  └─ Stock voice selected (Neil, Cherry, etc.)
      → call synthesizeSpeech(text, voiceId)
      → uses qwen3-tts-instruct-flash (current path, unchanged)
```

**Wizard (Step 6)**: Lens has linked brand kit with cloned voice → auto-select in picker. User can override to stock voice. Selection determines which model is called.

**Automations**: Look up lens → brand kit → cloned voice. If exists → clone model. If not → stock model with defaults (Neil/Elias).

### Affected Files (Estimated)
- `src/lib/ai/dashscope-tts.ts` — Add clone registration + synthesis with cloned voice
- `src/app/api/runs/[id]/audio/route.ts` — Accept cloned voice ID
- `src/components/wizard/Step6GenerateContent.tsx` — Voice picker: show cloned voice, auto-select logic
- `src/lib/automation/pipeline.ts` — Replace hard-coded defaults with lens → cloned voice lookup
- New: `cloned_voices` table + migration
- New: Voice management UI (tab in existing page)
- New: API routes for voice CRUD + DashScope registration
