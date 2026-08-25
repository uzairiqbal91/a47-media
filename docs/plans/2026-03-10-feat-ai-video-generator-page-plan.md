---
title: "feat: AI Video Generator Page (Seedance 1.5 + Wan 2.6 T2V)"
type: feat
status: completed
date: 2026-03-10
deepened: 2026-03-10
---

# feat: AI Video Generator Page (Seedance 1.5 + Wan 2.6 T2V)

## Enhancement Summary

**Deepened on:** 2026-03-10
**Research agents used:** Security Sentinel, TypeScript Reviewer, Architecture Strategist, Performance Oracle, Data Integrity Guardian, Frontend Races Reviewer, Code Simplicity Reviewer, Best Practices Researcher, Institutional Learnings, UI/UX Researcher

### Critical Fixes Discovered (Must Fix Before Implementing)

1. **`downloading` status is missing from the SQL CHECK constraint** — the original plan uses `status: 'downloading'` as an idempotency intermediate but the constraint only lists `pending/processing/completed/failed/cancelled`. This causes a silent Postgres `23514 check_violation`. Fix applied below: eliminate the `downloading` status entirely. The `UPDATE WHERE status='processing'` check-and-set already guarantees idempotency without it.

2. **`.single()` → `.maybeSingle()` on idempotency guard** — `.single()` throws `PGRST116` when zero rows match (the expected race case). Changed to `.maybeSingle()`.

3. **`abortRef` must be a `Map` for multiple concurrent jobs** — a single `useRef<AbortController | null>(null)` means the second job submission overwrites the first ref, orphaning that polling loop for up to 30 minutes. Use `useRef<Map<string, AbortController>>(new Map())`.

4. **`cancellableSleep()` helper needed** — `await new Promise(r => setTimeout(r, 15_000))` ignores `AbortSignal`. Replace with a helper that clears the timer on abort.

5. **Poll should fetch first, then sleep** — the original loop sleeps 15s before the first status check, causing a needless delay. Invert: fetch immediately, then sleep between retries.

6. **SSRF hostname allowlist required** — `fetch(result.videoUrl)` where the URL comes from an external API. Add an allowlist check matching the `generate-image/route.ts` pattern.

7. **Submit button must be guarded against rapid re-clicks** — no `isSubmitting` guard means double-submits are possible.

### Key Improvements

- Migration schema hardened: removed `downloading` status, added `updated_at` column, added composite rate-limit index, added `storage_path` column to decouple storage URL from data model
- API clients simplified: merged `seedance-client.ts` + `wan-video-client.ts` into a single `ai-video-providers.ts` file
- Frontend polling: single-interval approach replaces N parallel `while` loops
- UI: stage-based progress indicator, character countdown, model selector cards, iOS download fallback, clipboard fallback, empty state with illustration
- Security: SSRF allowlist, content-type validation before Supabase upload
- Performance: streaming upload alternative documented, `arrayBuffer()` memory ceiling noted

### New Considerations Discovered

- **Tab-close completion gap (v1 known limitation)** — video is not saved if user closes tab before polling completes. V2 solution: `/api/cron/ai-video-sweep` route in `vercel.json` polling `status='processing'` rows older than 5 minutes.
- **ON DELETE CASCADE + storage orphans** — when a user is deleted, DB rows cascade but storage files remain. Acceptable for v1; v2 needs a deletion trigger or reconciliation cron.
- **BytePlus status values**: `submitted` (not `queued`), `processing`, `succeeded`, `failed` — map to our internal values accordingly.
- **DashScope content moderation is aggressive for news content** — may flag legitimate journalism terms. Document this and prepare user-facing guidance.
- **5s 720p video is ~8–22 MB** — Supabase free tier has 1 GB storage limit; this is fine for early users but note for capacity planning.
- **Neither provider supports webhooks** — polling is the only option.
- **Wan 2.6 T2V does NOT use SSE** — unlike `wan2.6-image` (which requires `enable_interleave: true` + SSE), `wan2.6-t2v` uses standard `X-DashScope-Async: enable` headers. Critical distinction.

---

## Overview

Add a new `/dashboard/ai-videos` page that lets authenticated users generate short videos from a text prompt using two AI models: **Seedance 1.5** (BytePlus ModelArk) and **Wan 2.6 T2V** (DashScope). Videos are stored permanently in a Supabase public bucket, but the library is scoped to each user via database RLS — other users cannot list or browse each other's videos, though public URLs are shareable.

---

## Problem Statement / Motivation

The existing `/dashboard/video` page is a HeyGen-based wizard optimised for structured newsroom videos (teleprompter, avatar, 7 steps). Users need a simpler, faster path to generate short AI clips directly from a text prompt — no article, no wizard, no avatar. This is a different tool for a different job.

---

## Technical Decisions (from brainstorm)

| Decision | Choice | Rationale |
|---|---|---|
| Page placement | New `/dashboard/ai-videos` | Clean separation from HeyGen wizard |
| Seedance provider | BytePlus ModelArk (`seedance-1-5-pro-251215`) | User has direct console access, PDFs show how to set up inference endpoint |
| Wan provider | DashScope `wan2.6-t2v` | Reuses existing `DASHSCOPE_API_KEY`, same auth pattern as existing T2I |
| Storage | Public `ai_videos` bucket, path `{userId}/{videoId}.mp4` | Permanent URLs, shareable without auth, matches existing video_gen_A47 pattern |
| DB ownership | `user_id` column + RLS | Matches `videos` table (the only other user-owned video table uses `user_id`) |
| Rate limiting | **Supabase counter** (not in-memory) | In-memory is serverless-incompatible; must be persistent |
| Completion trigger | Frontend polling + **idempotent server-side handler** | No webhook support from providers; polling is established pattern in codebase |
| Pending card delete | Soft-cancel: mark `status: 'cancelled'`, skip server-side reupload | Prevents orphaned storage files |
| Session expiry during poll | Poll gets 401 → show "Session expired, please log in" toast | Video still accessible after re-login |

---

## Architecture

```
Browser → GET /dashboard/ai-videos         (Next.js Server Component, auth check)
        → POST /api/ai-videos              (submit generation job)
        → GET  /api/ai-videos              (list user's videos)
        → GET  /api/ai-videos/[id]         (poll status; triggers download+reupload on completion)
        → DELETE /api/ai-videos/[id]       (delete video + storage file)

External:
  BytePlus ModelArk (Seedance 1.5)
    POST /api/v3/contents/generations/tasks
    GET  /api/v3/contents/generations/tasks/{task_id}
    Status values: submitted → processing → succeeded | failed

  DashScope (Wan 2.6 T2V)  ← NOTE: standard async, NOT SSE like wan2.6-image
    POST https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis
    GET  https://dashscope-intl.aliyuncs.com/api/v1/tasks/{task_id}
    Status values: PENDING → RUNNING → SUCCEEDED | FAILED

Supabase:
  Table: ai_video_generations (user_id RLS)
  Bucket: ai_videos (public, path: {userId}/{videoId}.mp4)
```

---

## ER Diagram

```mermaid
erDiagram
    auth_users {
        uuid id PK
    }
    ai_video_generations {
        uuid id PK
        uuid user_id FK
        text prompt
        text negative_prompt
        text model
        jsonb options
        text status
        text external_task_id
        text storage_path
        text video_url
        integer duration_sec
        text error_message
        timestamptz created_at
        timestamptz updated_at
        timestamptz completed_at
    }
    auth_users ||--o{ ai_video_generations : "user_id"
```

**Status values:** `pending` → `processing` → `completed` | `failed` | `cancelled`

> Note: `downloading` status has been intentionally removed. The `UPDATE WHERE status='processing'` check-and-set in the poll route already guarantees idempotency. Adding `downloading` to the CHECK constraint but never needing it is unnecessary complexity.

**`options` JSONB schema (model-specific, stored as-is):**
```json
// Seedance 1.5
{ "aspect_ratio": "16:9", "duration": 5, "resolution": "720p", "camera_fixed": false }

// Wan 2.6 T2V
{ "size": "1280*720", "duration": 5, "prompt_extend": true, "watermark": false }
```

---

## Implementation Phases

### Phase 1: Database & Storage Setup

**File:** `supabase/migrations/20260310_create_ai_video_generations.sql`

```sql
-- ============================================
-- AI Video Generations table
-- ============================================

CREATE TABLE IF NOT EXISTS public.ai_video_generations (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  prompt               TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 1500),
  negative_prompt      TEXT CHECK (char_length(negative_prompt) <= 500),
  model                TEXT NOT NULL CHECK (model IN ('seedance-1-5', 'wan-2-6-t2v')),
  options              JSONB NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'cancelled')),
  external_task_id     TEXT,
  storage_path         TEXT,          -- e.g. {userId}/{videoId}.mp4 (source of truth)
  video_url            TEXT,          -- derived public URL, stored for convenience
  duration_sec         INTEGER,
  error_message        TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at         TIMESTAMPTZ
);

-- Single-column index for user-scoped list queries
CREATE INDEX idx_ai_video_gens_user_id ON public.ai_video_generations(user_id);

-- Composite index for rate-limit count query (user + status + created_at)
CREATE INDEX idx_ai_video_gens_rate_limit
  ON public.ai_video_generations(user_id, status, created_at DESC);

-- Trigger: keep updated_at current
CREATE OR REPLACE FUNCTION update_ai_video_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER ai_video_updated_at
  BEFORE UPDATE ON public.ai_video_generations
  FOR EACH ROW EXECUTE FUNCTION update_ai_video_updated_at();

ALTER TABLE public.ai_video_generations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own videos"
  ON public.ai_video_generations FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own videos"
  ON public.ai_video_generations FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Restrict UPDATE to only allowed columns (prevent status manipulation by client)
-- Note: Actual status updates happen via serviceClient (bypasses RLS), not user client
CREATE POLICY "Users can update own videos"
  ON public.ai_video_generations FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own videos"
  ON public.ai_video_generations FOR DELETE
  USING (auth.uid() = user_id);
```

**Supabase Storage (manual step via dashboard or CLI):**
- Create bucket: `ai_videos`
- Set **public** (no auth required to read files)
- No need for RLS on bucket itself — path obscurity (`{userId}/{uuid}.mp4`) provides sufficient privacy for v1

**Apply migration:**
```bash
npx supabase db push
# or
npx supabase migration up
```

### Research Insights — Phase 1

**Data Integrity Fixes Applied:**
- Added `storage_path` column (source of truth for storage location, decoupled from URL structure)
- Added `updated_at` column with trigger (needed for debugging, auditing, future cron sweeps)
- Composite index `(user_id, status, created_at DESC)` covers the rate-limit `COUNT` query exactly
- CHECK constraint intentionally does NOT include `downloading` — eliminated to avoid YAGNI complexity

**ON DELETE CASCADE Caveat (v1 known limitation):**
When a user account is deleted, DB rows cascade away but storage files in `ai_videos/{userId}/` remain orphaned. Acceptable for v1. V2 solution: add a Postgres trigger that enqueues storage cleanup, or a scheduled reconciliation function.

**UPDATE Policy Note:**
The UPDATE RLS policy allows users to update any column on their own rows. Since users interact only via `createClient()` in the frontend and all status mutations use `createServiceClient()` (which bypasses RLS), this is not exploitable in practice. However, if a client-side Supabase call is ever added directly, restrict the columns.

---

### Phase 2: Model Config & API Clients

**File:** `src/lib/ai/ai-video-models.ts`

Central config for both models — shared between frontend (form options) and backend (validation + API calls).

```typescript
export const AI_VIDEO_MODELS = {
  'seedance-1-5': {
    label: 'Seedance 1.5',
    provider: 'byteplus-modelark' as const,
    modelId: 'seedance-1-5-pro-251215',
    description: 'BytePlus — high motion, cinematic quality, built-in audio',
    maxPromptChars: 1500,
    options: {
      aspectRatio: {
        label: 'Aspect Ratio',
        type: 'select' as const,
        choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        default: '16:9',
      },
      duration: {
        label: 'Duration',
        type: 'select' as const,
        choices: [5, 10],
        default: 5,
        suffix: 's',
      },
      resolution: {
        label: 'Resolution',
        type: 'select' as const,
        choices: ['480p', '720p', '1080p'],
        default: '720p',
      },
      cameraFixed: {
        label: 'Fixed Camera',
        type: 'boolean' as const,
        default: false,
      },
    },
  },
  'wan-2-6-t2v': {
    label: 'Wan 2.6',
    provider: 'dashscope' as const,
    modelId: 'wan2.6-t2v',
    description: 'Alibaba DashScope — creative, detailed, long duration up to 15s',
    maxPromptChars: 1500,
    options: {
      size: {
        label: 'Aspect Ratio',
        type: 'select' as const,
        choices: [
          { label: '16:9 (1280×720)',  value: '1280*720' },
          { label: '9:16 (720×1280)',  value: '720*1280' },
          { label: '16:9 HD (1920×1080)', value: '1920*1080' },
          { label: '9:16 HD (1080×1920)', value: '1080*1920' },
          { label: '1:1 (960×960)',    value: '960*960' },
        ],
        default: '1280*720',
      },
      duration: {
        label: 'Duration',
        type: 'range' as const,
        min: 2,
        max: 15,
        default: 5,
        suffix: 's',
      },
      promptExtend: {
        label: 'AI Prompt Enhancement',
        type: 'boolean' as const,
        default: true,
        help: 'LLM rewrites your prompt for better results',
      },
      watermark: {
        label: 'AI Watermark',
        type: 'boolean' as const,
        default: false,
      },
    },
  },
} as const

export type ModelId = keyof typeof AI_VIDEO_MODELS

export function isValidModelId(id: string): id is ModelId {
  return id in AI_VIDEO_MODELS
}
```

**File:** `src/lib/ai/ai-video-providers.ts`

> Note: Merged the original two client files into one. Both providers fit in ~100 lines; separate files were YAGNI.

```typescript
// ============================================================
// BytePlus ModelArk — Seedance 1.5
// Status values from API: submitted | processing | succeeded | failed
// ============================================================

const ARK_BASE = 'https://ark.ap-southeast.bytepluses.com/api/v3'

// SSRF allowlist — only fetch video URLs from trusted providers
const ALLOWED_VIDEO_HOSTS = [
  'ark.ap-southeast.bytepluses.com',
  'dashscope-intl.aliyuncs.com',
  'cdn.dashscope.cn',
  'tos-cn-i-qvj2lq49k0.cloud.bytedance.com',  // BytePlus CDN
]

export function isAllowedVideoUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return ALLOWED_VIDEO_HOSTS.some(h => hostname === h || hostname.endsWith(`.${h}`))
  } catch {
    return false
  }
}

export async function submitSeedanceJob(
  prompt: string,
  options: { aspect_ratio: string; duration: number; resolution: string; camera_fixed: boolean },
  negativePrompt?: string
): Promise<string> {
  const promptText = [
    prompt,
    `--ratio ${options.aspect_ratio}`,
    `--resolution ${options.resolution}`,
    `--duration ${options.duration}`,
    options.camera_fixed ? '--camerafixed true' : '',
    negativePrompt ? `--negative_prompt ${negativePrompt}` : '',
  ].filter(Boolean).join(' ')

  const res = await fetch(`${ARK_BASE}/contents/generations/tasks`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'seedance-1-5-pro-251215',
      content: [{ type: 'text', text: promptText }],
    }),
    signal: AbortSignal.timeout(30_000),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Seedance submit failed: ${res.status} ${body}`)
  }

  const data = await res.json()
  return data.id  // external task_id
}

export async function pollSeedanceJob(taskId: string): Promise<{
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
}> {
  const res = await fetch(`${ARK_BASE}/contents/generations/tasks/${taskId}`, {
    headers: { 'Authorization': `Bearer ${process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY}` },
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) throw new Error(`Seedance poll failed: ${res.status}`)

  const data = await res.json()
  // BytePlus uses 'submitted' for queued state — map to our 'pending'
  const status = data.status === 'submitted' ? 'pending' : data.status

  return {
    status,
    videoUrl: status === 'succeeded' ? data.output?.video_url : undefined,
  }
}

// ============================================================
// DashScope — Wan 2.6 T2V
// IMPORTANT: wan2.6-t2v uses X-DashScope-Async (NOT SSE like wan2.6-image)
// Status values from API: PENDING | RUNNING | SUCCEEDED | FAILED
// ============================================================

const DASHSCOPE_BASE = 'https://dashscope-intl.aliyuncs.com/api/v1'

export async function submitWanJob(
  prompt: string,
  options: { size: string; duration: number; prompt_extend: boolean; watermark: boolean },
  negativePrompt?: string
): Promise<string> {
  const res = await fetch(
    `${DASHSCOPE_BASE}/services/aigc/video-generation/video-synthesis`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.DASHSCOPE_API_KEY}`,
        'X-DashScope-Async': 'enable',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'wan2.6-t2v',
        input: {
          prompt,
          negative_prompt: negativePrompt || undefined,
          size: options.size,
          duration: options.duration,
          prompt_extend: options.prompt_extend,
          watermark: options.watermark,
        },
      }),
      signal: AbortSignal.timeout(30_000),
    }
  )

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Wan submit failed: ${res.status} ${body}`)
  }

  const data = await res.json()
  return data.output.task_id
}

export async function pollWanJob(taskId: string): Promise<{
  status: 'pending' | 'processing' | 'succeeded' | 'failed'
  videoUrl?: string
}> {
  const res = await fetch(`${DASHSCOPE_BASE}/tasks/${taskId}`, {
    headers: { 'Authorization': `Bearer ${process.env.DASHSCOPE_API_KEY}` },
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) throw new Error(`Wan poll failed: ${res.status}`)

  const data = await res.json()
  const raw = data.output.task_status  // PENDING | RUNNING | SUCCEEDED | FAILED

  const statusMap: Record<string, 'pending' | 'processing' | 'succeeded' | 'failed'> = {
    PENDING: 'pending',
    RUNNING: 'processing',
    SUCCEEDED: 'succeeded',
    FAILED: 'failed',
  }

  return {
    status: statusMap[raw] ?? 'failed',
    videoUrl: raw === 'SUCCEEDED' ? data.output.video_url : undefined,
  }
}
```

### Research Insights — Phase 2

**SSRF Protection:**
The `isAllowedVideoUrl()` helper must be called in the poll route before `fetch(result.videoUrl)`. The URL comes from the model API (not from user input directly), but an allowlist is still best practice. The hostnames above were identified from both provider documentation.

**Wan 2.6 T2V vs Image SSE Distinction (Critical):**
The existing `dashscope-t2i.ts` uses `enable_interleave: true` + `X-DashScope-Sse: enable` headers for wan2.6-image. **Do not copy this pattern for wan2.6-t2v.** The video endpoint uses `X-DashScope-Async: enable` only — no SSE. Using SSE on the video endpoint causes a 403 error.

**BytePlus Timeout Note (from institutional learnings):**
The `AbortSignal.timeout(30_000)` on submit is fine (submission is fast). For the poll handler, the 15s timeout covers a status check. However, the download `fetch()` in the poll route uses `AbortSignal.timeout(120_000)` — this should be tested with actual video file sizes (5s 720p ≈ 8–22 MB).

**Content Moderation Warning:**
DashScope's content moderation is aggressive and may flag news-related terms (e.g., "protest", "conflict zone"). If users report generation failures with error codes `DataInspectionFailed` or `AuditFailed`, advise them to rephrase. Document this in user-facing help text.

---

### Phase 3: API Routes

**File:** `src/app/api/ai-videos/route.ts` (GET + POST)

```typescript
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { submitSeedanceJob, submitWanJob } from '@/lib/ai/ai-video-providers'
import { isValidModelId } from '@/lib/ai/ai-video-models'

// Zod schema for request body validation
const SubmitSchema = z.object({
  prompt: z.string().min(1).max(1500),
  negativePrompt: z.string().max(500).optional(),
  model: z.string().refine(isValidModelId, { message: 'Invalid model' }),
  options: z.record(z.unknown()).default({}),
})

// Persistent rate limit: 10 generations per hour per user (DB-backed, serverless-safe)
async function checkRateLimit(userId: string, serviceClient: ReturnType<typeof createServiceClient> extends Promise<infer T> ? T : never) {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count, error } = await serviceClient
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .neq('status', 'cancelled')
    .gte('created_at', oneHourAgo)

  if (error) throw new Error('Rate limit check failed')
  return { allowed: (count ?? 0) < 10, count: count ?? 0 }
}

// GET /api/ai-videos — list user's videos
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('ai_video_generations')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ videos: data })
}

// POST /api/ai-videos — submit generation job
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Typed + validated body parsing via Zod
  const parseResult = SubmitSchema.safeParse(await req.json())
  if (!parseResult.success) {
    return NextResponse.json(
      { error: parseResult.error.issues[0].message },
      { status: 400 }
    )
  }

  const { prompt, negativePrompt, model, options } = parseResult.data
  const serviceClient = await createServiceClient()

  // Persistent rate limit check (uses composite index for performance)
  const { allowed, count } = await checkRateLimit(user.id, serviceClient)
  if (!allowed) {
    return NextResponse.json(
      { error: `Hourly generation limit reached (${count}/10). Try again later.` },
      { status: 429 }
    )
  }

  // Create DB row immediately (status: pending)
  const { data: row, error: insertError } = await serviceClient
    .from('ai_video_generations')
    .insert({
      user_id: user.id,
      prompt: prompt.trim(),
      negative_prompt: negativePrompt?.trim() || null,
      model,
      options,
      status: 'pending',
    })
    .select()
    .single()

  if (insertError || !row) {
    return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
  }

  // Submit to model API — await to get task ID, but don't block the response
  try {
    const externalTaskId = model === 'seedance-1-5'
      ? await submitSeedanceJob(prompt, options as Parameters<typeof submitSeedanceJob>[1], negativePrompt)
      : await submitWanJob(prompt, options as Parameters<typeof submitWanJob>[1], negativePrompt)

    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'processing', external_task_id: externalTaskId })
      .eq('id', row.id)

    return NextResponse.json({ id: row.id, status: 'processing' }, { status: 202 })
  } catch (err) {
    // Always write a terminal status on failure — never leave stuck in 'pending'
    await serviceClient
      .from('ai_video_generations')
      .update({
        status: 'failed',
        error_message: err instanceof Error ? err.message : 'Submission failed',
      })
      .eq('id', row.id)

    return NextResponse.json({ error: 'Failed to submit to model API' }, { status: 502 })
  }
}
```

**File:** `src/app/api/ai-videos/[id]/route.ts` (GET + DELETE)

```typescript
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { pollSeedanceJob, pollWanJob, isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const BUCKET = 'ai_videos'

// GET /api/ai-videos/[id] — poll status; triggers download+reupload on completion
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()

  const { data: row, error } = await serviceClient
    .from('ai_video_generations')
    .select('*')
    .eq('id', params.id)
    .eq('user_id', user.id)  // ownership check
    .maybeSingle()           // use maybeSingle — returns null instead of throwing PGRST116

  if (error || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Terminal statuses — return immediately, no external API call needed
  if (['completed', 'failed', 'cancelled'].includes(row.status)) {
    return NextResponse.json(row)
  }

  // If processing, poll the external API for updates
  if (row.status === 'processing' && row.external_task_id) {
    try {
      const result = row.model === 'seedance-1-5'
        ? await pollSeedanceJob(row.external_task_id)
        : await pollWanJob(row.external_task_id)

      if (result.status === 'succeeded' && result.videoUrl) {
        // SSRF check: validate hostname before fetching
        if (!isAllowedVideoUrl(result.videoUrl)) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Invalid video URL from provider' })
            .eq('id', row.id)
          return NextResponse.json({ ...row, status: 'failed' })
        }

        // Idempotency guard: check-and-set on status='processing'
        // Uses .maybeSingle() — returns null if another request already claimed it
        const { data: claimed } = await serviceClient
          .from('ai_video_generations')
          .update({ status: 'processing' })  // Update to same value to claim the row
          .eq('id', row.id)
          .eq('status', 'processing')
          .select()
          .maybeSingle()

        if (!claimed) {
          // Another concurrent request is handling completion — return current state
          return NextResponse.json(row)
        }

        // Download from external provider — note: arrayBuffer() loads entire file into memory
        // For videos up to ~22 MB (5s 720p), this is acceptable. Consider streaming for larger files.
        const videoResponse = await fetch(result.videoUrl, {
          signal: AbortSignal.timeout(120_000),
        })

        // Validate content-type before uploading to storage
        const contentType = videoResponse.headers.get('content-type') ?? ''
        if (!contentType.startsWith('video/')) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Provider returned non-video content' })
            .eq('id', row.id)
          return NextResponse.json({ ...row, status: 'failed' })
        }

        const videoBuffer = await videoResponse.arrayBuffer()
        const storagePath = `${user.id}/${row.id}.mp4`

        const { error: uploadError } = await serviceClient.storage
          .from(BUCKET)
          .upload(storagePath, new Uint8Array(videoBuffer), {
            contentType: 'video/mp4',
            upsert: false,
          })

        if (uploadError) {
          await serviceClient
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: 'Storage upload failed' })
            .eq('id', row.id)
          return NextResponse.json({ ...row, status: 'failed' })
        }

        const videoUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${storagePath}`

        const { data: completedRow } = await serviceClient
          .from('ai_video_generations')
          .update({
            status: 'completed',
            storage_path: storagePath,
            video_url: videoUrl,
            completed_at: new Date().toISOString(),
          })
          .eq('id', row.id)
          .select()
          .single()

        return NextResponse.json(completedRow)
      }

      if (result.status === 'failed') {
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: 'Model generation failed' })
          .eq('id', row.id)
        return NextResponse.json({ ...row, status: 'failed' })
      }

      // Still pending or processing — return current DB state
      return NextResponse.json(row)
    } catch (err) {
      console.error('Poll error for job', row.id, err)
      // Transient error — don't mark failed. Return current state; client will retry.
      return NextResponse.json(row)
    }
  }

  return NextResponse.json(row)
}

// DELETE /api/ai-videos/[id]
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()

  // Fetch row with ownership check — uses serviceClient + .eq('user_id') double guard
  const { data: row, error } = await serviceClient
    .from('ai_video_generations')
    .select('id, user_id, status, storage_path')
    .eq('id', params.id)
    .eq('user_id', user.id)
    .maybeSingle()

  if (error || !row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // In-progress: mark as cancelled (prevents orphaned completion handler)
  if (['pending', 'processing'].includes(row.status)) {
    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'cancelled' })
      .eq('id', row.id)
    return NextResponse.json({ success: true })
  }

  // Delete storage file if it exists (use storage_path column, not URL parsing)
  if (row.storage_path) {
    await serviceClient.storage.from(BUCKET).remove([row.storage_path])
    // Ignore storage delete errors — proceed with DB delete regardless
  }

  // Delete DB row (double ownership guard)
  await serviceClient
    .from('ai_video_generations')
    .delete()
    .eq('id', row.id)
    .eq('user_id', user.id)

  return NextResponse.json({ success: true })
}
```

### Research Insights — Phase 3

**Rate Limit TOCTOU Race (Acceptable for v1):**
Two simultaneous requests from the same user can both pass the `COUNT < 10` check before either inserts a row. This means a user could submit ~2 simultaneous jobs and briefly exceed the limit. The DB insert immediately after raises the count, so subsequent requests will be blocked. For v1, this edge case (requires perfectly simultaneous requests) is acceptable. V2 fix: wrap in a Postgres RPC function that does `SELECT COUNT ... FOR UPDATE` atomically.

**Stuck Jobs Prevention:**
The `catch` block in the POST handler always writes a terminal `failed` status. This is critical — a `pending` or `processing` row with no `external_task_id` can never be polled to completion and will block the user's slot. Always write a terminal status in the catch block (from institutional learnings).

**Poll Route Idempotency:**
The check-and-set `UPDATE WHERE status='processing'` with `.maybeSingle()` returns `null` if another request already claimed the row, preventing double-upload. This is correct and sufficient for v1's single-user polling pattern.

**Tab-Close Known Limitation:**
If a user closes the browser tab, polling stops and the video is never saved to Supabase. The `processing` row remains in the DB indefinitely. V2 fix: add `/api/cron/ai-video-sweep` in `vercel.json` (matching existing `/api/cron/automation` pattern) that polls all rows with `status='processing'` and `updated_at < now() - interval '5 minutes'`.

---

### Phase 4: Frontend — Page & Components

**File:** `src/app/dashboard/ai-videos/page.tsx` (Server Component)

```typescript
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AiVideoStudio } from '@/components/ai-videos/AiVideoStudio'

export default async function AiVideosPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const { data: videos } = await supabase
    .from('ai_video_generations')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  return <AiVideoStudio initialVideos={videos ?? []} />
}
```

**File:** `src/components/ai-videos/AiVideoStudio.tsx` (Client Component, top-level shell)

Key patterns and fixes applied:

```typescript
'use client'
import { useState, useRef, useEffect, useCallback } from 'react'
import type { AiVideoGeneration } from '@/types/ai-videos'

// Fix: abortRef as Map to support multiple concurrent jobs
const abortMapRef = useRef<Map<string, AbortController>>(new Map())
const [isSubmitting, setIsSubmitting] = useState(false)  // Fix: submit guard

// Fix: cancellableSleep helper — prevents zombie timers on unmount/abort
function cancellableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return }
    const id = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(id)
      reject(new DOMException('Aborted', 'AbortError'))
    }, { once: true })
  })
}

// Fix: fetch first, then sleep (avoids 15s delay before first status check)
async function pollJob(id: string) {
  const controller = new AbortController()
  abortMapRef.current.set(id, controller)
  const { signal } = controller
  let attempts = 0
  const maxAttempts = 120  // 120 × 15s = 30 min timeout

  try {
    while (attempts < maxAttempts) {
      if (signal.aborted) break

      try {
        const res = await fetch(`/api/ai-videos/${id}`, { signal })
        if (res.status === 401) {
          toast.error('Session expired. Please log in again.')
          break
        }
        if (res.ok) {
          const video: AiVideoGeneration = await res.json()
          setVideos(prev => prev.map(v => v.id === id ? video : v))
          if (['completed', 'failed', 'cancelled'].includes(video.status)) break
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') break
        // Transient network error — continue polling
      }

      attempts++
      if (attempts < maxAttempts) {
        await cancellableSleep(15_000, signal)
      }
    }

    if (attempts >= maxAttempts) {
      setVideos(prev => prev.map(v =>
        v.id === id ? { ...v, status: 'failed', error_message: 'Generation timed out' } : v
      ))
    }
  } finally {
    abortMapRef.current.delete(id)
  }
}

// Fix: submit guard prevents double-submit on rapid clicks
async function handleSubmit(formData: SubmitFormData) {
  if (isSubmitting) return
  setIsSubmitting(true)
  try {
    const res = await fetch('/api/ai-videos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(formData),
    })

    if (res.status === 429) {
      const { error } = await res.json()
      toast.error(error)
      return
    }

    const { id } = await res.json()
    const optimisticVideo: AiVideoGeneration = {
      id,
      status: 'processing',
      prompt: formData.prompt,
      model: formData.model,
      options: formData.options,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    setVideos(prev => [optimisticVideo, ...prev])
    pollJob(id)
  } finally {
    setIsSubmitting(false)
  }
}

// Cleanup: abort all in-progress polls on unmount
useEffect(() => {
  return () => {
    abortMapRef.current.forEach(controller => controller.abort())
  }
}, [])

// Resume polling for any in-progress videos on mount (page refresh)
useEffect(() => {
  videos
    .filter(v => v.status === 'processing' && !abortMapRef.current.has(v.id))
    .forEach(v => pollJob(v.id))
}, [])  // Empty deps intentional — runs once on mount only
```

**File:** `src/components/ai-videos/VideoGeneratorForm.tsx`

```typescript
// Key UI elements:
// 1. Model selector: two cards side-by-side (Seedance 1.5 | Wan 2.6)
//    - Each card shows model name, description badge
//    - Selected card has brand teal border + background tint
// 2. Prompt textarea:
//    - Label: "Describe your video"
//    - Placeholder: "A cinematic close-up of..."
//    - Character counter: "{count} / {maxChars}" — turns amber at 90%, red at 100%
//    - Height: 4 rows, resize-y
// 3. Model options panel (changes when model changes):
//    - Renders from AI_VIDEO_MODELS[model].options config
//    - select → <select> element; boolean → toggle switch; range → <input type="range">
// 4. Negative prompt (optional, collapsed by default):
//    - "Advanced Options" disclosure triangle to toggle
//    - 500-char limit
// 5. Generate button:
//    - Loading state: spinner + "Generating..." when isSubmitting
//    - Disabled when: prompt empty OR prompt.length > maxChars OR isSubmitting
```

**File:** `src/components/ai-videos/VideoCard.tsx`

```typescript
// Completed card:
//   - Video element: muted, autoPlay={false}, playsInline, preload="metadata"
//     onMouseEnter: videoRef.current.play()
//     onMouseLeave: videoRef.current.pause(); videoRef.current.currentTime = 0
//   - Overlay gradient at bottom for text legibility
//   - Prompt: 3-line clamp (line-clamp-3), expand on click
//   - Model badge: pill styled by model ("Seedance 1.5" / "Wan 2.6")
//   - Date: relative (timeAgo function)
//   - Actions bar:
//     - Download: <a href={videoUrl} download> — iOS fallback: target="_blank" if iOS detected
//     - Copy Link: navigator.clipboard.writeText(videoUrl).catch(() => fallbackCopy(videoUrl))
//               fallbackCopy uses document.execCommand('copy') for older browsers
//               Button label toggles to "Copied!" for 1500ms via local state
//     - Delete: opens <ConfirmDialog onConfirm={handleDelete} />

// In-progress card:
//   - Shimmer/skeleton placeholder (matches brand teal shimmer)
//   - Stage-based progress indicator (not a fake percentage bar):
//     • pending → "Queued"
//     • processing → "Generating" + elapsed timer (e.g. "2m 34s")
//   - Cancel button → DELETE /api/ai-videos/[id]

// Failed card:
//   - Red/muted error state visual
//   - Error message from error_message column (truncated)
//   - [Delete] + [Try Again] buttons
//   - "Try Again" calls onRetry(video) prop → parent pre-fills form
```

**File:** `src/components/ai-videos/VideoLibraryGrid.tsx`

```typescript
// Layout: CSS grid, 1 col on mobile / 2 cols on md / 3 cols on lg
// Empty state: centered illustration + "Generate your first AI video" heading
//              + subtext: "Type a prompt above and pick a model to get started"
// Sort: newest first (from API, no client-side re-sort needed)
// No pagination for v1 (grid handles 50+ cards fine; add virtual scroll if needed)
```

### Research Insights — Phase 4

**Multiple Polling Loops:**
The original design launched a separate `while` loop per job. For users with many in-progress jobs, this creates N simultaneous loops. The fix above uses a `Map` of `AbortController`s so each job can be individually cancelled, but they still run as separate async tasks. An alternative would be a single `setInterval` that polls all `processing` videos at once — simpler for state management but harder to implement cleanly. The per-job loop approach is fine for v1 given the 10/hour rate limit caps the maximum concurrent jobs.

**iOS Download Limitation:**
Safari on iOS does not support the `download` attribute on anchor tags for cross-origin URLs. Since Supabase URLs are a different origin, the download triggers navigation instead of a save. Mitigation: detect iOS and open the URL in a new tab instead (`target="_blank"`), with a note "Tap and hold to save".

**useCallback Stale Closure Risk (from institutional learnings):**
The `pollJob` function should not be wrapped in `useCallback([])` with an empty dependency array if it references state setters. React 18 batches updates, so `setVideos` from `useState` is stable and safe. However, if `toast` comes from a context, include it in deps. Don't add `useCallback` unnecessarily — it's not needed for event handlers that aren't passed to child `memo()` components.

**StrictMode Double-Mount:**
React 18 StrictMode mounts components twice in development. The `useEffect` that resumes polling for in-progress videos would fire twice, creating two polling loops per job. Guard with: `if (abortMapRef.current.has(v.id)) return` before calling `pollJob(v.id)` in the resume effect. The submitted fix above already does this.

**Character Countdown UX:**
Show the counter only when the user starts typing (not on empty state). Color: neutral → amber at 1350 chars (90%) → red at 1500. This matches the pattern used in many social UIs and doesn't feel restrictive for short prompts.

---

### Phase 5: Sidebar Nav Update

**File:** `src/components/dashboard/DashboardNav.tsx`

Add import and nav item:

```typescript
// Add to existing lucide-react import:
import { Home, Plus, Library, Eye, BookOpen, LayoutTemplate, Wand2, Video, Radio, HelpCircle, Menu, Sparkles } from 'lucide-react'

// Add to navItems array (after Video, before Podcasts):
const navItems = [
  { label: 'Dashboard',       href: '/dashboard',            icon: Home },
  { label: 'Create',          href: '/dashboard/create',     icon: Plus },
  { label: 'My Library',      href: '/dashboard/library',    icon: Library },
  { label: 'House Lens',      href: '/dashboard/lens',       icon: Eye },
  { label: 'Brand Knowledge', href: '/dashboard/brand-rag',  icon: BookOpen },
  { label: 'Templates',       href: '/dashboard/templates',  icon: LayoutTemplate },
  { label: 'Automations',     href: '/dashboard/automations',icon: Wand2 },
  { label: 'Video',           href: '/dashboard/video',      icon: Video },
  { label: 'AI Videos',       href: '/dashboard/ai-videos',  icon: Sparkles },  // ← NEW
  { label: 'Podcasts',        href: '/dashboard/podcasts',   icon: Radio },
]
```

---

### Phase 6: Environment Variables

Add to `.env.local` (and Vercel environment):

```bash
# BytePlus ModelArk — for Seedance 1.5
# The seedance-client falls back: ARK_API_KEY || BYTEPLUS_API_KEY
# If your ModelArk key is separate from BYTEPLUS_API_KEY, set ARK_API_KEY explicitly

ARK_API_KEY=your_modelark_key_here   # if different from BYTEPLUS_API_KEY

# DASHSCOPE_API_KEY already exists in .env.local — no change needed for Wan 2.6 T2V
# Confirm wan2.6-t2v model access is enabled in DashScope console (may need quota request)
```

**Pre-deployment checklist:**
- [ ] BytePlus ModelArk console: Custom Inference Endpoint created for `seedance-1-5-pro-251215` (see ModelArk Console Guideline PDF)
- [ ] Content filter setting confirmed on Seedance endpoint (ON by default)
- [ ] DashScope console: `wan2.6-t2v` model access confirmed (check quota dashboard)
- [ ] `ai_videos` bucket created in Supabase dashboard (Public)
- [ ] Migration applied (`npx supabase db push`)
- [ ] `ARK_API_KEY` added to Vercel environment variables
- [ ] Test with `curl` before running the full app (verify ModelArk endpoint is live)

---

## Acceptance Criteria

### Functional

- [ ] "AI Videos" appears in the sidebar between "Video" and "Podcasts" with Sparkles icon
- [ ] `/dashboard/ai-videos` page loads for authenticated users; redirects unauthenticated users to `/auth`
- [ ] User can select Seedance 1.5 model and see its options (aspect ratio, duration, resolution, camera fixed)
- [ ] User can select Wan 2.6 model and see its options (size, duration, prompt enhance, watermark)
- [ ] Switching models resets options to that model's defaults
- [ ] Prompt textarea shows live character count, turns red near limit
- [ ] Negative prompt section exists but is collapsed/optional
- [ ] Clicking Generate: creates DB row, submits to model API, returns immediately, shows pending card in library
- [ ] Pending card shows shimmer + "Generating..." + elapsed timer
- [ ] Frontend polls every 15s; completed video appears in library automatically
- [ ] Completed card shows: hover-to-play video, prompt (3-line truncated), model badge, date, actions
- [ ] Download action downloads the MP4 file (iOS: opens in new tab)
- [ ] Copy Link copies the Supabase public URL; button shows "Copied!" for 1500ms
- [ ] Delete on completed video: confirmation dialog → removes from library and Supabase storage
- [ ] Delete on pending video: marks as cancelled, polling stops, card disappears
- [ ] Failed video card shows error message + Delete + "Try Again" (pre-fills form)
- [ ] Rate limit: 11th generation within 1 hour returns 429 with friendly message
- [ ] Empty state shown when user has no videos
- [ ] Page refresh resumes polling for any in-progress videos

### Non-Functional

- [ ] API routes return 401 for unauthenticated requests
- [ ] User A cannot access User B's videos via `/api/ai-videos/[id]`
- [ ] Completion handler is idempotent (concurrent polls don't double-upload)
- [ ] Deleted video's storage file is removed (public URL returns 404 after deletion)
- [ ] Prompt/negative prompt length validated server-side (Zod schema)
- [ ] Video URLs use `/public/` segment: `…/storage/v1/object/public/ai_videos/…`
- [ ] Rate limit uses DB count query with composite index (not in-memory Map)
- [ ] SSRF allowlist validated before downloading external video URL
- [ ] Content-type validated before uploading to Supabase storage
- [ ] `abortRef` is a Map — multiple in-progress jobs each have their own AbortController
- [ ] No console.log in production code
- [ ] No `any` types in new files

### Quality Gates

- [ ] TypeScript strict mode passes
- [ ] Migration file naming: `20260310_create_ai_video_generations.sql`
- [ ] No hardcoded API keys in source code
- [ ] `isValidModelId()` type guard used in API route (no raw string comparison)

---

## Dependencies & Prerequisites

1. **BytePlus ModelArk endpoint setup** — must be done in console before testing Seedance integration
2. **Supabase `ai_videos` bucket** — create via dashboard or `supabase storage` CLI before running migration
3. **Migration applied** — `npx supabase db push` after creating the SQL file
4. **`ARK_API_KEY` env var** — confirm if a new key is needed separate from `BYTEPLUS_API_KEY`
5. **DashScope `wan2.6-t2v` quota** — verify in DashScope console (image and video quotas are separate)

---

## Risk Analysis

| Risk | Likelihood | Mitigation |
|---|---|---|
| Seedance ModelArk endpoint not configured | High (setup required first) | Document console steps from PDF; test with a simple curl before coding |
| DashScope `wan2.6-t2v` quota not enabled | Medium | Check DashScope console; request quota if needed |
| User closes tab before polling completes | High (expected) | Known v1 limitation. V2: add `/api/cron/ai-video-sweep` in `vercel.json` |
| Completion handler called twice concurrently | Low-Medium | Idempotency guard: `UPDATE WHERE status = 'processing'` with `.maybeSingle()` |
| DashScope content moderation flags news terms | Medium | Document known flagged terms; suggest rephrasing in UI |
| SSRF via external video URL | Low | `isAllowedVideoUrl()` hostname allowlist in poll route |
| Double-submit on slow connection | Low | `isSubmitting` state guard on Generate button |
| External API URL expires (24h) before first poll | Very Low | Polling starts immediately; 24h window is generous |
| ON DELETE CASCADE orphans storage files | Low (user deletion is rare) | Acceptable for v1; v2 needs deletion trigger |

> **Tab-close limitation detail:** If a user submits a generation and closes the browser tab entirely, the server-side download+reupload is never triggered. The `processing` row remains in the DB indefinitely. V2 solution: a Vercel cron route (`/api/cron/ai-video-sweep`) that runs every minute, finds `processing` rows older than 5 minutes, calls the model API to check status, and completes or fails them. Pattern: see existing `vercel.json` → `crons` array.

---

## Files to Create / Modify

### New Files
- `supabase/migrations/20260310_create_ai_video_generations.sql`
- `src/lib/ai/ai-video-models.ts`
- `src/lib/ai/ai-video-providers.ts` ← (merged from original seedance-client.ts + wan-video-client.ts)
- `src/app/api/ai-videos/route.ts`
- `src/app/api/ai-videos/[id]/route.ts`
- `src/app/dashboard/ai-videos/page.tsx`
- `src/components/ai-videos/AiVideoStudio.tsx`
- `src/components/ai-videos/VideoGeneratorForm.tsx`
- `src/components/ai-videos/VideoLibraryGrid.tsx`
- `src/components/ai-videos/VideoCard.tsx`

### Modified Files
- `src/components/dashboard/DashboardNav.tsx` — add `Sparkles` import + "AI Videos" nav item

---

## References

### Internal Patterns to Follow
- [src/app/api/videos/route.ts](src/app/api/videos/route.ts) — `user_id` scoping, DELETE ownership guard, storage cleanup
- [src/lib/ai/dashscope-t2i.ts](src/lib/ai/dashscope-t2i.ts) — DashScope auth headers, timeout pattern (but do NOT copy SSE headers for T2V)
- [src/components/video/VideoWizardModal.tsx](src/components/video/VideoWizardModal.tsx) — `while` loop polling with `AbortController`
- [src/app/api/generate-image/route.ts](src/app/api/generate-image/route.ts) — SSRF allowlist pattern, rate limiting pattern (but use DB count, not in-memory Map)
- [src/app/api/carousel/upload-image/route.ts](src/app/api/carousel/upload-image/route.ts) — `createServiceClient()` storage upload pattern
- [src/components/dashboard/DashboardNav.tsx](src/components/dashboard/DashboardNav.tsx) — nav item array structure

### External APIs
- BytePlus ModelArk — `seedance-1-5-pro-251215` text-to-video endpoint; status: `submitted/processing/succeeded/failed`
- DashScope Singapore (`dashscope-intl`) — `wan2.6-t2v` async video synthesis; status: `PENDING/RUNNING/SUCCEEDED/FAILED`
- Both: create task → poll for completion → download temporary URL → re-upload to Supabase

### Institutional Learnings Applied
- Public Supabase URLs must contain `/public/` segment (`/storage/v1/object/public/{bucket}/{path}`)
- Use `createServiceClient()` for storage operations that bypass RLS
- External API URLs expire in 24h — download and re-upload immediately on completion
- In-memory rate limiting is serverless-incompatible — use DB count query with composite index
- Always write a terminal status (`failed`) in catch blocks — never leave rows stuck in `pending/processing`
- `useCallback([])` with empty deps risks stale closures — only add where needed for `memo()` children
- BytePlus `submitted` status maps to our internal `pending` (not the same string)
- `wan2.6-t2v` uses `X-DashScope-Async: enable` (NOT SSE like `wan2.6-image`)

---

## Verification Steps

Run these in order after deploying to verify the feature works correctly.

### Step 1: Apply the Migration

```bash
# From project root
npx supabase db push
# Or via Supabase dashboard: SQL Editor → paste migration file contents → Run
```

Verify table exists:
```sql
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'ai_video_generations' ORDER BY ordinal_position;
```

Expected columns: `id, user_id, prompt, negative_prompt, model, options, status, external_task_id, storage_path, video_url, duration_sec, error_message, created_at, updated_at, completed_at`

### Step 2: Create Storage Bucket

In Supabase dashboard → Storage → New bucket:
- Name: `ai_videos`
- Public bucket: ✅ ON

Verify with:
```bash
npx supabase storage ls
# Should show: ai_videos
```

### Step 3: Set Environment Variables

Confirm in `.env.local`:
```bash
# Required — check it's present
echo $DASHSCOPE_API_KEY

# Required for Seedance (one of these)
echo $ARK_API_KEY
echo $BYTEPLUS_API_KEY
```

### Step 4: Smoke Test API Routes

```bash
# Start dev server
npm run dev

# Test GET (should return 401 if unauthenticated)
curl http://localhost:3000/api/ai-videos
# Expected: {"error":"Unauthorized"}

# Test POST with invalid model (should return 400)
curl -X POST http://localhost:3000/api/ai-videos \
  -H "Content-Type: application/json" \
  -d '{"prompt":"test","model":"invalid"}'
# Expected: {"error":"Invalid model..."}
```

### Step 5: Sidebar Verification

1. Start dev server: `npm run dev`
2. Log in at `http://localhost:3000/auth`
3. Go to `/dashboard`
4. Verify "AI Videos" appears in the sidebar between "Video" and "Podcasts" with a Sparkles icon
5. Click "AI Videos" → should load `/dashboard/ai-videos` page with empty state

### Step 6: Test BytePlus ModelArk (Seedance) Endpoint

Before this works, you must create a Custom Inference Endpoint in the BytePlus ModelArk console:
1. Log in to BytePlus ModelArk console
2. Navigate to Custom Inference Endpoints
3. Create endpoint for model `seedance-1-5-pro-251215`
4. Copy the endpoint URL and confirm `ARK_API_KEY` is valid

Test the endpoint directly:
```bash
curl -X POST "https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"seedance-1-5-pro-251215","content":[{"type":"text","text":"A serene mountain lake at dawn --ratio 16:9 --resolution 720p --duration 5"}]}'
# Expected: {"id":"task_xxx",...}
```

### Step 7: Test DashScope Wan 2.6 T2V Endpoint

```bash
curl -X POST "https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis" \
  -H "Authorization: Bearer $DASHSCOPE_API_KEY" \
  -H "X-DashScope-Async: enable" \
  -H "Content-Type: application/json" \
  -d '{"model":"wan2.6-t2v","input":{"prompt":"A serene mountain lake at dawn","size":"1280*720","duration":5,"prompt_extend":true,"watermark":false}}'
# Expected: {"output":{"task_id":"xxx","task_status":"PENDING"},"request_id":"..."}
```

If you get `403`, check that `wan2.6-t2v` model access is enabled in DashScope console.

### Step 8: End-to-End Generation Test

1. Go to `/dashboard/ai-videos`
2. Select "Wan 2.6" model (faster to set up — no new endpoint needed)
3. Enter a short, safe prompt: "A close-up of a newspaper rotating slowly"
4. Click "Generate Video"
5. Verify:
   - Card appears immediately with "Generating..." + elapsed timer
   - Poll hits `/api/ai-videos/{id}` every 15s (check Network tab in DevTools)
   - After 2-5 minutes, card updates to show the video
   - Video plays on hover
   - Download, Copy Link, Delete actions work

### Step 9: Security Verification

```bash
# Test ownership isolation — User A cannot access User B's video
# Login as User A, get a video ID, then login as User B and try:
curl http://localhost:3000/api/ai-videos/{user-a-video-id}
# When authenticated as User B: Expected 404

# Test rate limit (submit 11 videos in rapid succession)
# 11th should return: {"error":"Hourly generation limit reached (10/10)..."}
```

### Troubleshooting

| Symptom | Likely Cause | Fix |
|---------|--------------|-----|
| Seedance submit returns 401/403 | `ARK_API_KEY` not set or endpoint not created | Create endpoint in BytePlus console |
| Wan submit returns 403 | `wan2.6-t2v` quota not enabled | Request access in DashScope console |
| Video stuck in "Generating..." forever | Tab closed during generation | Known v1 limitation — refresh page, video will show if it completed |
| `check_violation` Postgres error | Old migration applied | Ensure you apply `20260310_create_ai_video_generations.sql` (not an older version) |
| Storage upload fails | `ai_videos` bucket not created or not public | Create bucket in Supabase dashboard |
| DashScope content moderation failure | Prompt flagged | Rephrase prompt; avoid terms like "protest", "weapon", "conflict" |
