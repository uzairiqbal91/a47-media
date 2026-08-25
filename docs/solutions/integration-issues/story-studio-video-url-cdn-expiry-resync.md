---
title: "Story Studio shot videos go black — denormalized provider CDN URL never re-synced after reupload"
category: integration-issues
date: 2026-06-18
tags: [story-studio, video, cdn-expiry, reupload, denormalization, dashscope, byteplus, supabase-storage, re-sync]
components:
  - src/app/api/story-studio/episodes/[id]/status/route.ts
  - src/lib/story-studio/drain-queued-shots.ts
  - src/app/api/story-studio/shots/[id]/variants/route.ts
  - src/app/api/cron/ai-video-reupload/route.ts
related_features: [story-studio, ai-videos]
symptom: "A Story Studio shot shows 'Done' but its video preview is black / won't play (~24h after rendering)"
root_cause: "story_shots.video_url is a one-time denorm of the provider CDN URL; the reupload cron only swaps the ai_video_generations row to a permanent Supabase URL, so the shot copy keeps the expiring CDN URL"
related_docs:
  - docs/solutions/performance-issues/ai-video-immediate-cdn-serve-background-reupload.md
  - docs/solutions/integration-issues/dashscope-failed-reupload-retry-recovery.md
  - docs/solutions/integration-issues/seedance-swap-frame-supabase-url-download-failure.md
  - docs/solutions/integration-issues/story-studio-node-canvas-settings-inspector.md
  - docs/solutions/ui-bugs/video-lightbox-black-frame-preload-metadata.md
---

# Story Studio shot videos go black — denormalized CDN URL never re-synced

## Symptom

A completed Story Studio shot renders fine and the card shows **"Done"**, but some
time later (typically within ~24h) its video preview is a **black frame that won't
play** — in the per-shot list, the canvas inspector, and the in-sequence player.
On production data, **28 of 45 completed shots** were affected at once.

The shot's stored `video_url` looked like:

```
https://dashscope-463f.oss-accelerate.aliyuncs.com/1d/ab/20260618/c8a4…   ← expired
```

while its generation row pointed at a permanent Supabase URL:

```
https://<project>.supabase.co/storage/v1/object/public/ai_videos/<uid>/<genId>.mp4
```

## Root cause

Videos are served in **two phases** (see
`ai-video-immediate-cdn-serve-background-reupload.md`):

1. On completion the provider CDN URL (DashScope OSS / BytePlus) is served
   immediately so the user sees the clip fast.
2. A background cron (`/api/cron/ai-video-reupload`) downloads the clip, reuploads
   it to the Supabase `ai_videos` bucket, and **swaps the `ai_video_generations`
   row's `video_url` to the permanent Supabase URL** + sets `storage_path`.

The trap: `story_shots.video_url` is a **denormalized copy** of the generation
row's URL, captured **once** at completion (when it was still the CDN URL). The
reupload cron only ever updates `ai_video_generations` — it never touches the
`story_shots` copy. So after reupload the shot is orphaned on the provider CDN
URL, and DashScope OSS `oss-accelerate.aliyuncs.com` URLs (and BytePlus CDN URLs)
**expire** → black/unplayable clip.

The reconcile that denormalizes the URL only fired when the **status changed** or
a completed shot had **no URL yet** — so once a shot was `completed` *with* the
CDN URL, it was never updated again:

```ts
// BEFORE — never re-syncs a completed shot whose gen URL later changed
if (mapped !== videoStatus || (mapped === 'completed' && !videoUrl)) { … }
```

Images are unaffected: keyframes, reference assets, and motion boards are written
**straight to Supabase** (`ai-generated-images` bucket) with no CDN phase, so they
never strand.

## The fix

There were **three** sites that denormalize a generation `video_url` onto a shot.
All now re-sync from the generation row instead of trusting the one-time copy.

### 1. Status route — re-sync on URL drift (client-driven heal)

`src/app/api/story-studio/episodes/[id]/status/route.ts`

```ts
const mapped = GENERATION_TO_SHOT_STATUS[gen.status] ?? videoStatus
// URL drift: the reupload cron swaps the GENERATION row's URL CDN→Supabase AFTER
// completion, so the shot's one-time denorm goes stale (and the CDN URL expires).
const urlDrift = mapped === 'completed' && !!gen.video_url && gen.video_url !== videoUrl
if (mapped !== videoStatus || (mapped === 'completed' && !videoUrl) || urlDrift) {
  videoStatus = mapped
  if (mapped === 'completed') videoUrl = gen.video_url
  await serviceClient.from('story_shots').update({
    video_status: mapped,
    ...(mapped === 'completed' && { video_url: gen.video_url, video_storage_path: gen.storage_path }),
    …
  }).eq('id', shot.id)
}
```

### 2. Drain cron — server-side heal for closed tabs

`src/lib/story-studio/drain-queued-shots.ts` (`drainStoryShots`, run every 60s by
`/api/cron/story-shot-queue`). `video_storage_path IS NULL` on a *completed* shot
is the exact tell-tale of "never re-synced to Supabase":

```ts
const { data: stranded } = await serviceClient
  .from('story_shots')
  .select('id, video_generation_id')
  .eq('video_status', 'completed')
  .is('video_storage_path', null)        // ← stranded-set predicate
  .not('video_generation_id', 'is', null)
  .limit(MAX_PER_RUN)
// …look up each gen row; if reupload finished (storage_path set), re-sync:
await serviceClient.from('story_shots')
  .update({ video_url: gen.video_url, video_storage_path: gen.storage_path })
  .eq('id', shot.id)
  .is('video_storage_path', null)        // CAS: don't clobber a concurrent heal
```

### 3. Variants route — keep the denorm consistent on version switch

`src/app/api/story-studio/shots/[id]/variants/route.ts` — when switching to a
different render version, also set `video_storage_path` (was only setting
`video_url`), so the stranded-set predicate stays meaningful:

```ts
.update({ video_generation_id: gen.id, video_url: gen.video_url,
          video_storage_path: gen.storage_path, video_status: 'completed' })
```

### 4. One-time backfill for already-stranded rows

The code fix self-heals on the next poll/cron, but to fix the existing 28 rows
immediately (their gen rows already held the Supabase URL), run in the Supabase
SQL Editor:

```sql
UPDATE story_shots s
SET    video_url = g.video_url,
       video_storage_path = g.storage_path
FROM   ai_video_generations g
WHERE  s.video_generation_id = g.id
  AND  s.video_status = 'completed'
  AND  s.video_storage_path IS NULL
  AND  g.storage_path IS NOT NULL
  AND  g.video_url IS NOT NULL;
```

(27 rows updated; post-check confirmed `still_stranded = 0` across all 47
completed shots.)

## Verification

- `ffprobe` / `ffmpeg volumedetect` on a reuploaded clip confirmed a healthy
  H.264 + AAC file (so "black/won't play" was the expired URL, not a bad file).
- SQL audit before/after: `count(*) WHERE s.video_url <> g.video_url` went 28 → 0;
  `count(*) WHERE video_storage_path IS NULL` (completed) went 28 → 0.

## Prevention / rules of thumb

- **Never trust a one-time denorm of a URL that a background job later mutates.**
  If `ai_video_generations.video_url` can be swapped (CDN → Supabase), any table
  that copies it MUST re-sync — either on read-reconcile (URL drift) or via a cron
  that detects the stale copy (`video_storage_path IS NULL`).
- **`video_storage_path IS NULL` on a completed Story Studio shot = stranded.** A
  Supabase-served shot always has a storage path; its absence is the clean
  heal-set predicate.
- When adding a new write site for `story_shots.video_url`, always write
  `video_storage_path` alongside it.
- Images/motion boards don't need this — they're written directly to Supabase
  (`ai-generated-images`), no CDN phase.
- Client URL pinning (Step 6 `pinnedUrls`, lightbox) keeps playback stable mid-
  session; a hard refresh after the heal picks up the Supabase URL.

## Related

- `ai-video-immediate-cdn-serve-background-reupload.md` — the two-phase serve this
  bug stems from (the design is correct; the gap was the *denormalized* copy).
- `dashscope-failed-reupload-retry-recovery.md` — DashScope CDN 24h TTL + retry.
- `seedance-swap-frame-supabase-url-download-failure.md` — dual-URL handling
  (CDN for the provider, Supabase for the UI).
- `story-studio-node-canvas-settings-inspector.md` — Story Studio canvas/inspector.
- `video-lightbox-black-frame-preload-metadata.md` — a different "black frame"
  cause (preload metadata), useful to rule out.
