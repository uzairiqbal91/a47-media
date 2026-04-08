# Brainstorm: Migrate Presenter I2V from OmniHuman to HeyGen Engine IV

**Date**: 2026-04-06
**Status**: Ready for planning
**Related**: `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-comparison.md`

## What We're Building

Replace BytePlus OmniHuman 1.5 with HeyGen Engine IV as the primary talking-head (I2V) generator in the video worker pipeline. OmniHuman stays as a fallback during transition, then gets removed once HeyGen is proven stable.

### Why HeyGen Engine IV

| Metric | HeyGen IV | OmniHuman | Improvement |
|--------|-----------|-----------|-------------|
| Cost | $0.10/s ($6/min) | $0.12/s ($7.20/min) | 17% cheaper |
| Speed | ~72s | ~251s | 3.5x faster |
| Resolution | 1080x1920 | 960x960 | Native portrait |
| Concurrency | Multiple | 1 max | No mutex needed |

HeyGen also has a simpler API (pure HTTP/JSON, no HMAC signing) and native 9:16 output matching our pipeline's target format.

## Key Decisions

### 1. Migration Strategy: HeyGen Primary + OmniHuman Fallback
- Default to HeyGen for all new jobs
- Fall back to OmniHuman if HeyGen returns an error or times out
- ENV var `PRESENTER_PROVIDER=heygen` (with `omnihuman` as override)
- Once stable, remove OmniHuman code entirely

### 2. Talking Photo Management: Pre-Upload
- Upload Ali and Aisha portraits to HeyGen once via upload API
- Store `talking_photo_id` per presenter in `presenters.ts`
- No per-job upload latency (~5s saved)
- New presenters need a one-time upload step

### 3. Audio Source: Keep Our TTS Pipeline
- Continue using ElevenLabs/DashScope for TTS
- Pass audio URL to HeyGen via `voice: { type: 'audio', audio_url: '...' }`
- Preserves voice consistency across all video modes
- The `replaceAudio()` step in scene-processor may be simplified since HeyGen uses our audio directly (unlike OmniHuman which generates its own and we discard it)

### 4. File Structure: New Pipeline Module
- Create `worker/pipeline/heygen.ts` — clean module matching omnihuman.ts interface
- Keep `worker/scripts/heygen-client.ts` as standalone test script
- Shared interface: `generatePresenterVideo(params) → { videoUrl, elapsedMs }`

### 5. Resolution: 1080x1920 Native
- HeyGen outputs exactly what the pipeline needs (9:16 portrait)
- No more working around OmniHuman's 960x960 square output
- Downstream FFmpeg concat/overlay steps already expect vertical video

## Architecture

### Current Flow (OmniHuman)
```
TTS audio → upload to Supabase (public URL)
Portrait URL (Supabase) + Audio URL → OmniHuman API
                                       ↓ (poll ~251s)
                                    960x960 video
                                       ↓
                              Download + trim duration
                                       ↓
                              replaceAudio() (discard OmniHuman audio)
                                       ↓
                              Normalize + concat with B-roll
```

### New Flow (HeyGen)
```
TTS audio → upload to Supabase (public URL)
talking_photo_id + Audio URL → HeyGen /v2/video/generate
                                ↓ (poll ~72s)
                             1080x1920 video (with our audio baked in)
                                ↓
                             Download + trim duration
                                ↓
                             replaceAudio() may be skippable
                                ↓
                             Normalize + concat with B-roll
```

### Key Simplifications
- **No HMAC signing** — simple `x-api-key` header
- **No concurrency mutex** — HeyGen supports parallel requests
- **No orphan task detection** — no 1-task limit to manage
- **No audio replacement** — HeyGen uses our audio directly (verify quality first)
- **Native resolution** — no square-to-portrait concerns

## Files to Change

| File | Change |
|------|--------|
| `worker/pipeline/heygen.ts` | **NEW** — HeyGen I2V module |
| `worker/scene-processor.ts` | Swap `generateOmniHuman()` → `generatePresenterVideo()` with fallback |
| `worker/presenters.ts` | Add `heygenPhotoId` field per presenter |
| `worker/server.ts` | Read `PRESENTER_PROVIDER` env var |
| `.env` / Vercel env | Add `HEYGEN_API_KEY`, `PRESENTER_PROVIDER` |

## ENV Variables

```bash
HEYGEN_API_KEY=...              # HeyGen API key
PRESENTER_PROVIDER=heygen       # heygen | omnihuman (default: heygen)
```

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| HeyGen API downtime | OmniHuman fallback |
| Audio sync quality differs | Test with real TTS clips before full rollout |
| Talking photo upload fails | Pre-upload + verify IDs before deploying |
| HeyGen rate limits | Monitor, no hard limit known (unlike OmniHuman's 1) |
| replaceAudio() skip breaks captions | Test Whisper timestamps on HeyGen output first |

## Open Questions

_None — all resolved during brainstorm._

## Resolved Questions

1. **Migration scope?** → HeyGen primary, OmniHuman fallback, eventual removal
2. **Photo upload strategy?** → Pre-upload once, store IDs in config
3. **Audio handling?** → Keep our TTS, pass URL to HeyGen
4. **File location?** → New `worker/pipeline/heygen.ts`
5. **Resolution concerns?** → 1080x1920 is exactly what we want
