---
title: "600-Video Stress Test Rerun Setup"
date: 2026-03-25
status: brainstorm
tags: [stress-test, byteplus, monitoring, live-logging]
---

# 600-Video Stress Test Rerun Setup

## What We're Building

Prepare and run a second 600-video stress test against production (`www.a47media.com`) for BytePlus, with enhanced live monitoring that shows per-video completion times and BytePlus generation duration.

**Key constraint**: No code push to production. All monitoring runs locally, reading from Supabase.

## Why This Approach

- Production already has all latest code (immediate CDN serve, 100 concurrent slots)
- BytePlus requested a retest after increasing Andre's concurrency from 50 → 100 (potentially 200)
- Previous test (Mar 19) lacked per-video timing visibility — only aggregate averages
- `monitor-queue.ts` runs locally and polls Supabase directly — can be enhanced without deploying anything

## Key Decisions

1. **Target**: Production (`www.a47media.com`) — no preview deploy or local server needed
2. **Live monitoring**: Enhance `monitor-queue.ts` to show per-video completion events with timing
3. **BytePlus timing**: Track via monitor script (status transition timestamps) rather than adding a DB column — avoids code deploy
4. **Test parameters**: Same as previous — `byteplus600` scenario (200 VUs × 3 iter = 600 videos, 720p, 10s, Seedance 1.5)
5. **Concurrent slots**: `MAX_GLOBAL_CONCURRENT_JOBS=100` (already set on Vercel)

## Setup Checklist

### Pre-Test
- [ ] Re-seed test users: `npx tsx scripts/stress-test/seed-test-users.ts` (all 599 were deleted)
- [ ] Verify Vercel env vars: `ARK_API_KEYS`, `BYTEPLUS_WEBHOOK_SECRET`, `MAX_GLOBAL_CONCURRENT_JOBS=100`, `USE_MOCK_PROVIDER` must be unset
- [ ] Enhance `monitor-queue.ts` with per-video completion log and timing breakdown
- [ ] Coordinate timing with BytePlus team
- [ ] Clear any stuck test videos: `node scripts/stress-test/cleanup-test-videos.js`

### During Test
- Terminal 1: `k6 run scenarios/video-generation.js --env SCENARIO=byteplus600 --env BASE_URL=https://www.a47media.com`
- Terminal 2: `npx tsx scripts/stress-test/monitor-queue.ts` (enhanced live log)
- Terminal 3: Vercel logs (`vercel logs --follow`)

### Post-Test
- Run `npx tsx scripts/stress-test/verify-test-results.ts`
- Run `node scripts/stress-test/verify-credits.js`
- SQL queries for timing analysis, webhook vs poll split, reupload status
- New: Query for BytePlus generation time (processing duration)

### Cleanup
- `npx tsx scripts/stress-test/cleanup-safe.ts --dry-run` then execute
- Verify zero test artifacts via SQL

## Monitor Enhancements Needed

### Current `monitor-queue.ts`
- Shows aggregate status counts with progress bars
- Shows average completion time
- Shows account distribution
- Polls every 5s

### Enhancements (no deploy needed — runs locally)
1. **Per-video completion log**: Stream "Video X completed in Ns (queue: Xs, generation: Xs)" as each video finishes
2. **Track status transitions**: When a video moves `pending → processing`, record the timestamp. When `processing → completed`, calculate BytePlus generation time = `completed_at - processing_started_at`
3. **Rolling P50/P95**: Update percentiles as videos complete
4. **Reupload tracking**: Show `reupload_status` distribution (new with immediate CDN serve)
5. **Fix pagination bug**: Currently only fetches first page of 100 test users — need to paginate for 599 users

## Known Issues to Fix Before Test

1. **`monitor-queue.ts` pagination**: Only fetches 100 users, need all 599
2. **`verify-test-results.ts` pagination**: Same `listUsers` bug — uses `perPage: 1000`
3. **`cleanup-test-users.ts` pagination**: Known bug at 300+ users

## Metrics to Capture

| Metric | How | New? |
|--------|-----|------|
| Total wall time | k6 + SQL | No |
| Per-video total time | Enhanced monitor | **Yes** |
| BytePlus generation time | Monitor (processing duration) | **Yes** |
| Queue wait time | Monitor (pending duration) | **Yes** |
| P50/P95 completion | SQL + monitor | Partially |
| Webhook vs poll split | SQL (`completed_via`) | No |
| Reupload time | SQL (`reupload_status` timing) | **Yes** |
| Slot utilization | Monitor (processing count / max) | No |
| Credit accuracy | `verify-credits.js` | No |

## Comparison Goals (vs Mar 19 Test)

| Metric | Mar 19 (50 slots) | Expected (100 slots) |
|--------|-------------------|---------------------|
| Wall time | ~32 min | ~15-20 min |
| Avg per video | 349.6s | ~175-250s (less queue wait) |
| Queue peak | 49/50 | 99/100 |
| Completion overhead | +20-60s | **0s** (CDN serve) |
| Slot hold time | ~80-150s | ~60-91s |
