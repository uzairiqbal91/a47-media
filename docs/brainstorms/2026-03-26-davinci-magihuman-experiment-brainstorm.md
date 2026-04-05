# daVinci-MagiHuman Quality Comparison Experiment

**Date**: 2026-03-26
**Status**: Brainstorm
**Author**: Ken

## What We're Building

A research experiment to compare daVinci-MagiHuman (open-source, 15B params) against OmniHuman 1.5 (BytePlus API) for presenter video quality. Run on a rented RunPod H100, generate side-by-side samples, evaluate, tear down.

**Not building**: Production integration, new pipeline, or permanent infrastructure.

## Why This Approach

- **Quality benchmark**: MagiHuman claims 80% win rate vs OVI 1.1 — need to verify against our specific use case (news presenter talking heads)
- **Text-only generation**: MagiHuman doesn't need a reference image — could eliminate the presenter/composite image dependency
- **Cost awareness**: At scale, self-hosted H100 ($2.49/hr) could beat per-video API pricing
- **Low commitment**: RunPod spot instance, run for a few hours, compare outputs, tear down

## Key Decisions

1. **Infrastructure**: RunPod H100 SXM spot instance (~$2.49/hr)
2. **Setup**: Docker image (`sandai/magi-human:latest`) — fastest path to running
3. **Comparison method**: Same audio/script → generate with both OmniHuman and MagiHuman → visual side-by-side
4. **Resolution**: Test at 256p first (2s generation), then 1080p if quality looks promising
5. **Duration limit**: MagiHuman only does 5-second clips — compare equivalent 5s segments

## Experiment Plan

### Step 1: Environment Setup (~30 min)
- Create RunPod H100 SXM pod with Docker template
- Pull `sandai/magi-human:latest`
- Download model weights from HuggingFace (15B base + distilled + super-res + VAE)
- Verify inference works with demo prompt

### Step 2: Prepare Test Cases (~15 min)
- Select 3-5 existing A47 video scripts (varying topics, tones)
- Extract 5-second audio clips from existing TTS outputs
- Document the prompts/descriptions used

### Step 3: Generate MagiHuman Samples (~1 hr)
- Run each test case through MagiHuman at 256p (fast iteration)
- Run best candidates at 1080p with super-resolution
- Save all outputs with metadata

### Step 4: Generate OmniHuman Baselines (~30 min)
- Run same audio clips through existing BytePlus OmniHuman pipeline
- Match resolution and duration for fair comparison

### Step 5: Evaluate (~30 min)
- Side-by-side comparison on:
  - Lip sync accuracy
  - Facial expressiveness / micro-expressions
  - Body movement naturalness
  - Visual quality / artifacts
  - Background coherence
- Document findings with screenshots/clips

### Step 6: Teardown
- Save all outputs to local/Supabase storage
- Terminate RunPod instance
- Write up conclusions

## Technical Requirements

### MagiHuman Stack
- **GPU**: H100 SXM (80GB VRAM)
- **Docker**: `sandai/magi-human:latest`
- **Dependencies**: PyTorch 2.9+, Python 3.12+, Flash Attention, MagiCompiler
- **Models** (HuggingFace): Base 15B, distilled 8-step, super-res, t5gemma-9b encoder, stable-audio-open-1.0, Wan2.2-TI2V-5B VAE
- **Disk**: ~50GB for model weights

### Performance Expectations (H100)
| Resolution | Base Gen | Super-Res | VAE Decode | Total |
|-----------|----------|-----------|------------|-------|
| 256p | 1.6s | — | 0.4s | ~2s |
| 540p | 1.6s | 5.1s | 1.5s | ~8s |
| 1080p | 1.6s | 31.0s | 5.8s | ~38s |

### Estimated Cost
- RunPod H100 SXM spot: ~$2.49/hr
- Estimated experiment duration: 2-3 hours
- **Total: ~$5-8**

## MagiHuman vs OmniHuman Comparison Matrix

| Dimension | OmniHuman 1.5 (Current) | daVinci-MagiHuman |
|-----------|--------------------------|-------------------|
| Input | Reference image + audio | Text description only |
| Output | Talking head (face/shoulders) | Full human with body motion |
| Max duration | Variable | 5 seconds |
| Resolution | Up to 1080p | 256p → 1080p (super-res) |
| Languages | Depends on TTS input | 6 built-in (EN, ZH, JA, KO, DE, FR) |
| Deployment | API call | Self-hosted GPU |
| Cost model | Per-video API pricing | GPU rental per hour |
| Latency | 60-90s via API | 2-38s depending on resolution |
| Reliability | Managed SLA | Self-managed |

## Character Consistency (Critical Requirement)

MagiHuman **supports reference image input** — the architecture takes "text tokens, a reference image latent, and noisy video/audio tokens." This means:
- Feed the same presenter photo across multiple 5s clip generations → consistent identity
- Similar workflow to OmniHuman (reference image + audio → video)
- Need to verify in practice: how well does identity hold across clips?

**Experiment must test**: Generate 3+ clips of the same "presenter" using reference image mode and verify visual consistency.

## Cost Comparison: OmniHuman vs MagiHuman

### OmniHuman 1.5 (BytePlus API) — Current
- **$0.16/second** of generated video
- 60s presenter footage = ~$9.60/video
- 5s clip = $0.80
- Zero infrastructure, managed SLA

### MagiHuman (Self-hosted RunPod H100) — Experiment
- **$2.49/hr** (H100 SXM spot)
- 1080p 5s clip: ~1 min total (gen + super-res + decode) = ~$0.04/clip
- 60s presenter (12 clips): ~$0.50 — **19x cheaper than OmniHuman**
- Adds operational complexity (GPU management, 5s stitching, no SLA)

### Volume Break-even
| Volume | OmniHuman | MagiHuman | Savings |
|--------|-----------|-----------|---------|
| 1 video/day | $9.60 | ~$3/session | 69% |
| 10 videos/day | $96 | ~$5-8 | 92% |
| 600 videos (hackathon) | $5,760 | ~$150-200 | 97% |

## Open Questions (Partially Resolved)

1. **Audio input**: Likely built-in TTS only (no external WAV/MP3 examples in repo). Can't do same-audio comparison — will compare same-script instead. **Needs verification in inference code.**
2. **Clip stitching**: No built-in support for >5s. Plan: generate multiple 5s clips with same reference image → FFmpeg crossfade (`xfadeConcat()`). **Risk: pose/lighting shifts between clips.**
3. **VRAM for distilled model**: Unknown — only H100 benchmarked. 15B model likely needs 30-40GB+ fp16. **Start with H100, test A100 later if promising.**
4. **Reference image specs**: Undocumented. Architecture accepts "reference image latent" but no guidance on face-only vs full-body or resolution. **Must experiment on RunPod.**

## Success Criteria

- [ ] Successfully run MagiHuman inference on RunPod
- [ ] Generate at least 5 comparison clips
- [ ] Document quality differences with specific observations
- [ ] Determine if MagiHuman quality justifies further investigation
- [ ] Total spend under $10
