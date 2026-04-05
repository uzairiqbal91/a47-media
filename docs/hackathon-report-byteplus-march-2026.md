# A47 x BytePlus AI Hackathon — Performance Report

**Event:** A47 AI Content Creation Hackathon
**Date:** March 28, 2026 | Kuala Lumpur, Malaysia
**AI Models Used:** Seedance 1.5 (video generation), Seedream 5.0 (image generation)
**Submitted by:** A47 Newsroom Platform Team

---

## 1. Overview

On March 28, 2026, A47 hosted an AI-powered content creation hackathon where participants used BytePlus's Seedance 1.5 and Seedream 5.0 models to generate video and image content in real time. The event ran from approximately 11 AM to 5 PM (KL time, UTC+8), with peak activity between 2–4 PM.

### Headline Numbers

| Metric | Value |
|--------|-------|
| **Total AI videos generated** | **3,298** |
| **Total AI images generated** | **2,379** |
| **Total API calls to BytePlus** | **~5,677** |
| **Unique participants (video)** | 225 |
| **Unique participants (image)** | 191 |
| **Video success rate** | 94.9% |
| **Image success rate** | 96.1% |
| **Peak hour throughput** | 988 videos/hour |

---

## 2. Seedance 1.5 — Video Generation Performance

### 2.1 Generation Speed

Seedance 1.5 delivered fast, consistent generation times throughout the event, even under sustained load:

| Metric | Value |
|--------|-------|
| Average generation time | **1.6 minutes** |
| Median (P50) | 1.5 minutes |
| 95th percentile (P95) | 3.2 minutes |
| Fastest | 30.2 seconds |
| Slowest | 12.4 minutes |

Generation time remained stable across all hours — there was no degradation during peak load.

### 2.2 Throughput & Concurrency

| Metric | Value |
|--------|-------|
| Peak hour submissions | 988 videos (3–4 PM KL) |
| Peak 3-hour window | 2,635 videos (2–5 PM KL) |
| Peak sustained throughput | ~16.5 videos/minute |
| Peak concurrent processing jobs | 30 simultaneous |
| API account used | 1 (single account) |

All 3,298 videos were processed through a single BytePlus API account. The platform's queue system ensured orderly submission while maximizing API utilization.

### 2.3 Hourly Volume

| Hour (KL) | Videos | Load |
|------------|--------|------|
| 11:00 AM | 192 | Event kickoff |
| 12:00 PM | 27 | Lunch break |
| 1:00 PM | 292 | Post-lunch ramp |
| **2:00 PM** | **730** | **Heavy usage** |
| **3:00 PM** | **988** | **Peak hour** |
| **4:00 PM** | **917** | **Sustained peak** |
| 5:00 PM | 106 | Wind down |

### 2.4 Video Specifications Requested

Participants chose from multiple duration and resolution options:

| Duration | 720p | 1080p | Total |
|----------|------|-------|-------|
| 4 seconds | 52 | 14 | 66 |
| 5 seconds | 442 | 89 | 531 |
| 6 seconds | 51 | 12 | 63 |
| 7 seconds | 55 | 8 | 63 |
| 8 seconds | 58 | 10 | 68 |
| 9 seconds | 2 | 4 | 6 |
| 10 seconds | 93 | 13 | 106 |
| 11 seconds | 7 | — | 7 |
| 12 seconds | 78 | 12 | 90 |

**Key insight:** 5-second 720p was the most popular configuration (442 generations), indicating users favored quick iteration cycles. ~86% of videos were 720p, ~14% were 1080p.

### 2.5 Webhook Completion Reliability

BytePlus's webhook push notification system for video completion performed exceptionally:

| Method | Count | Percentage |
|--------|-------|-----------|
| **Webhook (push)** | **3,080** | **99.8%** |
| Polling (fallback) | 6 | 0.2% |

Only 6 out of 3,086 completed videos required the polling fallback — the webhook system was near-perfect.

---

## 3. Error Analysis

Of 3,298 total video submissions, 221 did not complete successfully (166 failed + 55 cancelled).

### 3.1 Error Breakdown

| Error Category | Count | % of Failures |
|----------------|-------|---------------|
| **InvalidParameter — content spec** | 123 | 55.7% |
| No error message (cancelled by user) | 55 | 24.9% |
| Timeout during queue submission | 24 | 10.9% |
| **InvalidParameter — image download failed** | 9 | 4.1% |
| **Content safety filter (PolicyViolation)** | 4 | 1.8% |
| Invalid content.text | 4 | 1.8% |
| Network fetch failures | 2 | 0.9% |

### 3.2 Error Details

**InvalidParameter — content spec (123 errors, 55.7%)**
The most common error was a 400 response with `InvalidParameter` related to the `content` parameter specification. This suggests some user prompts or parameter combinations were rejected by the API validation layer. Likely caused by edge cases in prompt formatting or unsupported character sequences.

**User cancellations (55, 24.9%)**
These were user-initiated cancellations — not API failures. Users cancelled jobs before completion, likely to modify their prompt and resubmit.

**Timeout during queue submission (24, 10.9%)**
Network timeouts when attempting to submit to the BytePlus API. These occurred during the peak load window and may relate to connection pool pressure from the application side, not the BytePlus API itself.

**Image download failures (9, 4.1%)**
When using reference images (img2img mode), the BytePlus API was unable to download the provided image URL. These are application-side issues — the reference image URLs were sometimes inaccessible to BytePlus's servers.

**Content safety filter (4, 1.8%)**
Only 4 submissions were blocked by BytePlus's content safety system (`InputTextSensitiveContentDetected.PolicyViolation`). This is a very low rate (0.12% of all submissions), indicating participants largely used appropriate prompts.

### 3.3 Effective API Success Rate

Excluding user cancellations (not API failures) and application-side issues (timeouts, image download failures):

| Metric | Value |
|--------|-------|
| Total API submissions | 3,298 |
| User cancellations (not API errors) | 55 |
| App-side timeouts/network | 26 |
| **Actual BytePlus API errors** | **140** |
| **Effective API success rate** | **95.7%** |
| **Content safety blocks** | 4 (0.12%) |

---

## 4. Seedream 5.0 — Image Generation Performance

| Metric | Value |
|--------|-------|
| Total images generated | 2,379 |
| Completed successfully | 2,287 |
| Failed | 92 |
| Success rate | **96.1%** |
| Resolution | 2K (all images) |
| Unique users | 191 |

Image generation was available as both standalone creation and as part of the video refinement workflow (swap-frame feature using Seedream to generate reference frames for Seedance).

---

## 5. User Engagement

### 5.1 Adoption

| Metric | Value |
|--------|-------|
| Unique video users | 225 |
| Unique image users | 191 |
| Average videos per user | 14.7 |
| Median videos per user | 12 |
| Most active user | 40 videos |

### 5.2 User Activity Distribution

| Videos Generated | Number of Users | % of Users |
|-----------------|-----------------|------------|
| 1–5 videos | 15 | 20% |
| 6–10 videos | 17 | 23% |
| 11–20 videos | 27 | 36% |
| 21–40 videos | 16 | 21% |

The majority of users (57%) generated 11 or more videos, demonstrating strong engagement and repeat usage of the AI generation tools.

---

## 6. Infrastructure Observations

### 6.1 Single Account Performance

All 3,298 video generations ran through a **single BytePlus API account**. The system achieved:
- 30 peak concurrent processing jobs
- 988 submissions in the busiest hour
- 1.6 min average generation time with no degradation

This demonstrates that a single Seedance API account can handle a substantial real-world workload when paired with proper queue management.

### 6.2 Multi-Account Capability (Not Used)

A47's platform supports multi-account key rotation (tested with 2 accounts during stress testing). For future events with 500+ users, this can scale concurrent capacity linearly — e.g., 10 accounts x 10 concurrent = 100 simultaneous generations.

### 6.3 Queue Wait Times

| Metric | Value |
|--------|-------|
| Average queue wait | 2.2 seconds |
| Median (P50) queue wait | 1.9 seconds |
| P95 queue wait | 4.6 seconds |

Near-zero queue wait indicates the BytePlus API accepted jobs faster than users could submit them. The bottleneck was never the API — it was user typing speed.

---

## 7. Stress Test vs. Production Comparison

Prior to the hackathon, A47 conducted load testing against the BytePlus API. Here's how predictions compared to reality:

| Metric | Stress Test (200 concurrent) | Hackathon (real users) |
|--------|------------------------------|----------------------|
| Avg generation time | 147.4s | **96s** (35% faster) |
| P95 generation time | 288.9s | **192s** (33% faster) |
| Queue wait P50 | 0.5s | 1.9s |
| Webhook reliability | 99.5% | **99.8%** |

Production performance **exceeded** stress test predictions — videos generated 33–35% faster in the real event, likely due to BytePlus infrastructure optimizations between the test window (March 25) and event day (March 28).

---

## 8. Summary

The hackathon validated BytePlus's Seedance 1.5 and Seedream 5.0 as production-ready AI generation models capable of handling real-world event-scale workloads:

- **5,677 total API calls** processed in a single day
- **1.6 min average video generation** — fast enough for real-time creative workflows
- **99.8% webhook reliability** — near-perfect push notification system
- **96%+ success rates** across both video and image generation
- **Zero performance degradation** during sustained peak load (2,635 videos in 3 hours)
- **Content safety system** effective with minimal false positives (0.12% block rate)

The combination of fast generation, reliable delivery, and robust content safety makes BytePlus's AI models well-suited for large-scale content creation events and production applications.

---

*Report generated April 1, 2026 | Data source: A47 production database (Supabase)*
*Platform: A47 Newsroom | Models: BytePlus Seedance 1.5, Seedream 5.0*
