# Video Pipeline (VPS Worker)

Reference for the VPS-based video generation pipeline. For general architecture, see [ARCHITECTURE.md](./ARCHITECTURE.md).

**Last Updated**: March 5, 2026

---

## Key Files

| File | Purpose |
|------|---------|
| `worker/server.ts` | Express server, job queue, FFmpeg pipeline |
| `worker/script-expander.ts` | AI expands storyboard beats into scene instructions |
| `worker/scene-processor.ts` | TTS + I2V/T2I per scene (presenter/voiceover/kinetic modes) |
| `worker/pipeline/clip-acquirer.ts` | B-roll acquisition (YouTube, Pexels, T2I+Ken Burns), 720x1280 normalization |
| `worker/pipeline/smart-timestamp.ts` | AI timestamp selection cascade (transcript, fixed fallback) |
| `worker/pipeline/clip-scorer.ts` | Claude Haiku vision scoring of B-roll candidates |
| `worker/pipeline/visual-orchestrator.ts` | Claude Sonnet narrative-aware B-roll query generation |
| `worker/pipeline/omnihuman.ts` | BytePlus OmniHuman 1.5 API client |
| `worker/pipeline/tts.ts` | TTS synthesis with multi-model routing |
| `worker/pipeline/byteplus-signer.ts` | HMAC-SHA256 request signing for BytePlus |
| `worker/timing-orchestrator.ts` | Master timeline: scene offsets, whisper word chunks, A/V sync |
| `worker/pipeline/whisper.ts` | Whisper.cpp word-level timestamps for captions |
| `worker/remotion/MasterComposition.tsx` | Unified overlay renderer |
| `worker/remotion/components/` | TitleCard (DISABLED), LowerThird, CaptionBlock, DataCard, TikTokCaption, LogoBug |
| `worker/presenters.ts` | Presenter configs (hardcoded Ali/Aisha + DB-driven) |

---

## Critical Gotchas

### FFmpeg
- **`-shortest` is unreliable**: Never use with `-c:v copy`. Use explicit `trimToExactDuration()` (FFmpeg `-t` flag). See `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`.
- **B-roll trimming**: B-roll concat is explicitly trimmed to TTS audio duration BEFORE `replaceAudio()` in both presenter and voiceover modes.
- **A/V sync**: All timing goes through `timing-orchestrator.ts` -- never accumulate offsets manually. FFmpeg requires `setpts=PTS-STARTPTS` on both video+audio filters.
- **On-cam audio replacement**: I2V generates its own audio. `replaceAudio(i2vVideo, ttsOncamAudio)` called BEFORE normalizing.
- **720x1280 normalization**: `normalizeOnly()` forces `scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black`.
- **Crossfade transitions**: `xfadeConcat()` uses `xfade` (video) + `acrossfade` (audio) with 0.4s dissolve. Falls back to hard-cut if clips <0.1s. Used for presenter/voiceover; kinetic uses hard-cut.

### OmniHuman 1.5
- BytePlus audio-driven talking head: static portrait + TTS audio into lip-synced video with gestures.
- **Concurrency**: 1 concurrent request (async mutex). Per-scene independent generation.
- **Timeout**: `DEFAULT_TIMEOUT_MS = 600_000` (10 min). Was 3 min -- client timeout created orphaned tasks blocking concurrency for hours. See `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`.

### Presenter Selection
- User picks avatar, background, voice in Step 3.
- Data flow: `runs` table (presenter_id, background_id, voice_name) -> content route joins `presenters`+`presenter_backgrounds`+`presenter_composites` -> `presenterConfig` payload -> VPS worker.
- Fallback: Ali + Voice Design voice if no presenter selected.

### TTS Voice Routing
- `worker/pipeline/tts.ts` auto-detects from ID prefix: `qwen-tts-vd-*` -> Voice Design (no instructions), `clone:*` -> clone, flash-only set -> flash, else -> instruct with delivery instructions.
- `name` column in `tts_voices` IS the DashScope voice ID.

### B-roll Clip Acquisition
- **Fallback chain**: GCP proxy search+download -> Pexels API -> T2I+Ken Burns.
- **GCP YouTube Proxy** (`a47-yt-proxy`): Express on `136.113.202.246:3200`, PM2, Bearer auth. Firewall: TCP 3200 from `72.62.254.27/32`. SSH: `gcloud compute ssh a47-yt-proxy --zone=us-central1-c`.
- **YouTube blocked from Hostinger**: yt-dlp downloads bot-blocked from `72.62.254.27`. Proxy required.
- **yt-dlp flags**: `--no-simulate` required with `--print`, `--js-runtimes node` required on VPS.
- **YouTube cookies**: `cookies.txt` at `/opt/a47-video-worker/cookies.txt` (Netscape format). `COOKIES_AVAILABLE` evaluated at module load -- restart PM2 after updating.
- **Smart timestamps**: 3-tier cascade: Tier 1 (caption-based via Haiku), Tier 2 (TODO), Tier 3 (fixed 5s). Tier 0 (Gemini) DISABLED -- hallucinated plausible reasoning but always returned 10s.
- **Timestamp-aware dedup**: `isSegmentUsed()` checks overlap with 1s tolerance. Allows reusing different segments of same video.
- **Clip scoring**: Title-match bonus (+0.10 for 1 keyword, +0.15 for 2+). Pexels/T2I clips with null titles skip bonus.
- **Visual orchestrator**: YouTube-friendly 3-6 word queries. Hybrid merge: entity queries at positions 0,2 + narrative at 1,3.
- **MAX_CANDIDATES**: 8 (bumped from 5).

### Scene Duration
- Minimum 7s per presenter scene (storyboard prompt enforced).
- On-cam 5s per scene (script expander).
- **Dynamic split**: `computeOnCamDuration()` -- 60/40 on-cam/b-roll, 3s min b-roll, 2s min on-cam.

### Remotion Overlays
- DataCard has self-contained dim overlay (45% opacity), fades in 6 frames before card.
- TitleCard is DISABLED.

### Concurrency & Deployment
- **Concurrency limit**: `content_outputs` max 3 concurrent `processing` jobs per publisher. Stale rows block new jobs -- update to `failed` in Supabase.
- **VPS deploy**: SCP can create nested `worker/worker/`. Always verify files on VPS.
- **Stale remotion/ directory**: NEVER use `cp -r remotion dist/`. Use explicit file copies from `worker/remotion/`. See `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md`.
- **CSP for video playback**: `next.config.js` includes `https://*.supabase.co` in `media-src`.

---

## Generation Flow

1. Select article -> lens -> angle -> Video format + video type (presenter/voiceover/kinetic)
2. Storyboard generates `video_structure` with scenes/beats
3. Content route fires-and-forgets to VPS worker (`POST /jobs`)
4. VPS worker: script expansion -> TTS -> OmniHuman I2V + clip acquisition (parallel) -> FFmpeg crossfade -> Remotion overlays -> upload
5. Frontend polls `content_outputs` for `video_status`, `video_progress`, `video_stage`
6. When complete: video player with download/open buttons
