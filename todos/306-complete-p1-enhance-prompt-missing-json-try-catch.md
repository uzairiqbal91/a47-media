---
status: pending
priority: p1
issue_id: "306"
tags: [code-review, typescript, error-handling, pr-122]
dependencies: []
---

# enhance-prompt route missing JSON parse try-catch and originalPrompt length limit

## Problem Statement

Two issues in the enhance-prompt route:

1. `await request.json()` is not wrapped in try-catch. Malformed JSON crashes with unhandled 500. The refine-prompt route correctly wraps this (lines 33-38) — inconsistent.

2. The refine-prompt route has no length validation on `originalPrompt`, which is interpolated into the system prompt. This enables oversized inputs that waste tokens and could facilitate prompt injection via XML tag breakout.

## Findings

- **TypeScript Reviewer**: CRITICAL — `body` on line 51 of enhance-prompt is `any` (no `unknown` parse pattern). Inconsistent with refine-prompt's defensive pattern.
- **Security Sentinel**: MEDIUM — `originalPrompt` in refine-prompt has no length limit, enabling unbounded content interpolation into system prompts.

## Proposed Solutions

### Fix both issues:
1. Wrap `request.json()` in try-catch in `enhance-prompt/route.ts` (match refine-prompt pattern)
2. Add `originalPrompt` length validation to `refine-prompt/route.ts` (cap at 2000 chars, matching prompt input max)

- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/app/api/ai-videos/enhance-prompt/route.ts` (line 51)
- `src/app/api/ai-videos/refine-prompt/route.ts` (line 46 — add length check)

## Acceptance Criteria
- [ ] Malformed JSON to enhance-prompt returns 400 (not 500)
- [ ] `originalPrompt` longer than 2000 chars is rejected in refine-prompt

## Work Log
- 2026-03-18: Created from PR #122 code review
