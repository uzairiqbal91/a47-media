# Vercel Concurrency Bottleneck — Brainstorm

**Date:** 2026-03-12
**Context:** 600 hackathon participants, Vercel Pro plan, video download+re-upload flow
**Status:** RESOLVED — no action needed

---

## The Question

Is Vercel's serverless function concurrency a bottleneck when 600 users generate videos simultaneously?

## Current Flow

```
BytePlus generates video (60-120s)
  → Video ready on BytePlus CDN (temporary URL, ~24hr expiry)
  → User's browser polls GET /api/ai-videos/[id]
  → Vercel function downloads video (~12MB) into ArrayBuffer
  → Vercel function re-uploads to Supabase storage (permanent)
  → User sees "completed", plays from Supabase
```

## Key Facts

| Fact | Value |
|---|---|
| Vercel Pro concurrent functions | **~12** |
| Download + upload time per video | **5-15 seconds** |
| Avg video file size | **~12 MB** (720p 5-10s) |
| BytePlus generation time | **60-120 seconds** |
| Idempotency guard | Yes — only 1 function handles each video's completion |
| Memory per function | ~3 GB available, video uses ~12-42 MB (negligible) |

## Analysis: Is This Actually a Bottleneck?

**Peak scenario:** 100 submissions in a 10-minute window → completions spread over 60-120s

- ~15-30 videos may complete in any 15-second window
- 12 concurrent Vercel functions can handle 12 per 15s window
- Overflow: 3-18 videos queue briefly, each waiting ~15s extra

**User experience at peak:** Video completion delayed by **15-30 seconds** (from ~60s to ~75-90s). Not noticeable because users don't know the exact second their video finishes generating.

**Off-peak (most of the 4 hours):** No bottleneck at all. Completions are spread out naturally.

## Approaches Considered

### 1. Do Nothing (CHOSEN)
- 15-30s extra wait at peak is acceptable
- Videos permanently stored in Supabase
- Zero risk, zero code changes
- Dev time better spent on webhook, webhook endpoint, other P1 items

### 2. Skip Re-Upload (Serve from BytePlus CDN directly)
- Instant delivery, no Vercel bottleneck
- But: BytePlus URLs expire (~24hrs) — videos lost after hackathon
- Requires CSP change (`media-src` needs `*.volces.com`)
- Rejected: users expect to keep their videos

### 3. Hybrid (BytePlus URL immediately + background re-upload)
- Best UX: instant playback + permanent storage
- But: most complex, needs background job (Vercel doesn't have persistent workers)
- Risk of video loss if background re-upload fails
- Rejected: over-engineering for a 4-hour event

## Decision

**Do nothing.** The current flow handles 600 users fine with only a minor delay at peak. The 12-function concurrency limit causes at most 15-30 seconds of extra wait, which is invisible to users since they don't know when BytePlus finishes generating.

The idempotency guard already ensures only one function handles each video — no duplicate downloads. Memory isn't a concern (12 MB × 12 = 144 MB, well within 3 GB).

## Post-Hackathon Consideration

If scaling to thousands of daily users, consider:
- Hybrid approach with webhook-triggered background re-upload
- Or skip re-upload entirely and serve from BytePlus CDN (if URL expiry is extended)
- Or Vercel Enterprise for higher concurrency limits
