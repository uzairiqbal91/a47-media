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

---

## Implementation Details (extracted from CLAUDE.md, Apr 2026)

### Error Categories (Apr 2026)
- `src/lib/ai/video-error-categories.ts` — pattern-matched, order matters: face rejection BEFORE generic content policy.
- **Face rejection**: Seedance 2.0 rejects real human faces in references (`InputImageSensitiveContentDetected` / `PrivacyInformation`). Tells users to use illustrated/non-photorealistic images.
- **413 handling**: Caught in `ReferenceUploadZone.tsx`, `VideoGeneratorForm.tsx`, `AiVideoStudio.tsx`.
- **Refine button**: Hidden via `{false && ...}` in `VideoLightbox.tsx`.

### Seedance 2.0 specifics
- **Content array**: Uses `content[]` with typed roles (`first_frame`, `last_frame`, `reference_image`, `reference_video`, `reference_audio`) — NOT flat params like 1.5. Builder: `buildSeedance2Content()`. Submitter: `submitSeedance2Job(modelId, ...)`. First/last frame roles cannot mix with reference_* roles.
- **Constraints**: 720p only (no 1080p), duration 4-15s (-1 = smart), ratio includes `21:9`, no `camera_fixed`, real faces NOT supported, prompt limit 1000 words (~5000 chars), no negative prompt.
- **Video upload >4.5MB**: Reference videos (up to 50MB) use Supabase signed URL upload via `/api/ai-videos/upload-video`.
- **Video reference validation**: Client-side in `ReferenceUploadZone.tsx` — pixel count 409,600-927,408, duration 2-15s/video (total ≤15s), 300-6000px, 24-60 FPS.
- **Drain queue**: `drain-pending-jobs.ts` detects `isSeedance2()` and dispatches `submitSeedance2Job()` vs `submitSeedanceJob()`.
- **DB CHECK constraint**: Adding a new model requires a migration AND running the SQL on Supabase. Migration: `supabase/migrations/20260414_add_seedance2_models.sql`.

### Enhance prompt model-aware
- `loadSeedanceGuide('1.5' | '2.0')` loads version-specific guide. 2.0 uses BytePlus's official SKILL.md (`docs/seedance-2.0-prompt-guide.md`).
- Disabled when video/audio refs attached.
- Wan models have a separate LLM enhance (no pre-passes) plus DashScope's native `prompt_extend` (default false — `true` produced worse quality, tested Apr 2026). UI label: "Prompt Extend." Never combine our enhance with `prompt_extend`. See `docs/solutions/integration-issues/dual-prompt-enhancement-seedance-wan-gating.md`.

### Hidden models / negative prompt / frame URL
- **Hidden models**: `hidden: true` in `ai-video-models.ts` filters from UI dropdown. Backend still accepts them. Seedance 1.5 hidden since Apr 2026 (Wan 2.7 preferred).
- **Negative prompt**: All models. `input.negative_prompt` for DashScope, `req_params.negative_prompt` for Seedance. Max 500 chars.
- **Frame URL validation**: `isValidFrameUrl()` accepts user-scoped Supabase uploads OR BytePlus CDN URLs (via `isBytePlusCdnHost`, excludes Supabase hostname to prevent cross-user access).

### Rebase verification
After rebasing on upstream/main, ALWAYS run `grep -c` checks on critical patterns in `enhance-prompt/route.ts` and `load-seedance-guide.ts`. Upstream PRs touching the same files can silently revert changes during a clean rebase.

### HeyGen Engine IV (I2V)
- `PRESENTER_PROVIDER=heygen` (default) or `omnihuman`. Provider dispatcher in `scene-processor.ts` auto-falls back to OmniHuman on 429/5xx. Auth errors (401/402/403) fail immediately.
- Talking photo IDs pre-uploaded: Ali=`352f7fe68c6a4b63a53a187e3cee21ee`, Aisha=`cddc5c1478e94d0cb7e7f661a4fae47a`. Module: `worker/pipeline/heygen.ts`.
- **API gotcha**: `talking_photo.list` returns `id` field, NOT `talking_photo_id` — use fallback accessor. Photo upload: binary → `upload.heygen.com/v1/asset` → `image_key` → `/v2/photo_avatar/avatar_group/create` → poll until completed.
- **Presenter dual data source**: Frontend reads Supabase `presenters` table; worker reads `worker/presenters.ts`. Update BOTH. Portraits must exist in `A47` AND `video_gen_A47` buckets.
- Solution doc: `docs/solutions/integration-issues/heygen-omnihuman-presenter-avatar-api-migration.md`.

### Credit billing & idempotency
- Upfront `deduct_credits` RPC → refund on failure. 402 for insufficient credits.
- **Unified rate**: 1 credit/s (720p), 2 credits/s (1080p) — all models. See [video-model-pricing.md](reference/video-model-pricing.md).
- **Idempotency**: Both webhook and polling use CAS `processing → downloading` to claim the row.

### Swap-frame
- **Timeouts**: `maxDuration=120`, bail-out at 90s, per-fetch 30s. Img2img with reference frame is slower than text-only.
- **CDN immediate serve**: Returns Seedream CDN URL immediately (saves 15-30s vs reupload). CDN URL (24h TTL) is consumed immediately as `firstFrameUrl` for Seedance. No Supabase reupload.
- **No-text safeguard**: Generated frames must not contain text/captions. Enforced via (1) positive prompt suffix "No text, no words, no letters..." (most effective), (2) `negative_prompt`, (3) system prompt in `swap-frame/route.ts`, (4) system prompt in `refine-prompt/route.ts`, (5) `stripTextFromPrompt()` regex. If text was stripped from prompt, reference image is skipped.

### Immediate CDN serve (Mar 24, 2026)
- On completion, `video_url` is set to provider CDN URL immediately. Background cron `/api/cron/ai-video-reupload` reuploads to Supabase every 60s. `provider_video_url` stores original CDN URL permanently.
- `reupload_status`: NULL → pending → uploading → completed/failed. CDN URL TTL ~24h.
- Queue slot freed instantly. URL pinning in `VideoCard`/`VideoLightbox` prevents playback restart during URL swap.
- Emergency rollback: `scripts/emergency-reupload.ts`. Test results: [cdn-immediate-serve-test-results.md](solutions/performance-issues/cdn-immediate-serve-test-results.md).

### Concurrency control
- `MAX_GLOBAL_CONCURRENT_JOBS` controls BOTH global and per-account limit. Per-account = global / num_accounts. Default 100 per account.
- Code: `byteplus-accounts.ts` (`getMaxGlobalConcurrent()`, `getMaxPerAccount()`).
- **Bug history**: per-account was hardcoded to 50, blocking even with env=100. Fixed in PR #150.

### Reupload cron batching
- `/api/cron/ai-video-reupload` processes `REUPLOAD_BATCH_SIZE` videos per 60s cycle (default 3, set to 10 on Vercel).
- Sequential processing — one buffer in memory at a time. Safe on 512MB. For 1080p 12s (~30MB), max safe batch ~5-6 within 120s `maxDuration`.
- 24h CDN TTL, 12h safety cutoff. Vercel crons only run on production deployment.

### Stress test status / monitoring
- `/api/stress-test-status`: env-var gated (`STRESS_TEST_STATUS_TOKEN`). Reads `test-users.json` (fast) or paginated `listUsers` fallback. Queries batched at 50 IDs.
- `monitor-queue.ts` (Mar 25, 2026): per-video completion events with timing breakdown, rolling P50/P95, reupload status, slot utilization %. All `.in()` queries batched at 50.

---

## Presenter & Voice Registry + Command Builder (Apr 20, 2026)

### Page
- `/dashboard/templates?tab=video-templates` — `VideoCommandBuilder` rendered below `VideoTemplateCatalog` (separated by a divider).

### DB
- `presenters` table extended with `heygen_image_key`, `heygen_talking_photo_id`, `updated_at`.
- New `video_voices` table stores ElevenLabs voices (slug, name, model, `elevenlabs_voice_id` — server-only).
- Migration: `supabase/migrations/20260420_presenter_voice_registry.sql`.
- **Slug immutability**: DB trigger `prevent_slug_change()` on both tables (slugs used in command output and storage paths).

### System vs custom presenters
- `SYSTEM_PRESENTER_SLUGS = new Set(['ali', 'aisha'])`.
- System presenters use `--presenter slug`. Custom use `--presenter "portrait_url"` (SKILL.md Step 1 downloads from URL).
- Never use portrait URL for system presenters — they have pre-uploaded HeyGen talking photo IDs.

### Voice ID security
- `elevenlabs_voice_id` is NEVER returned to the client. Command builder fetches it on-demand via `GET /api/video-voices/[slug]/resolve` (auth-gated) just before copying.
- Client state holds slug + display name only.

### Dual-bucket portrait upload
- New presenters upload portrait to BOTH `A47` (frontend display) AND `video_gen_A47` (worker access) in parallel.
- On INSERT failure, `Promise.allSettled` cleans up both. Path: `presenters/<slug>/portrait.<ext>` in each.

### API routes
- `POST /api/presenters` — FormData (4MB), dual-bucket parallel upload, returns `{ id, slug, name, thumbnail_url }`.
- `POST /api/video-voices` — JSON body, Zod validation, validates ElevenLabs voice ID against ElevenLabs API before insert. Returns voice without `elevenlabs_voice_id`.
- `GET /api/video-voices/[slug]/resolve` — returns `{ voiceId }` only.

### Components
- `PresenterSelector.tsx` (grid, `ring-2 ring-primary` selection)
- `VoiceSelector.tsx` (list, speaker icon when `sample_url` set — `storage.googleapis.com` must be in `media-src` CSP)
- `AddPresenterDialog.tsx` (drag-drop + AbortController on close)
- `AddVoiceDialog.tsx` (ElevenLabs ID + model picker)
- `VideoCommandBuilder.tsx` (assembles full command)

### Defaults & SKILL.md
- Liam (`TX3LPaxmHKxFdv7VOQHJ`, `eleven_multilingual_v2`) seeded as system default (`created_by = NULL`). "Default" badge.
- Ali + Liam are excluded from flags (SKILL.md defaults). Only non-default selections add `--presenter`/`--voice`.
- **SKILL.md fix (Apr 20)**: Step 4 `VOICE_ID` was hardcoded to Liam. Fixed to reference `<voice_id_from_step1>` so `--voice` flag is honoured. File: `~/.claude/skills/video/SKILL.md`.
