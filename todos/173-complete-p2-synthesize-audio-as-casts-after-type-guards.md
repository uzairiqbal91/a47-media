---
status: pending
priority: p2
issue_id: "173"
tags: [code-review, typescript, podcast-merge]
---

# `as` casts after type guards in synthesize-audio.ts

## Problem Statement

After narrowing with `isPodcastScriptOutput(script)` and `isAudioScriptOutput(script)`, the code still uses `as PodcastScriptOutput` and `as AudioScriptOutput` casts. TypeScript does not narrow via boolean variables — only inline guard calls narrow. The `as` casts mask any type mismatches.

## Findings

- **Location**: `src/lib/audio/synthesize-audio.ts` — 4+ `as` casts in function body
- Fix: use type guards directly in `if` branches instead of storing in boolean variables

## Proposed Solutions

### Option A: Restructure to use inline type guards
```typescript
if (isPodcastScriptOutput(script)) {
  // script is now PodcastScriptOutput — no cast needed
} else if (isAudioScriptOutput(script)) {
  // script is now AudioScriptOutput — no cast needed
}
```

- **Effort**: Small
- **Risk**: None

## Acceptance Criteria

- [ ] No `as` casts for script types in synthesize-audio.ts
- [ ] Type narrowing works via inline type guard calls
