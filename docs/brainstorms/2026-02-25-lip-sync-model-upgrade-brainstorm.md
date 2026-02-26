# Lip Sync Model Upgrade — BytePlus ModelArk & Alternatives

**Date**: February 25, 2026
**Status**: Brainstorm complete
**Related**: `docs/brainstorms/2026-02-24-i2v-lip-sync-drift-brainstorm.md`

---

## What We're Building

An upgrade to the on-cam presenter lip sync quality in the video pipeline. The current `wan2.6-i2v` model (DashScope) produces inconsistent lip sync with >1s drift — the mouth movements are baked into the video frames and can't be fixed in post. We need either a better model or a post-processing step.

## Constraints

- **Hardware**: Single-core CPU VPS (Hostinger), no GPU — all heavy compute must be API-based
- **Budget**: Quality over cost — willing to pay more per second if sync is noticeably better
- **Latency**: Must not add significant time — current pipeline is already 6-8 min per video
- **On-cam duration**: Stays at 3 seconds per scene
- **Pipeline**: Node.js/TypeScript worker on VPS, async polling pattern (submit → poll → download)

## Current State

| Aspect | Current (wan2.6-i2v) |
|--------|---------------------|
| Model | DashScope wan2.6-i2v |
| Input | Static image + audio URL + prompt |
| Output | 720p video with baked-in lip sync |
| Cost | $0.10/sec ($0.30 per 3s clip) |
| Latency | ~30-60s async polling |
| Lip sync quality | Poor — >1s drift, inconsistent direction |
| Pipeline step | Step 4 in `processPresenterScene()` |

## Approach 1: Replace wan2.6-i2v with OmniHuman 1.5 (Recommended)

**Replace the entire I2V step** with BytePlus OmniHuman 1.5, a model purpose-built for audio-driven talking head generation with film-grade lip sync.

### How It Works

OmniHuman 1.5 takes the same inputs our pipeline already provides:
- **Static portrait image** (presenter composite — already generated)
- **Audio file** (TTS WAV — already generated)
- Outputs a video with accurate lip sync, facial expressions, and natural head movement

This is a **direct drop-in replacement** for `generateI2V()` — same inputs, same outputs, better sync.

### Specs

| Aspect | OmniHuman 1.5 |
|--------|---------------|
| Provider | BytePlus (ByteDance) |
| Input | Image (any size under 4096x4096) + audio (mp3/wav/m4a/aac, max 30s) |
| Output | Video with lip sync, emotion, head movement |
| Resolutions | 720p (up to 60s audio), 1080p (up to 30s) |
| Aspect ratios | 9:16, 1:1, 16:9 |
| Lip sync accuracy | ~96% (frame-by-frame tested, vs ~85% industry average) |
| Processing time | ~2.5-5 min for longer clips; ~60s estimated for 3s clip |
| Pricing (direct BytePlus) | $0.12/sec ($0.36 per 3s clip) |
| Pricing (via fal.ai) | ~$0.04/sec ($0.12 per 3s clip) |
| API pattern | POST to create task → poll for completion (same as DashScope) |
| Concurrency | 1 (direct BytePlus), higher via fal.ai |

### Pros

- **Purpose-built for talking heads** — lip sync is the primary feature, not a side effect
- **96% lip sync accuracy** — huge improvement over wan2.6-i2v's inconsistent results
- **Drop-in replacement** — same input/output pattern, minimal pipeline changes
- **Emotional expression** — analyzes prosody and emotion, not just mouth shapes
- **No GPU needed** — API-based, runs on BytePlus infrastructure
- **Multiple providers** — available via BytePlus direct, fal.ai, Replicate, AIML API

### Cons

- **Processing time uncertainty** — 60s for a 3s clip is optimistic; could be 2-3 min
- **Concurrency limit of 1** on direct BytePlus API (fal.ai may be better)
- **Different API format** — need to write a new client (not DashScope compatible)
- **4% failure rate** — some generations need retry (especially fast movements)
- **Cost increase** — $0.12/sec vs $0.10/sec (marginal, ~$0.06 more per clip)

### Pipeline Change

```
BEFORE: generateI2V(client, poller, { prompt, imgUrl, audioUrl, duration })
AFTER:  generateOmniHuman(omniClient, { imageUrl, audioUrl, resolution: '720p' })
```

Replace `pipeline/i2v.ts` internals. The `scene-processor.ts` call site barely changes.

## Approach 2: Post-Process with Dedicated Lip Sync API

**Keep wan2.6-i2v** for natural head/body movement, then apply a **video-to-video lip sync model** to correct the mouth region.

### How It Works

1. Generate I2V video as today (gets natural movement, bad lip sync)
2. Send that video + original TTS audio to a lip sync correction API
3. Get back video with corrected mouth movements

### Candidate Models

| Model | Provider | Price/sec | Quality | Notes |
|-------|----------|-----------|---------|-------|
| Sync Lipsync 2.0 | Sync Labs | ~$0.04/sec | Excellent | Video-to-video, adjusts lips to new audio |
| PixVerse Lipsync | PixVerse | ~$0.03/sec | Good | Video-to-video |
| Wav2Lip (ONNX) | Self-hosted | Free | Moderate | CPU-viable but adds ~20-30s, blurry mouth |

### Pros

- **Preserves wan2.6-i2v movement quality** — the body/head animation is fine
- **Only fixes what's broken** — surgical correction of mouth region
- **Lower per-API cost** — $0.03-0.04/sec for the lip sync step alone

### Cons

- **Two API calls per scene** — I2V ($0.10/sec) + lip sync ($0.04/sec) = $0.14/sec total
- **Added latency** — second API call adds 30-60s per scene (doubles the wait)
- **Quality artifacts** — video-to-video models can introduce blending artifacts at mouth boundary
- **More failure modes** — two API calls = two points of failure
- **More complex pipeline** — download I2V → upload to lip sync API → poll → download again

### Pipeline Change

```
BEFORE: generateI2V() → download → replaceAudio()
AFTER:  generateI2V() → download → lipsyncCorrect(video, audio) → download → replaceAudio()
```

Adds a new pipeline step between I2V download and audio replacement.

## Approach 3: Use fal.ai as Unified Provider

**Use fal.ai's API** to access OmniHuman 1.5 (or other models) with better concurrency, lower pricing, and a standardized API format.

### Why fal.ai

- **OmniHuman 1.5 at ~$0.04/sec** (vs $0.12/sec direct BytePlus) — 3x cheaper
- **Higher concurrency** than BytePlus's limit of 1
- **Multiple fallback models** — can switch between OmniHuman, Aurora, VEED Fabric
- **Standardized REST API** — same format for all models
- **Queue system** — handles backpressure automatically

### Cons

- **Third-party dependency** — adds fal.ai as intermediary
- **Potential latency** — extra hop through fal.ai infra
- **Availability** — subject to fal.ai's uptime and rate limits

## Recommendation

**Approach 1 (OmniHuman 1.5) via fal.ai (Approach 3)** — best of both worlds:

1. **Replace wan2.6-i2v entirely** with OmniHuman 1.5 for purpose-built lip sync
2. **Use fal.ai as provider** for better pricing (~$0.04/sec) and concurrency
3. **Keep the same async pattern** — submit → poll → download (already proven in pipeline)

This is the simplest change (replace one API call), gives the biggest quality improvement (96% vs ~70% lip sync), costs less via fal.ai than current I2V ($0.12 vs $0.30 per 3s clip), and doesn't add pipeline complexity.

### Cost Comparison (per 5-scene video)

| | Current (wan2.6-i2v) | OmniHuman via BytePlus | OmniHuman via fal.ai |
|---|---|---|---|
| Per-second cost | $0.10 | $0.12 | ~$0.04 |
| Per-clip (3s) | $0.30 | $0.36 | ~$0.12 |
| Per-video (5 scenes) | $1.50 | $1.80 | ~$0.60 |

## Key Decisions

### Decided

1. **Replace, don't post-process** — OmniHuman is purpose-built; layering two models adds complexity and latency for marginal benefit
2. **API-based only** — no self-hosted models (VPS has no GPU, CPU inference too slow)
3. **Keep 3s on-cam duration** — not changing the creative format
4. **Quality over cost** — willing to pay more for better lip sync
5. **BytePlus direct** — go first-party, no intermediary (fal.ai considered but rejected for control)
6. **Retry once on failure** — OmniHuman's ~4% failure rate is low; one retry should recover. No fallback to wan2.6-i2v (bad sync is worse than retrying)

### To Decide During Implementation

1. **Audio replacement**: Does OmniHuman's embedded audio need replacing like wan2.6-i2v, or is it clean enough to keep?
2. **Resolution**: 720p (faster, up to 60s audio) vs 1080p (better quality, max 30s) — 720p is likely fine for 3s clips

## Open Questions

1. **OmniHuman processing time for 3s clips** — Reviews say 2.5-5 min for longer clips, but 3s clips should be faster. Need to benchmark actual latency before committing.
2. **Audio track quality** — Does OmniHuman return clean audio that matches our TTS, or does it synthesize its own (like wan2.6-i2v) requiring replacement?
