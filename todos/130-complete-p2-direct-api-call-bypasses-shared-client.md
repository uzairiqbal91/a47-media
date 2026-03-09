---
status: complete
priority: p2
issue_id: "130"
tags: [code-review, architecture, duplication, pr-96]
dependencies: ["129"]
---

# Direct OpenRouter API Call Bypasses Shared Client

## Problem Statement

`extractSocialViaGrok()` makes a raw `fetch()` to OpenRouter API (~70 lines), duplicating the retry logic, error handling, and auth headers from `callOpenRouter()`. The comment says "no circular import" but there is no circular dependency — `extractors.ts` doesn't export anything `openrouter.ts` imports.

## Findings

- **Source**: TypeScript Reviewer, Architecture Strategist, Simplicity Reviewer
- **What's lost**: No retry logic (shared client retries 3x), different `HTTP-Referer` value, no response structure validation
- **Estimated duplication**: ~45-50 lines that could be replaced with a single `callOpenRouter()` call

## Proposed Solutions

### Option A: Use `callOpenRouter()` with model override (Recommended)
```typescript
import { callOpenRouter, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'
const content = await callOpenRouter(systemPrompt, userPrompt, {
  model: GEMINI_FLASH_MODEL, maxTokens: 2000, temperature: 0.3, timeout: 45000
})
```
- **Effort**: Small (~45 LOC removed)
- **Risk**: None

## Acceptance Criteria

- [ ] Direct fetch replaced with `callOpenRouter()`
- [ ] Retry logic inherited from shared client
- [ ] ~45 lines of duplicated code removed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | Always use shared API clients to maintain consistency |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
