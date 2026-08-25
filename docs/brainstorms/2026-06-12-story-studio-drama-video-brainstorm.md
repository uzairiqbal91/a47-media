# Story Studio — AI Drama/Story Video Generator (Brainstorm)

**Date:** 2026-06-12
**Status:** Draft
**References:** TopView Drama Studio (topview.ai/drama-studio), qme.ai (video-analysis concept only)

## What We're Building

A wizard-driven studio on the A47 platform that turns a story idea, brand brief, or
novel chapter into a finished multi-shot vertical (9:16) video episode:

1. **Input** — idea/script/novel chapter + genre picker (brand story / UGC ad / fictional drama),
   optionally reference videos ("winning TikToks") that the system analyzes for hooks,
   pacing, and visual patterns.
2. **Beat sheet & script** — LLM generates a structured beat sheet (narrative role,
   emotional intensity, duration per beat) then a full script with scene descriptions
   and dialogue. User edits/approves.
3. **Character & world bank** — persistent reference assets (character model, environment,
   style) generated once and locked, reused across every shot and across episodes in a series.
4. **Storyboard approval gate** — cheap image keyframes (Seedream / GPT Image 2) generated
   per shot and approved by the user *before* expensive video rendering.
5. **Shot rendering** — approved keyframes + reference assets → video clips via existing
   `/api/ai-videos` (Seedance 2.0, HappyHorse 1.0, Wan 2.7), credit-billed, queued.
6. **Episode assembly** — TTS voiceover, music, auto-captions, transitions; shots stitched
   into one continuous episode on the VPS video worker.
7. **Series support** — projects contain episodes sharing one character/world bank.

Target users: both existing A47 B2B clients (brand stories, ads, UGC) and creators
(fictional short drama), with equal weight — a genre picker up front routes to different
script engines, mirroring openaihack2's video-style router.

## Why This Approach (A: Port-and-compose on A47)

TopView's pipeline is structurally identical to infrastructure A47 already runs in
production: GPT Image 2 / Seedream keyframes → Seedance 2.0 clips, reference-image
conditioning, credit billing, per-user concurrency, queue. The differentiating work is
the script engine, reference-asset bank, and approval UX — not plumbing.

- **Single stack:** Next.js + Supabase; new tables `story_projects` → `episodes` →
  `scenes` → `shots`, plus `reference_assets`. RLS like every other A47 feature.
- **Port logic, not stack, from openaihack2/realtime-creative-studio:** previs clusters
  (Reference Model + Reference Environment locks), VIN narrative roles
  (open_loop / credibility / escalation / payoff injected into prompts), rough→production
  gating, style router, UGC hook engine — all become Next.js API routes + LLM calls.
  Convex and the voice agent are not carried over.
- **Reuse production rendering:** `/api/ai-images`, `/api/ai-videos`, credit RPCs,
  global queue, webhook/polling, reupload cron.
- **Episode assembly on the VPS video worker:** it already does TTS, whisper word-level
  captions, FFmpeg stitching, and Remotion overlays for news videos; add an
  episode-assembly job type.
- **Video analysis:** reuse the existing Gemini frame-analysis pattern
  (client-side frame capture → vision model) to extract hook/pacing/style patterns from
  uploaded reference videos; output feeds the beat-sheet and prompt stages.
- **ai-flow node editor stays parked:** the shot/scene data model is designed to be
  renderable as a graph later, so the canvas (from `feat/ai-flow-node-editor`,
  @xyflow/react) can become a power-user view in a future phase without remodeling.

Rejected: **B (graph-native)** — the branch's client-side serial orchestrator is wrong
for long episodic renders and would be rebuilt server-side anyway; doubles v1 effort.
**C (embed openaihack2)** — two production databases and awkward credits/RLS bridging
for a permanent Convex dependency.

## Key Decisions

- **Platform:** A47 (a47-newsroom-platform), new dashboard section.
- **UI paradigm:** wizard-first (TopView-style guided flow); node canvas deferred.
- **v1 scope:** core wizard **+ audio layer + episode assembly + video analysis +
  series support** — all in v1, sequenced internally (see open questions → phasing).
- **Audience:** brand content and fictional drama at equal weight via genre picker.
- **Consistency mechanism:** persistent reference assets conditioned into every
  image/video generation (openaihack2 previs pattern, promoted from per-shot to
  project-level bank).
- **Approval gates:** beat sheet → script → character bank → storyboard keyframes —
  each user-approved before the next (and most expensive) stage spends credits.
- **qme.ai takeaway:** only the video-analysis capability (analyze winning content →
  inform generation); the product itself is a Claude MCP connector, not a competitor.

## Resolved Questions

1. **Internal phasing:** M1 core wizard (idea→script→characters→storyboard→shots,
   clips downloadable) → M2 assembly + audio → M3 video analysis → M4 series.
   Each milestone independently usable.
2. **Human characters:** route character/person shots through **HappyHorse 1.0 R2V**
   (reference-person capable, same DashScope provider as Wan); Seedance 2.0 handles
   non-person shots (environments, action, objects). No lip-sync in v1 — dialogue is
   VO/narration over action. Model routing per shot based on whether a character
   reference is attached (the openaihack2 video-preview route already implements
   exactly this Seedance↔HappyHorse routing).
3. **Reference video ingestion:** file upload only in v1 (reuses the existing
   signed-URL upload-video endpoint). URL paste deferred.
4. **Naming & placement:** **Story Studio**, a new top-level dashboard section
   beside AI Images / AI Videos.

## Open Questions

(none — all resolved 2026-06-12)

## Out of Scope (v1)

- Node-canvas power mode (later phase; data model stays graph-compatible)
- Voice-agent director interface (openaihack2 pattern, not ported)
- Timeline-style manual editor; inpaint/relight/upscale (TopView Canvas features)
- Publishing/direct posting to TikTok/Reels
