---
title: Video Pipeline Speed Optimization & Alibaba Cloud Migration
category: performance
tags: [video-pipeline, performance, alibaba-cloud, ffmpeg, remotion, parallel-processing, infrastructure, video-styles, multi-scene]
date: 2026-03-02
status: decided
---

# Video Pipeline Speed Optimization & Alibaba Cloud Migration

## What We're Building

Two-phase improvement to cut video generation time from **6-8 min → 2.5-4 min** and future-proof the infrastructure:

1. **Phase 1: Code-only quick wins** — Fix 7 identified bottlenecks in the existing pipeline (~3 hr, $0/mo)
2. **Phase 2: Parallel scene processing** — Overlap API calls across scenes (~2-3 hr, $0/mo)
3. **Phase 3: Alibaba Cloud ECS migration** — Move worker from Hostinger to Alibaba Cloud Singapore for lower DashScope latency and future scalability

## Why This Approach

### Current Bottleneck Breakdown (6-8 min per 45s, 6-scene presenter video)

| Component | Time | % of Total | Bottleneck Type |
|-----------|------|-----------|-----------------|
| DashScope API wait (TTS, T2I, I2V) | ~4 min | ~55% | External API (I/O) |
| BytePlus OmniHuman wait | ~1-2 min | ~20% | External API (I/O) |
| FFmpeg encoding (12-18 passes) | ~1-2 min | ~15% | CPU-bound |
| Remotion bundle + render | ~45s | ~10% | CPU-bound (webpack + Chromium) |

**Key insight**: 75% of time = waiting on external APIs. Faster CPU won't help that. The biggest wins come from:
1. **Eliminating wasted CPU work** (redundant encodes, re-bundling) — saves 35-70s
2. **Overlapping API waits** (parallel scene processing) — saves 60-120s
3. **Lower network latency** (Alibaba Cloud Singapore → DashScope) — saves 5-15s

### Why Alibaba Cloud Even at Low Volume (1-5 videos/day)

- **Future-proof**: When scaling to 20+ videos/day, the infrastructure is already in place
- **DashScope co-location**: Worker in same Alibaba ecosystem as TTS/T2I/I2V APIs
- **Better specs available**: Easy to scale from 2-core → 4-core → GPU when needed
- **Consolidation**: Reduces multi-provider complexity (currently: Hostinger + GCP + Alibaba DashScope)
- **Cost-neutral**: Alibaba Cloud ECS `ecs.c7.large` (2 vCPU, 4GB) ≈ $25/mo — only ~$13/mo more than Hostinger

### Why NOT Move YouTube Proxy

- YouTube aggressively bot-blocks Asian datacenter IPs
- GCP US IPs have proven reliability for yt-dlp
- Proxy is tiny ($7/mo GCP e2-small), works fine
- Cross-cloud latency is negligible (8 calls/video × ~200ms = 1.6s total)

## Key Decisions

### Phase 1: Code Quick Wins (Priority Order)

| # | Fix | File | Savings | Effort |
|---|-----|------|---------|--------|
| 1 | Cache Remotion bundle at startup | `worker/remotion/render.ts` | 15-30s | 30 min |
| 2 | `-preset ultrafast -crf 23` for intermediates | `worker/pipeline/video.ts` | 10-20s | 15 min |
| 3 | Symlink instead of copyFileSync | `worker/remotion/render.ts` | 1-3s | 10 min |
| 4 | Smart trim (stream copy for drift <0.5s) | `worker/pipeline/video.ts` | 5-15s | 30 min |
| 5 | Remove double clip validation | `worker/pipeline/clip-acquirer.ts` | 2-4s | 10 min |
| 6 | Conditional normalization (skip if already 720x1280) | `worker/scene-processor.ts` | 10-20s | 1-2 hr |
| 7 | Skip Ken Burns re-encode (already libx264/yuv420p) | `worker/scene-processor.ts` | 5-10s | 30 min |

**Expected result**: 6-8 min → ~4.5-5.5 min

### Phase 2: Parallel Scene Processing

- Replace sequential `for` loop in `server.ts` with bounded concurrency (`p-queue` or `Promise.all` batches)
- Issue TTS + I2V + T2I API calls for up to 3 scenes simultaneously
- FFmpeg assembly remains sequential (single-core CPU bottleneck)
- Must preserve A/V sync via `timing-orchestrator.ts`

**Expected result**: 4.5-5.5 min → ~2.5-4 min

### Phase 3: Alibaba Cloud ECS Migration

**Target setup:**
- **Region**: Singapore (`ap-southeast-1`)
- **Instance**: `ecs.c7.large` (2 vCPU, 4GB RAM) initially — matches current Hostinger specs
- **Upgrade path**: `ecs.c7.xlarge` (4 vCPU, 8GB) when hitting CPU limits
- **Storage**: 40GB cloud disk (SSD)
- **OS**: Ubuntu 22.04
- **Stack**: Same as Hostinger (Node.js, PM2, FFmpeg, Remotion, whisper.cpp)
- **Network**: VPC with security group (port 3100 from Vercel/specific IPs only)

**Migration checklist:**
- [ ] Provision ECS instance in Singapore
- [ ] Install Node.js 20, FFmpeg 6+, PM2, whisper.cpp, yt-dlp
- [ ] Copy `.env` (all API keys, secrets)
- [ ] Deploy worker code (`scp` + build)
- [ ] Update DNS / `VIDEO_WORKER_URL` in Vercel env
- [ ] Update GCP proxy firewall to allow new ECS IP
- [ ] Test end-to-end video generation
- [ ] Monitor for 24hr, then decommission Hostinger

**What stays on other providers:**
- **GCP**: YouTube download proxy (`a47-yt-proxy` in us-central1) — keep as-is
- **Supabase**: Database + storage — no change
- **Vercel**: Frontend — no change
- **BytePlus**: OmniHuman I2V — no change (external API)

## Implementation Order

```
Phase 1 (Day 1): Quick wins — 3 hours
  → Deploy to Hostinger VPS, verify time savings
  → Expected: 6-8 min → 4.5-5.5 min

Phase 2 (Day 2): Parallel scenes — 3 hours
  → Deploy to Hostinger VPS, verify timing + A/V sync
  → Expected: 4.5-5.5 min → 2.5-4 min

Phase 3 (Day 3-4): Alibaba Cloud migration — 4-6 hours
  → Provision ECS, install deps, deploy, test, cutover
  → Expected: Additional 5-15s latency savings + future scale ready

Phase 4 (Week 2): Multi-scene video styles — 3-4 days
  → News desk → field reporter → studio transitions
  → Per-scene composite routing (different backgrounds per scene)
  → New Remotion transition compositions
  → Storyboard/script expander scene type awareness
```

### Phase 4: Multi-Scene Video Styles (Week 2)

**Concept**: Videos that transition between visual contexts — e.g., anchor at news desk introduces story, cuts to field reporter on-the-ground, returns to desk for analysis.

**What this requires:**
1. **Per-scene composite selection** — currently `presenter_composites` picks ONE image per video. Need to allow different composites per scene based on scene type (desk/field/studio).
2. **Scene type in storyboard** — script expander or storyboard prompt generates `sceneType: "desk" | "field" | "studio"` per beat
3. **Composite routing in scene-processor** — look up the right presenter composite based on `sceneType`, pass to OmniHuman I2V
4. **New backgrounds** — need desk, field, studio background images composited with each presenter
5. **Transition effects** — existing `xfadeConcat` (crossfade) works; may want to add wipe/push transitions for desk→field handoff

**Why after speed optimizations:**
- Multi-composite videos = more I2V calls per scene (slower). Speed optimizations must land first.
- Faster iteration: 3-min generation vs 7-min means 2x faster prototyping of new styles
- Alibaba Cloud in place = ready for GPU upgrade if higher-quality I2V needed

## Open Questions

None — all questions resolved during brainstorm.

## Resolved Questions

1. **Budget**: Keep costs low ($12-30/mo) — Alibaba ECS c7.large at ~$25/mo fits
2. **Volume**: 1-5 videos/day currently — optimize per-video speed, not throughput
3. **Region**: Singapore (ap-southeast-1) — user choice
4. **YouTube proxy**: Keep on GCP — proven reliability, YouTube bot-blocking risk on Asian IPs
5. **Account**: Already have Alibaba Cloud account via DashScope
6. **Approach**: Code optimizations first (Phase 1+2), then infra migration (Phase 3)

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| A/V sync regression from parallel scenes | Medium | High | Test with 3+ videos before deploying; keep sequential fallback |
| Alibaba Cloud Singapore IP bot-blocked by YouTube | Low | Medium | YouTube proxy stays on GCP (isolated) |
| ECS instance undersized | Low | Low | Easy to upgrade instance type via console |
| Remotion bundle cache invalidation | Low | Medium | Clear cache on deploy; add health check |

## Success Metrics

- **Phase 1**: Generation time ≤ 5.5 min for 6-scene presenter video
- **Phase 2**: Generation time ≤ 4 min for 6-scene presenter video
- **Phase 3**: Same generation time on Alibaba Cloud + DashScope latency ≤ 50ms (vs ~200ms from Hostinger)
- **Overall target**: **2.5-4 min** per video (50-60% faster than current)
- **Phase 4**: Multi-scene style video generates successfully with desk→field transitions

## References

- Performance analysis: `video-pipeline-performance.md` (memory file)
- Scale roadmap: `worker/scale.md`
- Video worker details: `video-worker.md` (memory file)
- A/V sync fix: `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`
- Current infra: Hostinger VPS `72.62.254.27`, GCP proxy `136.113.202.246`, DashScope (Alibaba)
