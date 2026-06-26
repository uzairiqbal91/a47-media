# Plan — Story Studio: scene audio (A · diegetic SFX/ambience · B · on-screen dialogue)

**Date:** 2026-06-26 · **Branch:** `feat/happyhorse-1-1-video-models` · **Type:** feat (two features, staged)
**Context:** Today Story Studio is **narration-over-muted-video**. Each scene's `script_text` is TTS'd into one
voiceover laid over the clips, and at assembly the handover recipe **drops the clips' own audio** whenever
narration exists (`build-handover.ts` step 4: *"drop the clips' own ambient audio"*). But every video model
already renders a **native audio track** (Seedance `generate_audio` SFX/ambient, HappyHorse/Wan native) — so we
are generating diegetic sound and then discarding it. These two features reclaim it.

---

## Feature A — Diegetic SFX / ambience under the narration (the cheap win)

### Goal
Keep the video's own sound (room tone, footsteps, a door slam, rain) audible **under** the voiceover instead of
muting it — so scenes don't feel flat. No new model capability needed; the audio already exists.

### Design
1. **Author it (prompt).** Thread the project's `generate_audio` flag into `buildStoryboardScenePrompts`; when on,
   add a short directive so the `videoPrompt` names **diegetic** sound — ambient bed + 1–2 key SFX tied to the
   action. Explicitly NOT music and NOT dialogue (those are other tracks). Makes the native audio intentional.
2. **Mix it at assembly (the core change).** In `build-handover.ts`, when narration exists AND `generate_audio`
   is on, change "drop the clips' own ambient audio" → **mix** the clip audio UNDER the narration:
   - `amix` narration (gain 1.0) + clip audio (gain ~0.25), keep the existing `afade`s.
   - v1 = fixed low gain (simple, client-run ffmpeg). Polish later: sidechain-duck the ambience when a line plays.
   - `generate_audio` OFF → today's behavior (narration-only, clip audio dropped).
3. **No new toggle, no migration** — reuse the existing project `generate_audio` flag. "Generate audio" now means
   "keep the scene's diegetic sound under the voiceover."

### Decisions (low-stakes)
- Native-audio gain under narration: **~0.25 fixed** for v1 (vs sidechain duck — defer).
- No per-scene override in v1.

### Effort: SMALL. `build-handover.ts` recipe text + a `buildStoryboardScenePrompts` directive + thread
`generateAudio` into the storyboard builder + the storyboard route. **No migration.**

---

## Feature B — On-screen character dialogue ("dialogue scene" mode) (the real fork)

### Goal
Characters actually **speak their lines on screen** (in the video), for designated dialogue scenes — and the
voiceover narration is **dropped** for those scenes (a voiceover + characters talking would clash).

### The hard constraint (read first)
Reliable **lip-sync to a specific script** is the crux, and it's model-dependent:
- Seedance / HappyHorse native audio CAN emit speech, but **lip-sync to exact words is unreliable** and the words
  aren't guaranteed.
- True lip-sync in this codebase exists **only via HeyGen** (Avatar IV, talking-head/portrait) — usable for a
  single-character close-up, not a two-person wide shot.
So B is NOT a prompt tweak; quality hinges on the rendering approach, which we must validate before building.

### Rendering options
- **B1 — prompt-driven native speech (cheapest).** Put the line in the `videoPrompt` ("MAYA says: '…'"),
  `generate_audio` on. The model attempts it. Quality: approximate lip-sync, words may drift. Fine for background
  "people talking", weak for clean hero dialogue.
- **B2 — TTS + lip-sync post-pass (quality).** TTS each character's line (per-character voice), render the silent
  clip, then run a **lip-sync model** (Wav2Lip / LatentSync / a provider) to sync the audio onto the speaking
  character. Best fidelity. NEW infra — no scene lip-sync exists today; adds a worker/provider + per-shot cost.
- **B3 — HeyGen talking-head for close-ups (reuse).** For a single-character close-up dialogue shot, render via the
  already-integrated HeyGen Avatar IV using the character reference + TTS line. Reuses infra; limited to talking-head
  framings (one speaker, no wide shots).

### Data-model needs (migration)
- Per-scene **mode**: `narrated` (default) | `dialogue` → `story_scenes.audio_mode text` (manual DDL).
- **Per-character → voice** mapping for dialogue (the voice registry is project-level today via
  `narration_voice`; dialogue needs per-character voices keyed to the reference characters).
- **Attributed script** for dialogue scenes — `script_text` is a prose blob today; dialogue needs `CHARACTER: "line"`
  structure (a parser + a stricter script prompt for dialogue scenes).
- Dialogue scenes carry **no narration WAV** (the in-video speech is the audio); assembly keeps their native audio
  full-volume (reuses Feature A's mix plumbing, gain 1.0 + no voiceover).

### Staging (do NOT build blind)
- **Phase 0 — capability spike (FIRST, ~half a day, no UI).** Render a character speaking a SPECIFIC short line on
  Seedance 2.0 and HappyHorse; judge intelligibility + lip-sync. This decides everything:
  - B1 acceptable → cheap feature.
  - B1 not acceptable → choose B2 (lip-sync infra, big) or B3 (HeyGen close-ups, medium) — a real product call.
- **Phase 1 (if B1 passes).** Per-scene dialogue mode + attributed-script prompt + line in `videoPrompt` + keep the
  clip's native audio (Feature A plumbing). Migration: `audio_mode`.
- **Phase 2 (quality).** Per-character voices + lip-sync pass (B2) or HeyGen close-ups (B3) for hero moments.

### Open decisions (need a call — after the spike)
1. Rendering approach (B1 / B2 / B3) — **gated on the Phase-0 spike**.
2. Per-scene mode storage + the `audio_mode` migration.
3. Per-character voice mapping (extend the voice registry to characters).
4. Dialogue script structure (attributed lines + parser + a dialogue-specific script prompt).
5. Mixed scenes? (a line of dialogue AND some narration) — recommend NO in v1: a scene is one mode.

### Effort: B1 ≈ MEDIUM (mode + script + prompt, reuses A's plumbing). B2 ≈ LARGE (lip-sync infra). B3 ≈ MEDIUM
(HeyGen wiring, framing-limited). **All gated on the Phase-0 spike.**

---

## Recommendation
- **Build Feature A now** — small, high-value, no migration, and it lays the assembly-audio plumbing B reuses.
- **Feature B: run the Phase-0 capability spike first**, then decide B1/B2/B3 before committing. The spike is cheap
  and prevents building a lip-sync pipeline we may not need (or shipping B1 if it looks bad).
