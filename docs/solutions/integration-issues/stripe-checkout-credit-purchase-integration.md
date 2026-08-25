---
title: "Stripe Checkout Credit Purchase Integration"
category: integration-issues
date: 2026-03-12
tags: [stripe, payments, credits, checkout, webhook, env-vars, vercel]
modules: [billing, credits, settings]
severity: high
---

# Stripe Checkout Credit Purchase Integration

## Problem

Users could not purchase credits — the BillingTab showed "Coming Soon" disabled buttons. The full credit system (deduction, refund, transaction history, 5 pricing tiers) was built but had no payment integration.

## Solution

Implemented Stripe Checkout (hosted redirect) with webhook-based fulfillment:

### Architecture
1. **`src/lib/stripe.ts`** — Stripe client singleton + server-only price ID mapping (separate from `PRICING_TIERS` which is imported by client components)
2. **`POST /api/checkout/session`** — Creates Stripe Checkout session with auth, tier validation, ceiling check
3. **`POST /api/webhook/stripe`** — Handles `checkout.session.completed` with signature verification, calls `add_credits()` RPC
4. **`add_credits()` Postgres function** — Atomic credit grant with idempotency via unique partial index on `stripe_payment_id`

### Key Code Pattern — Webhook Handler (Raw Body)
```typescript
// CRITICAL: Use req.text(), NOT req.json() — breaks Stripe signature verification
const body = await req.text()
const signature = req.headers.get('stripe-signature')
const event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
```

### Key Code Pattern — Server-Only Price Mapping
```typescript
// src/lib/stripe.ts — PRICING_TIERS is imported by client components,
// so process.env for server-only secrets would be undefined in browser
const STRIPE_PRICE_MAP: Record<string, string> = {
  Starter: process.env.STRIPE_PRICE_STARTER || '',
  // ...
}
export function getStripePriceId(tierName: string): string | undefined {
  return STRIPE_PRICE_MAP[tierName] || undefined
}
```

## Issues Encountered During Deployment

### 1. Vercel Env Vars — Trailing Newline Characters
**Symptom:** `Stripe error: No such price: 'price_xxx\n'` — 400 from Stripe API.
**Root cause:** Using `echo "value" | vercel env add` appends a newline character to the value.
**Fix:** Use `printf "value" | vercel env add` instead (no trailing newline).

### 2. Stripe Redirect to Wrong Domain
**Symptom:** After payment, user redirected to `a47-newsroom-platform-andre-xxx.vercel.app/auth/login` instead of `www.a47media.com/dashboard/settings?tab=billing`.
**Root cause:** `getSiteUrl()` fell back to `VERCEL_URL` (deployment-specific URL). Auth cookies are set for the custom domain, so the Vercel URL treated the user as unauthenticated.
**Fix:** Set `NEXT_PUBLIC_SITE_URL=https://www.a47media.com` as a Vercel env var.
**Superseded (2026-07-22, ENG-28 / PR #420):** the canonical host flipped from www to the apex — `NEXT_PUBLIC_SITE_URL` and `PUBLIC_BASE_URL` are now `https://a47media.com`, middleware 308-redirects www→apex, and `getSiteUrl()` no longer relies on one fixed host (it derives the return origin per-request via `getRequestHost()`). Pinning a single host cured the `VERCEL_URL` fallback but could not survive two live hosts with host-only cookies — the ENG-28 incident was this issue's www/apex twin. See [stripe-checkout-www-apex-cookie-host-mismatch.md](./stripe-checkout-www-apex-cookie-host-mismatch.md).

### 3. Rotated API Key Not Taking Effect
**Symptom:** 500 error on production after rotating Stripe secret key.
**Root cause:** Vercel bakes env vars into the deployment at build time. Updating an env var after deployment requires a **redeploy** for the new value to take effect.
**Fix:** Always redeploy after changing env vars — e.g. `vercel redeploy <latest-prod-url> --scope a47-media`. (This doc originally said `vercel --prod`; that deploys your *local* tree straight to production, bypassing git — redeploy the existing production deployment instead.)

### 4. Credits Not Added on Localhost
**Symptom:** Payment succeeds, card charged, but credits not added when testing locally.
**Root cause:** Expected behavior — Stripe webhook sends to the production URL, not localhost. Use `stripe listen --forward-to localhost:3000/api/webhook/stripe` for local webhook testing.

### 5. Credits Not Added for 100% Off Promo Code ($0 Checkout)
**Symptom:** User redeems a 100% off promo code (e.g., `BWAI-A47`), receives a Stripe receipt for $0.00, but credits are never provisioned. No error in logs.
**Root cause:** Stripe sets `payment_intent: null` on `checkout.session.completed` for $0 sessions — no actual charge occurs. The webhook required a non-null `payment_intent` as the idempotency key for `add_credits()` and silently broke when it was null. Because the handler returned 200, Stripe did not retry.
**Fix:** Fall back to `cs_${session.id}` as the idempotency key when `payment_intent` is null. The `cs_` prefix prevents collisions with real payment intent IDs (`pi_` prefix) in the unique partial index. See [detailed writeup](./stripe-webhook-null-payment-intent-on-free-checkout.md).
**Commit:** `d9f8103` (2026-03-23)

### 6. Valid Promo Code Reads as "Invalid" in Headless Automation
**Symptom:** An active, unexpired promotion code typed into hosted Checkout's "Add promotion code" field returns `This code is invalid.` — every code, every attempt — while the same code attaches fine server-side via `discounts[0][promotion_code]`.
**Root cause:** Not a coupon problem. Stripe gates promo redemption on the hosted page behind hCaptcha; headless Chromium fails the check and the page reuses its one generic error slot, so a bot-check rejection is indistinguishable from a misconfigured coupon.
**Fix:** Verify coupon validity server-side (`discounts[0][promotion_code]`, then read `amount_total`), and verify the human redemption path in a **headed** browser. See [detailed writeup](./stripe-checkout-promo-code-hcaptcha-headless-false-invalid.md).

## Prevention

- **Always use `printf` (not `echo`) when piping values to `vercel env add`** to avoid trailing newlines.
- **Set `NEXT_PUBLIC_SITE_URL` to the canonical host** for any redirect-based flow (OAuth, Stripe, etc.) — and when two hosts are live (www + apex), a fixed value alone is not enough: derive browser-return origins from the request host and canonicalize the other host with a redirect (see [stripe-checkout-www-apex-cookie-host-mismatch.md](./stripe-checkout-www-apex-cookie-host-mismatch.md)).
- **Always redeploy after changing Vercel env vars** — they're baked at build time.
- **Credit amounts must be derived server-side** from `PRICING_TIERS`, never from the client request body (prevents manipulation).
- **Webhook idempotency** via unique partial index on `stripe_payment_id` + `EXCEPTION WHEN unique_violation` handler in `add_credits()`.
- **Never gate provisioning on `payment_intent` presence** — use `payment_status === 'paid'` as the source of truth. `payment_intent` is null for $0 sessions (100% off coupons). Use `session.id` as fallback idempotency key.
- **`stripe listen` verifies the webhook leg only — the hosted page needs a headed browser.** Issue 4's `stripe listen --forward-to` recipe is not a complete local check for this flow. The hosted-Checkout half (promo entry in particular) is not exercisable from headless automation at all, so a change can pass every documented local check and still be broken for a real user. Verify hosted-page changes headed, and prove coupon validity through the server-side `discounts[]` path rather than the UI (see [issue 6](./stripe-checkout-promo-code-hcaptcha-headless-false-invalid.md)).

## Related Files

- `src/lib/stripe.ts` — Stripe client + price mapping
- `src/app/api/checkout/session/route.ts` — Checkout session creation
- `src/app/api/webhook/stripe/route.ts` — Webhook handler
- `supabase/migrations-archive/20260312_add_credits_purchase_function.sql` — `add_credits()` function
- `src/components/settings/BillingTab.tsx` — Buy Credits UI
- `src/lib/credits/constants.ts` — PRICING_TIERS (shared client/server)
- [stripe-checkout-www-apex-cookie-host-mismatch.md](./stripe-checkout-www-apex-cookie-host-mismatch.md) — the ENG-28 successor incident (www/apex cookie-jar split; canonical host flipped to apex, 2026-07-22)
