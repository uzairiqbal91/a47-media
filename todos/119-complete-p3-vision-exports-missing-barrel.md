---
status: complete
priority: p3
issue_id: "119"
tags:
  - code-review
  - quality
  - pr-93
dependencies: []
---

# Vision API Exports Not Re-exported from Barrel index.ts

## Problem Statement

`callOpenRouterVision`, `VisionContentPart`, and `YOUTUBE_VISION_MODEL` are not re-exported from `src/lib/ai/index.ts`. Consumers import directly from `@/lib/ai/openrouter`, inconsistent with the project convention of barrel imports from `@/lib/ai`.

## Findings

- **TypeScript Reviewer**: Low. Direct imports work but inconsistent with convention.

## Proposed Solutions

Add to `src/lib/ai/index.ts`:
```typescript
export { callOpenRouterVision, YOUTUBE_VISION_MODEL } from './openrouter'
export type { VisionContentPart } from './openrouter'
```
- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/lib/ai/index.ts`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
