---
status: complete
priority: p1
issue_id: "340"
tags: [code-review, performance, timeout, pr-138]
dependencies: []
---

# Retry Amplification Causes Timeout Budget to Exceed maxDuration

## Problem Statement

The new classifier (5s timeout) and search (12s timeout) calls inherit `callOpenRouterBase`'s 3-retry loop with exponential backoff. Worst-case: classifier alone can take 18s retrying before returning `false`. Combined worst-case for all 5 sequential stages is 216s — 3.6x the 60s `maxDuration`. Even without retries, happy-path worst case (all stages hit timeout once) is 67s > 60s. Vercel kills the function at 60s with a generic 504.

## Findings

- **Performance Oracle**: Detailed timeout budget analysis showing 216s worst-case with retries enabled.
- **Architecture Strategist**: Confirmed theoretical max of chained timeouts (67s) slightly exceeds 60s.
- **Learnings Researcher**: Past P1 fix for missing `maxDuration` on video routes — timeout mismatches are a known production issue.

## Proposed Solutions

### Option A: Add `maxRetries` parameter to callOpenRouter (Recommended)
- Add optional `maxRetries` param to `callOpenRouter`/`callOpenRouterBase` (default 3 for backward compat)
- Pass `maxRetries: 1` from `needsWebSearch` and `searchTopicContext`
- **Pros**: Minimal change, backward compatible, reduces worst-case pre-pass from 57s to 17s
- **Cons**: Touches shared `openrouter.ts` code
- **Effort**: Small
- **Risk**: Low

### Option B: Parallelize vision + classifier with Promise.all
- Run `needsWebSearch()` and vision pre-pass concurrently since they're independent
- Changes worst-case pre-pass wall-clock from 27s to max(17s, 10s) = 17s
- **Pros**: Saves 5-10s on every request with images + topic-specific prompt
- **Cons**: Slightly more complex route handler
- **Effort**: Small
- **Risk**: Low

### Option C: Global deadline AbortController (55s)
- Create shared AbortController at route start, abort at 55s (5s buffer before Vercel kills at 60s)
- Thread signal through all calls via `AbortSignal.any()`
- **Pros**: Hard guarantee no stage runs past deadline
- **Cons**: Requires threading signal through callOpenRouter, more invasive
- **Effort**: Medium
- **Risk**: Medium

## Recommended Action
Implement Options A + B together. Single-attempt for classifier/search + parallel with vision pre-pass.

## Technical Details
- `src/lib/ai/openrouter.ts` — `callOpenRouterBase` retry loop (lines 60-106)
- `src/lib/ai/topic-classifier.ts` — 5s timeout, inherits 3 retries
- `src/lib/ai/search-topic-context.ts` — 12s timeout, inherits 3 retries
- `src/app/api/ai-videos/enhance-prompt/route.ts` — `maxDuration=60` (line 9)

## Acceptance Criteria
- [ ] Classifier and search calls use single attempt (no retries)
- [ ] Vision pre-pass and classifier run concurrently via Promise.all
- [ ] Worst-case timeout budget fits within maxDuration with margin
- [ ] Existing callOpenRouter callers unaffected (default retries = 3)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-23 | Created from PR #138 code review | Performance Oracle + Architecture Strategist + Learnings Researcher all flagged timeout budget |

## Resources
- PR #138: https://github.com/andreteow/a47-newsroom-platform-andre/pull/138
- Past learning: `docs/solutions/integration-issues/enhance-prompt-over-enhancement-and-vision-context.md`
- Past learning: `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`
