---
title: "Swap Frame: Per-Prompt Frame Cache & Rate Limit Tuning"
date: 2026-03-27
category: ui-bugs
tags: [swap-frame, rate-limiting, state-management, ai-video-generator, seedream]
severity: medium
component: AI Video Generator — Swap Frame feature
symptoms:
  - "Too many swap frame attempts. Please wait before trying again." after ~10 refinements
  - Generated frame images disappear when user sends another refinement message
root_cause: |
  1. Rate limit hardcoded to 10/hr, insufficient with auto-start image generation on every refined prompt.
  2. Single global swapFrameUrl state cleared by useEffect reset when new refined prompt arrived.
affected_files:
  - src/app/api/ai-videos/swap-frame/route.ts
  - src/components/ai-videos/useRefinementChat.tsx
---

# Swap Frame: Per-Prompt Frame Cache & Rate Limit Tuning

## Problem

Two issues in the swap frame refinement flow:

1. **Rate limit hit too quickly**: The in-memory rate limit was hardcoded to 10/hr per user. With auto-start image generation triggering on every refined prompt, users hit the cap within a single active session.

2. **Frame images vanish on re-refinement**: When a user refines their prompt again, the previously generated frame image disappears. All `RefinedPromptCard` instances shared a single `swapFrameUrl` state, and the reset useEffect cleared it for all cards.

## Root Cause

### Rate Limit
```typescript
// Hardcoded — no way to tune without code change
const MAX_SWAP_PER_HOUR = 10
```
With auto-start, each refinement triggers a Seedream image generation call. 10/hr = exhausted after 10 refinements.

### Frame State Loss
```typescript
// Single global state shared by ALL RefinedPromptCard instances
const [swapFrameUrl, setSwapFrameUrl] = useState<string | null>(null)

// Reset effect clears it for EVERYONE when new prompt arrives
useEffect(() => {
  if (latestRefinedPromptText && latestRefinedPromptText !== autoSwapTriggeredRef.current) {
    setSwapFrameUrl(null)  // Previous cards lose their image
  }
}, [latestRefinedPromptText])
```

## Solution

### Fix 1: Env-Configurable Rate Limit (swap-frame/route.ts)

```typescript
// Before
const MAX_SWAP_PER_HOUR = 10

// After — default 30, configurable via env
const MAX_SWAP_PER_HOUR = parseInt(process.env.MAX_SWAP_FRAME_PER_HOUR || '30', 10)
```

**Hackathon considerations**: Rate limit is per-user (keyed by `userId`), so 600 users each get independent 30/hr buckets. The real bottleneck is single Seedream API key throughput, not per-user rate limits. Can tune down to 20 via env var if seeing 429s.

### Fix 2: Per-Prompt Frame Cache (useRefinementChat.tsx)

```typescript
// New state: maps refined prompt text → generated frame URL
const [frameCache, setFrameCache] = useState<Record<string, string>>({})

// On successful image generation, cache the URL
setFrameCache(prev => ({ ...prev, [refinedPrompt]: data.frameUrl }))

// Pass to each RefinedPromptCard
<RefinedPromptCard
  cachedFrameUrl={frameCache[msg.refinedPrompt] || null}
  isLatest={i === lastRefinedIdx}
  // ...
/>
```

Non-latest cards show their cached frame with "Previous frame" label and slight opacity:
```tsx
{!isLatest && cachedFrameUrl && (
  <div className="rounded-lg overflow-hidden border border-border opacity-70">
    <img src={cachedFrameUrl} alt="Previously generated frame" className="w-full aspect-video object-cover" />
    <div className="px-2 py-1 bg-muted/50 text-[10px] text-muted-foreground flex items-center gap-1">
      <ImageIcon className="h-2.5 w-2.5" />
      Previous frame
    </div>
  </div>
)}
```

## Prevention

### Rate Limits
- **Never hardcode rate limits** — always use env vars with sensible defaults
- **Account for auto-triggered actions** when setting limits: `expected_user_rate × chain_depth × safety_factor`
- **Document env vars** in `.env.example`

### Shared UI State
- **Local state by default** — each component instance should own its data
- **Use a cache/map** when multiple instances need independent copies of the same type of data
- **Never reset shared state** in a useEffect that targets the "latest" item — use per-item tracking instead

## Related Documentation

- [Refine Prompt Frame Picker](../ui-bugs/refine-prompt-frame-picker-collapsed-prompt.md) — Frame picker UI implementation
- [AI Video API Concurrency & Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — DB-backed rate limits for video generation
- [Seedream 5.0 Implementation](../integration-issues/byteplus-seedream-ai-image-studio-implementation.md) — Seedream API gotchas (size: "2K" only)
- [Credit-Based Billing](../architecture-decisions/credit-based-billing-ai-video-generation.md) — Swap-frame is free, only POST /api/ai-videos charges credits
