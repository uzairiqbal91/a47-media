# A47 Media Workbench - Platform Activity Report

**Date**: 28 March 2026 (Saturday)
**Generated**: 29 March 2026
**Context**: Seedance Hackathon event day

---

## Executive Summary

March 28 was an extraordinary spike day driven by the Seedance Hackathon event. Activity across every AI generation metric exceeded the prior 7-day average by **100-280x**. The platform handled **3,261 AI video generations** and **2,328 AI image generations** from **261 active users** — nearly all of whom signed up that same day (**284 new signups**).

| Metric | Mar 28 | 7-Day Avg (Mar 21-27) | Change |
|--------|--------|-----------------------|--------|
| New Signups | **284** | 2.6 | +10,823% |
| Active Users (DAU) | **261** | 3.4 | +7,576% |
| AI Video Generations | **3,261** | 11.7 | +27,772% |
| AI Image Generations | **2,328** | 11.7 | +19,797% |
| Credit Transactions | **4,479** | 58.3 | +7,583% |
| Content Pipeline Runs | 2 | 16.9 | -88% |
| News Articles Ingested | 39 | 118.7 | -67% |
| Social Posts Published | 0 | 0 | -- |
| Agent Chat Messages | 0 | 0.3 | -- |

---

## 1. User Signups

**Total**: 284 new users (vs 2.6/day average)

### Hourly Breakdown

| Hour (UTC) | Signups | Notes |
|------------|---------|-------|
| 00:00 | 1 | |
| 01:00 | 1 | |
| 02:00 | **139** | Peak signup hour |
| 03:00 | **101** | Second peak |
| 04:00 | 18 | |
| 05:00 | 8 | |
| 06:00 | 8 | |
| 07:00 | 1 | |
| 08:00 | 3 | |
| 09:00 | 1 | |
| 10:00 | 1 | |
| 11:00 | 1 | |
| 18:00 | 1 | |

**Peak window**: 02:00-04:00 UTC (10:00 AM - 12:00 PM SGT) — **258 signups (91%)** in a 2-hour window. This aligns with the hackathon event start time.

---

## 2. AI Video Generations

**Total**: 3,261 | **Completed**: 3,041 (93.3%) | **Failed**: 165 (5.1%) | **Cancelled**: 55 (1.7%)

### Performance Timing (completed videos)

| Metric | Value |
|--------|-------|
| Average | 34.7 min |
| P50 (median) | 30.1 min |
| P95 | 82.6 min |

### Model & Completion Breakdown

| Model | Completed Via | Count | Completed | Failed |
|-------|--------------|-------|-----------|--------|
| seedance-1-5 | webhook | 3,045 | 3,036 | 9 |
| seedance-1-5 | n/a (pending/failed) | 211 | 0 | 156 |
| seedance-1-5 | poll | 5 | 5 | 0 |

**Webhook dominance**: 99.8% of completed videos came via webhook callback. Poll fallback handled only 5 videos.

### Reupload Status (CDN -> Supabase)

| Status | Count |
|--------|-------|
| completed | 3,049 |
| null (pending/in-progress) | 211 |
| failed | 1 |

Reupload success rate: **99.97%** (3,049 of 3,050 attempted). 211 videos still pending — likely the failed/cancelled ones that never reached reupload stage.

### Hourly Video Generation Volume

| Hour (UTC) | Total | Completed | Failed | SGT Equivalent |
|------------|-------|-----------|--------|----------------|
| 03:00 | 192 | 185 | 6 | 11:00 AM |
| 04:00 | 27 | 27 | 0 | 12:00 PM |
| 05:00 | 292 | 252 | 34 | 1:00 PM |
| 06:00 | **730** | 689 | 34 | 2:00 PM |
| 07:00 | **988** | 918 | 50 | **3:00 PM (peak)** |
| 08:00 | **917** | 868 | 28 | 4:00 PM |
| 09:00 | 106 | 93 | 13 | 5:00 PM |
| 12:00 | 1 | 1 | 0 | 8:00 PM |
| 13:00 | 2 | 2 | 0 | 9:00 PM |
| 15:00 | 2 | 2 | 0 | 11:00 PM |
| 18:00 | 2 | 2 | 0 | 2:00 AM+1 |
| 23:00 | 2 | 2 | 0 | 7:00 AM+1 |

**Peak window**: 06:00-08:00 UTC (2:00-4:00 PM SGT) — **2,635 videos (80.8%)** in a 3-hour window.

**Failure spike**: Highest failure counts at hours 05-07 UTC (34, 34, 50 failures). Likely due to concurrency pressure at peak load.

---

## 3. AI Image Generations

**Total**: 2,328 | **Completed**: 2,241 (96.3%) | **Failed**: 87 (3.7%)

### Hourly Image Generation Volume

| Hour (UTC) | Total | Completed | Failed | SGT Equivalent |
|------------|-------|-----------|--------|----------------|
| 03:00 | **532** | 518 | 14 | 11:00 AM |
| 04:00 | 27 | 27 | 0 | 12:00 PM |
| 05:00 | 409 | 391 | 18 | 1:00 PM |
| 06:00 | **666** | 649 | 17 | **2:00 PM (peak)** |
| 07:00 | 488 | 464 | 24 | 3:00 PM |
| 08:00 | 151 | 150 | 1 | 4:00 PM |
| 09:00 | 27 | 27 | 0 | 5:00 PM |
| 11:00 | 8 | 3 | 5 | 7:00 PM |
| 12:00 | 10 | 2 | 8 | 8:00 PM |
| 15:00 | 1 | 1 | 0 | 11:00 PM |
| 18:00 | 9 | 9 | 0 | 2:00 AM+1 |

**Peak window**: 03:00-07:00 UTC (11:00 AM - 3:00 PM SGT) — **2,122 images (91.2%)** in a 4-hour window.

**Late-hour failures**: Hours 11-12 UTC show high failure rates (62.5-80%), possibly from users hitting credit limits or edge cases after the main event.

---

## 4. Credit Economy

### Transaction Summary

| Type | Count | Credits | 7-Day Avg Count | 7-Day Avg Credits |
|------|-------|---------|-----------------|-------------------|
| Deduction | 4,189 | -31,302 | 52.9 | -380.7 |
| Purchase | 233 | +69,660 | 4.7 | +2,837.1 |
| Refund | 57 | +87 | 0.7 | +0.7 |

**Net credit flow**: +38,445 credits (purchases far exceeded deductions — users were actively buying credits to generate content during the hackathon).

**Average purchase size**: 299 credits/purchase (likely the standard credit pack).

**Refund rate**: 1.4% of deductions resulted in refunds (57 refunds against 4,189 deductions) — healthy for a high-volume spike day.

### Hourly Credit Activity

| Hour (UTC) | Transactions | Net Credits | Notes |
|------------|-------------|-------------|-------|
| 00:00 | 2 | +600 | Pre-event purchases |
| 02:00 | 1 | +300 | |
| 03:00 | 554 | +28,342 | Heavy purchasing at event start |
| 04:00 | 73 | +9,353 | Continued purchasing |
| 05:00 | 529 | +14,812 | Mix of purchases + deductions |
| 06:00 | 1,116 | +633 | Deductions catching up |
| 07:00 | **1,166** | **-8,682** | **Peak deduction hour** |
| 08:00 | 900 | -8,318 | Heavy generation spend |
| 09:00 | 104 | -326 | Winding down |
| 10:00-17:00 | 12 | +1,189 | Trickle |
| 18:00 | 6 | +271 | |
| 23:00 | 2 | -10 | |

**Pattern**: Users front-loaded credit purchases (hours 03-05), then spent them heavily (hours 06-08). Net positive by end of day due to large initial purchases.

### Platform Credit Snapshot (as of report time)

| Metric | Value |
|--------|-------|
| Users with credits | 357 |
| Total platform balance | 109,848 credits |
| Average balance | 308 credits |
| Min balance | 0 |
| Max balance | 14,234 |

---

## 5. Content Pipeline

| Metric | Mar 28 | 7-Day Avg |
|--------|--------|-----------|
| Runs | 2 | 16.9 |
| Content Outputs | 1 | 17.4 |

Content pipeline usage was minimal on March 28 — the hackathon was focused on AI video/image generation rather than the traditional article-to-content workflow.

---

## 6. News Ingestion

| Metric | Mar 28 | 7-Day Avg |
|--------|--------|-----------|
| Articles ingested | 39 | 118.7 |

Down 67% from the weekly average. Expected for an event day where the focus was generative AI, not news content workflows.

---

## 7. Social Posting

No social posts published on March 28. No social posts in the prior 7 days either — this feature has low adoption currently.

---

## 8. Agent Chat

| Metric | Mar 28 | 7-Day Avg |
|--------|--------|-----------|
| Conversations | 0 | -- |
| Messages | 0 | 0.3 |
| Tasks | 0 | -- |

Agent chat was not used on March 28. This is a newer feature with minimal adoption so far.

---

## 9. Top 10 Most Active Users

| # | User | Videos | Images | Total Generations |
|---|------|--------|--------|-------------------|
| 1 | lynnzengcc@ | 22 | 104 | 126 |
| 2 | kyw@ | 21 | 81 | 102 |
| 3 | kjay.creator@ | 28 | 62 | 90 |
| 4 | chienhannn@ | 29 | 55 | 84 |
| 5 | tingjingyuan@ | 36 | 46 | 82 |
| 6 | 0bentos-bounce@ | 20 | 60 | 80 |
| 7 | yev.rachkovan@ | 39 | 39 | 78 |
| 8 | ltz.leong@ | 30 | 42 | 72 |
| 9 | asyraffemperor@ | 16 | 55 | 71 |
| 10 | abdulwarith92@ | 16 | 53 | 69 |

Top 10 users accounted for **854 generations** (15.3% of total). Activity was well-distributed across the 261 active users — average of ~21 generations per user.

---

## 10. Key Observations & Takeaways

### Platform Resilience
- The platform handled a **280x spike** in AI video generations with a **93.3% success rate** — strong performance under extreme load.
- AI image success rate was even higher at **96.3%**.
- Webhook completion path handled 99.8% of videos reliably. Poll fallback was barely needed.
- Reupload pipeline (CDN -> Supabase) achieved 99.97% success rate.

### Failure Analysis
- 165 video failures (5.1%) — concentrated during peak hours (05-07 UTC), suggesting concurrency-related pressure.
- 87 image failures (3.7%) — plus elevated late-hour failure rates at hours 11-12 UTC (possibly credit exhaustion or edge cases).
- 55 cancelled videos (1.7%) — user-initiated cancellations, normal behavior.

### Credit Economy Health
- 233 credit purchases generated +69,660 credits — users were willing to pay during the event.
- Net credit inflow of +38,445 suggests strong monetization during the hackathon.
- Platform holds 109,848 credits across 357 users — healthy reserve.

### Feature Adoption
- **AI Video + Image generation**: Dominant use case, especially during events.
- **Content pipeline, social posting, agent chat**: Minimal usage on this event day — these are daily-workflow features, not event features.

### Peak Load Window
- **03:00-09:00 UTC (11:00 AM - 5:00 PM SGT)**: 95%+ of all activity concentrated in this 6-hour window.
- **Absolute peak**: 07:00 UTC (3:00 PM SGT) — 988 videos + 488 images + 1,166 credit transactions in a single hour.

---

*Report generated from Supabase production database. Stress test users (`stress-*@a47-test.local`) excluded from all metrics.*
