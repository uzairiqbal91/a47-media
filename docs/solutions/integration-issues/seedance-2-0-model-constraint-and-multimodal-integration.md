---
title: Seedance 2.0 Model Constraint Violation + Multimodal Integration Learnings
date: 2026-04-14
category: integration-issues
tags:
  - postgres
  - constraints
  - model-validation
  - seedance-2-0
  - database-migrations
  - signed-upload
  - prompt-enhancement
severity: p2
component: ai_video_generations table, model CHECK constraint, enhance-prompt, upload-video
symptoms:
  - POST /api/ai-videos returns 500 Internal Server Error
  - "violates check constraint ai_video_generations_model_check"
  - New model value seedance-2-0 rejected by DB despite valid code
resolution_time: 30 minutes
---

# Seedance 2.0 Model Constraint Violation + Multimodal Integration Learnings

## Problem

After implementing full Seedance 2.0 support (model configs, provider, API route, frontend), `POST /api/ai-videos` returned 500. The error was invisible in the browser — only found by adding debug logging to the route:

```
[ai-videos] DEBUG: insert result: undefined error: new row for relation
"ai_video_generations" violates check constraint "ai_video_generations_model_check"
```

## Root Cause

The `ai_video_generations` table has a CHECK constraint whitelisting allowed `model` values:

```sql
CHECK (model IN ('seedance-1-5', 'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v'))
```

The new `seedance-2-0` and `seedance-2-0-fast` values were not in this list. All application-level validation passed, but the DB rejected the insert.

## Solution

Migration: `supabase/migrations/20260414_add_seedance2_models.sql`

```sql
ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check
  CHECK (model IN ('seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast',
                   'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v'));
```

Run via Supabase Dashboard SQL Editor or `supabase db push`.

## Prevention Rule

**When adding a new video model, update THREE things:**
1. `src/lib/ai/ai-video-models.ts` — model config
2. `ai_video_generations_model_check` constraint — DB migration
3. `MODEL_LABELS` record — display labels for video cards

Check constraint history: `supabase/migrations/20260404_add_wan27_video_models.sql` (Wan 2.7), `20260414_add_seedance2_models.sql` (Seedance 2.0).

## Debugging Tip

The 500 error was opaque — the route returned `{ error: 'Failed to create job' }` without the DB error details. Adding a top-level try/catch with `err.message` logging to the POST handler revealed the constraint name instantly. Consider keeping this pattern:

```typescript
} catch (err: unknown) {
  console.error('[ai-videos] Unhandled POST error:', err instanceof Error ? err.stack : err)
  return NextResponse.json({ error: err instanceof Error ? err.message : 'Internal server error' }, { status: 500 })
}
```

## Secondary Learning: Model-Aware Prompt Enhancement

The enhance-prompt endpoint was hardcoded for Seedance 1.5. For 2.0 support:

- `loadSeedanceGuide('1.5' | '2.0')` loads version-specific guide from `docs/`
- System prompt references the correct model name and capabilities
- 2.0 guide adds multimodal reference syntax: `[Image N]`, `[Video N]`, `[Audio N]`
- Seedance has NO native prompt enhance (unlike Wan's `prompt_extend`)

Key files: `src/lib/ai/load-seedance-guide.ts`, `src/app/api/ai-videos/enhance-prompt/route.ts`, `docs/seedance-2.0-prompt-guide.md`

## Secondary Learning: Signed URLs for Large Video Uploads

Seedance 2.0 reference videos can be up to 50MB, exceeding Vercel's 4.5MB body limit. Solution: server generates a Supabase signed upload URL, client uploads directly.

Flow: `POST /api/ai-videos/upload-video` (metadata only, small body) → signed URL → client PUTs file directly to Supabase → uses public URL as reference.

Key file: `src/app/api/ai-videos/upload-video/route.ts`

## Related Docs

- [Seedance 1.5 SSRF + response path](byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md)
- [Seedance reference image undocumented behavior](seedance-reference-image-undocumented-api-behavior.md)
- [Dual prompt enhancement gating](dual-prompt-enhancement-seedance-wan-gating.md)
- [Webhook/polling race condition CAS](byteplus-webhook-polling-race-condition-cas-idempotency.md)
- [Video API concurrency rate limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md)
