---
status: pending
priority: p2
issue_id: "307"
tags: [code-review, performance, timeout, pr-122]
dependencies: []
---

# maxDuration=45 may be insufficient for enhance-prompt and refine-prompt

## Problem Statement

The enhance-prompt route makes up to 3 sequential AI calls: vision pre-pass (10s timeout) → enhancement (25s) → optional condensing (15s). Total worst case: 50s, but `maxDuration=45`. The refine-prompt route worst case is 40s + 15s = 55s. Both routes will intermittently hit Vercel function timeout under load.

## Findings

- **Performance Oracle**: CRITICAL-2. The per-call timeouts already protect against runaway calls; the function timeout is a safety net that's currently too tight.

## Proposed Solutions

Increase `maxDuration` to 60 on both routes. Trivial one-number change.

## Technical Details

**Affected files:**
- `src/app/api/ai-videos/enhance-prompt/route.ts` (line 7)
- `src/app/api/ai-videos/refine-prompt/route.ts` (line 7)

## Acceptance Criteria
- [ ] `maxDuration = 60` on both routes

## Work Log
- 2026-03-18: Created from PR #122 code review
