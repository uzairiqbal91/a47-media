---
title: Video Quality Review — Voice, Avatar Matching, Scene Transitions & Format Variety
type: review
status: active
date: 2026-02-25
triggered_by: Production test of OmniHuman 1.5 integration
---

# Video Quality Review — Post OmniHuman Production Test

## User Feedback (Verbatim)

> "Few things need to work on, need to improve on the voice, still sounds too robotic, need to match the right avatar to the right sound. and also once using omnihuman, everytime the hands movement for the switch scene makes it not smooth, consider different angles and different video format type instead of just having portrait talking"

---

## Issue 1: Voice Sounds Too Robotic

### Current State

- **Provider**: Alibaba DashScope `qwen3-tts-instruct-flash`
- **39 voices** available (25 instruct-capable, 14 flash-only)
- **Instruction system**: Each scene gets delivery directives (pitch, speed, emotion, characteristics)
- **Cost**: $0.115 per 10K chars (~$0.006 per video run)
- **Sample rate**: ~24kHz WAV output
- **Key file**: `src/lib/ai/dashscope-tts.ts` (638 lines)

### Root Cause Analysis

1. **Model limitation**: `qwen3-tts-instruct-flash` is optimized for speed ("flash") over naturalness. The instruction system helps but can't overcome base model tonality.
2. **Instruction quality**: Storyboard AI generates delivery directives, but they may be too generic (e.g., "authoritative delivery") rather than naturalistic.
3. **No prosody continuity**: Each scene is synthesized independently — no cross-scene prosody flow.
4. **600-char chunking**: Long dialogue gets split at sentence boundaries, each chunk synthesized separately, then WAV-concatenated. Joins may sound unnatural.

### Recommended Improvements

#### Quick Wins (No Architecture Change)

- **A. Better instruction prompts**: Update storyboard prompt to generate more naturalistic delivery cues (conversational pauses, emphasis on specific words, breathing patterns) instead of generic "authoritative/warm/measured" instructions.
- **B. Voice selection audit**: Test all 39 voices systematically with same script, rank by naturalness. Current defaults (Neil/Chelsie) may not be the most natural options.
- **C. Text preprocessing**: Enhance `prepareTTSText()` to insert strategic commas, ellipses, and line breaks that create natural pauses.

#### Medium-Term (Provider Upgrade)

- **D. ElevenLabs integration**: Industry-leading natural TTS. Turbo v2.5 model at ~$0.30/1K chars. Requires new API integration but same pipeline shape.
- **E. OpenAI TTS**: `tts-1-hd` model, 6 voices, very natural. $15/1M chars. Simple API.
- **F. Voice cloning** (already planned): `qwen3-tts-vc-2026-01-22` — user uploads sample, gets personalized voice. Already has DB schema (`cloned_voices` table) and API routes. Just needs frontend enrollment UI and pipeline wiring.

#### Long-Term

- **G. Multi-provider routing**: Use ElevenLabs/OpenAI for presenter on-cam (premium quality matters), DashScope for internal/draft previews (cost-effective).

---

## Issue 2: Avatar-Voice Mismatch

### Current State

- **2 presenters**: Ali (male, default: Neil) and Aisha (female, default: Chelsie)
- **Gender matching**: Step 3 UI filters `tts_voices` by `presenter.gender` — male presenter shows only male voices
- **Voice stored as STRING**: `runs.voice_name = "Neil"` (not FK to tts_voices.id)
- **DB tables**: `presenters`, `tts_voices`, `presenter_composites`, `presenter_backgrounds`
- **Key files**: `src/components/wizard/Step3SelectFormat.tsx`, `worker/presenters.ts`

### Root Cause Analysis

1. **Limited presenter pool**: Only 2 system presenters (Ali, Aisha). With only 2 faces and 39 voices, most combinations will feel mismatched.
2. **No voice preview in context**: User picks voice from dropdown (name + description) without hearing it with the selected avatar.
3. **Ethnicity/accent mismatch**: Ali (Arab male) with "Neil" (neutral English professional) may feel disconnected. No accent/ethnicity metadata on voices.
4. **No recommended pairings**: System doesn't curate "best match" voice-avatar pairs beyond the single `default_voice`.

### Recommended Improvements

#### Quick Wins

- **A. Voice sample previews**: Add audio preview button next to each voice in Step 3 dropdown. `voice_samples` table already has `public_url` for preview WAVs. Wire up playback.
- **B. Curated pairings**: Add `recommended_voices` JSON array to `presenters` table. Show these first with a "Recommended" badge, then "Other voices" below.
- **C. Better voice descriptions**: Update `tts_voices.description` with persona-matching cues (e.g., "Best with: young male presenters, news/tech topics").

#### Medium-Term

- **D. More presenters**: Add 4-6 more presenter composites covering diverse ethnicities, ages, and styles. Each with carefully curated default voice.
- **E. Voice-avatar compatibility scoring**: Metadata on voices (age_range, accent, energy_level) matched against presenter metadata. Auto-sort by compatibility.
- **F. Preview generation**: "Hear this voice with this avatar" — generate a 3-second preview clip with selected voice + avatar before committing to full video.

---

## Issue 3: Hand Movement Discontinuity Between Scenes

### Current State

- **OmniHuman 1.5**: Audio-driven talking head. Takes a static portrait + audio → generates video with lip sync + natural gestures.
- **Per-scene generation**: Each scene calls `generateOmniHuman()` independently with same portrait but different audio.
- **Scene stitching**: FFmpeg concat demuxer (hard cuts, no transitions).
- **No continuity control**: OmniHuman randomly generates hand/body positions per clip. Scene 1 might end with hands at sides, Scene 2 starts with hands raised.
- **Key files**: `worker/pipeline/omnihuman.ts`, `worker/scene-processor.ts`

### Root Cause Analysis

1. **Independent generation**: Each OmniHuman call starts from the same static portrait image. The model has no "memory" of the previous scene's ending pose.
2. **Hard cuts**: FFmpeg `concat` with `-c copy` produces instant scene changes — any pose difference is maximally visible.
3. **OmniHuman API limitations**: No "continue from last frame" or "seed" parameter to maintain pose continuity.
4. **3-second on-cam clips**: Short clips mean frequent cuts, making discontinuities more noticeable.

### Recommended Improvements

#### Quick Wins

- **A. Crossfade transitions**: Replace hard-cut `concatCopy()` with re-encoded concat using FFmpeg `xfade` filter (0.3-0.5s dissolve between scenes). Hides pose jumps.
  ```
  ffmpeg -i scene1.mp4 -i scene2.mp4 -filter_complex "xfade=transition=fade:duration=0.5:offset=2.5"
  ```
- **B. Longer on-cam clips**: Increase `onCamDurationSec` from 3 to 5-8 seconds. Fewer cuts = fewer discontinuities. The AI-generated hand movements have time to settle.
- **C. B-roll buffer clips**: Insert 1-2 second B-roll between on-cam segments as a visual "palette cleanser". Viewer forgets hand position during cutaway.

#### Medium-Term

- **D. Last-frame seeding**: Extract the last frame of each OmniHuman clip, use it as the input image for the next scene's OmniHuman call (instead of the static composite). This creates pose continuity.
  ```
  ffmpeg -sseof -0.04 -i scene1_oncam.mp4 -frames:v 1 last_frame.png
  // Use last_frame.png as imageUrl for scene 2's OmniHuman call
  ```
  **Trade-off**: Background may drift slightly between scenes. Composite quality may degrade after 3+ chains.

- **E. Scene structure redesign**: Instead of per-scene on-cam + b-roll, generate one continuous OmniHuman clip for the entire video (30-45s), then overlay B-roll on top at specific timestamps. This eliminates inter-scene cuts entirely.
  - Concatenate all scene TTS audio into one file
  - Single OmniHuman call → one continuous talking head video
  - B-roll overlaid (picture-in-picture or full-screen cutaway) at designated timestamps
  - **Cost impact**: Same ($0.12/sec regardless of clip count)
  - **Latency impact**: One longer call instead of N shorter calls. May be faster due to no mutex serialization.

#### Long-Term

- **F. Multi-angle cutting**: Use 2-3 different camera distances/angles per scene to create natural-feeling cuts (like a real multi-camera interview). Different portrait crops (tight face, medium, wide) as different OmniHuman input images.

---

## Issue 4: Video Format Variety — Beyond Portrait Talking

### Current State

- **Single format**: 720x1280, 9:16 portrait, selfie-style close-up
- **3 worker modes**: Presenter (talking head + B-roll), Voiceover (B-roll only), Kinetic (text cards)
- **`shot_type` in storyboard**: AI generates it (e.g., "close-up", "wide") but backend **ignores it entirely**
- **Fixed framing**: All OmniHuman calls use same static composite (one distance, one angle)
- **B-roll variety**: 6 Ken Burns presets rotate automatically (zoom in/out, pan left/right)
- **Key files**: `worker/scene-processor.ts`, `src/lib/ai/video-storyboard-prompt.ts`, `worker/pipeline/video.ts`

### Root Cause Analysis

1. **Platform focus**: System was built for TikTok/Shorts vertical format (9:16). No aspect ratio flexibility.
2. **OmniHuman constraint**: Takes a single portrait image, always produces same framing. Can't vary angle/distance without different input images.
3. **No dynamic composition**: The pipeline processes scenes linearly (TTS → I2V → B-roll → concat). No compositor that can mix elements spatially (split-screen, PiP, etc.).
4. **Storyboard → worker gap**: AI describes rich visual variety in storyboard but worker has a single fixed pipeline.

### Recommended Improvements

#### Quick Wins

- **A. Interpret `shot_type` for Ken Burns**: When storyboard says "wide establishing shot" → use `zoom-out` Ken Burns. "Close-up detail" → use `zoom-in`. Currently rotates blindly.
- **B. Variable on-cam duration**: Instead of fixed 3s on-cam per scene, let storyboard AI control it (0s for b-roll-heavy scenes, 5-8s for presenter emphasis scenes). Already in schema as `onCamDurationSec` but hardcoded in `video_types.scene_config`.
- **C. Landscape mode support**: Add `aspect_ratio` field to `video_types` table. Generate 1280x720 (16:9) by swapping width/height. Requires: new presenter composites in landscape crop, adjusted Remotion composition dimensions, B-roll source preference for horizontal clips.

#### Medium-Term

- **D. Multi-crop presenter angles**: Pre-generate 3 composite images per presenter:
  - **Tight**: Face fills 80% of frame (intense, emphasis moments)
  - **Medium**: Head + shoulders (standard talking head)
  - **Wide**: Half-body with background (establishing shots)

  OmniHuman generates from whichever crop the storyboard `shot_type` specifies. Different crops from the same composite image create the illusion of camera movement.

- **E. B-roll overlay modes**: Instead of only cutting between on-cam and B-roll, add:
  - **Picture-in-Picture**: Presenter in corner, B-roll fills screen
  - **Split screen**: Presenter on left, B-roll/data on right
  - **Full-screen B-roll with voiceover**: Presenter disappears during data-heavy sections

  These are Remotion composition changes — no FFmpeg pipeline overhaul needed.

- **F. Dynamic text cards in presenter mode**: Allow kinetic-style text cards as interstitial scenes within presenter videos (e.g., "key stat" card between presenter scenes). Mix video types per scene, not per video.

#### Long-Term

- **G. Multi-format output**: Single video generation → export in 3 formats:
  - 9:16 (TikTok/Shorts/Reels)
  - 16:9 (YouTube/Website)
  - 1:1 (Instagram Feed/LinkedIn)

  Same content, different crops/compositions. Remotion already supports this via `<Composition>` width/height props.

- **H. Interview-style format**: Two presenter composites facing each other (split screen), taking turns speaking. Requires multi-presenter TTS scheduling.

- **I. Screen recording simulation**: Presenter in corner (PiP), main content is a scrolling website/chart/data visualization. Useful for tech/analysis content.

---

## Priority Matrix

| Improvement | Impact | Effort | Priority |
|------------|--------|--------|----------|
| A. Crossfade transitions between scenes | High | Low (FFmpeg filter) | **P0** |
| B. Longer on-cam clips (5-8s) | Medium | Trivial (config change) | **P0** |
| C. Voice sample previews in Step 3 | Medium | Low (UI wiring) | **P0** |
| D. Better TTS instruction prompts | Medium | Low (prompt edit) | **P1** |
| E. Voice selection audit (test all 39) | Medium | Low (manual testing) | **P1** |
| F. Last-frame seeding for pose continuity | High | Medium (new pipeline step) | **P1** |
| G. Multi-crop presenter angles | High | Medium (new composites + routing) | **P1** |
| H. B-roll buffer between on-cam segments | Medium | Low (pipeline tweak) | **P1** |
| I. Curated voice-avatar pairings | Medium | Low (DB update) | **P1** |
| J. Single continuous OmniHuman clip | Very High | High (pipeline redesign) | **P2** |
| K. ElevenLabs/OpenAI TTS integration | Very High | Medium (new provider) | **P2** |
| L. PiP / split-screen compositions | High | Medium (Remotion changes) | **P2** |
| M. Landscape mode + aspect ratio config | Medium | Medium (new composites) | **P2** |
| N. More presenters (4-6 diverse) | High | Medium (design + composites) | **P2** |
| O. Voice cloning enrollment UI | High | Medium (already partially built) | **P2** |
| P. Multi-format output (9:16, 16:9, 1:1) | High | High (3x compositions) | **P3** |

---

## Recommended Next Steps

### Phase 1: Quick Fixes (1-2 days)
1. Add 0.3-0.5s crossfade between on-cam scenes (FFmpeg `xfade`)
2. Increase default `onCamDurationSec` to 5s (reduces cut frequency by 40%)
3. Insert 1s B-roll buffer between on-cam segments
4. Improve TTS instruction prompt quality in storyboard generator

### Phase 2: Voice & Avatar Quality (3-5 days)
5. Wire up voice preview playback in Step 3 UI
6. Audit all 39 DashScope voices — find top 5 most natural
7. Add `recommended_voices` to presenters table
8. Implement last-frame seeding for OmniHuman pose continuity

### Phase 3: Visual Variety (1-2 weeks)
9. Generate multi-crop composites (tight/medium/wide per presenter)
10. Wire `shot_type` from storyboard → scene processor → composite selection
11. Add B-roll overlay modes (PiP, split-screen) via Remotion
12. Evaluate ElevenLabs/OpenAI TTS as premium voice option

---

## Files Referenced

| File | Relevance |
|------|-----------|
| `worker/pipeline/omnihuman.ts` | OmniHuman API client (scene generation) |
| `worker/scene-processor.ts` | Per-scene pipeline (TTS → I2V → B-roll → compose) |
| `worker/pipeline/video.ts` | FFmpeg operations (concat, trim, Ken Burns, normalize) |
| `worker/presenters.ts` | Presenter config + fallbacks |
| `worker/remotion/MasterComposition.tsx` | Overlay rendering system |
| `worker/timing-orchestrator.ts` | A/V sync + master timeline |
| `src/lib/ai/dashscope-tts.ts` | TTS synthesis (DashScope API) |
| `src/lib/ai/video-storyboard-prompt.ts` | Storyboard generation (shot types, beats) |
| `src/components/wizard/Step3SelectFormat.tsx` | Presenter/voice/background selection UI |
| `src/types/database.ts` | DB types (Presenter, TtsVoice, etc.) |
