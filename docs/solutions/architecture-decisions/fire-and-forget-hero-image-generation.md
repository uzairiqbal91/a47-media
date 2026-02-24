---
title: "Fire-and-Forget Hero Image Generation for Text Content"
date: 2026-02-24
category: architecture-decisions
tags:
  - async-background-generation
  - fire-and-forget
  - polling-hook
  - vercel-timeout-avoidance
  - hero-image
  - gemini-3-pro-image
  - content-outputs
  - in-place-update
severity: medium
component: Content Generation Pipeline
symptoms:
  - Text content generation needs an accompanying hero image
  - Image generation takes 30-60s, exceeding Vercel function timeout limits
  - Users need text content immediately without waiting for image
root_cause_type: Architecture Pattern
affected_files:
  - src/app/api/runs/[id]/content/route.ts
  - src/app/api/runs/[id]/content/hero-image/route.ts
  - src/app/api/runs/[id]/content/refine/route.ts
  - src/lib/automation/pipeline.ts
  - src/components/wizard/hooks/useHeroImagePolling.ts
  - src/components/wizard/Step6GenerateContent.tsx
  - src/components/wizard/right-panels/ContentOutputView.tsx
  - src/components/history/FinalContentDisplay.tsx
  - src/lib/ai/hero-image-prompts.ts
  - src/types/database.ts
related_issues:
  - docs/solutions/security-issues/multi-agent-code-review-wizard-overhaul.md
  - docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md
  - docs/solutions/integration-issues/wizard-backend-schema-mismatch-and-execution-flow.md
---

# Fire-and-Forget Hero Image Generation for Text Content

## Problem

Text-only content outputs (Blog Post Long/Short, LinkedIn Post, Newsletter, Tweet Thread) look dry without a visual component. Adding image generation inline with text content is not viable because:

- **Gemini 3 Pro Image** generation takes 30-60 seconds
- **Vercel serverless functions** have 60s timeout limits (Pro plan)
- Text generation itself takes 5-15s, leaving no room for image generation in the same request
- Blocking the response on image generation would make the UX feel broken

## Solution Pattern: Fire-and-Forget with Client Polling

Split the work into two phases:

1. **Synchronous (within timeout)**: Generate text, insert `content_outputs` row with `hero_image: { status: 'generating' }`, return HTTP 200 immediately
2. **Async background (not awaited)**: Spawn `generateHeroImageBackground()` without `await` — generates image, uploads to storage, updates the same row by specific `id`
3. **Client polling**: Frontend polls `content_outputs.hero_image` every 5s, renders shimmer skeleton while generating, image when completed, error with retry when failed

### Architecture Diagram

```
POST /api/runs/[id]/content
    |
    |-- Generate text content (AI call, ~5-15s)
    |-- Insert content_outputs row with hero_image: { status: 'generating' }
    |-- Capture contentOutputId (UUID)
    |-- Return HTTP 200 to client
    |
    └-- generateHeroImageBackground(contentOutputId, ...) [no await]
            |
            |-- callOpenRouterImageGen(prompt, '4:3')
            |-- Upload to hero-images storage bucket
            └-- UPDATE content_outputs SET hero_image = { status: 'completed', ... }
                WHERE id = contentOutputId

Client (after receiving 200):
    |
    |-- Render text content immediately
    |-- Show shimmer skeleton in hero position
    |-- useHeroImagePolling: poll every 5s
    └-- status === 'completed' → render image, stop polling
        status === 'failed'    → show error + retry, stop polling
```

## Key Implementation Details

### 1. Background Function Targets Row by Specific ID

The background function captures the `contentOutputId` (UUID) at spawn time and targets it explicitly. This prevents race conditions if the user creates a new version while the image is still generating.

```typescript
// content/route.ts — after inserting text content
const { data: insertedOutput } = await supabase
  .from('content_outputs')
  .insert({
    run_id: runId,
    content: parsed,
    hero_image: { status: 'generating' },
    version_number: nextVersion,
    is_current: true,
    status: 'final'
  })
  .select('id')
  .single()

// Fire-and-forget — don't await
generateHeroImageBackground(insertedOutput.id, runId, prompt, nextVersion)
  .catch(err => console.error('[Hero Image] Background failed:', err))

return NextResponse.json({ success: true, data: parsed })
```

**Why not `run_id + is_current`?** The background task runs 30-60s after the response. During that time, the user could refine text (creating a new row, setting old row's `is_current = false`). Targeting by UUID guarantees the update lands on the correct row.

### 2. Polling Hook — setTimeout Chains, Not setInterval

```typescript
// useHeroImagePolling.ts
const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 120000

useEffect(() => {
  if (!isPolling) return
  let cancelled = false

  const poll = async () => {
    const { data } = await supabase
      .from('content_outputs')
      .select('hero_image')
      .eq('run_id', activeRunIdRef.current)
      .eq('is_current', true)
      .maybeSingle()

    if (data?.hero_image?.status === 'completed' || data?.hero_image?.status === 'failed') {
      setIsPolling(false)
      return // stop scheduling
    }

    if (!cancelled) {
      pollingRef.current = setTimeout(poll, POLL_INTERVAL_MS)
    }
  }

  poll() // first poll immediately

  // 120s watchdog
  elapsedRef.current = setInterval(() => {
    elapsed += 1000
    if (elapsed >= POLL_TIMEOUT_MS) {
      setIsPolling(false)
      setHeroImage(prev => prev?.status === 'generating'
        ? { status: 'failed', error: 'Generation timed out' }
        : prev
      )
    }
  }, 1000)

  return () => {
    cancelled = true
    if (pollingRef.current) clearTimeout(pollingRef.current)
    if (elapsedRef.current) clearInterval(elapsedRef.current)
  }
}, [isPolling])
```

**Key patterns**: `activeRunIdRef` prevents stale closures. `cancelled` boolean prevents scheduling after unmount. setTimeout chains (not setInterval) prevent overlapping polls if response > interval.

### 3. In-Place Regeneration (No New Version)

Hero image regeneration updates the current row in-place — no new `content_outputs` version is created. This avoids version bloat for visual-only changes.

```typescript
// hero-image/route.ts
await serviceClient
  .from('content_outputs')
  .update({ hero_image: { status: 'generating' } })
  .eq('id', currentOutput.id)

// Fire-and-forget background regen
regenerateHeroImageBackground(currentOutput.id, runId, prompt)
  .catch(err => console.error('[Hero Image Regen] Failed:', err))

return NextResponse.json({ success: true, status: 'generating' })
```

### 4. Refinement Carry-Over

When text content is refined, the `hero_image` JSONB is copied to the new version:

```typescript
// refine/route.ts
await supabase.from('content_outputs').insert({
  run_id: runId,
  content: refined,
  hero_image: currentContent.hero_image || null,  // carry over
  audio_file: null,  // stale audio cleared
  version_number: nextVersion,
  is_current: true,
  status: 'final',
})
```

### 5. Automation Pipeline — Awaited, Not Fire-and-Forget

In the automation pipeline (Vercel Cron), there's no timeout constraint, so image generation is `await`-ed directly with graceful degradation:

```typescript
// pipeline.ts
if (isTextFormat && insertedRow.id) {
  try {
    const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, '4:3')
    // ... upload + update to 'completed' ...
  } catch (heroErr) {
    await client.from('content_outputs')
      .update({ hero_image: { status: 'failed', error: heroErr.message } })
      .eq('id', insertedRow.id)
    // Don't throw — text content was saved successfully
  }
}
```

## Prevention Strategies

### What Could Go Wrong

| Risk | Prevention | Monitoring |
|------|-----------|-----------|
| **Stuck generating** — background task crashes before setting terminal status | Background function always writes `failed` in catch block; client-side 120s watchdog | Alert if rows remain `generating` > 15 min |
| **Race condition on version change** — background updates wrong row | Target by specific UUID, not `run_id + is_current` | N/A — prevented by design |
| **Storage bloat** — regenerated images accumulate | Each regen uses unique path (`hero-regen-{timestamp}`) | Monitor `hero-images` bucket size |
| **Polling leak** — intervals continue after unmount | `cancelled` boolean + cleanup in useEffect return | Check DevTools for leaked timers |
| **Stale closure** — polling reads stale runId | `activeRunIdRef` updated via useEffect | N/A — prevented by ref pattern |

### Best Practices for Future Fire-and-Forget Implementations

1. **Always target background updates by specific row ID** — never composite keys that can change
2. **Always set terminal status** (completed/failed) — never leave rows stuck in `generating`
3. **Add client-side timeout watchdog** — don't rely solely on server-side completion
4. **Use setTimeout chains, not setInterval** — prevents overlapping polls when response > interval
5. **Use refs for values that change between polls** — prevents stale closures in async callbacks
6. **Graceful degradation** — image failure should never block text delivery
7. **`.catch()` on unawaited promises** — prevents unhandled rejection warnings

### When to Use Fire-and-Forget vs Awaited

| Use fire-and-forget | Use awaited |
|---------------------|-------------|
| Vercel serverless (timeout constraint) | Server-side jobs (Cron, background workers) |
| Non-critical enrichment (image, analytics) | Critical path (payment, content save) |
| User needs immediate response | No user waiting |
| Client can poll for result | Result needed before next step |

## Test Scenarios

1. **Text returns before image** — text content visible immediately, shimmer skeleton in hero position, image appears after 30-60s
2. **Image generation fails** — status set to `failed`, text content unaffected, error state with retry button shown
3. **User navigates away** — cleanup runs, no leaked intervals, background task still completes server-side
4. **User switches versions** — background update targets original row by UUID, no cross-version contamination
5. **Regeneration** — in-place update, same row, fresh image replaces old one
6. **120s timeout** — client-side watchdog sets status to `failed` locally

## Related Documentation

- [Stale Closures & Polling Patterns](../security-issues/multi-agent-code-review-wizard-overhaul.md) — setTimeout chains, ref-based state access
- [Wizard Right Panel Context](./wizard-right-panel-context-redesign.md) — callback-based right panel updates
- [Automation Execution Flow](../integration-issues/wizard-backend-schema-mismatch-and-execution-flow.md) — shared pipeline for cron + manual runs
- [Hero Image Brainstorm](../../brainstorms/2026-02-24-text-content-hero-image-brainstorm.md) — design decisions
- [Hero Image Plan](../../plans/2026-02-24-feat-text-content-hero-image-plan.md) — implementation phases
