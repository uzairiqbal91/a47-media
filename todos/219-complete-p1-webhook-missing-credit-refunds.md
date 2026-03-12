---
status: complete
priority: p1
issue_id: "219"
tags: [code-review, security, ai-videos, webhook, credits]
dependencies: []
---

# Webhook Missing Credit Refunds on All Failure Paths

## Problem Statement

The BytePlus webhook handler at `src/app/api/webhook/byteplus-video/route.ts` marks videos as `failed` on 5 different failure paths but never calls `refundVideoCredits()`. The polling route at `src/app/api/ai-videos/[id]/route.ts` correctly refunds on every failure path. Since the webhook is the intended fast path (replacing polling), most failures will now lose user credits permanently.

**Why it matters**: Users are charged credits upfront. If a video fails via webhook (the primary path after this PR), they silently lose credits with no refund. This is a billing bug that affects every user.

## Findings

- **Source**: All 6 review agents flagged this independently (security, performance, architecture, typescript, simplicity, agent-native)
- **Affected lines**: `route.ts` lines 69-74 (failed/expired), 81-86 (SSRF fail), 107-112 (download fail), 117-122 (non-video content), 136-141 (upload fail)
- **Missing import**: `refundVideoCredits` not imported in webhook route
- **Missing data**: The SELECT at line 57 fetches `id, publisher_id, status` but NOT `credit_cost` (needed for refund)
- **Learnings-researcher**: `docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md` explicitly documents "Refund on ALL failure paths" as a requirement

## Proposed Solutions

### Option A: Add refund calls to webhook (Recommended)
1. Add `credit_cost` to the SELECT query at line 57
2. Import `refundVideoCredits` from `@/lib/credits/refund-video-credits`
3. Call `refundVideoCredits(serviceClient, row.id, row.publisher_id, row.credit_cost, reason)` on each failure path

- **Pros**: Quick fix, mirrors existing poll route pattern
- **Cons**: Adds more code to an already duplicated handler
- **Effort**: Small
- **Risk**: Low

### Option B: Extract shared completion handler (Best long-term)
Extract download+reupload+refund logic into `src/lib/ai/video-completion-handler.ts` and call from both webhook and poll routes. This also fixes the missing size guard (todo #221).

- **Pros**: Eliminates duplication, prevents future drift
- **Cons**: Larger change, higher merge risk
- **Effort**: Medium
- **Risk**: Low-Medium

## Recommended Action

Option A for immediate merge safety. Option B as follow-up.

## Technical Details

**Affected files:**
- `src/app/api/webhook/byteplus-video/route.ts`

**Reference implementation:**
- `src/app/api/ai-videos/[id]/route.ts` (has correct refund calls)
- `src/lib/credits/refund-video-credits.ts` (shared helper)

## Acceptance Criteria

- [ ] All 5 failure paths in webhook route call `refundVideoCredits()`
- [ ] `credit_cost` is included in the DB SELECT query
- [ ] Refund is idempotent (uses `credits_refunded` flag check)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #109 code review | All agents flagged; learnings-researcher confirmed pattern requirement |

## Resources

- PR #109: https://github.com/kenooimh/a47-newsroom-platform-andre/pull/109
- Credit billing solution doc: `docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md`
