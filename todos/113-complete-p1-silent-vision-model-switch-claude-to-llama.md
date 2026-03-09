---
status: pending
priority: p1
issue_id: "113"
tags: [code-review, architecture, ai-integration, breaking-change]
dependencies: []
---

# Silent vision model switch from Claude Sonnet to Llama 4 Maverick

## Problem Statement

`callOpenRouterVision()` in `openrouter.ts` changed its default model from `MODEL` (Claude Sonnet 4.5) to `VISION_MODEL` (Llama 4 Maverick). Four call sites in `process/route.ts` and `documents/analyze/route.ts` do NOT pass an explicit `model` parameter, so they silently switch from Claude Sonnet to Llama 4 Maverick for brand document/image vision analysis.

This is a behavioral regression that could affect analysis quality.

## Findings

- `process/route.ts` lines 275, 287: No `model` override -- silently switches
- `documents/analyze/route.ts` lines 77, 94: No `model` override -- silently switches
- `youtube/analyze/route.ts` line 151: Passes `model: YOUTUBE_VISION_MODEL` explicitly -- unaffected
- Additionally, default timeout dropped 180s->120s and temperature changed 0.3->0.4 for callers not passing explicit values

## Proposed Solutions

### Option A: Make all callers explicit (recommended)
- Update the 4 affected call sites to pass `model: VISION_MODEL` explicitly
- Document the model choice in CLAUDE.md Models table
- Pros: Intent is clear at each call site, no future surprises
- Cons: Slightly more verbose
- Effort: Small
- Risk: Low

### Option B: Revert default to Claude Sonnet
- Change `model || VISION_MODEL` back to `model || MODEL` in `callOpenRouterVision`
- Pros: No behavioral change for existing callers
- Cons: Defeats the purpose of having a dedicated vision model constant
- Effort: Small
- Risk: Low

## Technical Details

- **Affected files**: `src/lib/ai/openrouter.ts`, `src/app/api/rag/process/route.ts`, `src/app/api/rag/documents/analyze/route.ts`
- **Also changed**: Default timeout 180s->120s, default temperature 0.3->0.4

## Acceptance Criteria

- [ ] All vision call sites have explicit `model` parameter
- [ ] Default timeout for document analysis is >= 180s (or explicitly set per caller)
- [ ] CLAUDE.md Models table updated if new vision model is intentional

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |

## Resources

- PR #92: https://github.com/andreteow/a47-newsroom-platform-andre/pull/92
