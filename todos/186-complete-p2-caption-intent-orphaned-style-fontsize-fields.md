---
status: complete
priority: p2
issue_id: 186
tags: [code-review, pr-104, type-safety, worker]
dependencies: []
---

# CaptionIntent Type Still Declares style/fontSize That Are Now Ignored

## Problem Statement

PR #104 removes `style: intent.style` and `fontSize: intent.fontSize` from `convertOverlayIntents()` in `worker/server.ts`. However, the `CaptionIntent` type in `worker/types.ts` (lines 164-169) still declares `style` as required and `fontSize` as optional. The LLM still generates these values, but they're silently discarded.

This is safe at runtime (CaptionBlock has defaults: `style = 'highlight'`, `fontSize = 32`), but the type mismatch is a maintenance trap — future developers may set `style: 'pill'` and wonder why it has no effect.

## Proposed Solutions

### Option A: Remove fields from CaptionIntent type
Remove `style` and `fontSize` from the type definition and update any AI prompt that generates these fields.
- **Effort**: Small | **Risk**: Low

### Option B: Add code comment explaining intentional discard
Keep the type but add a comment in `convertOverlayIntents()` explaining why these fields are ignored.
- **Effort**: Tiny | **Risk**: None

## Acceptance Criteria
- [ ] CaptionIntent type matches what the pipeline actually uses
- [ ] OR explicit comment explaining the intentional discard

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #104 review | |
