---
status: pending
priority: p2
issue_id: "210"
tags: [code-review, security, defense-in-depth]
---

## Problem Statement

The `refund_credits` SQL function's idempotency guard does not verify publisher ownership, allowing a potential mismatch between the video generation row's owner and the publisher receiving the refund.

## Findings

The `refund_credits` function updates with `WHERE id = p_video_gen_id AND credits_refunded = false` but does not include `AND publisher_id = p_publisher_id`. While application code currently passes matching IDs, a bug in the calling code could pass mismatched parameters, causing credits to be refunded to the wrong user.

This is a defense-in-depth issue. The function should enforce ownership at the SQL level rather than relying solely on application-layer correctness.

## Proposed Solutions

Add `AND publisher_id = p_publisher_id` to the UPDATE clause within the `refund_credits` SQL function. This ensures the function is self-contained in its safety guarantees.

## Technical Details

- **Files affected:**
  - `supabase/migrations/20260312_ai_video_credits.sql` (refund_credits function definition)
- **Current guard:** `WHERE id = p_video_gen_id AND credits_refunded = false`
- **Proposed guard:** `WHERE id = p_video_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id`

## Acceptance Criteria

- [ ] `refund_credits` SQL function includes `publisher_id = p_publisher_id` in its UPDATE WHERE clause
- [ ] Refund only succeeds when the specified publisher actually owns the video generation row
- [ ] Existing refund behavior is unchanged for correctly matched parameters
