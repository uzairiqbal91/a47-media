---
title: "AI Video Generator — P1/P2 Code Review Fixes"
category: security-issues
tags: [vercel, maxDuration, supabase-storage, rls, stale-jobs, pagination, memory, debounce, code-review]
module: AI Videos
date: 2026-03-10
severity: p1+p2
symptom: "Missing serverless timeout, unsecured storage bucket, stale jobs blocking rate limit, unbounded queries, buffer double-copy, external API amplification"
root_cause: "Six infrastructure gaps found during multi-agent code review of the AI Video Generator page"
files_modified:
  - src/app/api/ai-videos/[id]/route.ts
  - src/app/api/ai-videos/route.ts
  - src/app/dashboard/ai-videos/page.tsx
  - supabase/migrations/20260310_ai_videos_storage_policies.sql
related:
  - docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md
  - docs/solutions/architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md
  - docs/solutions/logic-errors/worker-reporterror-missing-status-update-blocks-concurrency.md
  - docs/solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md
---

# AI Video Generator — P1/P2 Code Review Fixes

## Problem Summary

After building the AI Video Generator page (`/dashboard/ai-videos`), a comprehensive 6-agent code review identified 10 findings (2 P1 critical, 4 P2 important, 4 P3 nice-to-have). The two P1 issues would cause production failures: (1) Vercel killing the video download/reupload mid-transfer due to missing `maxDuration`, and (2) any authenticated user being able to upload/delete files in any other user's storage folder. The four P2 issues degraded reliability and performance: stale jobs blocking the rate limiter, unbounded queries, unnecessary memory allocation, and redundant external API calls from multiple browser tabs.

## Fix 1 — `maxDuration` Export (P1)

**File**: `src/app/api/ai-videos/[id]/route.ts`

**Problem**: Vercel serverless default timeout is 10s (Hobby) / 60s (Pro). The video download+reupload route fetches 8-100MB from external CDN and re-uploads to Supabase storage — easily exceeding 60s.

**Fix**: Export `maxDuration` at the module level:

```typescript
// Allow up to 120s for download+reupload of large video files
export const maxDuration = 120
```

## Fix 2 — Storage Bucket Policies (P1)

**File**: `supabase/migrations/20260310_ai_videos_storage_policies.sql`

**Problem**: The `ai_videos` bucket had no RLS policies on `storage.objects`. Any authenticated user could upload to or delete files from any path.

**Fix**: Three policies using Supabase's `storage.foldername()` to scope access to the user's own folder (`{uid}/*`):

```sql
-- Public read (bucket is public for sharing video links)
CREATE POLICY "Public read access for ai_videos"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'ai_videos');

-- Upload restricted to own folder
CREATE POLICY "Users can upload to own folder in ai_videos"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'ai_videos'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Delete restricted to own folder
CREATE POLICY "Users can delete own files in ai_videos"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'ai_videos'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
```

**Key pattern**: `(storage.foldername(name))[1]` extracts the first path segment (the publisher_id folder). Comparing it to `auth.uid()::text` ensures users can only write to their own folder.

## Fix 3 — Stale Job Cleanup (P2)

**File**: `src/app/api/ai-videos/route.ts`

**Problem**: If a job crashes or the serverless function dies mid-processing, the row stays in `pending`/`processing` forever. This counts toward the 10/hour rate limit, blocking the user from generating new videos.

**Fix**: Auto-fail rows stuck for >30 minutes, called before the rate limit check:

```typescript
async function cleanupStaleJobs(
  userId: string,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
) {
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: 'Generation timed out' })
    .eq('publisher_id', userId)
    .in('status', ['pending', 'processing'])
    .lt('created_at', thirtyMinAgo)
}
```

**Related pattern**: Same approach used in the video worker for stuck `content_outputs` rows (see `worker-reporterror-missing-status-update-blocks-concurrency.md`).

## Fix 4 — Pagination (P2)

**Files**: `src/app/api/ai-videos/route.ts`, `src/app/dashboard/ai-videos/page.tsx`

**Problem**: `SELECT *` with no LIMIT. As users generate hundreds of videos, this causes slow page loads and high Supabase egress.

**Fix**: Added `.limit(50)` to both the API GET handler and the SSR page query:

```typescript
const { data } = await supabase
  .from('ai_video_generations')
  .select('*')
  .eq('publisher_id', user.id)
  .order('created_at', { ascending: false })
  .limit(50)
```

## Fix 5 — Buffer Double-Copy Removal (P2)

**File**: `src/app/api/ai-videos/[id]/route.ts`

**Problem**: `new Uint8Array(videoBuffer)` copies the entire ArrayBuffer before upload. For a 22MB video, this doubles peak memory to ~44MB.

**Fix**: Pass `videoBuffer` (ArrayBuffer) directly — Supabase JS client accepts it:

```typescript
// Before (unnecessary copy)
.upload(storagePath, new Uint8Array(videoBuffer), { contentType: 'video/mp4' })

// After (zero-copy)
.upload(storagePath, videoBuffer, { contentType: 'video/mp4' })
```

## Fix 6 — API Poll Debounce (P2)

**File**: `src/app/api/ai-videos/[id]/route.ts`

**Problem**: Multiple browser tabs each poll every 15s, each hitting the external API (BytePlus/DashScope). 3 tabs = 3x external API calls.

**Fix**: 10-second debounce using the row's `updated_at` timestamp:

```typescript
// Skip if last poll was <10s ago
const lastUpdated = new Date(row.updated_at).getTime()
const secondsSinceUpdate = (Date.now() - lastUpdated) / 1000

if (row.status === 'processing' && row.external_task_id && secondsSinceUpdate < 10) {
  return NextResponse.json(row)  // Return cached row, no external call
}

// Touch updated_at before making external call
await serviceClient
  .from('ai_video_generations')
  .update({ updated_at: new Date().toISOString() })
  .eq('id', row.id)
  .eq('status', 'processing')
```

**Result**: Regardless of tab count, external API is called at most once per 10 seconds.

## Prevention Checklist — New API Routes

Based on these findings, check every new API route for:

1. **Timeout**: Does it do I/O? Add `export const maxDuration` with justified value
2. **Storage policies**: New bucket? Add RLS policies in the same migration — never defer
3. **Job lifecycle**: Long-running jobs need stale detection (auto-fail after TTL)
4. **Pagination**: Every list query needs `.limit()` — never unbounded `SELECT *`
5. **Memory**: Avoid `new Uint8Array(buffer)` / `Buffer.from()` before upload — pass directly
6. **Dedup**: If polling external APIs, debounce by timestamp or in-flight request map

## Summary

| # | Priority | Fix | Impact |
|---|----------|-----|--------|
| 1 | P1 | `maxDuration = 120` | Prevents Vercel killing video transfers |
| 2 | P1 | Storage RLS policies | Prevents cross-user file access |
| 3 | P2 | Stale job cleanup | Unblocks rate limiter after crashes |
| 4 | P2 | `.limit(50)` | Bounded queries as data grows |
| 5 | P2 | Remove `Uint8Array` wrapper | ~50% less peak memory |
| 6 | P2 | 10s poll debounce | Max 1 external call per 10s |
