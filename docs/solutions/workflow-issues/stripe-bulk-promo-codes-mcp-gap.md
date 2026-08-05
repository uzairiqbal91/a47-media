---
title: "Bulk Stripe Promo Code Creation via REST API (MCP Gap Workaround)"
date: "2026-03-27"
problem_type: workflow_issue
component: tooling
root_cause: missing_tooling
resolution_type: tooling_addition
severity: medium
tags:
  - stripe
  - promo-codes
  - mcp
  - bulk-operations
  - curl
  - bash
module: billing
---

## Problem

Needed to create 600 unique single-use Stripe promo codes (100% off a $60 product, expires March 31 2026) but the Stripe MCP integration lacks a "create promotion code" tool — only `create_coupon` exists.

## Symptoms

- Stripe MCP `create_coupon` worked fine for creating the underlying coupon
- No `create_promotion_code` tool exists in the MCP tool set (only `create_coupon`, `create_customer`, `create_invoice`, `create_payment_link`, etc.)
- Bulk creation (600 codes) required automation — manual dashboard work was not viable

## What Didn't Work

1. **Stripe MCP gap**: Cannot create promotion codes through MCP tools at all — the tool does not exist in the integration
2. **Wrong Unix timestamp**: Initial attempt used `1743379199` believing it was "March 31, 2026 23:59:59" — it was actually March 31, **2025** (a past date). Stripe rejected with: `"The parameter 'expires_at' expects a unix timestamp representing a date and time in the future."`

## Solution

### Step 1 — Create the coupon via Stripe MCP (one-time)

Used the MCP `create_coupon` tool:
- `percent_off=100`, `duration=once`, `name="A47 300 Credits - 100% Off"`
- Returns coupon ID (e.g., `UfX9BEnO`)

### Step 2 — Calculate the correct expiration timestamp

```bash
# macOS
date -j -f "%Y-%m-%d %H:%M:%S" "2026-03-31 23:59:59" +%s
# → 1774972799

# Linux
date -d "2026-03-31 23:59:59" +%s
```

### Step 3 — Create promotion codes via Stripe REST API with parallel bash workers

```bash
#!/bin/bash
STRIPE_KEY=$(grep STRIPE_SECRET_KEY .env.local | cut -d= -f2)
COUPON_ID="UfX9BEnO"
EXPIRES_AT="1774972799"
TOTAL=600
LOGFILE="promo_codes.csv"

echo "code,promo_id,status" > "$LOGFILE"

generate_code() {
  cat /dev/urandom | LC_ALL=C tr -dc 'A-Z0-9' | head -c 8
}

create_one() {
  local CODE=$(generate_code)
  local RESULT=$(curl -s -w "\n%{http_code}" https://api.stripe.com/v1/promotion_codes \
    -u "$STRIPE_KEY:" \
    -d "promotion[type]=coupon" \
    -d "promotion[coupon]=$COUPON_ID" \
    -d "max_redemptions=1" \
    -d "expires_at=$EXPIRES_AT" \
    -d "restrictions[first_time_transaction]=false" \
    -d "code=$CODE")

  local HTTP_CODE=$(echo "$RESULT" | tail -1)
  local BODY=$(echo "$RESULT" | sed '$d')

  if [ "$HTTP_CODE" = "200" ]; then
    local PROMO_ID=$(echo "$BODY" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])" 2>/dev/null)
    echo "$CODE,$PROMO_ID,success" >> "$LOGFILE"
  else
    local ERR=$(echo "$BODY" | python3 -c "import sys,json; print(json.load(sys.stdin).get('error',{}).get('message',''))" 2>/dev/null)
    if echo "$ERR" | grep -q "already exists"; then
      create_one  # Retry on code collision
    else
      echo "$CODE,,fail:$HTTP_CODE" >> "$LOGFILE"
    fi
  fi
}

echo "Creating $TOTAL promo codes (10 parallel)..."
CREATED=0
while [ $CREATED -lt $TOTAL ]; do
  BATCH_SIZE=10
  REMAINING=$((TOTAL - CREATED))
  [ $REMAINING -lt $BATCH_SIZE ] && BATCH_SIZE=$REMAINING

  for i in $(seq 1 $BATCH_SIZE); do
    create_one &
  done
  wait

  CREATED=$((CREATED + BATCH_SIZE))
  [ $((CREATED % 50)) -eq 0 ] && echo "Progress: $CREATED/$TOTAL"
done

echo "Done! Success: $(grep -c ',success' "$LOGFILE"), Failed: $(grep -c ',fail' "$LOGFILE")"
```

**Result**: 600/600 codes created successfully, 0 failures.

> **Updated 2026-08-05 — the create parameter changed.** As originally run (2026-03-27) this script sent `-d "coupon=$COUPON_ID"`, and 600/600 succeeded on the account's then-current API version. That parameter is now **rejected** on the A47 Media account's default API version with `parameter_unknown` ("Received unknown parameter: coupon"), so the original script would 400 on every one of its 600 calls. The script above has been updated to the current shape. Two forms work, both verified live on 2026-08-05:
>
> - **Preferred** — `promotion[type]=coupon` + `promotion[coupon]=<coupon_id>` on the account's default version. The object now nests the link as `promotion: {coupon, type}`, so a retrieve has no top-level `coupon` key either (reading `response['coupon']` raises).
> - **Legacy** — keep `coupon=<coupon_id>` but pin the request with a `Stripe-Version: 2023-10-16` header.
>
> See [Stripe Checkout promo redemption is hCaptcha-gated](../integration-issues/stripe-checkout-promo-code-hcaptcha-headless-false-invalid.md), where this surfaced.

## Why This Works

When an MCP integration is missing a tool, the Stripe REST API is always available as a direct fallback — the same credentials (`STRIPE_SECRET_KEY` from `.env.local`) authenticate both. The trailing colon in `-u "$STRIPE_KEY:"` is required (Stripe uses HTTP Basic Auth with the key as username, empty password). Parallel workers (10 concurrent) keep the batch fast without hitting Stripe rate limits. The retry loop on code collision handles the rare case where a randomly generated 8-char code already exists.

## Prevention

### Stripe MCP gaps
When an MCP tool does not exist for a Stripe resource, fall back to `curl` against `https://api.stripe.com/v1/<resource>` using `-u "$STRIPE_SECRET_KEY:"`. The MCP is convenient but incomplete — always verify the tool exists before planning a workflow around it.

### Record the API version any raw-curl recipe was verified against
A documented `curl` recipe reads as version-independent when it is not. Stripe resolves an unpinned request against the **account's default API version**, and that default moves underneath you — Stripe advances it, and it is not tied to any SDK pin in the app. A recipe that worked on every call can start failing on every call with nothing in the repo having changed. Either send an explicit `Stripe-Version:` header so the recipe is reproducible, or note in the doc which version it was verified against and when. This doc originally recorded neither, which is why "600/600, 0 failures" read as a durable guarantee rather than a dated observation.

### Timestamp calculation
Always use the system `date` command — never hand-calculate Unix timestamps. Off-by-one-year errors are silent and Stripe only rejects at request time:
- macOS: `date -j -f "%Y-%m-%d %H:%M:%S" "YYYY-MM-DD HH:MM:SS" +%s`
- Linux: `date -d "YYYY-MM-DD HH:MM:SS UTC" +%s`

### Bulk Stripe operations pattern
1. Create the parent resource (coupon, product, price) once via MCP or API
2. Write a bash script with parallel workers for child resources
3. Write output to CSV incrementally (not at the end) — crash recovery
4. Include retry logic for code collisions and transient errors
5. Log progress every N items to detect stalls early

## Related Docs

- [Stripe Checkout Credit Purchase Integration](../integration-issues/stripe-checkout-credit-purchase-integration.md) — full Stripe Checkout flow for credit packages
- [Stripe Webhook Null Payment Intent on Free Checkout](../integration-issues/stripe-webhook-null-payment-intent-on-free-checkout.md) — webhook edge case when 100% off promo codes make `payment_intent: null`
- [Stripe Checkout promo redemption is hCaptcha-gated](../integration-issues/stripe-checkout-promo-code-hcaptcha-headless-false-invalid.md) — the redemption half, and the source of the `promotion[coupon]` parameter change above
- [Figma MCP HTML Capture Per-Page Split](../integration-issues/figma-mcp-html-capture-per-page-split.md) — structurally similar pattern: MCP tool limitation → parallel direct approach workaround
