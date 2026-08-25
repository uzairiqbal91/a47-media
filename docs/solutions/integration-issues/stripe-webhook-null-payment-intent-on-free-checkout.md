---
title: "Stripe Webhook Silently Drops Credits for $0 Promo Code Checkouts"
category: integration-issues
date: 2026-03-23
tags:
  - stripe
  - webhook
  - credits
  - promo-codes
  - billing
  - payment-intent
severity: high
component: "src/app/api/webhook/stripe/route.ts"
symptoms:
  - "Credits not provisioned after successful $0 checkout using 100% promo code"
  - "No error logged — handler silently exits when payment_intent is null"
  - "User receives Stripe receipt but account shows no credit balance change"
  - "Webhook returns 200 OK so Stripe does not retry"
related_files:
  - "src/app/api/webhook/stripe/route.ts"
  - "src/app/api/checkout/session/route.ts"
  - "supabase/migrations/20260312_add_credits_purchase_function.sql"
  - "src/lib/credits/constants.ts"
---

## Context

The Stripe webhook handler at `src/app/api/webhook/stripe/route.ts` processes `checkout.session.completed` events to provision AI credits after purchase. The checkout session is created with `mode: 'payment'` and `allow_promotion_codes: true`.

When a 100% off coupon (e.g., promo code `BWAI-A47` tied to the "Build with AI" coupon) is applied, Stripe marks the session as `payment_status: 'paid'` but sets `payment_intent: null` — no actual charge occurs. The handler assumed `payment_intent` was always present and silently skipped credit provisioning.

A47 uses promo codes as a primary mechanism for onboarding client accounts (auto memory [claude]).

## Investigation Steps

1. User reported credits not added after redeeming promo code `BWAI-A47` for A47 Basic Credits (300 credits, receipt #1053-3591).
2. Checked Stripe: receipt showed $0.00 paid with 100% off discount applied. Transaction dated Mar 23, 2026.
3. Checked user's credit balance in Supabase: 540 credits, no purchase transaction in `credit_transactions` for this redemption.
4. Reviewed webhook handler — found the `payment_intent` null-guard at line 67 that breaks without provisioning.
5. Confirmed via Stripe docs: `checkout.session.completed` fires for $0 sessions with `payment_status: 'paid'` but `payment_intent: null`.
6. Confirmed webhook returned 200 OK after the break, so Stripe marked delivery as successful and did not retry.

## Root Cause Analysis

In `src/app/api/webhook/stripe/route.ts`, lines 62–70:

```typescript
const paymentIntentId = typeof session.payment_intent === 'string'
  ? session.payment_intent
  : session.payment_intent?.id

if (!paymentIntentId) {
  console.error('[Stripe Webhook] Missing payment_intent on session:', session.id)
  break  // silently skips credit provisioning, returns 200
}
```

When a 100% off coupon is redeemed:

1. `checkout.session.completed` fires with `payment_status: 'paid'`
2. `session.payment_intent` is `null` — no actual charge occurs
3. The null-guard on line 67 evaluates to true and breaks out of the switch case
4. Handler returns `200 OK` — Stripe considers the webhook delivered and won't retry
5. `add_credits` RPC is never called — credits are silently lost

The `add_credits` RPC uses `stripe_payment_id` as an idempotency key via a unique partial index on `credit_transactions.stripe_payment_id`. The original code assumed a payment intent ID always existed to serve as this key.

## Fix Applied

**File**: `src/app/api/webhook/stripe/route.ts`

Changed the handler to fall back to the checkout session ID when `payment_intent` is null:

```typescript
// payment_intent can be string, PaymentIntent object, or null ($0 checkouts with 100% off coupons)
const paymentIntentId = typeof session.payment_intent === 'string'
  ? session.payment_intent
  : session.payment_intent?.id

// Fall back to session ID for $0 checkouts (100% off coupons produce no payment_intent)
const stripePaymentId = paymentIntentId ?? `cs_${session.id}`

if (!stripePaymentId) {
  console.error('[Stripe Webhook] Missing payment_intent and session id:', session.id)
  break
}
```

Used `stripePaymentId` instead of `paymentIntentId` throughout for the `add_credits` RPC idempotency key.

The `cs_` prefix ensures session-based IDs don't collide with real payment intent IDs (`pi_` prefix) in the unique partial index on `credit_transactions.stripe_payment_id`.

**Commit**: `d9f8103` — `fix(billing): handle $0 checkout sessions from 100% off promo codes`

## Manual Remediation

For the affected user:

| Field | Value |
|-------|-------|
| User ID | `f4331081-3aae-46c4-b03d-1601e1ea2299` |
| Credits added | 300 (A47 Basic) |
| Idempotency key | `cs_manual_fix_receipt_1053_3591` |
| Balance before | 540 |
| Balance after | 840 |
| Method | Direct `add_credits` RPC via service client |

## Prevention

### Key Patterns

- **Never assume `payment_intent` is present on `checkout.session.completed`**: Stripe sets it to `null` for $0 sessions (100% off coupons), subscription-only checkouts, and some payment methods.
- **Use `payment_status` as the source of truth**: `payment_status: 'paid'` is the reliable signal for whether to provision, not the presence of `payment_intent`.
- **Never return 200 on an unhandled provisioning path**: A 200 tells Stripe the event was handled. Anything that causes provisioning to be skipped unexpectedly should return 5xx so Stripe retries.
- **Design idempotency keys around `session.id`**: Session IDs are always present. Payment intent IDs are not. Use session ID as the primary or fallback idempotency key.

### Test Cases That Should Exist

| Scenario | payment_intent | payment_status | Expected |
|----------|---------------|----------------|----------|
| Normal paid checkout | present | paid | Credits provisioned |
| 100% off coupon ($0) | null | paid | Credits provisioned |
| Partial discount | present | paid | Credits provisioned |
| Abandoned checkout | null/present | unpaid | No credits, no error |
| Duplicate event | any | any | Credits provisioned exactly once |
| DB failure | any | any | 500 returned, Stripe retries |

### Monitoring

- Track credits provisioned vs. completed checkouts — a daily reconciliation query ("sessions marked paid in Stripe with no corresponding credit grant") catches silent drops.
- Emit structured log with `outcome: 'provisioned' | 'skipped' | 'failed'` on every webhook invocation.
- Alert on webhook 5xx rate — a 0% error rate is not a health signal if you're returning 200 on failure paths.

## Related Documentation

- [Stripe Checkout Credit Purchase Integration](./stripe-checkout-credit-purchase-integration.md) — the original integration doc; should be updated with this $0 edge case
- [Atomic Credit System with Postgres Functions](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — foundational `add_credits`/`deduct_credits` design
- [Missing Credits Rows Signup Initialization Gap](../database-issues/missing-credits-rows-signup-initialization-gap.md) — related upsert handling in `add_credits`
- [Credit-Based Billing for AI Video Generation](../architecture-issues/credit-based-billing-ai-video-generation.md) — broader credit system architecture
