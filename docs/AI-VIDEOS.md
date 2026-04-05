# AI Videos — Implementation Reference

**Last Updated: March 18, 2026**

> Safety-critical gotchas are in the root [CLAUDE.md](../CLAUDE.md). This doc covers implementation details.

## Architecture

Two-panel split layout: 380px form left, scrollable video history right. Webhook+polling hybrid with 60s fallback.

### Status Flow
`pending → processing → downloading → completed` (or `failed`/`cancelled`)
- `downloading` = a handler (webhook or poll) has claimed the row via CAS and is actively downloading+uploading

### Insert-First Pattern
Multi-quantity POST inserts DB rows BEFORE external API calls. Prevents orphaned tasks and makes rate limiting atomic.

## Rate Limits & Queuing

### Per-User Limits
- **Concurrency**: Max 2 active jobs (`pending`/`processing`/`downloading`). `MAX_USER_CONCURRENT_JOBS` env var (default 2). Checks `activeCount + quantity > limit`.
- **Hourly rate**: Max 50 videos/hr. `MAX_USER_HOURLY_VIDEOS` env var (default 50). Counts video rows (not API calls).
- Both limits run BEFORE credit deduction — no unnecessary refund path. Returns 429.
- **429 toast**: `AiVideoStudio.tsx` has a 429-specific handler. Shows API error message + "Check your active videos in the panel on the right."

### Global Queue System (Mar 16)
Postgres-backed queue buffers submissions when BytePlus concurrent limit is hit.
- `drainPendingJobs()` in `src/lib/ai/drain-pending-jobs.ts`
- Three drain triggers: completion (webhook/poll), cron safety net (`/api/cron/ai-video-queue` every 60s), stale cleanup
- CAS guard (`UPDATE WHERE status='pending'`) prevents double-submission
- FIFO ordering (`ORDER BY created_at ASC`)
- `MAX_GLOBAL_CONCURRENT_JOBS` env var (default 10, or `getAccountCount() × 10`)
- Fast path: under limit → submit immediately. Queue path: rows stay `pending`, UI shows "Position N in queue"

### Multi-Account Key Rotation (Mar 18)
`src/lib/ai/byteplus-accounts.ts` manages N BytePlus API keys for load-balanced generation.
- `ARK_API_KEYS` env var (comma-separated) → N accounts × 10 concurrent each
- Falls back to single `BYTEPLUS_MODELARK_API_KEY`
- `pickLeastLoadedAccount()` — random tie-break to prevent concentration
- `account_index` column on DB rows. `getAccountCounts()` counts `processing` rows per account
- On 429, drain reverts row to `pending` with `account_index=null` for retry on different account

## Webhook & Polling

### BytePlus Webhook
`/api/webhook/byteplus-video` — instant status callbacks. Auth via `?token=BYTEPLUS_WEBHOOK_SECRET` query param.
- Handles succeeded (SSRF check → CAS → download → Supabase upload → DB update), failed/expired
- Graceful degradation: if `BYTEPLUS_WEBHOOK_SECRET` not set, polling works as before
- Credit refund on all error paths. Try-catch resets to `processing` on transient failure
- Calls `drainPendingJobs()` after terminal statuses

### Polling
- 60s interval (was 15s). Webhook handles fast path; polling is safety net only
- 10s debounce on `[id]/route.ts` via `updated_at` timestamp — prevents multi-tab amplification
- 30 × 60s = 30-min timeout
- `maxDuration = 120` required — downloads 8-100MB video from provider CDN

### Stale Job Cleanup
`cleanupStaleJobs()` auto-fails rows stuck in `pending`/`processing` for >30 min. Refunds credits. Runs before submission.

## Retry & Error Handling
- `submitSeedanceJob()` retries 3× on 429/5xx with exponential backoff (1s/2s/4s + jitter). Client errors (400/401/403) fail immediately.
- Client-side error mapping: `categorizeVideoError()` in `src/lib/ai/video-error-categories.ts` → 7 categories (content policy, timeout, rate limit, expired, model unavailable, download error, submission failed) with fallback.

## Storage
- Bucket `ai_videos`: Public with RLS on `storage.objects` — upload/delete scoped to `{uid}/*` via `storage.foldername(name)[1]`

## Reference Image (Seedance 1.5)
Optional image that influences video style/subject without constraining frames. Sent to BytePlus API content array **without a `role` field** (no role = reference; `first_frame`/`last_frame` roles control frames). Max 1 no-role image per request. Stored in existing `options` JSONB. Upload slot in "Advanced options" collapsible.

## Parent Video Tracking
`parent_video_id` column (`self-referencing FK, ON DELETE SET NULL`). POST validates ownership. Best-effort update after insert.

## Enhance-Prompt Pipeline (Mar 20)
Vision pre-pass (Gemini 2.0 Flash describes attached images) → topic classifier (Claude Haiku 4.5 YES/NO gate) → web search pre-pass (Perplexity Sonar for topic-specific visual context) → duration-aware enhancement (5s=simple, 8s=moderate, 12s=complex) → condensing fallback (>1500 chars). `maxTokens` capped at 600. "Less Is More" principle + anti-patterns + Topic Awareness rule in system prompt. Both enhance-prompt and refine-prompt share rules via `loadSeedanceGuide()`. Silent degradation: classifier failure → skip search; search failure → enhance without context. Total latency ~10-12s for topic-specific prompts, ~3s for generic (classifier skips search). Prompt guide: `docs/seedance-1.5-pro-prompt-guide.md`.

Key files:
- `src/lib/ai/topic-classifier.ts` — Haiku-based YES/NO classifier (temperature 0, maxTokens 5, timeout 5s)
- `src/lib/ai/search-topic-context.ts` — Perplexity Sonar visual context search via OpenRouter
- `src/app/api/ai-videos/enhance-prompt/route.ts` — Full pipeline endpoint (`maxDuration=60`)
- `src/app/api/ai-videos/refine-prompt/route.ts` — Chat-context refinement (aligned rules)
- `src/lib/ai/load-seedance-guide.ts` — Loads + caches prompt guide at runtime

## DashScope Wan 2.7 (Apr 2026)

**Models**: `wan2.7-t2v` (text-to-video), `wan2.7-i2v` (image-to-video), `wan2.7-r2v` (reference-to-video)

**Provider**: DashScope (`dashscope-intl.aliyuncs.com`), async task flow, HTTP only (no SDK).
- Header: `X-DashScope-Async: enable`
- `input` has prompt + optional `media[]` array (I2V/R2V)
- `parameters` has `resolution` + `ratio` + `duration` + `prompt_extend` + `watermark`
- **No `audio` parameter** — audio is native in wan2.7
- **No webhook support** — DashScope is poll-only (no callback URL parameter exists)

**Media types** (critical — differs per model):
- I2V: `media[].type = 'first_frame'` (NOT `'image'`)
- R2V: `media[].type = 'reference_image'` (NOT `'image'`)

**Completion mechanism**: Server-side polling cron `/api/cron/poll-dashscope` (every 60s) + client-side 60s poll. No webhook.

**SSRF allowlist**: DashScope video URLs use variable subdomains (`dashscope-{hash}.oss-accelerate.aliyuncs.com`). Must use base domain wildcarding in `ALLOWED_VIDEO_HOSTS`.

**CSP**: `https://*.aliyuncs.com` required in both `media-src` and `connect-src` in `next.config.js`.

**Credit pricing**: `duration × {720P:4, 1080P:6}` per video.

**TODO: Scale concern** — DashScope has no webhook, so server-side polling cron is the primary completion mechanism. At scale (500+ concurrent Wan jobs), polling could hit DashScope rate limits (`Throttling.RateQuota`). Options: smart backoff, longer poll intervals, or batch polling. For hackathon-scale, prefer Seedance (has webhooks + multi-account keys).

**Key files**:
- `src/lib/ai/dashscope-video-provider.ts` — Submit/poll + error mapping
- `src/app/api/cron/poll-dashscope/route.ts` — Server-side polling cron (100 tasks, 20 concurrent)

**Reference**: [wan2.7-api-specs.md](docs/reference/wan2.7-api-specs.md) | [dashscope-video-url-ssrf-csp-dual-allowlist.md](docs/solutions/integration-issues/dashscope-video-url-ssrf-csp-dual-allowlist.md)

## Key Files

| File | Purpose |
|------|---------|
| `src/app/dashboard/ai-videos/page.tsx` | SSR page with auth + initial fetch |
| `src/components/ai-videos/AiVideoStudio.tsx` | Layout orchestrator, webhook+polling, credit billing |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Prompt form with `focusPrompt()` handle |
| `src/components/ai-videos/VideoRow.tsx` | Expandable row (InProgress/Failed/Cancelled/Completed states) |
| `src/lib/ai/ai-video-providers.ts` | Submit/poll for BytePlus + DashScope, SSRF allowlist, retry |
| `src/lib/ai/byteplus-accounts.ts` | Multi-account key management |
| `src/lib/ai/drain-pending-jobs.ts` | Queue drain function |
| `src/lib/ai/ai-video-models.ts` | Model registry + options config |
| `src/lib/ai/video-error-categories.ts` | Client-side error mapping |
| `src/app/api/ai-videos/route.ts` | GET (list) + POST (validate, billing, submit) |
| `src/app/api/ai-videos/[id]/route.ts` | GET (poll+download) + DELETE (cancel/delete) |
| `src/app/api/webhook/byteplus-video/route.ts` | BytePlus webhook receiver |
| `src/app/api/cron/ai-video-queue/route.ts` | Queue drain cron (60s) |
| `src/lib/ai/dashscope-video-provider.ts` | DashScope Wan 2.7 submit/poll + error mapping |
| `src/app/api/cron/poll-dashscope/route.ts` | DashScope server-side polling cron (60s) |
