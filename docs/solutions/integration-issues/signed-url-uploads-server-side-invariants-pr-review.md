---
title: "Signed-URL Uploads Need Server-Side Invariants — PR Review Hardening"
category: integration-issues
tags:
  - storage
  - supabase
  - rate-limiting
  - ssrf
  - video-generation
  - byteplus
  - code-review
module: ai-video-generator
symptom: >-
  PR #184 (Seedance 2.0 + multimodal references) introduced a new
  /api/ai-videos/upload-video route that returns Supabase signed upload
  URLs to bypass Vercel's 4.5MB body cap. Initial review found the route
  (a) had no rate limit, (b) only validated fileSize from the client's
  own claim, and (c) left reference uploads in ai_videos/{uid}/uploads/
  with no cleanup path. Several smaller P3 issues existed in the
  Seedance 2.0 submit path — dead negative_prompt suffixing, a soft
  fallback on missing modelConfig in the drain queue, and an
  enhance-prompt SSRF check that rejected legitimate BytePlus CDN URLs.
root_cause: >-
  Signed upload URLs move the byte stream out of the Next.js route,
  which also moves size/MIME enforcement out of the route. If the
  bucket itself isn't configured with file_size_limit + allowed_mime_types,
  the route's fileSize check is advisory — the client can lie and upload
  anything up to Supabase's global limit. Bypassing Vercel's 4.5MB cap
  also means the route loses that accidental rate limiter, so an
  authenticated attacker can spam signed URLs as fast as the control
  loop allows. None of these are exploitable in isolation but they
  compound over time into storage bloat and abuse surface.
date: 2026-04-15
---

# Signed-URL Uploads Need Server-Side Invariants — PR Review Hardening

## Problem

PR #184 added Seedance 2.0 + multimodal references (images, videos, audio). To support reference video uploads up to 50 MB, it introduced `/api/ai-videos/upload-video`, which returns a Supabase **signed upload URL** so the client can `PUT` directly to storage and sidestep Vercel's 4.5 MB request body cap.

Initial review surfaced four concrete gaps:

1. **No rate limit on the signed-URL issuer.** `upload-frame` and `upload-audio` are naturally throttled by Vercel's body cap (uploads go through the function). `upload-video` doesn't — a caller can request new signed URLs in a tight loop.
2. **`fileSize` was only validated from the client-supplied JSON body.** The real cap needed to live in the `ai_videos` bucket policy (`file_size_limit`) or an attacker could claim `fileSize: 1000` and then `PUT` a 5 GB file.
3. **No lifecycle for reference uploads.** Files under `ai_videos/{userId}/uploads/` are consumed once at generation time and never referenced again, but nothing deleted them. Over weeks this turns into unbounded storage.
4. **Cross-env migration drift risk.** The PR's `ai_video_generations_model_check` migration was applied by hand in prod via Supabase SQL editor. Other envs wouldn't pick it up automatically.

Plus several P3 code smells:

- `buildSeedance2Content` appended `--negative_prompt …` to the text prompt, but Seedance 2.0 does not document a negative prompt field and the UI hid it. Dead code that would have shipped to the provider as plain text.
- `drain-pending-jobs` used `modelConfig?.modelId ?? row.model` as a fallback — if the model config was missing, it would submit the short slug (e.g. `seedance-2-0`) instead of the real BytePlus model id and get a 400 from the provider instead of failing fast.
- `/api/ai-videos/enhance-prompt` rejected BytePlus CDN URLs in its SSRF check, which would block enhance for any frame coming out of swap-frame's CDN-immediate-serve path.
- `upload-video` accepted a `fileName` field that was never used.

## Investigation

Starting state on the PR branch:

```ts
// upload-video/route.ts — original
if (!fileSize || typeof fileSize !== 'number' || fileSize > MAX_VIDEO_SIZE) {
  return NextResponse.json({ error: 'File must be under 50 MB' }, { status: 400 })
}
// ... createSignedUploadUrl() ...
// Done. No rate limit, no server-side size enforcement downstream.
```

Checked the bucket setup:

```sql
SELECT id, file_size_limit, allowed_mime_types
FROM storage.buckets WHERE id = 'ai_videos';
-- id=ai_videos, file_size_limit=NULL, allowed_mime_types=NULL
```

Confirmed: no server-side cap. The route's 50 MB check was advisory only.

Checked the existing rate-limit pattern in `swap-frame/route.ts`:

```ts
const swapFrameRateLimit = new Map<string, number[]>()
const MAX_SWAP_PER_HOUR = parseInt(process.env.MAX_SWAP_FRAME_PER_HOUR || '30', 10)
function checkRateLimit(userId: string): boolean { /* sliding window */ }
```

In-memory, resets on deploy, accepted as "v1" for other AI routes in this codebase. Good template to mirror.

Checked existing cron wiring — `vercel.json` declares crons and routes under `/api/cron/*` follow a pattern of verifying `Authorization: Bearer ${CRON_SECRET}`. No per-env state needed to wire a new daily job.

## Root Cause

Signed-URL uploads break three assumptions that normal Next.js routes give you for free:

1. **Rate limit via body-cap**: when the bytes flow through the function, Vercel's 4.5 MB cap rate-limits you mechanically — a user can only push so many megabytes per minute through a single route. Signed URLs bypass this.
2. **Size invariant enforced by the runtime**: the function runtime never sees the uploaded bytes, so any `if (fileSize > MAX)` check in the route is only as honest as the client.
3. **Cleanup responsibility**: uploads that flow through a function can be tied to a job row at insert time. Uploads that flow through a signed URL are decoupled from the generation request — the file exists even if the user never submits the job.

Every one of those assumptions has to be re-established explicitly when you introduce a signed-URL path.

## Solution

### 1. Rate-limit the signed-URL issuer

```ts
// upload-video/route.ts
const uploadRateLimit = new Map<string, number[]>()
const MAX_UPLOADS_PER_HOUR = parseInt(process.env.MAX_VIDEO_UPLOADS_PER_HOUR || '60', 10)

function checkRateLimit(userId: string): boolean {
  const now = Date.now()
  const hourAgo = now - 3_600_000
  const attempts = (uploadRateLimit.get(userId) || []).filter(t => t > hourAgo)
  uploadRateLimit.set(userId, attempts)
  return attempts.length < MAX_UPLOADS_PER_HOUR
}

// ... inside POST handler ...
if (!checkRateLimit(user.id)) {
  return NextResponse.json(
    { error: `Upload rate limit exceeded (${MAX_UPLOADS_PER_HOUR}/hour). Please wait and try again.` },
    { status: 429 }
  )
}
```

Only record the attempt **after** `createSignedUploadUrl` succeeds, so server errors don't burn a user's quota.

### 2. Enforce size + MIME at the bucket layer

```sql
-- supabase/migrations/20260415_ai_videos_bucket_limits.sql
UPDATE storage.buckets
SET
  file_size_limit = 52428800,  -- 50 MB
  allowed_mime_types = ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/bmp',
    'video/mp4', 'video/quicktime',
    'audio/mpeg', 'audio/wav', 'audio/x-wav'
  ]
WHERE id = 'ai_videos';
```

This is the real cap. The route's `fileSize` check becomes an early-reject UX nicety — if the client lies, Supabase rejects the `PUT` at the storage layer with a 413 regardless of what the route accepted. Applied to prod via MCP and verified:

```sql
SELECT id, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'ai_videos';
-- [{"id":"ai_videos","file_size_limit":52428800,"allowed_mime_types":[...9 types]}]
```

### 3. Daily orphan cleanup cron

```ts
// src/app/api/cron/ai-videos-cleanup-uploads/route.ts
const ORPHAN_TTL_DAYS = parseInt(process.env.AI_VIDEOS_ORPHAN_TTL_DAYS || '7', 10)
const MAX_DELETES_PER_RUN = parseInt(process.env.AI_VIDEOS_CLEANUP_MAX || '500', 10)

export async function GET(request: NextRequest) {
  // Verify CRON_SECRET
  // List user folders under bucket root (paginated)
  // For each {uid}/uploads/, list files and collect paths where created_at < cutoff
  // Batch-delete in chunks of 100 via serviceClient.storage.from(BUCKET).remove(chunk)
}
```

Wired in `vercel.json`:

```json
{ "path": "/api/cron/ai-videos-cleanup-uploads", "schedule": "0 6 * * *" }
```

Safe defaults: only deletes files **older than 7 days**, hard cap of 500 deletes per run so a runaway list can't nuke everything in one cycle. TTL and cap are env-configurable.

### 4. P3 cleanups

**Kill dead `negative_prompt` emission for Seedance 2.0.** The field isn't documented by BytePlus and the UI hides it:

```ts
// Before
function buildSeedance2Content(prompt, references, negativePrompt?) {
  // ...
  const fullPrompt = negativePrompt ? `${prompt} --negative_prompt ${negativePrompt}` : prompt
  content.push({ type: 'text', text: fullPrompt })
}

// After — negativePrompt removed from signature, no suffix
function buildSeedance2Content(prompt, references) {
  // ...
  content.push({ type: 'text', text: prompt })
}
```

Also removed `negativePrompt` from `submitSeedance2Job` and both callers (`route.ts`, `drain-pending-jobs.ts`).

**Hard-fail `drain-pending-jobs` on missing model config:**

```ts
if (isSeedance2(row.model)) {
  const modelConfig = AI_VIDEO_MODELS[row.model as keyof typeof AI_VIDEO_MODELS]
  if (!modelConfig) throw new Error(`Unknown Seedance 2.0 model slug: ${row.model}`)
  taskId = await submitSeedance2Job(modelConfig.modelId, row.prompt, opts, apiKey)
}
```

The old `??` fallback would submit the short slug to BytePlus and get a confusing 400. Better to surface the real problem (config drift) immediately.

**Accept BytePlus CDN URLs in enhance-prompt:**

```ts
import { isBytePlusCdnHost } from '@/lib/ai/ai-image-models'

function isValidImageUrl(url: string | undefined, userId: string): boolean {
  if (!url) return true
  return url.startsWith(`${FRAME_URL_PREFIX}${userId}/uploads/`) || isBytePlusCdnHost(url)
}
```

Mirrors the check in the main POST route so swap-frame CDN-immediate-serve output can flow into enhance without a reupload round-trip.

**Drop unused `fileName`** from the upload-video body destructure.

## Prevention

### Rule of thumb: every signed-URL route needs three things

1. **A rate limit at the issuer.** Signed URLs decouple the issuing rate from the bandwidth rate, so the issuer is the only chokepoint. Default to a conservative in-memory sliding window (60/hr/user matches this codebase's other AI routes). Record the attempt only on issuer success.
2. **A bucket policy that matches (or is stricter than) the route-level check.** `file_size_limit` and `allowed_mime_types` on the bucket are the real invariants. Treat route-level `fileSize` checks as UX early-rejects, not security boundaries.
3. **A cleanup lifecycle.** Any upload path that isn't tied 1:1 to a DB row at insert time will leak storage. Either:
   - Write the path into a row and clean up on row delete (tight coupling), or
   - Run a TTL-based cron with a conservative window (loose coupling).
   This PR uses option 2 because references aren't always persisted in DB state.

### Pre-merge checklist for routes that return signed upload URLs

- [ ] Bucket has `file_size_limit` set and matches (or is ≤) the route-level cap.
- [ ] Bucket has `allowed_mime_types` set covering every content type the route accepts.
- [ ] Route has an explicit rate limit (in-memory Map + sliding window is fine for v1).
- [ ] Cleanup cron exists and is wired in `vercel.json`, or path is linked to a DB row with on-delete cleanup.
- [ ] `CRON_SECRET` check on any new cron route.
- [ ] RLS storage policies restrict upload paths to `{uid}/…` (verify with `SELECT` against `storage.policies`).
- [ ] Migration files committed even if applied manually — don't let prod drift from repo.

### Rule of thumb: fail fast on config drift

When a lookup table is the source of truth for provider ids (like `AI_VIDEO_MODELS[slug].modelId`), never fall back to the lookup key itself. Throw. The fallback will succeed silently in one env and fail cryptically in another once the slug diverges from the real model id.

### Code review red flags for this class of PR

- "Uses signed upload URLs to bypass Vercel's 4.5MB limit" → check rate limit + bucket policy.
- Any `?.x ?? fallback` in a provider dispatch path → fallback is almost always wrong.
- New upload path without a corresponding cleanup path → storage debt.
- Migration applied via "SQL editor" in PR body → file should still exist in `supabase/migrations/` for other envs.

## Validation

```bash
npx tsc --noEmit    # clean
```

Bucket limits verified against prod via MCP:

```sql
SELECT id, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'ai_videos';
-- file_size_limit = 52428800, 9 allowed MIME types
```

Model CHECK constraint verified:

```sql
SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'ai_video_generations_model_check';
-- CHECK ((model = ANY (ARRAY['seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast',
--        'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v'])))
```

## Files Changed

- `src/app/api/ai-videos/upload-video/route.ts` — rate limit, drop `fileName`.
- `supabase/migrations/20260415_ai_videos_bucket_limits.sql` — new.
- `src/app/api/cron/ai-videos-cleanup-uploads/route.ts` — new.
- `vercel.json` — wire cleanup cron (`0 6 * * *`).
- `src/lib/ai/ai-video-providers.ts` — drop `negativePrompt` from Seedance 2.0 builder + submitter.
- `src/app/api/ai-videos/route.ts` — update `submitSeedance2Job` call site.
- `src/lib/ai/drain-pending-jobs.ts` — hard-fail on missing modelConfig; update call site.
- `src/app/api/ai-videos/enhance-prompt/route.ts` — accept BytePlus CDN hosts in SSRF check.

## Related

- PR #184 — feat(ai-videos): Seedance 2.0 + multimodal references.
- [byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist](./byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — prior SSRF allowlist work for Seedance.
- [dual-prompt-enhancement-seedance-wan-gating](./dual-prompt-enhancement-seedance-wan-gating.md) — related enhance-button gating for Seedance vs Wan.
- [byteplus-cdn-proxy-cors-ssrf-partial-mp4](./byteplus-cdn-proxy-cors-ssrf-partial-mp4.md) — reference for BytePlus CDN host handling.
