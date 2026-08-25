---
title: "Story Studio final-assembly handover mis-buffers an un-narrated final scene"
category: logic-errors
date: 2026-06-22
tags: [story-studio, agent-handover, build-handover, narration, ffmpeg, time-stretch, off-by-subset, partial-data, tail-buffer, silent-ending]
components:
  - src/lib/story-studio/build-handover.ts
related_features: [story-studio, ai-videos]
symptom: "The agent-handover ffmpeg recipe has an undefined time-stretch target and a mis-placed lead-in/tail when the episode's final scene has no narration (silent ending, empty script_text, or failed TTS)"
root_cause: "Narration was gated globally (scenes.some(narrationUrl)) and the recipe identified the FIRST/LAST scene from the narration list — a partial subset — instead of the complete clip list, so an un-narrated final scene got no held-frame tail and un-narrated scenes had no stretch target"
related_docs:
  - docs/solutions/integration-issues/story-studio-shot-flow-continuation-narration-handover.md
  - docs/solutions/integration-issues/story-studio-video-url-cdn-expiry-resync.md
  - docs/plans/2026-06-19-feat-story-studio-shot-flow-fix-plan.md
---

# Story Studio handover mis-buffers an un-narrated final scene

## Symptom

Story Studio's "Finalize" step doesn't render the episode on a server — it emits a
markdown **agent-handover** prompt (built by `build-handover.ts`) that the user runs
locally with a coding agent + ffmpeg. The recipe time-stretches each scene's video to
its narration and adds a `0.7s` lead-in to the first scene and a `2s` held-frame tail to
the last scene so "the ending breathes."

When the episode's **final scene has no narration WAV**, the emitted recipe is broken:

- The instruction *"time-stretch the scene so its length = its narration"* has **no target**
  for that scene (there is no WAV).
- The buffer rule *"make the LAST scene's target = its narration + 2s tail"* is undefined —
  so the held-frame tail is silently dropped and the film ends abruptly.
- Because the FIRST/LAST scene were identified from the **narration table** (which only
  lists narrated scenes), the lead-in/tail could be applied to the wrong scene entirely —
  e.g. the last *narrated* scene rather than the actual last clip.

This is not a crash — the handover prompt still generates. It just encodes wrong/ambiguous
instructions, so the assembled film is mis-timed at the boundary.

### When the final scene legitimately has no narration

- A deliberately **silent/visual ending** — `generate-narration.ts` skips scenes with an
  empty `script_text` (`if (!scene.script_text?.trim()) continue`), leaving
  `narration_status: 'none'` and a null URL.
- The last scene's **TTS failed** (`narration_status: 'failed'`).
- Narration was generated for only **some** scenes.

## Root cause

Two coupled mistakes in `build-handover.ts`, both forms of "deriving a whole-set property
from a filtered subset":

1. **Global narration gate.** `const withNarration = scenes.some(s => s.narrationUrl)`
   flipped the *entire* narration codepath on if **any** scene had a WAV. The recipe then
   told the agent to stretch **every** scene to "its narration" — including scenes that have
   none.

2. **First/last scene taken from the narration list.** The lead-in and tail were described
   against "the FIRST scene" / "the LAST scene" as understood from the **narration table**,
   which only contains narrated scenes. When the true first/last clip is un-narrated, the
   buffers land on the wrong segment.

The complete, authoritative ordering is the **clip list** (`shots`, which are the rendered
videos). The narration list is always a potentially-partial subset of it.

## Solution

Make narration handling **per-scene**, and key first/last off **clip order**, not the
narration list.

### Before

```ts
const out = `${slug(projectName)}_final.mp4`
const withNarration = scenes.some(s => s.narrationUrl)

const clipRows = shots.map((s, i) => /* ... */).join('\n')

const narrRows = scenes
  .filter(s => s.narrationUrl)
  .map(s => `| ${s.sceneNumber} | ${s.narrationUrl} |`)
  .join('\n')
```

Recipe step 2 (excerpt):

```text
Then time-stretch the scene with setpts=(target/rawDuration)*PTS (video only, -an) so its
length = its narration. Buffers: make the FIRST scene's target = its narration + 0.7s
(lead-in) and the LAST scene's target = its narration + 2s (tail) by holding the last frame
(tpad); middle scenes = exactly their narration.
```

### After

```ts
const out = `${slug(projectName)}_final.mp4`

// First/last scene are defined by CLIP ORDER (the complete rendered set) —
// NEVER by the narration list, which may be partial: a deliberately silent
// ending scene, an empty script_text, or a failed TTS leaves a scene with no
// WAV. Keying the lead-in/tail off the narration list mis-buffers those cases.
const sceneOrder = Array.from(new Set(shots.map(s => s.sceneNumber)))
const firstScene = sceneOrder[0]
const lastScene = sceneOrder[sceneOrder.length - 1]

// Only narrated scenes that actually have clips matter for assembly.
const narrationByScene = new Map(
  scenes
    .filter(s => s.narrationUrl && sceneOrder.includes(s.sceneNumber))
    .map(s => [s.sceneNumber, s.narrationUrl as string] as [number, string]),
)
const withNarration = narrationByScene.size > 0
const firstNarrated = narrationByScene.has(firstScene)
const lastNarrated = narrationByScene.has(lastScene)

// Buffer rules keyed off clip order, robust to an un-narrated first/last scene.
const firstBuffer = firstNarrated
  ? `the FIRST scene (Scene ${firstScene}) target = its narration + ${leadIn}s (lead-in)`
  : `the FIRST scene (Scene ${firstScene}) has no narration — leave it at natural length (no lead-in; narration starts at the first narrated scene)`
const lastBuffer = lastNarrated
  ? `the LAST scene (Scene ${lastScene}) target = its narration + ${tail}s (tail) by holding the last frame (\`tpad\`)`
  : `the LAST scene (Scene ${lastScene}) has no narration — leave it at natural length, then append a ${tail}s hold of its last frame (\`tpad\`) so the ending breathes`
```

Recipe step 2 now distinguishes narrated vs un-narrated scenes and uses the precomputed
buffer strings:

```text
Then set each scene's length: scenes that HAVE a narration WAV (see the table above) get
time-stretched with setpts=(target/rawDuration)*PTS (video only, -an) so the segment = that
WAV's length; scenes with NO WAV keep their natural length (do NOT stretch them).
Buffers (by clip order): {firstBuffer}; {lastBuffer}; every other narrated scene = exactly
its narration.
```

The narration **table** and **step 4** (audio placement) were also filtered to scenes that
have *both* a WAV and a clip, and the table is labelled so the agent treats unlisted scenes
as intentionally silent rather than missing files.

### Result

- An un-narrated final scene still gets its `2s` held-frame tail (appended, not stretched).
- Un-narrated scenes play at natural length with no stretch and no voice.
- The lead-in/tail always land on the real first/last clip.
- Fully-narrated episodes are unchanged.

`tsc --noEmit` clean. Pure string-builder change — no I/O, no schema change.

## Prevention

- **Never derive a whole-set property (first, last, "for each") from a filtered subset.**
  If `shots` is the complete ordered set, compute ordering/first/last from `shots`, then look
  up per-item attributes (narration, etc.) in a `Map`. Do not iterate the filtered list and
  assume it represents the whole.
- **Don't reintroduce a global `scenes.some(narrationUrl)` gate** in `build-handover.ts`.
  Narration is per-scene; the gate must be `narrationByScene.has(sceneNumber)`, and "is there
  any narration at all" is `narrationByScene.size > 0`.
- **Partial data is the normal case here**, not an edge case: silent endings and per-scene
  TTS failure are expected (`generate-narration.ts` marks scenes `failed`/`none`
  individually). Any consumer of `narration_*` must tolerate a sparse set.
- **Regression check** when touching the handover recipe: an episode with (a) all scenes
  narrated, (b) only the last scene un-narrated, (c) only the first scene un-narrated, and
  (d) zero narration should all produce a coherent recipe — the last clip always ends with a
  hold, the first never starts narration on frame 1.

## Related

- [Story Studio shot flow: continuation + narration + handover](../integration-issues/story-studio-shot-flow-continuation-narration-handover.md) — the parent design this builder serves (hard cuts, lead-in/tail mechanics, why narration is the "connective tissue").
- [Story Studio video URL CDN-expiry re-sync](../integration-issues/story-studio-video-url-cdn-expiry-resync.md) — another "denormalized/partial copy drifts from the source of truth" trap in the same feature.
- Plan: `docs/plans/2026-06-19-feat-story-studio-shot-flow-fix-plan.md`.
