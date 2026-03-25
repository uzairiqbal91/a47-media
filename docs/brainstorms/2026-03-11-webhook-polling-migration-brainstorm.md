# Brainstorm: BytePlus Webhook + Reduced Polling Migration

**Date:** 2026-03-11
**Status:** Decided
**Context:** Hackathon prep (March 28, 2026) — 1,000+ users, majority using AI video generation

---

## What We're Building

Replace the current 15-second client polling architecture with BytePlus's native `callback_url` webhook support, backed by reduced-frequency polling (60s) as a safety net. This eliminates ~75% of server load from status checks while maintaining reliability.

### The Discovery

BytePlus ModelArk's "Create a video generation task" API natively supports a `callback_url` string parameter:
- Ark sends a callback on every status change (queued, running, succeeded, failed, expired)
- Callback body matches the "Query video generation task" response
- Retries 3 times if no acknowledgment within 5 seconds
- Expiration supported via `execution_expires_after` field

**Docs:** https://docs.byteplus.com/en/docs/ModelArk/1520757

---

## Why This Approach

### Current Architecture (Polling)

```
Client → 15s poll → GET /api/ai-videos/[id] → poll BytePlus API → (if done) download video → upload to Supabase → update DB
```

**Problems at 1,000 users:**
- ~300 concurrent users polling every 15s = **20 req/s to Vercel + Supabase** (just for status checks)
- Each poll that hits BytePlus also triggers a downstream API call
- 10s server-side debounce helps but still creates DB reads on every request
- The download+reupload (8-100MB) happens inside a user-triggered poll — wastes the user's request waiting

### New Architecture (Webhook + Reduced Polling)

```
Submit: Client → POST /api/ai-videos → submitSeedanceJob(callback_url=...) → BytePlus

Completion (happy path): BytePlus → POST /api/webhook/byteplus-video → download video → upload to Supabase → update DB

Client notification: Client polls GET /api/ai-videos/[id] every 60s → sees 'completed' immediately (DB already updated by webhook)

Fallback: If webhook never fires, 60s polling still catches completion via existing pollSeedanceJob() logic
```

**Load reduction:**
- Polling: 20 req/s → ~5 req/s (60s intervals instead of 15s)
- BytePlus API calls from server: eliminated in happy path (webhook delivers the result)
- Download+reupload: triggered by webhook (background), not by user poll request

---

## Key Decisions

### 1. Reliability: Webhook + Reduced Polling (not webhook-only)
- Webhook handles the happy path (instant notification + background download)
- Client polling reduced from 15s to 60s as safety net
- If webhook fails after 3 retries, polling still catches it
- **Rationale:** 2 weeks before hackathon — can't risk webhook-only with no fallback

### 2. Client Notification: Reduced Polling (not SSE or Supabase Realtime)
- Client still polls GET /api/ai-videos/[id] but at 60s intervals
- At 300 concurrent users: ~5 req/s — very manageable
- **Rationale:** Simplest change (just adjust sleep interval in AiVideoStudio.tsx), zero new client dependencies, zero new infrastructure

### 3. Webhook Auth: Secret Token + Task ID Verification
- Embed a secret token as query param in callback_url: `/api/webhook/byteplus-video?token=BYTEPLUS_WEBHOOK_SECRET`
- Also verify the `task_id` from the callback payload exists in DB and is in `processing` state
- **Rationale:** Belt and suspenders — secret prevents random attackers, task ID check prevents replay attacks

### 4. Celery/BullMQ: Not Needed
- BytePlus IS the task queue — it queues, processes, and notifies via callback
- Our stack is TypeScript/Next.js on Vercel (serverless) — no persistent workers to run Celery
- The webhook endpoint on Vercel handles the "background work" (download + reupload) triggered by BytePlus's push

---

## What Changes

### New Files
- `src/app/api/webhook/byteplus-video/route.ts` — Webhook receiver endpoint

### Modified Files
- `src/lib/ai/ai-video-providers.ts` — Add `callback_url` param to `submitSeedanceJob()`
- `src/app/api/ai-videos/route.ts` — Pass webhook URL when submitting jobs
- `src/components/ai-videos/AiVideoStudio.tsx` — Change poll interval from 15s to 60s

### What Stays the Same
- `src/app/api/ai-videos/[id]/route.ts` — Polling endpoint stays as-is (fallback path)
- DB schema — No changes needed (`ai_video_generations` table already has all needed columns)
- Storage — Same Supabase `ai_videos` bucket (or TOS if migrated by then)
- Client UX — Same shimmer cards, same VideoPreview on completion

### New Env Vars
- `BYTEPLUS_WEBHOOK_SECRET` — Shared secret for webhook auth

---

## Webhook Endpoint Design

The new `/api/webhook/byteplus-video` endpoint needs to:

1. **Verify auth:** Check `?token=` matches `BYTEPLUS_WEBHOOK_SECRET`
2. **Parse callback body:** Extract task_id and status from BytePlus payload
3. **Look up DB row:** Find `ai_video_generations` row by `external_task_id` — reject if not found or not in `processing` state
4. **Handle status transitions:**
   - `succeeded` → SSRF check video URL → download → upload to Supabase storage → update DB to `completed`
   - `failed` / `expired` → update DB to `failed` with error message
   - `queued` / `running` → acknowledge but no action (optional: update `updated_at` for debounce)
5. **Idempotency:** Reuse the existing check-and-set pattern from `[id]/route.ts` — only one request can claim the completion transition
6. **Return 200 quickly:** BytePlus expects acknowledgment within 5 seconds. If download+reupload takes longer, acknowledge first and process async (or rely on `maxDuration=120`)

**Critical: `maxDuration = 120`** is needed on the webhook route too — download+reupload of large videos can take 30-90 seconds.

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| BytePlus callback_url doesn't work as documented | Low | High | Polling fallback catches it; test in dev first |
| Webhook endpoint times out during download+reupload | Medium | Low | `maxDuration=120` on Vercel Pro; if it fails, polling fallback handles it |
| Webhook floods during peak (300 callbacks in 5 min) | Medium | Low | Each callback is independent; Vercel scales functions automatically |
| Secret token leaked | Low | Medium | Rotate via env var; task ID check is second layer |
| Callback body format differs from docs | Low | Medium | Validate payload shape; log unexpected formats; fall back to polling |

---

## Resolved Questions

- **Do we need Celery/BullMQ?** → No. BytePlus is the task queue. Webhook replaces the need for any background worker infrastructure.
- **How does the client know the video is done?** → Reduced polling (60s). Webhook updates DB in background, poll sees `completed`.
- **What about Supabase Realtime?** → Not needed. 5 req/s from reduced polling is trivial. Adding Realtime is a new dependency with uncertain behavior under 1,000 WebSocket connections.

---

## Implementation Priority

This should be implemented **after** the BytePlus meeting confirms:
1. `callback_url` works with Seedance 2.0 (not just 1.5)
2. The callback body format for video generation tasks
3. Whether the callback includes the video URL directly or just the status

**Timeline:** ~1 day of dev work + 1 day testing = done by March 14-15, well before hackathon.
