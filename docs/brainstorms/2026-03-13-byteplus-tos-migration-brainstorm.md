# Brainstorm: BytePlus TOS Migration for AI Video Storage

**Date:** 2026-03-13
**Status:** Decided
**Context:** Hackathon March 28, 600 participants. $20K BytePlus credits. Currently storing videos on Supabase.

---

## What We're Building

Replace Supabase Storage with BytePlus TOS (Torch Object Storage) as the primary storage backend for AI-generated videos. Videos currently flow: BytePlus CDN → Vercel function (download into RAM) → Supabase Storage (reupload). With TOS, the flow becomes: BytePlus CDN → Vercel function → TOS (same BytePlus network, faster transfer).

---

## Why This Approach

### 1. Use BytePlus Credits ($20K pool)

We have $20K in BytePlus credits allocated for the hackathon. Currently, video storage costs go to Supabase (~$1-21 projected). Moving to TOS means:
- Video storage is covered by existing BytePlus credits — $0 on the Supabase bill
- At 6,000 videos × 12MB = 72GB storage + egress, this is non-trivial if we scale post-hackathon
- Credits that would otherwise only go toward video generation now also cover infrastructure

### 2. Better Performance (Same-Network Transfer)

Current flow has a cross-region hop: BytePlus Singapore → Vercel edge → Supabase. With TOS:
- BytePlus CDN and TOS are on the same BytePlus/Volcengine network
- Eliminates ~5-15s download+reupload per video
- Reduces Vercel function execution time and memory usage
- At 600 users with peak concurrent completions, faster uploads = less function contention

### 3. Strengthen Partnership

BytePlus is a hackathon sponsor/partner. Using more of their ecosystem (not just video generation) shows deeper investment:
- Video generation (Seedance/ModelArk) — already using
- Audio-driven talking head (OmniHuman) — already using on VPS
- **Object storage (TOS)** — new, complements the video pipeline
- Future: CDN, VOD, edge functions are available when we scale

### 4. Built-in Lifecycle Rules

TOS supports object lifecycle policies (auto-delete after N days). Supabase doesn't have this natively — we'd need a cron job. For hackathon videos that should expire after 30 days, TOS lifecycle rules are a config-only solution.

---

## Why NOT the Previous Decision ("Stay on Supabase")

The March 12 decision to stay on Supabase was correct at the time:
- Webhook, retry, layout, and credit billing were all P1 items that needed to ship first
- Those are now done (PR #109, merged)
- With P1 items complete, the ~4 hours of TOS migration is now the highest-impact remaining work
- The justification has also evolved: it's not just about cost savings ($1-21), it's about credits utilization, performance, and partnership value

---

## Key Decisions

### 1. TOS Only (No CDN, No VOD)
Keep it simple. TOS for storage, serve videos via TOS public URLs (or TOS built-in CDN domain). Don't add BytePlus CDN or VOD services — that's post-hackathon scope.

### 2. Feature Flag for Safe Rollout
`VIDEO_STORAGE_PROVIDER=tos|supabase` env var. Default: `supabase` (zero-risk deployment). Flip to `tos` after testing. Instant rollback if issues.

### 3. Implement Before Hackathon
~4 hours of dev work. The existing brainstorm (2026-03-11) has a complete 10-step implementation plan. Ship by March 20 to allow a week of testing.

### 4. Keep Supabase for Everything Else
Only video files move to TOS. Database, auth, frame uploads, all other storage — stays on Supabase. TOS is video-only.

### 5. Same Auth Credentials
TOS uses the same Volcengine IAM as OmniHuman. The `BYTEPLUS_AK`/`BYTEPLUS_SK` env vars may already work if TOS permissions are granted. Need to confirm with BytePlus.

---

## Justification Summary (For Andre / Team)

| Factor | Supabase (Current) | BytePlus TOS |
|---|---|---|
| **Cost** | ~$1-21 from Supabase budget | $0 (covered by $20K BytePlus credits) |
| **Upload speed** | 5-15s (cross-region: BytePlus SG → Vercel → Supabase) | ~1-3s (same-network: BytePlus → TOS) |
| **Vercel function time** | Longer (download + reupload) | Shorter (reupload only, faster target) |
| **Lifecycle rules** | Manual cron/cleanup needed | Built-in (config-only 30-day TTL) |
| **Credit utilization** | Credits only used for video gen | Credits also cover storage infra |
| **Partnership signal** | Using 2 BytePlus services | Using 3 BytePlus services |
| **Risk** | Zero (proven) | Low (feature-flagged, S3-compatible, tested SDK) |
| **Dev effort** | 0 hours | ~4 hours |

**Bottom line:** 4 hours of work saves money, improves performance, leverages existing credits, and strengthens the BytePlus partnership. Feature flag means zero risk of regression.

---

## BytePlus Cloud Ecosystem — What Else We Could Use (Post-Hackathon)

Beyond TOS, BytePlus offers services relevant to our platform:

| Service | What It Does | Relevance to A47 |
|---|---|---|
| **BytePlus CDN** | Global content delivery (120 Tbps, 70+ PoPs) | Serve videos to users faster than Supabase CDN. Built-in WAF + DDoS. |
| **BytePlus VOD** | Video-on-demand: transcoding, adaptive bitrate, thumbnails | HLS streaming, auto-thumbnails for video library. Overkill now, valuable at scale. |
| **Seedream** | Text-to-image generation | Could replace DashScope wan2.6-image for T2I in video pipeline. Same credits pool. |
| **Seed Speech** | Voice generation | Could replace DashScope Qwen3-TTS. Same credits pool. |
| **VikingDB** | Vector database | Could power semantic search across generated content. |
| **Function Service (FaaS)** | Serverless functions | Could handle video download+reupload without Vercel RAM constraints. |
| **LLM Application Firewall** | AI content safety | Could replace our basic prompt blocklist with proper content moderation. |
| **Cloud Monitor + APMPlus** | Monitoring & APM | Real-time monitoring during hackathon (BytePlus-side metrics). |

**Near-term candidates (next sprint):** CDN (video delivery), Seedream (replace DashScope T2I), Seed Speech (replace DashScope TTS)
**Medium-term:** VOD (adaptive streaming), LLM Firewall (content moderation)
**Long-term:** FaaS (webhook processing), VikingDB (semantic search)

---

## Resolved Questions

- **When to implement?** → Before hackathon (March 28). Ship by March 20.
- **What scope?** → TOS only. No CDN, VOD, or other services for now.
- **Who's the audience for justification?** → Andre/team.
- **Feature flag?** → Yes. `VIDEO_STORAGE_PROVIDER=tos|supabase`, default `supabase`.

## Open Questions (Need BytePlus Confirmation)

1. **TOS bucket already created?** — Need to confirm with BytePlus if TOS is active on our account and whether `BYTEPLUS_AK`/`BYTEPLUS_SK` have TOS permissions. This is Question 4 from `byteplus-questions-reference.md`.
2. **TOS region?** — We want `ap-southeast-1` (Singapore) to match ModelArk. Need to confirm this region is available for our account.
3. **TOS public URL format?** — For serving videos to users, we need the public URL pattern. Likely `https://{bucket}.tos-ap-southeast-1.volces.com/{key}` but need to confirm.

## Resolved Questions

- **Frame uploads?** → Keep on Supabase. Frames are <4MB, one-time fetch by Seedance, not on critical path. Moving them adds code change with negligible benefit. Revisit post-hackathon for consistency.

---

## Related Docs

- **Previous TOS brainstorm (detailed):** `docs/brainstorms/2026-03-11-video-storage-strategy-brainstorm.md`
- **BytePlus questions:** `docs/brainstorms/byteplus-questions-reference.md` (Question 4)
- **Hackathon reference:** `docs/hackathon.md`
- **BytePlus product catalog:** [byteplus.com/en/product/list](https://www.byteplus.com/en/product/list)
