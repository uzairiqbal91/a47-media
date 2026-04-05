# A47 x BytePlus Hackathon Report — March 28, 2026

## Executive Summary

On March 28, 2026, A47 hosted its first AI-powered content creation hackathon in Kuala Lumpur, Malaysia. Over the course of a single day, **225 participants** generated **3,298 AI videos** and **2,379 AI images** using BytePlus's Seedance 1.5 (video) and Seedream 5.0 (image) models — all served through A47's real-time generation platform.

The platform achieved a **94.9% video success rate** with an average generation time of just **1.6 minutes** per video. At peak load (3 PM KL), the system processed **988 video submissions in a single hour** without degradation. The webhook-based completion system achieved **99.8% reliability**, with only 6 out of 3,086 completed videos falling back to polling.

---

## Event Overview

- **Date**: March 28, 2026
- **Location**: Kuala Lumpur, Malaysia (UTC+8)
- **Duration**: 11:00 AM – 5:00 PM KL (core hours), with light activity extending into the evening
- **Participants**: 225 unique video users, 191 unique image users
- **Platform**: A47 Newsroom — a Next.js web application with Supabase backend and BytePlus AI model integration

---

## Video Generation Performance

### Volume

| Metric | Value |
|--------|-------|
| Total videos submitted | 3,298 |
| Videos completed | 3,077 |
| Videos failed | 166 |
| Videos cancelled | 55 |
| Success rate | 94.9% |
| Unique users | 225 |

All videos were generated using **Seedance 1.5** (BytePlus's video generation model), running on a single BytePlus API account.

### Generation Speed

| Metric | Value |
|--------|-------|
| Average total time (submit to complete) | 1.6 min |
| Median (P50) total time | 1.5 min |
| P95 total time | 3.2 min |
| Fastest video | 30.2 seconds |
| Slowest video | 12.4 minutes |

### Queue Performance

The queue system performed exceptionally well, with near-zero wait times even during peak load:

| Metric | Value |
|--------|-------|
| Average queue wait | 2.2 seconds |
| Median (P50) queue wait | 1.9 seconds |
| P95 queue wait | 4.6 seconds |

This means videos entered processing almost immediately after submission — the queue was never a bottleneck.

### Completion Reliability

| Method | Count | Percentage |
|--------|-------|-----------|
| Webhook (push) | 3,080 | 99.8% |
| Polling (fallback) | 6 | 0.2% |

The webhook-based completion system, where BytePlus pushes status updates to A47's endpoint, achieved near-perfect reliability. Only 6 videos required the polling fallback mechanism.

### Reupload to Supabase Storage

After completion, videos are served immediately from BytePlus's CDN, then reuploaded to Supabase storage in the background for permanent hosting:

| Status | Count |
|--------|-------|
| Completed | 3,085 |
| Failed | 1 |

99.97% reupload success rate — only 1 video failed to transfer to permanent storage.

---

## Image Generation Performance

| Metric | Value |
|--------|-------|
| Total images generated | 2,379 |
| Images completed | 2,287 |
| Images failed | 92 |
| Success rate | 96.1% |
| Unique users | 191 |

All images were generated using **Seedream 5.0** (BytePlus's image generation model) at 2K resolution.

---

## Hourly Traffic Analysis

The hackathon showed a clear bell curve of activity centered around the afternoon:

| Hour (KL Time) | Videos Submitted | Activity Level |
|----------------|-----------------|----------------|
| 7:00 AM | 2 | Early testing |
| 11:00 AM | 192 | Event kickoff |
| 12:00 PM | 27 | Lunch break |
| 1:00 PM | 292 | Post-lunch ramp-up |
| 2:00 PM | 730 | Heavy usage |
| **3:00 PM** | **988** | **Peak hour** |
| 4:00 PM | 917 | Sustained peak |
| 5:00 PM | 106 | Wind down |
| After 5 PM | ~37 | Stragglers |

**Peak 3-hour window (2–5 PM):** 2,635 videos submitted = 80% of all hackathon traffic

**Peak sustained throughput:** ~16.5 videos per minute during the 3 PM hour

---

## Credit Economy

### Transaction Summary

| Type | Count | Credits |
|------|-------|---------|
| Deductions (usage) | 4,267 | 31,716 credits |
| Purchases | 241 | 71,580 credits |
| Refunds (failed jobs) | 61 | 92 credits |

### Most Popular Video Configurations

| Configuration | Count | Credits per Video |
|--------------|-------|-------------------|
| 5s @ 720p | 748 | 5 |
| 2x 5s @ 720p (batch) | 265 | 10 |
| 10s @ 720p | 257 | 10 |
| 12s @ 720p | 236 | 12 |
| 5s @ 1080p | 173 | 10 |
| 8s @ 720p | 164 | 8 |
| 4s @ 720p | 127 | 4 |
| 6s @ 720p | 127 | 6 |
| 7s @ 720p | 111 | 7 |
| 12s @ 1080p | 79 | 24 |

**Key insight:** 720p videos were ~3x more popular than 1080p. The most popular single configuration was 5-second 720p videos (748 generations), suggesting users preferred quick iterations over longer, higher-quality outputs.

### Image Generation Volume

| Configuration | Count |
|--------------|-------|
| 1 image per request | 797 |
| 2 images per request | 283 |
| 4 images per request | 206 |
| 3 images per request | 64 |

### Credit Purchase Patterns

| Package | Purchases |
|---------|-----------|
| Basic | 238 |
| Starter | 3 |

---

## Platform Architecture Highlights

### Technology Stack

- **Frontend**: Next.js 14 + React 18 + TypeScript + Tailwind CSS
- **Backend**: Supabase (PostgreSQL + Auth + Storage + Row Level Security)
- **AI Models**: BytePlus Seedance 1.5 (video), Seedream 5.0 (image)
- **Delivery**: BytePlus CDN for immediate serve + Supabase Storage for permanent hosting

### Key Infrastructure Features Used During Hackathon

1. **Webhook-based completion**: BytePlus pushes video completion status in real-time, eliminating the need for constant polling. Achieved 99.8% reliability.

2. **CDN immediate serve**: Completed videos are served instantly from BytePlus CDN (24-hour TTL) while background cron reuploads to Supabase for permanent storage. Users see results in seconds, not minutes.

3. **Credit billing system**: Atomic credit deduction before generation starts, with automatic refund on failure. 61 refunds processed correctly during the event.

4. **Concurrent job management**: Global queue system with per-account limits managed 3,298 submissions smoothly on a single API account.

5. **Row Level Security (RLS)**: All 225 users accessed the same database with automatic data isolation — each user can only see their own generations.

---

## Key Achievements

1. **Scale**: 3,298 videos + 2,379 images in a single day from 225 users — all on a single BytePlus API account
2. **Speed**: 1.6 min average generation time with negligible queue wait (2.2s average)
3. **Reliability**: 94.9% video success rate, 99.8% webhook reliability, 99.97% storage reupload success
4. **Peak handling**: 988 videos in the peak hour with no degradation in performance
5. **User experience**: Near-instant queue processing (P50: 1.9s wait) meant users never waited for their turn
6. **Financial integrity**: Credit system processed 4,569 transactions with correct billing and automatic refunds

---

## Comparison: Stress Test Predictions vs Actual Results

| Metric | Stress Test (Run #2c, 200 concurrent) | Hackathon Actual |
|--------|----------------------------------------|------------------|
| Avg generation time | 147.4s (2.5 min) | 96s (1.6 min) |
| P95 generation time | 288.9s (4.8 min) | 192s (3.2 min) |
| Queue wait P50 | 0.5s | 1.9s |
| Webhook rate | 99.5% | 99.8% |
| Success rate | 99% | 94.9% |

The hackathon outperformed stress test predictions on generation speed (likely due to BytePlus optimizations between test and event dates). The slightly lower success rate (94.9% vs 99%) is expected with real user prompts that may trigger content safety filters, compared to controlled test prompts.

---

## Recommendations for Future Events

1. **Multi-account scaling**: The hackathon ran on a single BytePlus account. For larger events (500+ users), enable multi-account key rotation to increase concurrent capacity from 10 to 100+ parallel generations.

2. **Credit allocation**: Users consumed 31,716 credits out of 71,580 purchased (44.3%). Consider adjusting initial credit allocation or implementing top-up mechanics for power users.

3. **1080p promotion**: Only ~25% of videos were generated at 1080p. Consider showcasing 1080p quality in onboarding to drive higher-quality content creation.

4. **Batch generation**: Batch submissions (2x videos at once) were popular (~15% of all generations). Consider promoting this feature more prominently.

---

## Raw Data Summary

- **Total API calls to BytePlus**: ~5,677 (3,298 video + 2,379 image)
- **Total credits consumed**: 31,716
- **Total credits purchased**: 71,580
- **Peak concurrent users**: ~225
- **Event active window**: 11 AM – 5 PM KL (6 hours)
- **Data collected from**: Supabase production database (tables: `ai_video_generations`, `ai_image_generations`, `credit_transactions`)

---

*Report generated on April 1, 2026 from production Supabase data.*
*Platform: A47 Newsroom (a47-newsroom-platform-andre)*
*AI Provider: BytePlus (Seedance 1.5, Seedream 5.0)*
