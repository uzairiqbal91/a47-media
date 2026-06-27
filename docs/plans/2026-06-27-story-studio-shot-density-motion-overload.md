# Observation — Story Studio: shots over-pack action → motion/prompt overloads the model

**Date:** 2026-06-27 · **Status:** NOTED (not yet fixed) · **Area:** storyboard generation + motion board

## The issue
A single shot's `videoPrompt` crams far too much distinct action + too many internal cuts into one
generation, and the motion board mirrors it with 6 very different panels. Example — Scene 1 · Shot 1
(12s) packed **7 timecoded micro-segments**:
`0.0–2.5 steps forward · 2.5–4.0 cut to Elena's laugh · 4.0–6.5 cut to the circle closing · shove ·
6.5–8.5 cut to close-up · 8.5–10.0 rose falls · 10.0–11.5 shoe crushes petals · 11.5–12.0 door shuts`.
That's ~7 separate shots' worth of content in one 12s clip. The model (HappyHorse/Seedance R2V) can't
render that many distinct subjects/cuts/actions coherently in one generation → muddy, overloaded output
(and it strains the 6-panel motion board guide too).

## Root cause
`buildStoryboardScenePrompts` actively pushes density:
- "Aim for the FEWEST shots that tell the scene well — **prefer one rich timecoded shot** over several thin ones."
- The CRITICAL block encourages putting rapid pacing **inside one shot's videoPrompt as a TIMECODED cut-list**.
Together these make the model fold a whole scene's blocking into a single over-dense shot. The motion board
(`toPanels()` → up to 6 panels) then faithfully reflects that overload.

## Options (decide later)
1. **Cap internal density per shot** (prompt tune): in `buildStoryboardScenePrompts`, limit a shot to ~2–3
   internal beats / cut-points; if a scene needs more action, split it into MORE shots (each one coherent
   movement). Trades the "one rich shot" bias for renderability. Likely the highest-leverage fix.
2. **Reduce motion complexity** for the videoPrompt — fewer simultaneous subjects/camera moves per segment;
   let each shot carry one clear action.
3. **Fit shots to the motion board** (and vice-versa) — keep a shot's distinct poses ≤ a small N so the board
   isn't 6 wildly different panels; align shot length to the action it can actually hold.
4. **Lower the per-shot duration ceiling** for dense scenes so the model isn't asked to sustain 12–15s of
   constant cutting.

## Recommendation
Start with **#1 (cap internal beats per shot, prefer more shots for busy scenes)** — it addresses the root
(over-dense single shots) and naturally fixes the motion-board overload. Validate on a busy scene before/after.
Pairs with the already-shipped low-arousal tempo fix (long held shots for quiet beats) — this is the opposite
end (don't over-pack high-action beats either).
