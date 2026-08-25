---
title: "feat: Wire Dead Beat Fields (audio_notes → TTS, on_screen_text → Overlays)"
type: feat
status: completed
date: 2026-03-02
brainstorm: docs/brainstorms/2026-03-02-pipeline-dead-fields-and-format-flexibility-brainstorm.md
---

# Wire Dead Beat Fields into Video Pipeline

## Overview

The `VideoBeat` interface has `audio_notes` and `on_screen_text` fields that the storyboard AI generates but the video pipeline completely ignores. This plan wires them into the pipeline:

- **`audio_notes`** → feeds the script expander as context for `ttsInstructions` → TTS delivery style
- **`on_screen_text`** → feeds the script expander as context for `overlayIntents` → Remotion overlays (DataCard)
- **Storyboard prompt** → updated with better guidance so the AI generates useful values for both fields

**Out of scope**: `shot_type` → I2V framing (deferred, needs OmniHuman crop testing), format profiles / multi-aspect-ratio (deferred until needed), kinetic mode (uses textCards, not ttsInstructions/overlayIntents).

## Problem Statement

The storyboard AI generates 7 fields per beat. Only `narration` and `visual_description` actually drive the video output. The other fields (`audio_notes`, `on_screen_text`, `shot_type`, `article_anchor`) are either UI-only or completely dead in the worker pipeline. This wastes the storyboard AI's effort and misses two clear opportunities:

1. **TTS delivery**: Currently the script expander invents `ttsInstructions` from scratch with generic heuristics ("hook = urgent, context = measured"). The storyboard AI already thinks about pacing and mood when generating `audio_notes` — that signal should flow through.
2. **Data overlays**: The expander decides when to show a DataCard based on narration analysis. But the storyboard AI already identifies key statistics in `on_screen_text` — that signal is more reliable for overlay generation.

## Technical Approach

### Architecture: Expander-Centric Integration

All changes route through the **script expander** (`worker/script-expander.ts`). The expander already receives the full beat JSON (`JSON.stringify(allBeats)`) at line 461 — the AI sees `audio_notes` and `on_screen_text` but has no instructions to use them. The fix is entirely in **prompt engineering + logging**.

No structural changes needed to `scene-processor.ts`, `tts.ts`, or `MasterComposition.tsx` — the overlay and TTS systems already work correctly with whatever the expander outputs. We just need the expander to produce better output by reading the dead fields.

```
                    ┌─────────────────────┐
                    │  Storyboard Prompt   │ ← Phase 1: Better guidance for
                    │  (video-storyboard-  │   audio_notes + on_screen_text
                    │   prompt.ts)         │
                    └──────────┬──────────┘
                               │ beat.audio_notes
                               │ beat.on_screen_text
                               ▼
                    ┌─────────────────────┐
                    │  Script Expander     │ ← Phase 2: New rules to READ
                    │  (script-expander.ts)│   audio_notes → ttsInstructions
                    │                     │   on_screen_text → overlayIntents
                    └──────────┬──────────┘
                      ┌────────┴────────┐
                      ▼                 ▼
              ttsInstructions    overlayIntents
              (already used       (already used
               by TTS)            by Remotion)
```

### Fallback Behavior (Critical)

When `audio_notes` is **empty or absent**: expander generates `ttsInstructions` independently using current heuristics (no regression).

When `on_screen_text` is **empty or absent**: expander generates `overlayIntents` independently using current heuristics (no regression).

This ensures backwards compatibility with existing storyboards in the database.

### Voice Type Limitation (Accepted)

`ttsInstructions` enrichment is pointless for Voice Design voices (`qwen-tts-vd-*`) — they silently drop instructions (see `tts.ts:129`). Ali and Aisha's custom voices are Voice Design. The enrichment still serves as:
1. Documentation in the run log
2. Value for stock instruct voices (Neil, Chelsie, etc.)
3. Future-proofing for when Voice Design supports instructions

No special handling needed — TTS already silently ignores instructions for unsupported voices.

### on_screen_text → Overlay Mapping Rules

The expander AI handles the mapping, guided by a new prompt rule. The rule specifies:
- If `on_screen_text` contains a **number/statistic**: generate a `data-card` overlayIntent (value + label)
- If `on_screen_text` contains a **source attribution** (e.g., "Source: Reuters"): skip (not worth an overlay)
- If `on_screen_text` is empty or purely descriptive: skip (no overlay from this field)
- If the expander's own analysis also wants a data-card for the same scene: prefer the `on_screen_text` version (it's more intentional)

### Script Refiner Interaction

The script refiner (Phase 0.5) modifies `narration` in-place but does NOT touch `audio_notes` or `on_screen_text`. Since `audio_notes` is a "seed/context" (not an override), slight misalignment between refined narration and original audio_notes is acceptable — the expander synthesizes both signals.

## Implementation Phases

### Phase 1: Storyboard Prompt Update
> Files: `src/lib/ai/video-storyboard-prompt.ts`

Update `COMMON_FOOTER` to add explicit guidance for both fields. Currently the schema only has one-line descriptions:
```
"audio_notes": "delivery style: urgent/measured/warm/etc",
"on_screen_text": "optional: key number or source attribution",
```

**Changes to `COMMON_FOOTER`** (add after the OUTPUT JSON SCHEMA block, before CONSTRAINTS):

- [x] Add `AUDIO NOTES GUIDANCE` section with:
  - Purpose: "TTS delivery instructions — controls voice emotion, pacing, emphasis"
  - Format: descriptive style (emotion + pacing + energy), 10-30 words max
  - Examples per beat type: hook → "urgent intensity, punchy", data → "slow measured pace, let number land", close → "warm, forward-looking"
  - Constraint: "Do NOT leave audio_notes empty — every beat needs delivery guidance"
- [x] Add `ON-SCREEN TEXT GUIDANCE` section with:
  - Purpose: "Key statistics or data points to display as animated overlays"
  - Format: number + context (e.g., "$2.4B — market growth", "22% YoY increase")
  - Constraint: "Only populate when the beat contains a noteworthy number or statistic. Leave empty if narration speaks all context."
  - Constraint: "Do NOT put source attributions here (e.g., 'Source: Reuters') — those are not shown on screen"
- [x] Update the schema examples for `audio_notes` and `on_screen_text` to match the new guidance

### Phase 2: Script Expander Prompt Update
> Files: `worker/script-expander.ts`

Add two new rules to the **PRESENTER_SYSTEM_PROMPT** (after rule 13, TTS DELIVERY) and **VOICEOVER_SYSTEM_PROMPT** (after rule 13):

- [x] Add Rule 13b — AUDIO NOTES CONTEXT:
  ```
  13b. AUDIO NOTES → TTS INSTRUCTIONS: Each storyboard beat may include an "audio_notes" field
      with delivery guidance (emotion, pacing, emphasis). When present, use it as the PRIMARY
      seed for your ttsInstructions. Augment with your own judgment about the scene's
      position in the video arc, but match the delivery style described in audio_notes.
      When audio_notes is empty or absent, generate ttsInstructions independently as you do now.
  ```
- [x] Add Rule 17b — ON-SCREEN TEXT CONTEXT:
  ```
  17b. ON-SCREEN TEXT → DATA CARDS: Each storyboard beat may include an "on_screen_text" field
      with a key statistic for overlay display. When present and containing a number/statistic:
      - Generate a data-card overlayIntent for that scene
      - Extract the numeric value (with prefix like $ or unit like %) and a short label
      - If you were already planning a data-card from narration analysis AND on_screen_text
        also has a statistic, prefer the on_screen_text version (it's more intentional)
      When on_screen_text is empty or absent, decide on data-cards from narration analysis as you do now.
  ```
- [x] Do NOT add these rules to `KINETIC_SYSTEM_PROMPT` (kinetic mode uses textCards, not ttsInstructions/overlayIntents)

### Phase 3: Run Log Enhancement
> Files: `worker/server.ts`, `worker/run-logger.ts`

Add `audio_notes` and `on_screen_text` to the run log so we can debug whether the storyboard generated good values and whether the expander used them.

- [x] In `server.ts` `processJob()` lines 179-185 — add `audioNotes: b.audio_notes || ''` and `onScreenText: b.on_screen_text || ''` to the beat mapping in `runLog.setInput()`
- [x] In `run-logger.ts` `RunLog.input.acts[].beats[]` type — add `audioNotes: string` and `onScreenText: string`

### Phase 4: Testing & Verification

- [ ] Generate a storyboard with the updated prompt — verify `audio_notes` contains meaningful delivery cues (not just "delivery style: urgent")
- [ ] Generate a storyboard for a data-heavy article — verify `on_screen_text` contains specific statistics
- [ ] Deploy expander changes to VPS — run a full presenter video and check:
  - `ttsInstructions` in the run log reflect `audio_notes` guidance
  - DataCard overlays appear for beats where `on_screen_text` had statistics
- [ ] Run a video with an **old storyboard** (before prompt update) — verify no regression (empty audio_notes/on_screen_text should not break anything)
- [ ] Verify kinetic mode is unaffected (no ttsInstructions, no overlayIntents)
- [ ] Check token usage: compare input tokens before/after for a 5-scene expansion to ensure we're within budget

## Acceptance Criteria

### Functional

- [ ] `audio_notes` from storyboard flows into `ttsInstructions` in expander output when present
- [ ] Empty `audio_notes` falls back to current independent generation (no regression)
- [ ] `on_screen_text` with statistics generates a `data-card` overlayIntent when present
- [ ] Empty `on_screen_text` falls back to current independent overlay generation (no regression)
- [ ] Storyboard prompt generates meaningful `audio_notes` (emotion + pacing, not just "urgent")
- [ ] Storyboard prompt generates meaningful `on_screen_text` (specific numbers, not placeholder text)
- [ ] Run log includes `audioNotes` and `onScreenText` per beat for debugging
- [ ] Kinetic mode is completely unaffected (no new rules in kinetic system prompt)
- [ ] Videos generated from old storyboards (before prompt update) produce identical results

### Non-Functional

- [ ] Expander token usage increase is < 15% for a typical 5-scene video
- [ ] No new dependencies added
- [ ] TypeScript builds cleanly (`npx tsc --noEmit`)

## Dependencies & Risks

| Risk | Mitigation |
|---|---|
| Storyboard AI generates poor audio_notes despite guidance | Include 3+ concrete examples in prompt; validate with 5 test generations before deploying expander changes |
| Expander ignores audio_notes despite new rule | The rule is additive — worst case is status quo (expander generates ttsInstructions independently) |
| on_screen_text → data-card mapping produces bad overlays | The "prefer on_screen_text" rule only applies to data-cards with clear numbers. Free text without numbers is skipped. |
| Token budget exceeded for long videos | Measure before deploying. The new rules add ~150 tokens to system prompt — unlikely to cause issues with 8192 max output |
| Voice Design voices ignore enriched ttsInstructions | Accepted limitation — TTS already silently drops instructions for unsupported voices |

## References

### Internal

- `src/lib/ai/video-storyboard-prompt.ts:247-311` — COMMON_FOOTER with schema (where prompt guidance goes)
- `worker/script-expander.ts:165-221` — PRESENTER_SYSTEM_PROMPT (where new rules go)
- `worker/script-expander.ts:225-261` — VOICEOVER_SYSTEM_PROMPT (where new rules go)
- `worker/script-expander.ts:461` — `JSON.stringify(allBeats)` (already passes audio_notes/on_screen_text to AI)
- `worker/pipeline/tts.ts:129-145` — Voice type instruction support detection
- `worker/server.ts:56-126` — `convertOverlayIntents()` (already handles data-card rendering)
- `worker/server.ts:170-187` — Run log input (where to add audioNotes/onScreenText)
- `worker/remotion/components/DataCard.tsx` — Existing DataCard overlay component
- `worker/types.ts:70-79` — VideoBeat interface (dead fields defined here)

### Brainstorm

- `docs/brainstorms/2026-03-02-pipeline-dead-fields-and-format-flexibility-brainstorm.md`

### Institutional Learnings

- Remotion overlay system: 6 component types, "ONE at a time" rule for data-cards, title-cards disabled
- Effects reference in `FALLBACK_EFFECTS_REF` controls what the expander can use
- Dialogue passthrough enforcement (expander line 475-486) means narration is immutable — audio_notes alignment is approximate by nature
