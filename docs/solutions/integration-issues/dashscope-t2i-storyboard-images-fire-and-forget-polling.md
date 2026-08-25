---
title: DashScope T2I storyboard image generation with fire-and-forget polling
category: integration-issues
severity: Medium
module: Video Content Generation / Storyboard Visualization
tags: [video-storyboard, image-generation, dashscope, t2i, fire-and-forget, polling, supabase-storage]
date_encountered: 2026-02-25
date_resolved: 2026-02-25
symptoms:
  - Users see only text descriptions of beat visuals in storyboard preview
  - Unable to assess visual flow or composition before final video generation
  - No visual reference guidance for subsequent content refinement steps
root_cause: Storyboard generation only produced text beats without corresponding visual representations; DashScope T2I integration not connected to storyboard creation pipeline
---

# DashScope T2I Storyboard Images — Fire-and-Forget with Progressive Polling

## Problem

Video storyboard beats in the Create Content wizard only showed text (visual_description, narration, shot_type). Users had no visual reference for assessing the visual flow of scenes before generating final video content.

## Solution

Auto-generate 4:3 landscape storyboard images (1440x1080) for each video beat using DashScope wan2.6-image T2I API. Uses the codebase's established fire-and-forget + progressive polling pattern.

## Architecture

```
POST /api/runs/[id]/storyboard (generates text)
  |
  v
Save storyboard artifact to DB
  |
  v (fire-and-forget, no await)
POST /api/runs/[id]/storyboard/images
  |
  v
Background: extract beats from video_structure.acts[].beats[]
  |
  v
Generate T2I images via DashScope wan2.6-image SSE (max 3 concurrent)
  |
  v
Download temporary DashScope URL -> Upload to Supabase storage
  |
  v
Update artifact.content.storyboard_images JSONB after each batch
  |
  v
Frontend polls GET /api/runs/[id]/storyboard/images every 4s
  |
  v
Render: image (loaded) | "Generating..." (polling) | "Image unavailable" (done, missing)
```

## Key Files

| File | Purpose |
|------|---------|
| `src/lib/ai/dashscope-t2i.ts` | DashScope T2I client (SSE streaming, prompt enrichment) |
| `src/app/api/runs/[id]/storyboard/images/route.ts` | POST: fire-and-forget generation, GET: poll for progress |
| `src/components/wizard/hooks/useStoryboardImagePolling.ts` | Frontend polling hook (4s interval, 5min timeout) |
| `src/components/wizard/right-panels/StoryboardSectionView.tsx` | Image display above each video beat |
| `src/components/wizard/right-panels/StoryboardFullView.tsx` | Passes images + polling state through to sections |
| `src/components/wizard/Step5ReviewStoryboard.tsx` | Integrates polling hook, triggers after storyboard save |
| `src/app/api/runs/[id]/storyboard/route.ts` | Fire-and-forget trigger after artifact save (video only) |

## Key Code Patterns

### Fire-and-forget trigger (storyboard route)

```typescript
// After saving storyboard artifact, trigger image generation for video only
if (formatType === 'video' && parsed?.video_structure?.acts) {
  const totalBeats = parsed.video_structure.acts.reduce(
    (sum: number, act: any) => sum + (act.beats?.length || 0), 0
  )
  if (totalBeats > 0) {
    const url = new URL(request.url)
    const baseUrl = `${url.protocol}//${url.host}`
    fetch(`${baseUrl}/api/runs/${runId}/storyboard/images`, {
      method: 'POST',
      headers: { 'Cookie': request.headers.get('cookie') || '' },
    }).catch(err => console.error('Failed to trigger:', err))
  }
}
```

### Concurrent batching (background function)

```typescript
const CONCURRENCY = 3
for (let i = 0; i < beats.length; i += CONCURRENCY) {
  const batch = beats.slice(i, i + CONCURRENCY)
  const results = await Promise.allSettled(batch.map(beat => generateAndUpload(beat)))
  // Progressive update after each batch
  await serviceClient.from('artifacts')
    .update({ content: { ...current, storyboard_images: images } })
    .eq('id', artifactId)
}
```

### Image key format

Keys follow `act-{actIndex}-beat-{beatIndex}` pattern (0-indexed), matching between generation and display:

```json
{
  "content": {
    "video_structure": { "acts": [...] },
    "storyboard_images": {
      "act-0-beat-0": "https://supabase.../storyboard/{runId}/act-0-beat-0.jpg",
      "act-0-beat-1": "https://supabase.../storyboard/{runId}/act-0-beat-1.jpg",
      "act-1-beat-0": "https://supabase.../storyboard/{runId}/act-1-beat-0.jpg"
    }
  }
}
```

### Three-state image display

```tsx
{imageUrl ? (
  <img src={imageUrl} className="w-full aspect-[4/3] object-cover" />
) : images !== undefined ? (
  <div className={`aspect-[4/3] ${polling ? 'animate-pulse' : ''}`}>
    {polling ? 'Generating...' : 'Image unavailable'}
  </div>
) : null}
```

## Database Storage

No schema migration needed. Images stored in the existing artifact `content` JSONB column under `storyboard_images` key. Supabase storage path: `hero-images/storyboard/{runId}/act-{i}-beat-{j}.jpg`.

## Prevention Strategies

### Rate Limiting
- Max 3 concurrent DashScope requests per storyboard (batched with `Promise.allSettled`)
- Individual beat failures don't block other beats — failed beats show "Image unavailable"

### URL Expiry
- DashScope temporary URLs expire ~24h — images immediately downloaded and re-uploaded to Supabase storage for permanent access
- Supabase public URLs are stable

### Self-Route Fetch
- Extract base URL from `new URL(request.url)` — works across local dev, staging, and Vercel production
- Forward `Cookie` header for auth passthrough on self-calls

### Version Management
- New storyboard version starts with empty images — old version's images are on the old artifact
- Image generation only triggers for video format (`formatType === 'video'` gate)

## Edge Cases

- **Storyboard regeneration**: New artifact version created, old images stay on old artifact. New images auto-generate for new version.
- **Content moderation**: DashScope may reject prompts for sensitive news. Beat shows "Image unavailable" placeholder.
- **Timeout**: 180s per individual image, 5min polling timeout overall. Partial results are acceptable.
- **Non-video formats**: Gate check prevents triggering — text/audio/graphic storyboards unaffected.
- **Page refresh during polling**: Polling state is in-memory. Images already saved to artifact will load on next page visit via GET endpoint.

## Related Documentation

- [docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md](../architecture-decisions/fire-and-forget-hero-image-generation.md) — Canonical fire-and-forget + polling pattern
- [docs/solutions/ui-bugs/heygen-polling-false-timeout-error.md](../ui-bugs/heygen-polling-false-timeout-error.md) — Polling timeout lessons (use named constants, show elapsed time)
- [docs/solutions/logic-errors/storyboard-route-missing-run-status-update.md](../logic-errors/storyboard-route-missing-run-status-update.md) — Storyboard route state sync
- [docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md](./clip-acquisition-youtube-bot-pexels-schema-fixes.md) — T2I fallback in clip acquisition
- CLAUDE.md: "n8n Webhooks" section — fire-and-forget + progressive polling pattern
- CLAUDE.md: "Frontend Patterns" section — progressive image loading, three-way polling logic
