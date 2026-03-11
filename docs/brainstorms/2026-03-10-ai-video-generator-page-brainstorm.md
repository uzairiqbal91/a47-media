# AI Video Generator Page — Brainstorm

**Date:** 2026-03-10
**Status:** Complete
**Feature:** Standalone "AI Videos" page for prompt-based video generation via Seedance 1.5 and Wan 2.6

---

## What We're Building

A new `/dashboard/ai-videos` page (with "AI Videos" added to the sidebar) that lets authenticated users generate short videos by typing a text prompt and selecting an AI model. Two models on launch: **Seedance 1.5** (via BytePlus ModelArk) and **Wan 2.6 T2V** (via DashScope, which we already use for image generation).

The page has two areas:
1. **Generator panel** — prompt input, model selector, model-specific options (aspect ratio, duration, resolution), generate button, live status/progress
2. **My Videos library** — grid of past generations for this user, with download, copy link, and delete actions

Videos are stored in Supabase storage with **public URLs** (streamable without auth) but the database record is **scoped to the user** (RLS / `user_id` filter), so other users cannot see or list each other's videos.

---

## Why This Approach

### New page vs. modifying existing `/dashboard/video`
The existing `/dashboard/video` is HeyGen-based — avatar selection, scripted teleprompter-style video, 7-step wizard. It serves a fundamentally different use case (structured newsroom videos). A separate page keeps concerns clean and avoids confusing users. Sidebar label: **"AI Videos"**.

### BytePlus ModelArk for Seedance 1.5
The user has direct BytePlus ModelArk access and console credentials. The ModelArk Console Guideline PDF shows how to configure custom inference endpoints with optional content filter toggling. This is the official, lowest-latency path for Seedance — no third-party proxy needed. The content filter can be turned off per endpoint if needed for creative prompts.

### DashScope for Wan 2.6 T2V
We already authenticate with DashScope for `wan2.6-image` (text-to-image with SSE streaming). Adding `wan2.6-t2v` (text-to-video) reuses the same API key and auth pattern, just a different endpoint and model ID. No new accounts or credentials needed.

### Public storage bucket, private database records
This is the same pattern used for `video_gen_A47` bucket (VPS pipeline videos). Video files go into a public bucket so the MP4 URL works without auth headers (shareable, embeddable). But the `ai_videos` database table has `user_id = auth.uid()` RLS, so the library only shows each user's own videos.

---

## Key Decisions

### 1. Storage architecture
- **Bucket:** New `ai_videos` public bucket in Supabase (separate from `video_gen_A47` which is for the VPS pipeline)
- **Path:** `{userId}/{videoId}.mp4` — user folder per account
- **Public URL pattern:** `https://{project}.supabase.co/storage/v1/object/public/ai_videos/{userId}/{videoId}.mp4`
- **Database table:** `ai_videos` — columns: `id`, `user_id`, `prompt`, `model`, `options` (JSONB), `status`, `video_url`, `external_task_id`, `created_at`, `duration_sec`
- **RLS policy:** `user_id = auth.uid()` — users only see their own rows

### 2. Generation is async — polling required
Both models are async job-based (2–5 min generation). The flow:
1. User clicks "Generate" → Next.js API route creates DB record (`status: 'pending'`), submits to model API, updates record with `external_task_id`
2. API route returns `{ id, status }` immediately (no waiting)
3. Frontend polls `GET /api/ai-videos/{id}` every 10–15s
4. A server-side polling route checks external API, downloads video to Supabase on completion, updates `status: 'completed'` + `video_url`
5. Frontend detects `completed` and shows the video

Alternatively, a webhook/callback could be used if the model APIs support it (Wan 2.6 doesn't natively, neither does Seedance via ModelArk). Polling is simpler and matches existing patterns in this codebase.

### 3. Video download to Supabase — don't serve the model's URL directly
Both model APIs return temporary URLs (valid 24 hours). We must download the video and re-upload to `ai_videos` bucket so the link is permanent. This happens server-side in the polling/completion step. Pattern matches how HeyGen videos are currently re-uploaded to the `videos` bucket.

### 4. Model-specific options exposed (all options per model)
Per user preference, show all options each model offers:

**Seedance 1.5 (BytePlus ModelArk `seedance-1-5-pro-251215`):**
- Aspect ratio: 16:9, 9:16, 1:1, 4:3, 3:4, 21:9
- Duration: 5s or 10s
- Resolution: 480p, 720p, 1080p
- Camera fixed: yes/no (disable camera motion)
- Negative prompt (optional)

**Wan 2.6 T2V (DashScope `wan2.6-t2v`, Singapore endpoint):**
- Size: 1280×720 (16:9), 720×1280 (9:16), 1920×1080, 1080×1920, 960×960
- Duration: 2–15 seconds
- Prompt extend: on/off (LLM rewrites prompt for better results, default on)
- Negative prompt (optional)
- Watermark: on/off (default off)

UI approach: model selector at top (card/tab UI, 2 models), options panel changes when model changes. Use sensible defaults (16:9, 5s, 720p for Seedance; 1280×720, 5s for Wan).

### 5. Safety and content moderation
- **Auth guard:** All endpoints require `user.id` via Supabase session. Middleware already protects `/dashboard/*`.
- **ModelArk content filter:** Can be toggled per endpoint in the console. Default: keep content filter ON. Document which endpoint is used; if creative use cases require it off, this is a future admin decision.
- **DashScope:** Wan 2.6 has built-in content moderation. No action needed.
- **Prompt length limits:** Enforce max 1500 chars (Wan limit) and 500 chars for negative prompt on frontend + API layer.
- **Rate limiting:** Not in scope for v1 (credits system later), but add basic per-user rate limit via database: check `ai_videos` count for user in last hour, reject if > 10 generations/hour to prevent abuse.
- **No execution of prompt content:** Prompts are passed directly to model APIs as strings. No shell execution risk. Validate that prompt is a non-empty string, strip null bytes.
- **Storage isolation:** Files stored under `{userId}/` subfolder. RLS + path scoping means users can't overwrite each other's files.

### 6. No credits system yet
All authenticated users can generate freely. A credits integration will be added later. Log `duration_sec` in DB for future billing calculations.

### 7. Library actions: download, copy link, delete
- **Download:** `<a href={videoUrl} download>` — direct link to Supabase public URL
- **Copy link:** Copy `videoUrl` to clipboard (navigator.clipboard API)
- **Delete:** `DELETE /api/ai-videos/{id}` — verifies ownership (RLS), removes Supabase storage file, deletes DB row

### 8. Sidebar placement
Add "AI Videos" nav item in `DashboardNav.tsx` between "Video" and "Podcasts":
```typescript
{ label: 'AI Videos', href: '/dashboard/ai-videos', icon: Sparkles }
```

---

## Technical Architecture

```
User browser
    │
    ├── GET /dashboard/ai-videos       (Next.js page)
    │     └── GeneratorPanel + VideoLibraryGrid
    │
    ├── POST /api/ai-videos            (submit generation)
    │     ├── Auth check (Supabase session)
    │     ├── Rate limit check (DB count query)
    │     ├── Insert ai_videos row (status: 'pending')
    │     ├── Call model API (Seedance or Wan) → get task_id
    │     ├── Update row with external_task_id (status: 'processing')
    │     └── Return { id, status: 'processing' }
    │
    ├── GET /api/ai-videos             (list user's videos)
    │     └── SELECT * FROM ai_videos WHERE user_id = auth.uid()
    │
    ├── GET /api/ai-videos/[id]        (poll single video status)
    │     ├── If status != 'completed': check external API
    │     ├── If external API says done: download video → Supabase → update row
    │     └── Return current row
    │
    └── DELETE /api/ai-videos/[id]     (delete video)
          ├── Verify user_id ownership
          ├── Delete from Supabase storage
          └── Delete DB row

External APIs:
    ├── BytePlus ModelArk (Seedance 1.5)
    │     POST /api/v3/contents/generations/tasks
    │     GET  /api/v3/contents/generations/tasks/{task_id}
    │
    └── DashScope (Wan 2.6 T2V)
          POST /api/v1/services/aigc/video-generation/video-synthesis
          GET  /api/v1/tasks/{task_id}

Supabase:
    ├── Table: ai_videos (user_id RLS)
    └── Bucket: ai_videos (public, path-scoped by userId)
```

---

## Open Questions

_All resolved during brainstorm session._

### Resolved Questions

- **New page or replace existing?** → New separate page at `/dashboard/ai-videos`
- **Where do models run?** → Call external APIs directly from Next.js API routes
- **Which options to expose?** → All options each model offers
- **Usage limits?** → No credits system yet; add 10 generations/hour soft rate limit to prevent abuse
- **Library actions?** → Download, Copy Link, Delete (no social sharing for now)
- **Content filter?** → ModelArk filter stays ON by default; can be toggled in console per endpoint
- **Seedance provider?** → BytePlus ModelArk directly (user has console access, per PDF docs)
- **Wan provider?** → DashScope (reuses existing API key and auth pattern)

---

## Risks and Mitigations

| Risk | Mitigation |
|------|------------|
| Model API returns temporary URLs that expire | Download + re-upload to Supabase on completion |
| Long generation time (2–5 min) causes user confusion | Progress indicator + polling with status updates |
| User generates many videos rapidly (cost abuse) | 10/hour soft rate limit per user in API layer |
| Content filter allows harmful video generation | Keep ModelArk content filter ON by default |
| Users accessing each other's videos | Public bucket URLs not guessable (userId/UUID path) + DB RLS prevents listing |
| ModelArk endpoint not configured yet | Requires console setup (Custom inference endpoint creation) before deploying |

---

## Next Steps

Run `/workflows:plan` to produce a detailed implementation plan covering:
1. Supabase migration: `ai_videos` table + bucket creation + RLS policy
2. API routes: submit, poll/complete, list, delete
3. Model integration: Seedance (ModelArk) + Wan (DashScope)
4. Frontend: page, generator panel, library grid, polling hook
5. Sidebar nav update
6. Environment variables needed
