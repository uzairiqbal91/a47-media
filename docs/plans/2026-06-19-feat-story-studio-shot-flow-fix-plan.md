---
title: "Story Studio — fix abrupt cuts / shot flow (4 improvements)"
type: feat
status: active
date: 2026-06-19
---

# Story Studio — fix abrupt cuts & make the story flow

## Problem (from the "Robot and a man" audit)

Rendered episodes feel choppy: significant gaps between shots, abrupt cuts, the
story doesn't follow. Audit of the actual `Robot and a man` episode (6 scenes, 16
shots) surfaced two architectural causes + two quality causes:

1. **Continuation never ran.** All 16 shots rendered on `happyhorse-1.0-r2v`,
   which **cannot do first+last-frame chaining** (DashScope rejects `last_frame`).
   Every shot the storyboard marked `continuous` (1.2, 1.3, 2.2, 3.2, 4.2, 5.3,
   6.1) or `match_cut` (5.2, 6.2) was rendered as an independent clip — the Phase
   1–3 chaining machinery is a **no-op on HappyHorse**, and there is no warning
   that picking HappyHorse disables continuity.
2. **The narration is never in the video.** `scriptText` (the spoken voiceover
   that carries the plot) is export-only ("clips are silent until M2",
   `episode-export.ts`). The only audio is HappyHorse's per-clip ambient/SFX,
   which starts/stops at every cut. There is no narration thread tying shots
   together → the story "doesn't follow."
3. **Keyframes don't bridge the seam + over-fragmentation.** `continuity_anchor`
   only enforces "same scene look," not "begin where the previous shot's motion
   ended"; the LLM made 16 short shots (many 5–7s) over a build that jumps
   escalation→payoff→escalation (VIN hook ordering, not a smooth dramatic build).
4. **Sequence player hard-cuts.** No crossfade, audio restarts each clip.

Related: `docs/plans/2026-06-18-feat-story-studio-shot-continuation-plan.md`
(the continuation machinery this plan makes actually *apply*).

---

## Fix 1 — Real continuation on HappyHorse (research-revised)

**Research finding (2026-06-19):** "HappyHorse can't continue" was only true for
first+last *interpolation* (FLF2V). The industry solves shot-to-shot continuity
three ways, and **two work natively on HappyHorse**:

1. **Last-frame handoff (the universal standard):** render shot N, extract its
   FINAL frame, and feed it as shot N+1's first frame via HappyHorse **i2v** (which
   uses the image as the start frame). N+1 begins on N's exact last frame → invisible
   seam, and identity is preserved (the boundary frame already contains the
   characters). This is how Hailuo, LTX, Envato VideoGen, Veo3 narrative-chaining,
   and Kling all "extend." Needs last-frame extraction (check the provider
   file-extraction API first — avoids ffmpeg on Vercel).
2. **HappyHorse Video Extend** — ❌ **TESTED 2026-06-19, NOT AVAILABLE on DashScope.**
   The only edit/extend model id that exists on our account is
   `happyhorse-1.0-video-edit` (input shape `input.media:[{type:'video'}]`; the
   `-video-extend`/`-extend` ids return InvalidParameter). A live test fed it a 15s
   clip + a "continue seamlessly" prompt: output was **15s (same length, ignored
   `duration`)** and its **first frame was a different composition** from the input's
   last frame — i.e. it **re-generates/edits a same-length clip, it does NOT append a
   continuation**. Using it for a `continuous` seam would make the jump worse.
   WaveSpeed's "video-extend" is their own wrapper, not a DashScope capability.
   (Probe script: `scripts/test-happyhorse-extend.mjs`.)
3. **First+last interpolation (FLF2V)** — Seedance 2.0 / Wan 2.7 (what we already
   built). Best for `match_cut`, where N+1 is a *different* planned composition.

**How TopView (the reference product) does it:** not per-clip tricks — it
front-loads visual anchors (character + scene references, approved storyboard
keyframes, the Canvas) so consistency is baked in BEFORE generation, then feeds
Seedance 2.0 the storyboard keyframes + **explicit transition instructions**
(dissolves, position continuity). We already have references + approved keyframes;
we under-use the transition signal and don't chain at all.

**Revised approach (post-test — extend is out, so last-frame handoff is the
HappyHorse path):**
- `continuous` on a HappyHorse (character) shot → **last-frame handoff**: render
  shot N on HappyHorse R2V, extract N's **real final frame**, and submit shot N+1 as
  HappyHorse **i2v** with that frame as `first_frame` (+ N+1's motion prompt). N+1
  begins on N's exact last pixels → invisible seam; identity holds because the
  boundary frame already contains the characters. (Tradeoff: N+1 is i2v, not R2V —
  single conditioning frame instead of multi-ref, but that frame IS the characters.)
- `match_cut` → FLF on Seedance/Wan (two distinct keyframes) — already built.
- `cut` → independent render (unchanged).
- HappyHorse `video-edit`/extend is NOT used for continuity (tested — see above).

**Last frame: EXTRACT the real frame, do NOT generate it.** A generated still (like
our match_cut `end_keyframe` from `end_image_prompt`) is an *approximation* and
won't match the clip's actual final pixels → it would still jump. Seamless handoff
needs the true last frame. Extraction options, best-fit first:
  1. **Client-side canvas capture** — REUSE the existing swap-frame mechanism
     (`capture-frame.ts`: seek the `<video>` to the end, draw to `<canvas>`, export
     JPEG, upload). No ffmpeg, no Vercel binary, already proven. Fits the
     interactive keyframe step.
  2. **VPS worker ffmpeg** — for fully-automatic server-side chaining (the drain
     cron can't run a browser canvas). Vercel serverless has **no ffmpeg**.
  3. **Provider file-extraction API** — probe DashScope/BytePlus for a
     video→frame endpoint (avoids ffmpeg) before building #2.
  (Generation via GPT Image / Seedream is only correct for `match_cut`, where a
  *new* composition is intended — never for a seamless `continuous` handoff.)

**New dependencies:** ensure HappyHorse **i2v** accepts the extracted frame as
`first_frame` (it does — `requiresImage`); `submit-shot-render.ts` continuous branch
routes N+1 to i2v with the handoff frame; wire last-frame capture (client-side
first).

**Files:** `src/lib/story-studio/model-routing.ts`, `src/lib/ai/dashscope-video-provider.ts`,
`src/lib/ai/ai-video-models.ts`, `src/lib/story-studio/submit-shot-render.ts`,
`Step6Shots.tsx` + `canvas/StoryInspector.tsx` (note that `continuous` extends the
previous shot).

**Migration:** none (`transition`, `render_model` already exist).

**Acceptance:** a `continuous` HappyHorse shot visibly continues from the previous
shot (Video Extend or last-frame handoff) with character likeness intact; `match_cut`
uses FLF; `cut` unchanged.

**Sources:** WaveSpeed "HappyHorse 1.0 Video Extend"
(wavespeed.ai/blog/posts/introducing-alibaba-happyhorse-1-0-video-extend-on-wavespeedai),
Runware HappyHorse-1.0 docs (runware.ai/docs/models/alibaba-happyhorse-1-0),
Hailuo/LTX/Envato video-extend guides, TopView Drama Studio (topview.ai/drama-studio).

---

## Fix 2 — Voiceover narration (the connective tissue)

**Why:** the story's narration is silent. Adding a spoken narration track is the
single biggest "make it follow" win.

**Decision — what voice (locked):**
- **Engine: Qwen3-TTS-Instruct-Flash (DashScope)** — multilingual (`language_type`
  follows `story_projects.language`, 14 langs), supports **tone instructions**,
  cheap, same DashScope key as the video models, already wired via
  `src/lib/audio/synthesize-audio.ts` + `src/lib/ai/tts-provider.ts` (Vercel-
  runnable, no ffmpeg needed to generate).
- **Voice: a single project-selectable dramatic narrator** (not per-character
  dialogue in v1). Reuse the `VoiceSelector` + `QWEN_TTS_VOICES` registry with a
  dramatic default.
- **Tone:** derive a per-project instruction from genre/sub-genre (revenge →
  "tense, gritty, building dread"; ceo_romance → "warm, intimate") and pass it to
  the instruct model.
- **Premium upgrade:** ElevenLabs `eleven_multilingual_v2` as an optional toggle
  (already integrated) — offer, don't default.

**Approach (two levels — ship 2a first):**
- **2a — Preview-level (cheap, ship first):** synthesize per-scene narration via
  `synthesizeAudio({ hostVoice })`, store the WAV in Supabase, and play it as **one
  continuous track in the in-sequence player**, synced to the clips. Pure Vercel +
  existing TTS path, no video muxing. Directly fixes "doesn't follow" in preview.
- **2b — Final stitched film via AGENT HANDOVER (no VPS — decided 2026-06-19):**
  the full crossfaded-with-narration cut is NOT rendered server-side. Instead the
  website generates a self-contained **agent-handover prompt** + manifest that the
  client runs on *their own laptop* with their own coding agent (Claude Code, etc.)
  — saving all VPS/ffmpeg compute cost. The handover contains:
  - **STEP 0 PREFLIGHT** — the agent checks `ffmpeg`/`ffprobe`/`curl` are installed
    and there's free disk; if missing, it STOPS with the OS-specific install command
    (`brew install ffmpeg` / `winget install Gyan.FFmpeg` / `apt install ffmpeg`) and
    only proceeds once present.
  - **Manifest** — ordered clip URLs (permanent Supabase) + per-scene narration WAV
    URLs (TTS'd server-side, cheap on Vercel+DashScope, then hosted) + durations +
    transitions + assembly params (720×1280, 24fps, 0.6s crossfade).
  - **Recipe** — download → per-scene stretch-to-narration (pad to exact length to
    kill tail-bleed) → crossfade segments → mix continuous narration → export
    `*_final.mp4`. (Per-shot sync is the higher-fidelity option.)
  Worked reference artifact built + validated for this episode:
  `scripts/poc-robotman.mjs` produced the assembled cut, and the handover doc was
  generated for "Robot and a man". So the only server cost is cheap TTS + hosting;
  the heavy ffmpeg stitch runs on the client. Implementation: a
  `GET /api/story-studio/episodes/[id]/handover` route that emits the filled prompt
  (download as `.md` / copy button in the finalize step).

**Files:** new `src/lib/story-studio/generate-narration.ts` (scene script →
`synthesizeAudio` → Supabase), `POST /api/story-studio/episodes/[id]/narration`,
voice picker in the creation dialog / wizard (reuse `VoiceSelector`),
`StorySequencePlayer.tsx` (continuous narration track synced to clip boundaries).

**Migration (hand-run by Ken):**
- `story_projects`: `narration_voice jsonb` (a `VoiceConfig`) — project-level voice.
- `story_scenes`: `narration_audio_url text`, `narration_storage_path text`,
  `narration_status text DEFAULT 'none'` — per-scene synthesized narration.

**Acceptance:** with a voice selected, the in-sequence player plays continuous
narration in the project's language over the clips; changing the script re-synthesizes.

---

## Fix 3 — Prompt changes for flow (storyboard + keyframes)

**Why:** even with chaining, fragmentation + non-bridging keyframes + VIN ordering
keep it choppy.

**Approach (prompt-only, `src/lib/ai/story-studio/prompts.ts`):**
- **Fewer, longer shots:** strengthen the storyboard bias toward ONE richer
  timecoded shot per beat (the LLM over-fragments despite the current hint) —
  fewer independent generations = fewer cuts.
- **Motion that lands on the next frame:** for a `continuous` shot, instruct shot
  N's `videoPrompt` to **end in the composition of N+1's opening frame**, and N+1's
  keyframe prompt to **"begin exactly where the previous shot's motion ended"**
  (today `continuity_anchor` only says "same scene, re-framed").
- **Dramatic-flow pass:** add a beat-ordering/continuity instruction so the VIN
  roles build smoothly (avoid escalation→payoff→escalation whiplash) while keeping
  the hook structure.

**Migration:** none.

**Acceptance:** new episodes generate fewer/longer shots; `continuous` seams read
as one continuous motion across the boundary; beat order builds rather than jumps.

---

## Fix 4 — Sequence player polish

**Why:** hard cuts + per-clip audio restart make even good clips feel gappy.

**Approach (`StorySequencePlayer.tsx`, client-only):**
- Short **crossfade** (video opacity + audio) between clips on auto-advance.
- With Fix 2a, a **single narration bed** plays continuously while clips advance,
  so audio no longer restarts per clip; duck/lower any per-clip ambient under it.

**Migration:** none.

**Acceptance:** auto-advance crossfades instead of hard-cutting; narration is
continuous across the whole sequence.

---

## Suggested order

1. **Fix 1** (seam routing + warning) — directly fixes the abrupt visual cuts; no migration.
2. **Fix 2a** (voiceover in the preview player) — fixes "doesn't follow"; needs the 2 migrations.
3. **Fix 3** (prompt tweaks) — compounding quality; no migration.
4. **Fix 4** (player crossfade/audio bed) — polish; no migration.
(2b muxed-into-video render is a separate later effort — needs ffmpeg on the VPS worker.)

## Migrations to hand-run (Fix 2 only)

```sql
ALTER TABLE story_projects ADD COLUMN IF NOT EXISTS narration_voice jsonb;
ALTER TABLE story_scenes
  ADD COLUMN IF NOT EXISTS narration_audio_url text,
  ADD COLUMN IF NOT EXISTS narration_storage_path text,
  ADD COLUMN IF NOT EXISTS narration_status text NOT NULL DEFAULT 'none'
    CHECK (narration_status IN ('none','generating','ready','failed'));
```

## Risks / tradeoffs

- **Identity vs continuity (Fix 1):** Seedance first+last drops `reference_image`,
  so character likeness on seam shots relies on the boundary keyframes (generated
  with refs). Verify likeness holds; if it drifts, surface a per-project
  "prioritize likeness vs seamless motion" choice.
- **Narration vs clip length (Fix 2):** scene narration must fit the scene's total
  clip duration; pace/trim or pad with silence (`interleaveWithSilence` already
  exists). Single narrator now; per-character dialogue is a later enhancement.
- **Cost:** Fix 1 shifts seam shots to Seedance (same per-second credit rate). Fix
  2 adds TTS cost (low on Qwen).

## Workflow constraints

- Story `story_*` migrations are **hand-run by Ken** in the Supabase SQL Editor —
  never `apply_migration`. Commit locally; the branch is `feat/story-studio-canvas`
  (PR #259 open to upstream main) — don't push/PR without Ken's go-ahead.
