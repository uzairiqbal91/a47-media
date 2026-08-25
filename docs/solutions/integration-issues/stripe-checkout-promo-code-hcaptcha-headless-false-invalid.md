---
title: "Stripe Checkout promo redemption is hCaptcha-gated: a valid code reads as invalid in a headless browser"
category: integration-issues
date: 2026-08-05
module: Billing / Stripe Checkout
problem_type: integration_issue
component: payments
related_components:
  - tooling
  - development_workflow
severity: medium
symptoms:
  - "Stripe hosted Checkout rejects an active, live-mode, unrestricted promotion code with `This code is invalid.` in headless Chromium"
  - "The same promotion code attaches cleanly server-side via `discounts[0][promotion_code]` on the Checkout Session, proving the coupon itself is sound"
  - "Network trace shows `POST api.hcaptcha.com/getcaptcha` returning 200, immediately followed by `POST /v1/payment_pages/<cs_id>` returning 400"
  - "No captcha challenge is rendered and no bot-protection error is surfaced, so the failure is indistinguishable from a genuinely broken coupon"
  - "Re-running the identical flow in a headed browser applies the code instantly and completes the whole checkout to webhook to credit-grant path"
root_cause: incomplete_setup
resolution_type: environment_setup
tags:
  - stripe
  - stripe-checkout
  - promo-codes
  - hcaptcha
  - headless-browser
  - bot-protection
  - playwright
  - verification-false-negative
---

# Stripe Checkout promo redemption is hCaptcha-gated: a valid code reads as invalid in a headless browser

## Problem

The task was small: create a single-use $60-off Stripe promotion code for the 300-credit "Basic" plan (`{ name: 'Basic', credits: 300, price: 60, perCredit: 0.20 }` — `src/lib/credits/constants.ts:5`) on the live A47 Media account, verify it end to end, then hand it over. Because the plan costs exactly $60, an `amount_off: 6000` USD coupon zeroes it out — the order completes at $0.

Every freshly created, demonstrably valid promotion code — typed into Stripe hosted Checkout's "Add promotion code" field from a **headless** Chromium (gstack `browse`, Playwright underneath) — came back:

```
This code is invalid.
```

Every code. Every attempt. Meanwhile the identical `promo_…` id attached without complaint when passed **server-side** at session creation:

```
-d "discounts[0][promotion_code]=promo_..."
→ amount_subtotal: 6000, amount_total: 0, currency: usd
```

That split — the API accepts it, the customer-facing UI rejects it — reads unmistakably as a coupon-configuration bug. It is not one. Stripe applies hCaptcha bot detection to promo-code redemption from the hosted Checkout page. Headless Chromium fails the check, and the page renders the same generic invalid-code string that a genuinely bad coupon produces.

This is reachable from the product: `allow_promotion_codes: true` is set on every credit-purchase session the app creates (`src/app/api/checkout/session/route.ts:83`), so the promo field is present on the real checkout, and "verify a promo code before handing it out" is a recurring operational task.

## Symptoms

- `This code is invalid.` under the promo field in Stripe hosted Checkout, for every code, on every headless attempt.
- The input is marked `class="CheckoutInput--invalid"` and `aria-invalid="true"` — **every client-side signal agrees with the wrong conclusion**.
- The same `promo_…` id, passed as `discounts[0][promotion_code]` at session creation, discounts correctly: `amount_subtotal: 6000`, `amount_total: 0`.
- The promotion code object itself is healthy: `active: true`, `times_redeemed: 0`, unexpired, attached to a live coupon.
- The browser network log across the promo submit is the only place the real cause appears:

```
POST https://api.hcaptcha.com/getcaptcha/<id>            → 200
POST https://api.stripe.com/v1/payment_pages/<cs_live_id> → 400
```

## What Didn't Work

Four dead ends. Three chased the coupon. The fourth nearly "fixed" correct code in this repo.

**1. Stripe Adaptive Pricing / currency mismatch.** The sessions were presenting in MYR (and later AED) while the coupon was `amount_off: 6000` in **USD**. Stripe's own documentation notes that prices, coupons and promotion codes must all support the local presentment currency, which made this the obvious first suspect. It was killed twice over:

- A session created with `adaptive_pricing[enabled]=false`, presenting pure USD, **still** rejected the code in headless.
- Later, in a headed browser, the same USD coupon applied correctly **under MYR presentment** — `-MYR 254.61`, `$60.00 off`, total `MYR 0.00`. Stripe converts a USD `amount_off` into the presentment currency.

Adaptive Pricing was never involved. (Worth recording separately, since it is the opposite of what the currency docs led us to expect: the app passes no `adaptive_pricing` parameter at all — there is no such string in `src/` — so every session inherits the account-level default, observed live as `adaptive_pricing: {enabled: true}`. A USD fixed-amount coupon works fine under it.)

**2. `amount_off` vs `percent_off`.** A fresh `percent_off: 100` coupon and a new code on it were rejected identically in headless. Discount type was irrelevant.

**3. Legacy vs new promotion-code creation model.** The account's default API version rejects the `coupon=` create parameter with `parameter_unknown`, so the codes had been created against a pinned `Stripe-Version: 2023-10-16`. The hypothesis was that the hosted Checkout page could not resolve a legacy-shaped object. A second code was created on the same coupon via the new model (`promotion[type]=coupon` + `promotion[coupon]=<id>`). Rejected identically. Creation path was irrelevant.

(Worth noting while you are in here: the app pins no API version at all — `src/lib/stripe.ts:7` is `new Stripe(process.env.STRIPE_SECRET_KEY!)` on `stripe@^20.4.1`. So the SDK-default version the app uses and the account-default version your raw `curl` gets are two different surfaces, and a `parameter_unknown` from `curl` says nothing about what the app sees. The current create shape is a real finding in its own right — see [Bulk Stripe Promo Code Creation via REST API](../workflow-issues/stripe-bulk-promo-codes-mcp-gap.md), whose script still uses the rejected `coupon=` form.)

**4. Predicting a bug from docs prose instead of measuring — and re-deriving a fact this repo already owned.** Stripe's fulfillment guidance checks `payment_status !== 'unpaid'` and describes a `no_payment_required` state. Our webhook guard is stricter:

```ts
if (session.payment_status !== 'paid') {
  console.log('[Stripe Webhook] Session not paid, skipping:', session.id)
  break
}
```
— `src/app/api/webhook/stripe/route.ts:42`

Read against the docs, that guard looks like it silently drops every free order — exactly the failure a $0 promo would trigger. **Measured on a real completed $0 session: `payment_status: "paid"`, `payment_intent: null`.** The guard is correct as written; the actual $0 handling lives one block below at `src/app/api/webhook/stripe/route.ts:63-68`, where `stripePaymentId` falls back to `` `cs_${session.id}` `` (commit `d9f81030`, 2026-03-23 — verified reachable from HEAD, and committed directly onto `main` rather than through a PR, which is why no PR number exists for it).

The sharper lesson is not the Stripe behaviour. **It was already written down here**: [Stripe Webhook Silently Drops Credits for $0 Promo Code Checkouts](./stripe-webhook-null-payment-intent-on-free-checkout.md) states the `payment_status: 'paid'` + `payment_intent: null` pairing outright and carries a truth table for it. CLAUDE.md says to grep `docs/solutions/` before debugging; that step was skipped, and the cost was a confident, incorrect claim that live billing code was broken. The knowledge store only pays out if you read it before reasoning from vendor prose.

## Solution

Split the verification along the bot-check boundary, and run the human half in a real window.

**Half one — prove coupon validity server-side.** No browser, therefore no bot check:

```bash
curl https://api.stripe.com/v1/checkout/sessions -u "$STRIPE_SECRET_KEY:" \
  -d "mode=payment" \
  -d "line_items[0][price]=$STRIPE_PRICE_BASIC" \
  -d "line_items[0][quantity]=1" \
  -d "discounts[0][promotion_code]=promo_..." \
  --data-urlencode "success_url=https://a47media.com/dashboard/settings?tab=billing&success=true"
```

`amount_subtotal: 6000` together with `amount_total: 0` is proof that the coupon, the code, the price and the currency all agree.

This is deliberately a **throwaway** session created outside the app's own route, because `discounts[]` and `allow_promotion_codes` are mutually exclusive — sending both returns `You may only specify one of these parameters: allow_promotion_codes, discounts.` (verified against the live API), and the app's route sets `allow_promotion_codes: true` at `src/app/api/checkout/session/route.ts:83`. `STRIPE_PRICE_BASIC` is the same env var the app maps at `src/lib/stripe.ts:19` and resolves through `getStripePriceId('Basic')` at `src/lib/stripe.ts:25`.

**Half two — prove the human redemption path headed.**

```bash
npx playwright install chromium      # one time
browse --headed goto <checkout url>
```

The same code applied instantly (`$60.00 off`, total `0.00`), the order completed, `checkout.session.completed` fired, and 300 credits landed through the `add_credits` RPC — confirmed by reading the balance from the database before and after, not by trusting the success page.

**Burn a throwaway code for the live test.** A single-use code carries `max_redemptions: 1`; redeeming it during verification consumes the exact artifact you were about to hand over. Create two identical codes, spend one, deliver the other still at `times_redeemed: 0`, and reverse the test credits afterwards.

## Why This Works

Nothing about the coupon changed between the failing runs and the passing one. Same coupon id, same promotion code id, and in one case the same presentment currency. The only variable that moved was headless versus headed.

The observable mechanism is the `getcaptcha` call followed by a `400` on `payment_pages`. The likely reason Stripe gates this particular field — inference, not documented behaviour — is that an unauthenticated form that tells an anonymous visitor whether an arbitrary string is a valid discount code is a code-enumeration oracle, so redemption sits behind a bot check.

Either way, the failure shape is what matters. Both the challenge and the `POST /v1/payment_pages/<cs_id>` that carries its token are network events with no DOM representation. When the token is rejected, the page has exactly **one** error slot for the promo field, and that slot says `This code is invalid.` The string describes the user-visible outcome, not the cause. It cannot distinguish "your coupon is misconfigured" from "we do not believe you are a person," and the `aria-invalid` / `CheckoutInput--invalid` markers are set from the same slot, so they corroborate whichever theory you brought with you.

That is why all three coupon hypotheses survived a full round trip each. Every one of them was tested through a channel that was answering a different question. The server-side `discounts[]` path is the honest oracle precisely because it has no bot check at all: the request is authenticated by secret key, so there is nothing to enumerate and no reason to challenge the caller.

Headed Chromium passes because a real window is rendering and, per `browse`'s own documentation, `--headed` additionally masks `navigator.webdriver` via `--disable-blink-features=AutomationControlled` plus a small init script — the obvious automation tell is gone.

## Prevention

**Split the verification along the bot-check boundary, and never merge the halves.** Coupon validity is a server question: create a session with `discounts[0][promotion_code]=<promo_id>` and read `amount_total`. Human redemption is a browser question: run it headed. A headless UI result is not evidence about a coupon in either direction — it is an answer to a question you did not ask.

**Treat `This code is invalid.` from automation as *unproven*, not as a finding.** Before touching the coupon at all, capture the network log across the submit and look for `api.hcaptcha.com` and a `400` on `api.stripe.com/v1/payment_pages/<cs_…>`. That pair is the diagnosis. Every client-side signal — the error string, `CheckoutInput--invalid`, `aria-invalid="true"` — is downstream of a single shared error slot, so their unanimity carries no information. Cross-check against the server-side path before spending a single coupon rebuild.

**Grep `docs/solutions/` before reasoning from vendor documentation.** Dead end 4 was a fact this repo had already written down. Vendor prose describes the general shape; the store describes what this account and this codebase actually do.

**Measure the platform's actual response before "fixing" code to match documentation prose.** A real $0 session on this account returns `payment_status: "paid"` with `payment_intent: null` — so the `!== 'paid'` guard at `src/app/api/webhook/stripe/route.ts:42` was already correct, and the docs-derived "fix" would have been a regression. One `curl https://api.stripe.com/v1/checkout/sessions/<cs_id>` settles it in seconds; do that before opening the editor.

**Burn a throwaway code for the live test, then reverse the test credits.** Verification that consumes the deliverable is not verification. Two codes, spend one, ship the other at `times_redeemed: 0`.

**`browse`'s daemon config is sticky — once you go headed, pass `--headed` on *every* subsequent command.** `--headed` and `--proxy` are daemon-**startup** configuration, so they only apply to a fresh daemon; if a daemon is already running with different config, browse refuses rather than silently restarting (which would drop tab state and logged-in sessions) and tells you to `run 'browse disconnect' first to apply --proxy/--headed`. The command does nothing at all. Switching modes requires a full `browse disconnect` first. This matters more than it sounds: a long transcript of refusals scrolls past as a run of ordinary output, and a sequence of commands that all no-op'd looks exactly like a sequence that worked.

## Related Issues

- [Stripe Webhook Silently Drops Credits for $0 Promo Code Checkouts](./stripe-webhook-null-payment-intent-on-free-checkout.md) — owns the `payment_status: 'paid'` / `payment_intent: null` behaviour and the `cs_${session.id}` fallback. Independently re-confirmed here on 2026-08-05.
- [Bulk Stripe Promo Code Creation via REST API (MCP Gap Workaround)](../workflow-issues/stripe-bulk-promo-codes-mcp-gap.md) — the creation half. Its script's `coupon=` parameter is superseded by `promotion[type]=coupon` + `promotion[coupon]=` on the account's current default API version.
- [Stripe Checkout Credit Purchase Integration](./stripe-checkout-credit-purchase-integration.md) — the umbrella doc for this flow. Its local-verification recipe (`stripe listen --forward-to`) covers the webhook leg only; the hosted-page leg needs a headed browser.
- [ENG-28: www/apex host split bounced payers to /auth/login after Stripe Checkout](./stripe-checkout-www-apex-cookie-host-mismatch.md) — the other incident where the vendor-hosted page failed with a symptom pointing at the wrong subsystem.
- [Clip Acquisition: YouTube Bot Detection Bypass](./clip-acquisition-youtube-bot-pexels-schema-fixes.md) — the prior art for this root-cause class: a headless environment failing a vendor's bot check, with the real error visible only in suppressed output.
- [A preview deployment cannot verify a queue whose cron is already live](../conventions/a-preview-deployment-cannot-verify-a-queue-whose-cron-is-already-live.md) — the same shape stated as a convention: an environment that structurally cannot exercise the path returns a plausible-looking negative instead of an error.
- [A measurement harness that mirrors production inherits the defect it measures](../conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — audit the instrument before quoting its verdict.
