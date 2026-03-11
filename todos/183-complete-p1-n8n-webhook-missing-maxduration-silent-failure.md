---
status: complete
priority: p1
issue_id: 183
tags: [code-review, pr-104, performance, architecture, n8n]
dependencies: []
---

# n8n Webhook Missing maxDuration + Silent Failure Mode

## Problem Statement

PR #104 bumps the n8n-images webhook timeout from 15s to 120s but does NOT export `maxDuration` on the route. Without it, Vercel kills the function at its default limit (10s hobby / 60s pro) before the AbortSignal fires. The function dies silently — no response sent to client.

Additionally, the PR removes all error returns (502) from the route. Both non-200 n8n responses AND fetch failures (connection refused, DNS, timeout) now return `{ success: true }`. When n8n is genuinely unreachable (fetch throws), no callback will ever arrive, but the frontend enters polling mode and the user waits indefinitely.

## Findings

1. **Missing `maxDuration`**: `/src/app/api/webhook/n8n-images/route.ts` has `AbortSignal.timeout(120_000)` but no `export const maxDuration = 120`. The ai-videos route correctly exports this. (Performance Oracle, Architecture Strategist)

2. **Silent failure on fetch errors**: If `fetch()` throws (connection refused, DNS failure), the catch block logs a warning and falls through to return success. Unlike a non-200 response (where n8n may have partially processed), a fetch throw means n8n never received the request — no callback will arrive. (Architecture Strategist, Security Sentinel)

3. **Frontend impact**: `Step7GenerateContent.tsx` lines 245-251 checks `webhookResult.success` to enter polling mode. With the route always returning success, users will always enter polling even when n8n is down. "Check Again" retriggers the webhook but also never shows an error. (Architecture Strategist)

## Proposed Solutions

### Option A: Add maxDuration + Restore 502 on fetch errors only (Recommended)
- Add `export const maxDuration = 120` to the route
- Keep the non-200 error swallowing (rationale: n8n callback may still arrive)
- Restore 502 return on fetch catch (connection refused = no callback coming)
- **Effort**: Small | **Risk**: Low | **Pros**: Fixes both issues cleanly | **Cons**: None

### Option B: Reduce timeout to 30s handshake + add maxDuration
- Add `export const maxDuration = 60`
- Reduce `AbortSignal.timeout` to 30s (enough for TCP+headers)
- Return 502 only on fetch throw
- **Effort**: Small | **Risk**: Low | **Pros**: Doesn't hold Vercel function for 2 min | **Cons**: If n8n truly takes >30s to respond, fetch aborts

## Recommended Action
Option A — minimal change, fixes the critical issue.

## Technical Details
- **Affected files**: `src/app/api/webhook/n8n-images/route.ts`
- **Related**: CLAUDE.md gotcha "Awaited fetch" contradicts new "fire-and-forget" comments

## Acceptance Criteria
- [ ] Route exports `maxDuration` >= the AbortSignal timeout
- [ ] Fetch errors (throw) return 502 to client
- [ ] Non-200 n8n responses still return success (callback may arrive)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #104 code review | Multiple agents flagged this independently |

## Resources
- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/104
- Existing pattern: `src/app/api/ai-videos/route.ts` correctly exports `maxDuration = 60`
