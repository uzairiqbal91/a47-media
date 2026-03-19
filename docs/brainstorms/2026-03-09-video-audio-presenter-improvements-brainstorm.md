# Video Audio & Presenter Improvements Brainstorm

**Date:** 2026-03-09
**Status:** Complete
**Feature Area:** Video Generation Pipeline

---

## What We're Building

Three interconnected improvements to the A47 video generation pipeline:

1. **ElevenLabs TTS** — Replace DashScope Qwen TTS (including Voice Design custom voices for Ali/Aisha) with ElevenLabs voices for higher-quality, more natural-sounding audio.

2. **Nano Banana Pro (Gemini) Presenter Image Generation** — Use Gemini's image generation to create a new, more photorealistic base image of Ali (and optionally Aisha) before feeding into OmniHuman. This improves visual realism of the talking head.

3. **A47 News Studio Background** — Add a branded A47 news studio as a new background option in the `presenter_backgrounds` table.

---

## Current State (Researched)

### TTS
- **Primary**: DashScope multi-model routing — `qwen3-tts-instruct-flash`, `qwen3-tts-flash`, `qwen3-tts-vd-2026-01-26` (Voice Design for Ali/Aisha custom voices)
- **ElevenLabs**: Already partially integrated — `scripts/audio-lab/tts-providers/elevenlabs.ts` + `scripts/seed-elevenlabs-voices.ts` exist but not in main pipeline
- **Ali voice**: Custom voice via `qwen3-tts-vd-2026-01-26` (baked personality: "crisp baritone, staccato on short statements, falling intonation on facts")

### Presenter Images
- Ali's current portrait: `Supabase/A47/Ali/portrait.png` (static PNG, source unknown)
- Composites generated via DashScope Edit mode with Ali portrait as reference image
- OmniHuman receives the composite URL as input

### Backgrounds
- 4 backgrounds in DB: studio, cafe, office, outdoor
- "A47 News Studio" does not yet exist

---

## Why These Changes

- **ElevenLabs**: Better voice quality, more natural prosody, wider voice library, potentially more stable API than DashScope. Ali's custom Qwen Voice Design voice sounds less natural than ElevenLabs equivalents.
- **Nano Banana Pro image**: Gemini's image generation creates more photorealistic faces. Starting with a higher-quality Ali portrait means OmniHuman produces more convincing talking head output — better face, hair, lighting from the start.
- **A47 Studio**: Brand consistency — news content should look like it's coming from a recognizable, branded newsroom.

---

## Key Decisions

### 1. ElevenLabs Integration Approach

**Option A: Full swap — replace Qwen TTS entirely**
- Remove all DashScope TTS calls, route everything through ElevenLabs
- Pros: Clean, single TTS provider
- Cons: Lose Ali/Aisha custom Voice Design personalities, need to recreate in ElevenLabs

**Option B: Partial swap — ElevenLabs for stock voices, keep Qwen VD for Ali/Aisha custom**
- Route `detectVoiceType() === 'voice-design'` still to Qwen, everything else to ElevenLabs
- Pros: Keeps custom Ali/Aisha personalities
- Cons: Two TTS providers to maintain

**Option C: Full swap with ElevenLabs Voice Cloning for Ali/Aisha** *(Recommended)*
- Create Ali/Aisha voices via ElevenLabs Voice Design or Instant Clone
- Route ALL TTS through ElevenLabs
- Pros: One provider, better quality across all voices, Ali/Aisha voice personalities recreated in ElevenLabs
- Cons: Need to design/clone Ali+Aisha voices on ElevenLabs, slightly more setup work

**Recommendation:** Option C — full migration with ElevenLabs voices for Ali/Aisha.

---

### 2. Nano Banana Pro (Gemini) for Ali Portrait

**User's intent:** Use Gemini image generation to create a realistic Ali portrait **first**, then if it looks good, replace the current `portrait.png` in the pipeline.

**Workflow:**
1. Run Gemini image generation with Ali's description prompt → produce candidate portrait
2. User reviews and approves the image
3. If approved: upload to Supabase as new `Ali/portrait.png`, regenerate all composites
4. OmniHuman then uses this better portrait → higher quality talking head

**One-time vs ongoing:**
- This is a **one-time improvement** to the base portrait, not a per-video generation step
- Once Ali's portrait is updated, the normal pipeline continues as-is

**Nano Banana Pro specifics:**
- Gemini skill available: `compound-engineering:gemini-imagegen`
- Model: Gemini (Nano Banana Pro)
- Need to define the right prompt to get a photorealistic, news-presenter-quality Ali portrait
- Output should be 720×1280 (9:16 vertical) or crop-friendly

---

### 3. A47 News Studio Background

**Simple data-only change** — no code required:
1. Insert row into `presenter_backgrounds` with appropriate `prompt_fragment`
2. Regenerate composites (Ali + A47 Studio, Aisha + A47 Studio) via existing `generate-composites.ts` script
3. Upload to Supabase, record in `presenter_composites`

**Key question:** What should the A47 News Studio look like? Need a visual reference or detailed description to craft the `prompt_fragment`. Options:
- Generic "modern news studio with sleek set design, A47 branding, blue/teal color palette"
- Reference an actual image of an A47 studio set for img2img
- A specific, detailed description

---

## Open Questions

1. **ElevenLabs API key**: Need to verify `ELEVENLABS_API_KEY` exists in `.env` (seeding script already exists, may have been added).

---

## Resolved Questions

1. **ElevenLabs — Ali's voice**: Audition existing ElevenLabs voices. Pick a pre-existing voice that sounds like Ali (crisp baritone, confident, news-presenter feel). No cloning or Voice Design needed initially — can refine later.

2. **A47 Studio visual style**: Classic news anchor setup — desk, curved LED wall with A47 logo, warm studio lighting.

3. **Gemini API access for Nano Banana Pro**: Use OpenRouter with the existing `OPENROUTER_API_KEY`. No new keys needed. Route via `google/gemini-2.0-flash-exp:free` or similar image-capable Gemini model on OpenRouter.

4. **ElevenLabs API key**: Partially integrated already. Need to confirm `ELEVENLABS_API_KEY` in `.env` or add it.

---

## Scope & Sequencing

**Recommended order:**
1. **Nano Banana Pro** — Generate Ali portrait via OpenRouter → Gemini, review, approve (no code change, just image generation + upload to Supabase)
2. **A47 Studio background** — Add `a47_studio` row to `presenter_backgrounds`, generate Ali + A47 Studio composite using new portrait, verify OmniHuman output quality
3. **ElevenLabs TTS** — Add `ELEVENLABS_API_KEY` to `.env`, wire into `tts.ts`, audition voices for Ali (crisp baritone, news-presenter style), configure in `tts_voices` table
4. **Expand** — Once confirmed working, regenerate remaining Ali composites (cafe, office, outdoor, studio) with new portrait

Each step is independent enough to ship separately.

---

## What's NOT in Scope

- Changing OmniHuman (BytePlus) — still the talking head generator
- Changing B-roll acquisition pipeline
- Aisha presenter improvements (unless explicitly requested)
- Video composition/rendering changes
