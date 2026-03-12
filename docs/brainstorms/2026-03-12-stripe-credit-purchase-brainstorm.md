# Brainstorm: Stripe Credit Purchase Integration

**Date:** 2026-03-12
**Status:** Ready for planning

## What We're Building

Enable users to purchase credit packages on the Billing tab (`/dashboard/settings?tab=billing`) using Stripe Checkout. The flow:

1. User clicks "Buy Credits" on one of 5 tier cards
2. Redirected to Stripe's hosted Checkout page
3. Enters card details and completes payment
4. Redirected back to Billing tab with success toast
5. Stripe webhook fires → `add_credits()` Postgres function atomically adds credits + logs transaction

## Why This Approach

**Stripe Checkout** (redirect) over Stripe Elements (embedded) or Payment Links:
- Fastest to implement — Stripe handles all card UI, validation, 3D Secure
- Zero PCI scope — card details never touch our servers
- Battle-tested UX with mobile support, Apple Pay, Google Pay out of the box

**Webhook-based credit grant** over success-URL verification:
- Reliable even if user closes browser mid-redirect
- Stripe retries failed webhook deliveries
- Matches existing architecture (server-side mutations via service role)

**New `add_credits()` Postgres function** over direct service client queries:
- Atomic balance update + transaction log (consistent with `deduct_credits()`)
- SECURITY DEFINER — only callable by service role
- Populates `stripe_payment_id` in `credit_transactions` (column already exists)

## Key Decisions

| Decision | Choice |
|----------|--------|
| Checkout method | Stripe Checkout (hosted redirect) |
| Credit grant mechanism | Webhook (`checkout.session.completed`) |
| DB mutation pattern | New `add_credits()` Postgres function |
| Tiers to launch | All 5 (Starter through Enterprise) |
| Post-payment redirect | Back to Billing tab with success toast |
| Purchase history | Use existing `credit_transactions` table (no separate Stripe receipt view) |
| Stripe keys | Ready to use (both test + live available) |
| Team context | Small team — document integration for others |

## Scope

### In Scope
- Install `stripe` npm package
- Create Stripe Products + Prices (one-time) for each of the 5 tiers
- `POST /api/checkout/session` — create Checkout session with tier metadata + user ID
- `POST /api/webhook/stripe` — verify signature, handle `checkout.session.completed`, call `add_credits()`
- `add_credits()` Postgres function (migration) — atomic credit grant + transaction log
- Wire BillingTab "Coming Soon" buttons to trigger checkout
- Success toast on redirect back (`?success=true` query param)
- Idempotency: deduplicate by `stripe_payment_id` to prevent double-credit on webhook retry
- Environment variables: `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`

### Out of Scope
- Subscriptions / recurring billing (one-time purchases only)
- Stripe Elements / embedded card form
- Customer portal / payment method management
- Invoice generation / receipt pages
- Admin panel for manual credit adjustments
- Refund flow via Stripe (existing in-app refund system handles AI failures)

## Existing Infrastructure to Leverage

- **`credits` table**: Already has balance tracking with 100K ceiling
- **`credit_transactions` table**: Has `stripe_payment_id` column (currently unused)
- **`CREDIT_PACKAGES` constant**: 5 tiers defined in `src/lib/credits/constants.ts`
- **`BillingTab.tsx`**: UI exists with tier cards, just needs button wiring
- **`createServiceClient()`**: Service role client for webhook handler
- **`deduct_credits()` pattern**: Template for the new `add_credits()` function

## Open Questions

None — all key decisions resolved through brainstorming.
