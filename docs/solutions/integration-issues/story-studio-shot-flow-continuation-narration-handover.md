---
title: "Story Studio episodes feel choppy — flow comes from narration + hard cuts, not model chaining"
category: integration-issues
date: 2026-06-19
tags: [story-studio, video, continuation, narration, tts, qwen-tts, happyhorse, dashscope, ffmpeg, agent-handover, crossfade, audio]
components:
  - src/lib/story-studio/generate-narration.ts
  - src/lib/story-studio/build-handover.ts
  - src/app/api/story-studio/episodes/[id]/narration/route.ts
  - src/app/api/story-studio/episodes/[id]/handover/route.ts
  - src/components/story-studio/NarrationPanel.tsx
related_features: [story-studio, ai-videos]
symptom: "Assembled episode has abrupt cuts, shots don't flow, and the story 'doesn't follow'"
root_cause: "Shots are independent generations with no audio thread; crossfades ghost dissimilar shots; the narration script was never voiced; and HappyHorse (the auto-routed model) can't chain clips"
related_docs:
  - docs/plans/2026-06-19-feat-story-studio-shot-flow-fix-plan.md
  - docs/plans/2026-06-18-feat-story-studio-shot-continuation-plan.md
  - docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md
  - docs/solutions/integration-issues/story-studio-video-url-cdn-expiry-resync.md
  - docs/solutions/performance-issues/ai-video-immediate-cdn-serve-background-reupload.md
---

# Story Studio episodes feel choppy — flow comes from narration + hard cuts

## Symptom

Watching an assembled Story Studio episode (case study: "Robot and a man", 6 scenes
/ 14 shots): **significant gaps between shots, abrupt cuts, the story "doesn't
follow."** A crossfaded preview made it worse — two shots visibly **ghosted /
intertwined** during the dissolve.

## Investigation & root causes

Audit of the real episode rows surfaced four distinct causes (full audit in the
flow-fix plan):

1. **No audio thread.** The per-scene `script_text` (the narration that carries
   the plot) was **never voiced** — `episode-export` literally said "clips are
   silent until M2." The only audio was each clip's own ambient/SFX, which
   restarts at every cut. With nothing connecting the shots, the story can't
   "follow." **This is the biggest cause.**
2. **Continuation never ran.** Every shot rendered on `happyhorse-1.0-r2v` (the
   auto-route for shots with character refs), which **can't do first+last-frame
   chaining**, so the `continuous`/`match_cut` machinery was a no-op.
3. **Crossfades ghost dissimilar shots.** A cross-dissolve blends both clips during
   the transition — fine between similar frames, muddy "intertwining" between the
   different shots of a drama.
4. **Audio ran frame-1 → last-frame** with no breathing room (felt crammed, ending
   cut off mid-sentence).

### What did NOT work / dead ends (tested, not assumed)

- **HappyHorse "Video Extend" is not a DashScope capability.** WaveSpeed/Runware
  advertise a HappyHorse "video-extend", but on our DashScope account the only
  edit model is `happyhorse-1.0-video-edit` (input shape `input.media:[{type:'video'}]`).
  A live test fed it a 15s clip + "continue seamlessly": output was **15s (same
  length, `duration` ignored)** and its first frame was a *different composition* —
  it **re-generates/edits a same-length clip, it does NOT append a continuation.**
  Using it for a seam would worsen the cut. (Probe: `scripts/test-happyhorse-extend.mjs`.)
- **First+last interpolation (FLF2V)** works on Seedance/Wan but NOT HappyHorse
  (DashScope i2v media is `first_frame`-only) — so it can't keep HappyHorse's
  character identity on a seam. See the continuation plan.

## The fix (what actually makes it flow)

Frame-perfect model chaining is **not** required. Real short-dramas cut constantly
and still flow — because **continuous audio carries the flow**. The shipped fix:

### 1. Voiceover narration (the connective tissue)
`generate-narration.ts` → `POST /episodes/[id]/narration`: TTS each scene's
`script_text` with **Qwen3-TTS-Instruct** (DashScope), genre-toned (`narrationTone()`),
in the project `language`; upload the WAV to Supabase and stamp
`narration_audio_url`/`narration_status` on the scene. Runs on Vercel (cheap TTS +
upload — no VPS). Project-level voice = `story_projects.narration_voice` (default
Vincent — "raspy, grand narratives").

```ts
// upload via the supabase-js client — the sb_secret_ key works here.
// (raw-fetch storage REST with that key returns "Invalid Compact JWS" unless you
//  also send an `apikey` header.)
await serviceClient.storage.from('ai_videos')
  .upload(`${userId}/story-narration/${sceneId}.wav`, Buffer.from(audioBuffer),
          { contentType: 'audio/wav', upsert: true })
```

### 2. Assembly recipe: hard cuts + buffers (NOT crossfades)
- **HARD CUTS** between scenes — the narration bridges them. (Optional 0.25s
  dip-to-black for polish; never a cross-dissolve → no ghosting.)
- Time-stretch each scene's video to **exactly** its narration length (kills the
  ~0.3s tail-bleed where the voice ran past the cut).
- **0.7s lead-in** (visuals before the voice), **2s tail** (hold the last frame so
  the ending breathes), **0.3s audio fade in/out**.
- ffmpeg gotcha found while building: `tpad` chained after `setpts` inside
  `-filter_complex` silently no-op'd; a dedicated second `-vf "tpad=...:mode=clone"`
  pass works. Use `tpad=start_duration/stop_duration` with `start_mode/stop_mode=clone`
  to hold a frame.

### 3. Final stitch = client-side AGENT HANDOVER (no VPS)
`GET /episodes/[id]/handover` (`build-handover.ts`) emits a **per-episode markdown
prompt** the client runs on their own laptop with a coding agent (Claude Code /
Codex) + ffmpeg. It contains a **STEP-0 preflight** (checks `ffmpeg`/`ffprobe`/`curl`
+ OS install commands), ordered clip URLs, per-scene narration URLs, and the recipe
above. Only cheap TTS + hosting are server-side; the heavy ffmpeg stitch is the
client's compute → zero VPS cost. UI: `NarrationPanel` → "Preview & copy prompt".

### 4. Optional, for true seamless continuous shots
**Last-frame handoff** (the industry standard — Hailuo/LTX/Veo3/Kling all do this):
render shot N, **extract its real final frame**, feed it as N+1's i2v `first_frame`.
Identity holds (the boundary frame contains the characters). **Extract** the frame
(client-side `<canvas>` like swap-frame, or a provider frame API) — never **generate**
an approximation (it won't match the real pixels → still jumps; generation is only
right for a deliberate `match_cut`).

## Prevention / rules of thumb

- **Audio is the flow, not video chaining.** Before reaching for frame-perfect
  continuation, add continuous narration + a music bed — it fixes "doesn't follow"
  for a fraction of the effort and works on any model.
- **Never cross-dissolve dissimilar shots.** Default to hard cuts; the dissolve is
  only for visually-matched frames.
- **Verify provider capabilities with a live probe before designing on them** —
  "video extend" / "first-last" claims on third-party wrappers (WaveSpeed/Runware)
  do not guarantee the same on DashScope. Two findings this project (FLF2V, extend)
  came from one-off probe scripts, not docs.
- **Give voiceover breathing room** — lead-in + tail + fades; never run audio
  frame-1 → last-frame.
- **For laptop/agent assembly, always preflight the toolchain** (ffmpeg/ffprobe)
  with OS-specific install commands before attempting the stitch.
- **Extract real frames, don't generate them**, for any seamless handoff.

## Related
- `docs/plans/2026-06-19-feat-story-studio-shot-flow-fix-plan.md` — the audit + 4-fix plan (with the tested HappyHorse-extend correction).
- `docs/plans/2026-06-18-feat-story-studio-shot-continuation-plan.md` — first+last chaining on Seedance/Wan, match_cut.
- `docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md` — HappyHorse routing + constraints.
- `docs/solutions/integration-issues/story-studio-video-url-cdn-expiry-resync.md` — why clip URLs must be permanent before handover.
- `docs/solutions/performance-issues/ai-video-immediate-cdn-serve-background-reupload.md` — the two-phase CDN→Supabase serve.
