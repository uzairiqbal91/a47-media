---
status: pending
priority: p3
issue_id: "118"
tags: [code-review, architecture, conventions]
dependencies: []
---

# YOUTUBE_VISION_MODEL not re-exported from AI barrel

## Problem Statement

`YOUTUBE_VISION_MODEL` is exported from `openrouter.ts` but not re-exported from the barrel at `src/lib/ai/index.ts`. The YouTube route imports directly from `@/lib/ai/openrouter`, inconsistent with CLAUDE.md guidance ("All AI via OpenRouter: callOpenRouter() from @/lib/ai").

## Proposed Solutions

Add `export { YOUTUBE_VISION_MODEL } from './openrouter'` to `src/lib/ai/index.ts` and update the YouTube route import.

- Effort: Small
- Risk: Low

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |
