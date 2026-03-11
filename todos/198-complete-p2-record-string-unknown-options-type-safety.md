---
status: pending
priority: p2
issue_id: "198"
tags: [code-review, typescript, ai-videos, pr-105]
dependencies: []
---

# Record<string, unknown> Options Loses Type Safety Throughout

## Problem Statement

The `options` field on `AiVideoGeneration`, `SubmitFormData`, and form state are all `Record<string, unknown>`. Every access requires `as string`, `as boolean`, or `Number()` casts. With only one model, a concrete `SeedanceFormOptions` interface would eliminate all these unsafe casts.

## Findings

- **Files**: `src/lib/ai/ai-video-models.ts` line 89, `src/components/ai-videos/AiVideoStudio.tsx` line 14, `src/components/ai-videos/VideoGeneratorForm.tsx` line 128
- Settings panel at line 388 casts `Object.entries` to `[string, Record<string, unknown>][]`, erasing the const type
- Flagged by: kieran-typescript-reviewer (P2)

## Proposed Solutions

Define a typed options interface:
```typescript
interface SeedanceFormOptions {
  ratio: string
  duration: number
  resolution: string
  quantity: number
  generateAudio: boolean
  watermark: boolean
  firstFrameUrl?: string
  lastFrameUrl?: string
}
```

Use for form state and submission, keep `Record<string, unknown>` only for DB column type.

- **Effort**: Medium
- **Risk**: Low

## Acceptance Criteria
- [ ] Form state and submission path use typed interface
- [ ] No `as string` / `as boolean` casts on options access

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |
