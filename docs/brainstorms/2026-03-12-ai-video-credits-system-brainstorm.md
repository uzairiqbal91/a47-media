# Brainstorm: AI Video Credits System

**Date**: 2026-03-12
**Status**: Ready for planning

## What We're Building

A credit-based billing system for AI video generation on the `/ai-videos` page. Each second of video costs credits based on resolution:

- **720p**: 1 credit per second
- **1080p**: 2 credits per second

This integrates with the existing `credits` and `credit_transactions` tables already in production. The BillingTab in Settings will be enhanced with a comprehensive pricing section showing 5 credit packages (disabled until Stripe integration in a future phase).

## Why This Approach

The platform already has atomic credit deduction (`deduct_credit()`) and refund (`refund_credit()`) Postgres functions, plus a working BillingTab with transaction/usage history. Building on this foundation minimizes new infrastructure while adding monetization for the most expensive feature (AI video generation).

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| **Deduction timing** | Upfront on Generate click | Matches existing pattern. Refund on failure. Prevents jobs without sufficient balance. |
| **Rate limit** | Remove 10/hr rate limit | Credits alone control usage. Rate limit becomes redundant. |
| **DB function** | New `deduct_credits()` function (variable amount) | Keep existing `deduct_credit()` (1 credit) unchanged. New function accepts `p_amount` parameter. |
| **Pricing UI** | Inside existing BillingTab | Consolidates billing in one place. Existing "Buy Credits" placeholder gets replaced with real pricing grid. |
| **Buy button behavior** | Disabled with "Coming soon" | Stripe integration is Phase 2. Users can see prices but can't purchase yet. |
| **Transaction history format** | Single line item per video | e.g. "AI Video generation — 10s @ 1080p — 20 credits". Simple and scannable. |
| **Insufficient credits UX** | Allow submit, reject with 402 | Matches existing content generation pattern. Shows "Insufficient credits" error with balance info. |
| **New user starting credits** | 240 credits (down from 1000) | More sustainable default now that video generation consumes credits at higher rates. |

## Credit Pricing Packages

| Package | Credits | Price | Per-Credit Cost |
|---------|---------|-------|-----------------|
| Starter | 60 | $15 | $0.250 |
| Basic | 300 | $60 | $0.200 |
| Standard | 600 | $110 | $0.183 |
| Pro | 1,800 | $310 | $0.172 |
| Enterprise | 3,600 | $600 | $0.167 |

Volume discount ranges from $0.25/credit down to ~$0.17/credit.

## Credit Cost Examples

| Video | Duration | Resolution | Credits |
|-------|----------|------------|---------|
| Short clip | 5s | 720p | 5 |
| Short clip | 5s | 1080p | 10 |
| Standard | 10s | 720p | 10 |
| Standard | 10s | 1080p | 20 |

## Scope

### In Scope (This Phase)
1. **New Postgres function**: `deduct_credits(p_publisher_id, p_amount, p_description, p_related_id)` + corresponding `refund_credits()` with variable amounts
2. **AI video credit deduction**: POST `/api/ai-videos` calculates cost (duration x resolution multiplier), deducts upfront, refunds on failure
3. **Remove rate limit**: Remove 10/hr rate limit from AI videos route
4. **Transaction logging**: Each video generation logged as a `credit_transaction` with type `'deduction'`, description includes duration + resolution
5. **Usage history**: AI video transactions appear in BillingTab's Transaction History and Usage History tabs
6. **Pricing section**: 5-tier pricing grid in BillingTab with disabled "Buy" buttons and "Coming soon" badge
7. **Insufficient credits handling**: 402 response when balance too low, frontend shows error with balance info
8. **Reduce default starting credits**: New user auto-initialization changed from 1000 to 240 credits (in `dashboard/layout.tsx` and any other initialization points)

### Out of Scope (Phase 2: Stripe)
- Stripe checkout integration
- Real payment processing
- Webhook handling for payment events
- Invoice generation
- Subscription/recurring billing

### Out of Scope (Not Planned)
- Credits for other features (storyboard, search, TTS) — only AI videos for now
- Admin dashboard for manual credit adjustments
- Credit expiration

## Technical Notes

- Existing `deduct_credit()` function deducts exactly 1 credit — used by content generation and refinement. **Do not modify.**
- The `credit_transactions` table already has `related_run_id` (UUID) — can reference `ai_video_generations.id`
- AI video models define available resolutions and durations in `src/lib/ai/ai-video-models.ts`
- Video duration is selected by the user at generation time (not determined after)
- Credit balance is displayed in the dashboard header (`DashboardHeader.tsx`) and refreshed via `router.refresh()`
