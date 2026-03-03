---
title: Activate Dead Beat Fields & Future Format Flexibility
type: feat
status: active
date: 2026-03-02
---

# Activate Dead Beat Fields & Future Format Flexibility

## What We're Building

A phased approach to (1) wire currently-dead storyboard beat fields into the video pipeline so they actually affect output, and (2) lay architectural groundwork for multi-format video generation (aspect ratio, visual style, content structure) in the future.

## Context

The `VideoBeat` interface defines 7 fields per beat. An audit of the VPS worker pipeline revealed that **only 2 fields actually drive the video output**:

| Field | Used By Pipeline? | Where It's Used |
|---|---|---|
| `narration` | **Yes** — critical | Passthrough to dialogue → TTS → audio track |
| `visual_description` | **Yes** — context | Passed to script expander as JSON context |
| `beat_number` | Logging only | Run log metadata |
| `timing` | Logging only | Run log metadata |
| `shot_type` | **No** | Only used for storyboard preview images (T2I) in frontend |
| `audio_notes` | **No** | Defined in types, never read by any pipeline step |
| `on_screen_text` | **No** | Defined in types, never read by any pipeline step |
| `article_anchor` | **No** | Defined in types, never read by any pipeline step |

Additionally, the pipeline is hardcoded to 720x1280 portrait (9:16) across:
- `run-logger.ts` config block
- Remotion composition dimensions
- FFmpeg operations
- I2V (OmniHuman) resolution parameter

## Why This Approach

**Phased (wire fields now, format profiles later)** because:
- Dead fields represent wasted AI generation — the storyboard LLM already produces shot_type, audio_notes, on_screen_text but they vanish before reaching the video
- Each field can be wired independently as a small PR with clear before/after comparison
- Multi-format (16:9, 1:1, etc.) is not needed today — YAGNI says defer until the second format is actually requested
- The field wiring work is compatible with any future format profile system

## Key Decisions

### 1. `shot_type` → I2V Avatar Framing
- **Decision**: shot_type controls how the reference portrait is cropped/zoomed before sending to OmniHuman I2V
- **Mapping**:
  - `extreme close-up` → face-only crop (eyes to chin)
  - `close-up` → face + shoulders crop
  - `medium` → chest-up crop (current default behavior)
  - `wide` → full portrait as-is
  - `establishing` → full portrait with potential environment border/padding
- **Why**: OmniHuman generates video from a still portrait. The "camera distance" is determined by what portion of the portrait you feed it. Different framings per beat add visual variety to the video instead of every scene being the same chest-up shot.
- **Constraint**: OmniHuman has minimum resolution requirements — extreme crops may need upscaling

### 2. `on_screen_text` → Remotion Overlay Intents
- **Decision**: The visual orchestrator (or script expander) reads `on_screen_text` from each beat and generates matching `overlayIntents` for Remotion
- **Mapping**: Parse on_screen_text content to determine overlay type:
  - Statistics/numbers → DataCard overlay
  - Names/titles → LowerThird overlay
  - Key quotes → TitleCard overlay (currently disabled, would re-enable)
  - General text → CaptionBlock or custom text overlay
- **Why**: The overlay intent system already exists (LowerThird, DataCard, TitleCard, LogoBug, TikTokCaption). on_screen_text is the natural storyboard-level instruction for what text should appear on screen. Currently the visual orchestrator generates intents purely from narrative analysis — feeding in explicit on_screen_text gives the storyboard author direct control.

### 3. `audio_notes` → TTS Emotion + Future Background Music
- **Decision**: audio_notes splits into two uses:
  - **Immediate**: Feed into `ttsInstructions` per scene — controls TTS voice emotion, pace, emphasis. e.g., "tension building" → `ttsInstructions: "Speak slowly with building intensity"`, "excited reveal" → `ttsInstructions: "Upbeat, faster pace, slight smile in voice"`
  - **Future**: Drive background music/SFX selection (when music system is built)
- **Why**: The TTS system (qwen3-tts-instruct-flash) already supports instruction-based voice control via `ttsInstructions`. audio_notes from the storyboard is the perfect upstream signal. The storyboard AI is already thinking about pacing and mood — this just connects its thinking to the TTS renderer.

### 4. `article_anchor` → Keep as Metadata
- **Decision**: No pipeline action. Stays as editorial lineage for fact-checking in the UI.
- **Why**: There's no pipeline step that needs to know which paragraph of the article a beat references. It's valuable for human review but not for automation.

### 5. Format Profiles → Deferred
- **Decision**: Do NOT build a format profile system yet. When the second aspect ratio is needed:
  - Extract hardcoded `720x1280` into a format config (either from `video_types` DB table or a new `format_profiles` table)
  - The config would specify: `width`, `height`, overlay safe zones, I2V resolution, duration constraints
  - Remotion, FFmpeg, and I2V would read from this config instead of hardcoded values
- **Why**: Currently all video is portrait 9:16 for TikTok/Reels/Shorts. Building the abstraction before needing it adds complexity with no user value. The field-wiring work in Phase 1 is compatible with any format profile system.

## Implementation Priority (Phase 1: Wire Fields)

1. **`audio_notes` → TTS instructions** — Highest value, simplest change. The expander already generates `ttsInstructions` per scene — pass `audio_notes` as context so the expander produces better-informed instructions.
2. **`on_screen_text` → overlay intents** — Medium complexity. The visual orchestrator or expander parses `on_screen_text` and maps to overlay types (DataCard, LowerThird, TitleCard).
3. **Storyboard prompt update** — Update the storyboard prompt to generate more intentional `audio_notes` (emotion/pacing cues for TTS) and `on_screen_text` (specific data points, names, quotes for overlays).
4. **`shot_type` → I2V cropping** — Deferred. Needs OmniHuman crop limit testing first. Focus on audio_notes and on_screen_text which are lower risk.

## Open Questions

_(All resolved)_

## Resolved Questions

1. **Storyboard prompt update**: Yes — update the prompt to generate better `audio_notes` and `on_screen_text` now that they'll actually drive pipeline output. The AI was likely producing generic values since they had no downstream effect.
2. **TTS instruction merging**: `audio_notes` acts as a seed/context for the expander. The expander reads `audio_notes` and generates final `ttsInstructions` informed by both the audio cues and the scene's dialogue content. No override, no concatenation — the expander synthesizes both signals.
3. **OmniHuman crop limits**: Skip `shot_type` → I2V cropping for now. Focus on `audio_notes` and `on_screen_text` first since they're lower risk and higher immediate value. Tackle shot_type → I2V framing later after standalone testing.

## References

- `worker/types.ts:70-79` — VideoBeat interface (dead fields defined here)
- `worker/script-expander.ts:461` — allBeats JSON passed to expander (includes dead fields as context)
- `worker/script-expander.ts:475-486` — dialogue passthrough enforcement
- `src/lib/ai/dashscope-t2i.ts:19-21` — shot_type used ONLY for storyboard preview images
- `src/app/api/runs/[id]/storyboard/images/route.ts:76` — storyboard image generation consumes shot_type
- `worker/remotion/components/` — existing overlay components (LowerThird, DataCard, TitleCard, CaptionBlock, TikTokCaption, LogoBug)
- `worker/run-logger.ts:228-234` — hardcoded 720x1280 config
