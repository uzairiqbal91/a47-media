---
title: "feat: Stripe Checkout integration for credit purchases"
type: feat
status: completed
date: 2026-03-12
origin: docs/brainstorms/2026-03-12-stripe-credit-purchase-brainstorm.md
---

# feat: Stripe Checkout Integration for Credit Purchases

## Overview

Enable users to purchase credit packages on the Billing tab (`/dashboard/settings?tab=billing`) using Stripe Checkout. Users click a tier card, get redirected to Stripe's hosted payment page, complete payment, and return to the billing tab with credits added via webhook.

## Problem Statement / Motivation

The credit system is fully built (deduction, refund, transaction history, 5 pricing tiers) but there is no way for users to actually purchase credits. The BillingTab shows "Coming Soon" buttons. This blocks monetization of AI video generation and content creation features.

## Proposed Solution

**Stripe Checkout (hosted redirect)** — user leaves the site briefly to pay on Stripe's page, then returns. Credits are granted server-side via webhook, not on redirect. (See brainstorm: `docs/brainstorms/2026-03-12-stripe-credit-purchase-brainstorm.md`)

Key architectural decisions (from brainstorm):
- **Stripe Checkout** over Elements/Payment Links — fastest, zero PCI scope, battle-tested
- **Webhook-based fulfillment** — reliable even if user closes browser
- **`add_credits()` Postgres function** — atomic, matches existing `deduct_credits()` pattern
- **All 5 tiers at launch** — no phased rollout needed
- **Redirect back to billing tab** with success toast

## Technical Approach

### Phase 1: Foundation (Stripe SDK + DB + Config)

#### 1.1 Install Stripe SDK

```bash
npm install stripe
```

#### 1.2 Create Stripe Products & Prices in Dashboard

Create 5 one-time Products in the Stripe Dashboard (both test and live mode):

| Product | Price (USD) | Credits |
|---------|-------------|---------|
| A47 Starter Credits | $15.00 | 60 |
| A47 Basic Credits | $60.00 | 300 |
| A47 Standard Credits | $110.00 | 600 |
| A47 Pro Credits | $310.00 | 1,800 |
| A47 Enterprise Credits | $600.00 | 3,600 |

Each creates a Price ID (`price_xxx`) — store in env vars.

#### 1.3 Environment Variables

Add to `.env.local`:

```
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_STARTER=price_xxx
STRIPE_PRICE_BASIC=price_xxx
STRIPE_PRICE_STANDARD=price_xxx
STRIPE_PRICE_PRO=price_xxx
STRIPE_PRICE_ENTERPRISE=price_xxx
```

Note: `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` is NOT needed — Stripe Checkout (redirect mode) is entirely server-driven. The server creates the session and returns a URL; no client-side Stripe.js is involved.

#### 1.4 Stripe Client Singleton

**New file: `src/lib/stripe.ts`**

```typescript
import Stripe from 'stripe'

let _stripe: Stripe | null = null

export function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
  }
  return _stripe
}
```

#### 1.5 Server-Side Stripe Price Mapping

**New file: `src/lib/stripe.ts`** (add to the singleton file from 1.4)

`PRICING_TIERS` in `constants.ts` is imported by client components (`BillingTab.tsx`), so it cannot reference `process.env` for server-only secrets. Create a separate server-only mapping:

```typescript
// In src/lib/stripe.ts (server-only file)
const STRIPE_PRICE_MAP: Record<string, string> = {
  Starter: process.env.STRIPE_PRICE_STARTER!,
  Basic: process.env.STRIPE_PRICE_BASIC!,
  Standard: process.env.STRIPE_PRICE_STANDARD!,
  Pro: process.env.STRIPE_PRICE_PRO!,
  Enterprise: process.env.STRIPE_PRICE_ENTERPRISE!,
}

export function getStripePriceId(tierName: string): string | undefined {
  return STRIPE_PRICE_MAP[tierName]
}
```

Do NOT add `stripePriceId` to `PRICING_TIERS` in `constants.ts` — that file is shared with the client.

#### 1.6 Database Migration: `add_credits()` Function

**New file: `supabase/migrations/20260312_add_credits_purchase_function.sql`**

```sql
-- Add unique partial index for idempotency on stripe_payment_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_transactions_stripe_payment_id
  ON credit_transactions (stripe_payment_id)
  WHERE stripe_payment_id IS NOT NULL;

-- Atomic credit purchase function
CREATE OR REPLACE FUNCTION add_credits(
  p_publisher_id UUID,
  p_amount INTEGER,
  p_description TEXT,
  p_stripe_payment_id TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_balance INTEGER;
  v_existing_id UUID;
BEGIN
  -- Idempotency check: return -1 if already processed
  SELECT id INTO v_existing_id
    FROM credit_transactions
    WHERE stripe_payment_id = p_stripe_payment_id;
  IF FOUND THEN
    RETURN -1;
  END IF;

  -- Update balance (ceiling constraint on table handles overflow)
  UPDATE credits
    SET balance = balance + p_amount,
        updated_at = now()
    WHERE publisher_id = p_publisher_id
    RETURNING balance INTO v_new_balance;

  -- Handle missing credits row (upsert)
  IF NOT FOUND THEN
    INSERT INTO credits (publisher_id, balance)
      VALUES (p_publisher_id, p_amount)
      RETURNING balance INTO v_new_balance;
  END IF;

  -- Log transaction (unique index is the safety net for concurrent webhooks)
  BEGIN
    INSERT INTO credit_transactions (
      publisher_id, type, amount, description,
      stripe_payment_id, balance_after
    ) VALUES (
      p_publisher_id, 'purchase', p_amount, p_description,
      p_stripe_payment_id, v_new_balance
    );
  EXCEPTION WHEN unique_violation THEN
    -- Concurrent webhook beat us — rollback the balance update (transaction aborts)
    RETURN -1;
  END;

  RETURN v_new_balance;
END;
$$;

-- Restrict to service_role only
REVOKE ALL ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION add_credits(UUID, INTEGER, TEXT, TEXT) TO service_role;
```

### Phase 2: API Routes

#### 2.1 Checkout Session Route

**New file: `src/app/api/checkout/session/route.ts`**

```typescript
// POST /api/checkout/session
// Body: { tierName: string }
// Returns: { url: string }
```

Implementation requirements:
- Authenticate via `createClient().auth.getUser()` — return 401 if unauthenticated
- Accept only `tierName` from client body — look up credits/price from server-side `PRICING_TIERS` (never trust client-supplied amounts)
- Validate `tierName` exists in `PRICING_TIERS` — return 400 if invalid
- Look up Stripe Price ID via `getStripePriceId(tierName)` from `src/lib/stripe.ts` — return 500 if not configured
- **Ceiling check**: Fetch current balance via service client, if `balance + tier.credits > 100000`, return 400 with message "Purchase would exceed credit limit"
- Create Stripe Checkout Session:
  - `mode: 'payment'`
  - `line_items: [{ price: stripePriceId, quantity: 1 }]`
  - `client_reference_id: user.id`
  - `customer_email: user.email`
  - `metadata: { publisher_id: user.id, credits: String(tier.credits), tier_name: tier.name }`
  - `success_url: ${NEXT_PUBLIC_SITE_URL}/dashboard/settings?tab=billing&success=true`
  - `cancel_url: ${NEXT_PUBLIC_SITE_URL}/dashboard/settings?tab=billing&cancelled=true`
- Return `{ url: session.url }`
- Wrap in try/catch — return sanitized error on Stripe API failure

#### 2.2 Stripe Webhook Route

**New file: `src/app/api/webhook/stripe/route.ts`**

```typescript
// POST /api/webhook/stripe
// Raw body + stripe-signature header
// Returns: { received: true }
export const maxDuration = 30
```

Implementation requirements:
- **Raw body**: Use `await req.text()` — NOT `req.json()` (breaks signature verification)
- **Signature verification**: `stripe.webhooks.constructEvent(body, sig, STRIPE_WEBHOOK_SECRET)`
- Return 400 on invalid signature (log the error server-side, never expose details)
- Handle `checkout.session.completed`:
  - Check `session.payment_status === 'paid'`
  - Extract `publisher_id` and `credits` from `session.metadata`
  - Validate both exist and `credits` is a positive integer
  - Call `serviceClient.rpc('add_credits', { p_publisher_id, p_amount: credits, p_description: 'Credit purchase: {tier_name}', p_stripe_payment_id: session.payment_intent })`
  - If return value is -1, log "Already processed" and return 200 (idempotent)
  - If error, log and return 500 (triggers Stripe retry)
- Return 200 for all other event types (acknowledge but ignore)
- Use `createServiceClient()` for all DB operations

### Phase 3: Frontend Wiring

#### 3.1 Wire BillingTab Buy Buttons

**Edit: `src/components/settings/BillingTab.tsx`**

Changes:
- Add `loadingTier` state (`string | null`) — tracks which tier is being purchased
- Replace `disabled` "Coming Soon" buttons with active "Buy Credits" buttons
- On click: set `loadingTier`, POST to `/api/checkout/session` with `{ tierName }`
- On success: `window.location.href = response.url` (redirect to Stripe)
- On error: `toast.error('Failed to start checkout')`, clear `loadingTier`
- Disable ALL buy buttons while any `loadingTier` is set (prevent concurrent checkouts)
- **Ceiling guard**: Disable button + show tooltip "Would exceed credit limit" when `currentBalance + tier.credits > 100000`

#### 3.2 Success/Cancel Toast on Redirect

**Edit: `src/components/settings/BillingTab.tsx`**

- Read `searchParams.get('success')` and `searchParams.get('cancelled')` on mount
- If `success=true`: `toast.success('Payment received! Your credits will appear shortly.')`
- If `cancelled=true`: `toast('Purchase cancelled. No charges were made.')`
- Clean up URL params after showing toast (use `router.replace` to remove query params)
- Trigger a balance re-fetch after 3s delay when `success=true` (handles webhook race condition)

## System-Wide Impact

- **Interaction graph**: Buy button → POST `/api/checkout/session` → Stripe redirect → webhook → `add_credits()` RPC → `credits` + `credit_transactions` tables updated. No callbacks or middleware involved beyond standard auth.
- **Error propagation**: Stripe API errors caught in checkout route (sanitized 500). Webhook errors return 500 for Stripe retry. DB constraint violations (`balance <= 100000`) caught in `add_credits()`.
- **State lifecycle risks**: Payment collected but webhook fails → Stripe retries for up to 3 days. Idempotent `add_credits()` prevents double-credit. Missing `credits` row handled by upsert in function.
- **API surface parity**: No other interfaces expose credit purchasing. This is the sole entry point.
- **Integration test scenarios**: (1) Full purchase flow end-to-end. (2) Webhook retry with same `payment_intent` — verify no double-credit. (3) Purchase that would exceed 100K ceiling — verify blocked. (4) Webhook with invalid signature — verify rejected.

## Acceptance Criteria

- [x] User can click "Buy Credits" on any of the 5 tier cards
- [x] Click redirects to Stripe Checkout with correct price and product
- [x] After payment, user is redirected back to billing tab with success toast
- [x] Credits are added atomically via webhook (not on redirect)
- [x] Duplicate webhook deliveries do not double-credit (idempotent via `stripe_payment_id`)
- [x] Transaction appears in credit history with type `'purchase'` and `stripe_payment_id` populated
- [x] Balance updates on the billing tab after purchase
- [x] Buy buttons show loading state during checkout creation
- [x] Buy buttons disabled when purchase would exceed 100K credit ceiling
- [x] Cancelled checkout redirects back with cancellation toast
- [x] Webhook rejects requests with invalid Stripe signatures (returns 400)
- [x] `/api/checkout/session` requires authentication (returns 401 if unauthenticated)
- [x] Credit amount derived server-side from `PRICING_TIERS` (never from client body)

## Success Metrics

- Users can successfully purchase credits end-to-end
- Zero double-credit incidents from webhook retries
- Checkout session creation < 2s response time

## Dependencies & Risks

| Dependency | Risk | Mitigation |
|---|---|---|
| Stripe account + API keys | Keys must be configured per environment | Document in env vars table; test mode first |
| Stripe webhook endpoint | Must be reachable from Stripe's servers | Configure in Stripe Dashboard; use Stripe CLI for local dev |
| Vercel function timeout | Webhook handler could timeout | Export `maxDuration = 30`; handler is lightweight (single DB call) |
| Balance ceiling (100K) | Payment collected but credits can't be granted | UI-side prevention + DB constraint; log critical errors for manual resolution |
| Webhook delivery delay | User sees success toast but balance unchanged | Show "credits will appear shortly" message; delayed re-fetch |

## Files to Create/Modify

### New Files
- `src/lib/stripe.ts` — Stripe client singleton + server-only price ID mapping
- `src/app/api/checkout/session/route.ts` — Checkout session creation
- `src/app/api/webhook/stripe/route.ts` — Stripe webhook handler
- `supabase/migrations/20260312_add_credits_purchase_function.sql` — `add_credits()` function + idempotency index

### Modified Files
- `src/components/settings/BillingTab.tsx` — Wire buy buttons, add loading states, success/cancel toasts
- `.env.local` — Add Stripe env vars
- `CLAUDE.md` — Add Stripe env vars to environment variables table

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-03-12-stripe-credit-purchase-brainstorm.md](docs/brainstorms/2026-03-12-stripe-credit-purchase-brainstorm.md) — Key decisions: Stripe Checkout over Elements, webhook-based fulfillment, atomic `add_credits()` Postgres function

### Internal References

- Credit constants: `src/lib/credits/constants.ts` (PRICING_TIERS)
- Existing DB functions: `supabase/migrations/20260312_ai_video_credits.sql` (deduct_credits pattern)
- Webhook pattern: `src/app/api/webhook/n8n-callback/route.ts` (auth + service client)
- BillingTab: `src/components/settings/BillingTab.tsx` (existing UI)
- Learnings: `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`
- Learnings: `docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md`

### External References

- Stripe Checkout Sessions API: https://docs.stripe.com/api/checkout/sessions
- Stripe Webhooks: https://docs.stripe.com/webhooks
- Stripe Next.js App Router webhook example: stripe-node GitHub `examples/webhook-signing/nextjs/`
- Stripe CLI for local testing: https://docs.stripe.com/stripe-cli

### Key Implementation Notes

- **Raw body in App Router**: Use `await req.text()` — NOT `req.json()` — for webhook signature verification
- **Stripe CLI secret differs from Dashboard secret** — use CLI secret for local dev
- **`metadata` values are always strings** — parse `credits` with `parseInt()` in webhook
- **`amount_total` is in cents** — $15.00 = 1500
- **Do not hardcode `payment_method_types`** — enable dynamic payment methods in Stripe Dashboard
