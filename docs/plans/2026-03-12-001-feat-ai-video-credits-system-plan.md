---
title: "feat: AI Video Credits System"
type: feat
status: active
date: 2026-03-12
origin: docs/brainstorms/2026-03-12-ai-video-credits-system-brainstorm.md
---

# feat: AI Video Credits System

## Enhancement Summary

**Deepened on:** 2026-03-12
**Sections enhanced:** All 7 phases + SQL functions + type safety + refund architecture
**Review agents used:** TypeScript Reviewer, Security Sentinel, Performance Oracle, Architecture Strategist, Data Integrity Guardian, Code Simplicity Reviewer, Best Practices Researcher, Learnings Researcher

### Key Improvements from Deep Research

1. **SQL security hardening**: Added `SET search_path = public`, `p_amount > 0` validation, `REVOKE EXECUTE FROM PUBLIC` — prevents credit minting via negative amounts and search_path hijacking (CVE-2018-1058)
2. **Atomic refund idempotency**: Moved `credits_refunded` flag check INTO the `refund_credits()` Postgres function itself — eliminates the non-atomic gap between flag-set and refund-RPC that could cause double-refunds or lost credits
3. **Type safety overhaul**: `calculateVideoCreditCost()` now uses `SeedanceResolution` union type (not `string`) — prevents silent wrong billing on typos; tighten `SeedanceFormOptions` to use `as const` narrowing
4. **Stale cleanup race fix**: Added status guard (`AND status IN ('pending','processing')`) to prevent overwriting concurrently-completed videos
5. **Extracted `refundVideoCredits()` helper**: Single DRY refund function used by all 3 refund paths — prevents compare-and-swap logic drift across POST/GET/DELETE routes
6. **Composite index**: `credit_transactions(publisher_id, created_at DESC)` — prevents sort-step degradation as transaction volume grows

### New Risks Discovered

- **Negative amount exploit**: Without `p_amount > 0` guard, `deduct_credits(-10)` would ADD credits (Security Sentinel + Data Integrity Guardian)
- **TOCTOU race in stale cleanup**: Could overwrite completed video with failed status and issue spurious refund (Data Integrity Guardian)
- **Non-atomic flag+refund**: If flag set succeeds but refund RPC fails, credits permanently lost; if refund succeeds but flag fails, double-refund (Data Integrity Guardian)

---

## Overview

Add credit-based billing for AI video generation on `/ai-videos`. Each second of video costs credits based on resolution (720p = 1 credit/sec, 1080p = 2 credits/sec). Integrates with the existing `credits` and `credit_transactions` tables. Replaces the current 10/hr rate limit with credit-based usage control. Enhances the BillingTab with a 5-tier pricing grid (disabled until Stripe integration in Phase 2). Reduces new user default credits from 1000 to 240.

## Problem Statement

AI video generation is currently the most expensive feature (provider API costs) but has no usage-based billing — only a flat 10/hr rate limit. This prevents monetization and gives no signal of actual cost to users. The credit system must be added before Stripe integration (Phase 2) so the billing infrastructure is ready.

## Proposed Solution

Build on the existing atomic credit system (Postgres SECURITY DEFINER functions, `credit_transactions` table) by adding:
1. A new variable-amount `deduct_credits()` Postgres function
2. Upfront credit deduction in the AI video POST route
3. Refund logic for failed/stale/cancelled videos
4. A `credit_cost` column on `ai_video_generations` for refund accuracy
5. Pricing grid UI in BillingTab (disabled, Stripe Phase 2)
6. Cost preview in VideoGeneratorForm

(see brainstorm: `docs/brainstorms/2026-03-12-ai-video-credits-system-brainstorm.md`)

## Technical Approach

### Credit Cost Formula

```
credit_cost = duration_seconds × resolution_multiplier × quantity
```

| Resolution | Multiplier | 5s cost | 10s cost |
|------------|-----------|---------|----------|
| 480p | 1 | 5 | 10 |
| 720p | 1 | 5 | 10 |
| 1080p | 2 | 10 | 20 |

> **Decision**: 480p uses the same multiplier as 720p (1x) for simplicity. Both are "standard" tier; 1080p is "premium". This avoids fractional credits and keeps the pricing model easy to explain. (480p was not in the brainstorm — flagged by SpecFlow analysis.)

### Architecture

```
User clicks Generate
    │
    ▼
POST /api/ai-videos
    │
    ├── Validate inputs (duration range, resolution enum, quantity cap)
    ├── Calculate credit_cost = duration × multiplier × quantity
    ├── deduct_credits(user_id, total_cost, description)  ◄── NEW Postgres function
    │       │
    │       ├── Success → Continue
    │       └── Failure → Return 402 "Insufficient credits"
    │
    ├── Insert N rows into ai_video_generations (with credit_cost per row)
    ├── Submit each to Seedance provider
    │       │
    │       ├── Success → status = 'processing'
    │       └── Failure → status = 'failed', refundVideoCredits() helper
    │
    └── Return { ids, status: 'processing' }

GET /api/ai-videos/[id]  (polling)
    │
    ├── Poll Seedance provider
    │       │
    │       ├── Succeeded → Download, upload to Supabase, status = 'completed'
    │       ├── Failed → refundVideoCredits() (atomic idempotency in Postgres)
    │       └── Processing → Return current status

POST /api/ai-videos  (cleanupStaleJobs — runs before deduction)
    │
    └── cleanupStaleJobs() → per-row refund with status guard

DELETE /api/ai-videos/[id]
    │
    └── If pending/processing → status = 'cancelled', refundVideoCredits()
```

### Implementation Phases

#### Phase 1: Database (Migration + Functions)

**New Supabase migration**: `supabase/migrations/20260312_ai_video_credits.sql`

```sql
-- =============================================================
-- AI Video Credits System
-- deduct_credits: Variable-amount version of deduct_credit (which always deducts 1).
-- refund_credits: Variable-amount version of refund_credit (which always refunds 1).
-- The singular functions (deduct_credit / refund_credit) remain in use
-- by content/refine routes. Do not remove or modify them.
-- =============================================================

-- 1. Variable-amount deduction function
CREATE OR REPLACE FUNCTION deduct_credits(
  p_publisher_id UUID,
  p_amount INTEGER,
  p_description TEXT DEFAULT 'AI Video generation',
  p_related_id UUID DEFAULT NULL
) RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  -- Guard: prevent negative amounts from minting credits
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  UPDATE public.credits
  SET balance = balance - p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id AND balance >= p_amount
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Insufficient credits';
  END IF;

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -p_amount, p_description, p_related_id, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 2. Variable-amount refund function (with atomic idempotency guard)
CREATE OR REPLACE FUNCTION refund_credits(
  p_publisher_id UUID,
  p_amount INTEGER,
  p_description TEXT DEFAULT 'AI Video refund',
  p_related_id UUID DEFAULT NULL,
  p_video_gen_id UUID DEFAULT NULL  -- optional: atomically set credits_refunded
) RETURNS INTEGER AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  -- Guard: prevent negative amounts from deducting via refund
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Atomic idempotency: check + set credits_refunded in one statement
  -- If p_video_gen_id is provided and already refunded, return -1 sentinel
  IF p_video_gen_id IS NOT NULL THEN
    UPDATE public.ai_video_generations
    SET credits_refunded = true
    WHERE id = p_video_gen_id AND credits_refunded = false;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  UPDATE public.credits
  SET balance = balance + p_amount, updated_at = now()
  WHERE publisher_id = p_publisher_id
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credits row not found for publisher';
  END IF;

  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, p_related_id, v_new_balance);

  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 3. Restrict execution to service_role only (called from API routes via createServiceClient)
REVOKE EXECUTE ON FUNCTION public.deduct_credits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deduct_credits FROM anon;
REVOKE EXECUTE ON FUNCTION public.deduct_credits FROM authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_credits TO service_role;

REVOKE EXECUTE ON FUNCTION public.refund_credits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.refund_credits FROM anon;
REVOKE EXECUTE ON FUNCTION public.refund_credits FROM authenticated;
GRANT EXECUTE ON FUNCTION public.refund_credits TO service_role;

-- 4. Schema changes (metadata-only on PG 15+, no table rewrite)
ALTER TABLE ai_video_generations
ADD COLUMN credit_cost INTEGER NOT NULL DEFAULT 0;

ALTER TABLE ai_video_generations
ADD COLUMN credits_refunded BOOLEAN NOT NULL DEFAULT false;

-- 5. Composite index for transaction history pagination performance
CREATE INDEX IF NOT EXISTS idx_credit_transactions_history
  ON public.credit_transactions(publisher_id, created_at DESC);
```

> **Research insight (Data Integrity Guardian)**: `SET search_path = public` prevents CVE-2018-1058 search_path hijacking. `p_amount > 0` guard prevents negative-amount credit minting. The `p_video_gen_id` parameter in `refund_credits()` makes the idempotency check + flag set + balance update + transaction log ALL atomic within a single Postgres transaction — eliminating the non-atomic gap from the original plan.

> **Research insight (Best Practices)**: `REVOKE EXECUTE FROM PUBLIC/anon/authenticated` + `GRANT TO service_role` ensures credit functions can only be called from server-side API routes via `createServiceClient()`, never from the browser.

> **Research insight (Performance Oracle)**: No index needed on `credits_refunded` — the compare-and-swap queries filter by primary key first (`WHERE id = $1`), then evaluate the boolean on the single returned row. The composite index on `(publisher_id, created_at DESC)` prevents sort-step degradation for paginated transaction history.

**Tasks**:
- [ ] Create migration file `supabase/migrations/20260312_ai_video_credits.sql`
- [ ] Apply migration via Supabase MCP or dashboard
- [ ] Verify functions work: `SELECT deduct_credits('...', 10, 'test')` / `SELECT refund_credits('...', 10, 'test refund')`
- [ ] Verify privilege restriction: confirm `authenticated` role cannot call `deduct_credits` directly

#### Phase 2: Shared Helpers + Type Safety

**File**: `src/lib/ai/ai-video-models.ts`

Tighten `SeedanceFormOptions` to use const-narrowed types, and add the cost calculation helper:

```typescript
// Derive resolution type from model config (compile-time safety)
export type SeedanceResolution = (typeof AI_VIDEO_MODELS)['seedance-1-5']['options']['resolution']['choices'][number]
// Result: '480p' | '720p' | '1080p'

export interface SeedanceFormOptions {
  ratio: (typeof AI_VIDEO_MODELS)['seedance-1-5']['options']['ratio']['choices'][number]
  duration: number
  resolution: SeedanceResolution  // was: string
  quantity: number
  generateAudio: boolean
  watermark: boolean
}

// Credit cost multipliers — keyed by resolution for exhaustive checking
const RESOLUTION_MULTIPLIERS: Record<SeedanceResolution, number> = {
  '480p': 1,
  '720p': 1,
  '1080p': 2,
}

export function calculateVideoCreditCost(duration: number, resolution: SeedanceResolution): number {
  return duration * RESOLUTION_MULTIPLIERS[resolution]
}
```

> **Research insight (TypeScript Reviewer — CRITICAL)**: The original plan used `resolution: string`, which means a typo like `'1080P'` silently returns the wrong multiplier. Using a `Record<SeedanceResolution, number>` lookup ensures compile-time exhaustiveness — if a new resolution is added to the model config, TypeScript forces updating the multiplier map.

**File**: `src/lib/credits/constants.ts` (**NEW**)

```typescript
export const DEFAULT_CREDIT_BALANCE = 240

export const PRICING_TIERS = [
  { name: 'Starter', credits: 60, price: 15, perCredit: 0.25 },
  { name: 'Basic', credits: 300, price: 60, perCredit: 0.20 },
  { name: 'Standard', credits: 600, price: 110, perCredit: 0.183, isPopular: true },
  { name: 'Pro', credits: 1800, price: 310, perCredit: 0.172 },
  { name: 'Enterprise', credits: 3600, price: 600, perCredit: 0.167 },
] as const
```

> **Research insight (Architecture Strategist)**: The default balance `1000` appeared in two files — a DRY violation that has been changed 3 times already (50→1000→240). Extracting to a constant prevents future drift. `PRICING_TIERS` lives here too since it will be needed server-side for Stripe Phase 2.

**File**: `src/lib/credits/refund-video-credits.ts` (**NEW**)

Extract the refund helper used by all 3 refund paths (POST submission failure, GET poll failure, DELETE cancellation):

```typescript
import { SupabaseClient } from '@supabase/supabase-js'

export async function refundVideoCredits(
  serviceClient: SupabaseClient,
  jobId: string,
  publisherId: string,
  creditCost: number,
  reason: string
): Promise<boolean> {
  if (creditCost <= 0) return false

  try {
    const { data: newBalance } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: publisherId,
      p_amount: creditCost,
      p_description: `AI Video refund — ${reason} — ${creditCost} credits`,
      p_related_id: jobId,
      p_video_gen_id: jobId,  // atomic idempotency in Postgres function
    })

    if (newBalance === -1) {
      // Already refunded — idempotent, not an error
      return false
    }
    return true
  } catch (error) {
    console.error(`[refundVideoCredits] Failed to refund ${creditCost} credits for job ${jobId}:`, error)
    return false  // Log but don't throw — manual reconciliation if needed
  }
}
```

> **Research insight (Architecture Strategist)**: Refund logic was duplicated across 3 routes (POST, GET, DELETE) with high drift risk. This helper centralizes the compare-and-swap + RPC call. The Postgres function handles idempotency atomically via `p_video_gen_id`, so callers just need this one function call. Provides a single hook point for Phase 2 Stripe integration.

**Tasks**:
- [ ] Tighten `SeedanceFormOptions` types in `ai-video-models.ts` (use `as const` derived types)
- [ ] Add `RESOLUTION_MULTIPLIERS` map and `calculateVideoCreditCost()` to `ai-video-models.ts`
- [ ] Create `src/lib/credits/constants.ts` with `DEFAULT_CREDIT_BALANCE` and `PRICING_TIERS`
- [ ] Create `src/lib/credits/refund-video-credits.ts` with `refundVideoCredits()` helper
- [ ] Update `AiVideoGeneration` interface in `src/types/database.ts` to add `credit_cost: number` and `credits_refunded: boolean`

#### Phase 3: Backend — Credit Deduction in POST Route

**File**: `src/app/api/ai-videos/route.ts`

Changes:
1. **Remove** `checkRateLimit()` function and 429 handling
2. **Add** server-side input validation before cost calculation
3. **Add** upfront deduction via `serviceClient.rpc('deduct_credits', ...)`
4. **Store** `credit_cost` per row on insert
5. **Add** per-row refund on submission failure via `refundVideoCredits()` helper

```typescript
import { calculateVideoCreditCost, SeedanceResolution } from '@/lib/ai/ai-video-models'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

// In POST handler — BEFORE cost calculation, validate inputs:
const modelConfig = AI_VIDEO_MODELS['seedance-1-5']
const validResolutions = modelConfig.options.resolution.choices
const { min: minDuration, max: maxDuration } = modelConfig.options.duration

if (!validResolutions.includes(options.resolution as SeedanceResolution)) {
  return NextResponse.json({ error: 'Invalid resolution' }, { status: 400 })
}
const validatedDuration = Math.max(minDuration, Math.min(maxDuration, Math.round(options.duration)))
const validatedQuantity = Math.max(1, Math.min(4, Math.round(quantity)))

// Calculate cost from validated inputs (NEVER from client-submitted cost)
const costPerVideo = calculateVideoCreditCost(validatedDuration, options.resolution as SeedanceResolution)
const totalCost = costPerVideo * validatedQuantity

// Deduct total upfront
const { data: deductResult, error: deductError } = await serviceClient.rpc('deduct_credits', {
  p_publisher_id: user.id,
  p_amount: totalCost,
  p_description: `AI Video generation — ${validatedQuantity}x ${validatedDuration}s @ ${options.resolution} — ${totalCost} credits`,
  p_related_id: null
})
if (deductError) {
  // Distinguish insufficient credits from DB errors
  if (deductError.message?.includes('Insufficient credits')) {
    return NextResponse.json(
      { error: `Insufficient credits. You need ${totalCost} credits to generate this video.` },
      { status: 402 }
    )
  }
  return NextResponse.json({ error: 'Credit system error' }, { status: 500 })
}

// Insert rows with credit_cost
// ... existing insert loop, add credit_cost: costPerVideo, credits_refunded: false

// On per-row submission failure:
await refundVideoCredits(serviceClient, row.id, user.id, costPerVideo, 'submission failed')
```

> **Research insight (Security Sentinel — MEDIUM)**: Server must recalculate cost from validated parameters. Never accept a `cost` field from the client request body. Duration is clamped to model config range (4-12s) — a malicious client sending `duration: 0` would get free generation without this.

> **Research insight (TypeScript Reviewer — HIGH)**: Distinguish "insufficient credits" from "database unreachable" in the error handling. The original plan treated all `deductError` as 402.

> **Research insight (Security Sentinel)**: Do NOT reveal exact current balance in the 402 error response. "You need X credits" is fine; "You have Y credits remaining" should only appear on the billing page.

**Tasks**:
- [ ] Remove `checkRateLimit()` and its 429 handling
- [ ] Add server-side input validation (duration range, resolution enum, quantity cap)
- [ ] Add credit deduction with error distinction (402 vs 500)
- [ ] Add `credit_cost` and `credits_refunded` to row inserts
- [ ] Add per-row refund via `refundVideoCredits()` on submission failure
- [ ] Keep `cleanupStaleJobs()` in POST route (do NOT move to GET poll route)

#### Phase 4: Backend — Refund on Poll Failure + Stale Cleanup

**File**: `src/app/api/ai-videos/[id]/route.ts`

Changes:
1. **Add refund** on provider failure detection via `refundVideoCredits()` helper
2. Use `.maybeSingle()` not `.single()` for CAS pattern
3. **Fix stale cleanup race**: add status guard to prevent overwriting completed videos

```typescript
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'

// When provider reports failed — use maybeSingle() (not .single() which throws on 0 rows):
const { data: failedRow } = await serviceClient
  .from('ai_video_generations')
  .update({ status: 'failed', error_message: msg })
  .eq('id', id)
  .eq('status', 'processing')  // status guard: don't overwrite if already completed/cancelled
  .select('credit_cost, publisher_id')
  .maybeSingle()

if (failedRow) {
  await refundVideoCredits(serviceClient, id, failedRow.publisher_id, failedRow.credit_cost, 'generation failed')
}
```

**Refactor `cleanupStaleJobs()`** — keep in POST route only, add status guard + LIMIT:

```typescript
async function cleanupStaleJobs(serviceClient: SupabaseClient, userId: string) {
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  const { data: staleJobs } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, credit_cost, credits_refunded')
    .eq('publisher_id', userId)
    .in('status', ['pending', 'processing'])
    .lt('created_at', thirtyMinAgo)
    .limit(20)  // safety cap

  for (const job of staleJobs ?? []) {
    // Status guard: only update if still pending/processing (prevents overwriting concurrent completion)
    const { data: claimed } = await serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: 'Generation timed out' })
      .eq('id', job.id)
      .in('status', ['pending', 'processing'])  // CRITICAL: status guard
      .select('id')
      .maybeSingle()

    if (claimed && job.credit_cost > 0) {
      await refundVideoCredits(serviceClient, job.id, job.publisher_id, job.credit_cost, 'generation timed out')
    }
  }
}
```

> **Research insight (Data Integrity Guardian — HIGH)**: The original plan's `cleanupStaleJobs()` had a TOCTOU race: SELECT stale jobs → UPDATE to failed — but between these steps, a concurrent poll could complete the video. The UPDATE would overwrite `completed` with `failed` AND issue a spurious refund. The status guard `IN ('pending', 'processing')` on the UPDATE prevents this.

> **Research insight (TypeScript Reviewer — HIGH)**: `.single()` throws PGRST116 when zero rows match (expected in CAS). Use `.maybeSingle()` which returns `null` instead.

> **Research insight (Architecture Strategist)**: Keep `cleanupStaleJobs()` in the POST route only. Moving it to the GET poll route would execute it every 15 seconds per active video — roughly 100x more frequently.

> **Research insight (Performance Oracle)**: The LIMIT(20) cap guards against unexpected accumulation. With quantity capped at 4 and 30-min timeout, at most a handful of stale rows should exist per user.

**Tasks**:
- [ ] Add poll failure refund via `refundVideoCredits()` with status guard + `.maybeSingle()`
- [ ] Refactor `cleanupStaleJobs()` with per-row status guard and LIMIT
- [ ] Keep `cleanupStaleJobs()` in POST route only (not GET poll route)

#### Phase 5: Backend — Cancellation Refund

**File**: `src/app/api/ai-videos/[id]/route.ts` (DELETE handler)

When user cancels a pending/processing video, refund credits via the shared helper:

```typescript
// In DELETE handler, after setting status to 'cancelled':
if (row.credit_cost > 0) {
  await refundVideoCredits(serviceClient, id, user.id, row.credit_cost, 'cancelled by user')
  // refundVideoCredits() handles idempotency atomically via p_video_gen_id
}
```

> **Research insight (Data Integrity Guardian — HIGH)**: The original plan's cancellation handler had a non-atomic flag-set + refund. The `refundVideoCredits()` helper delegates idempotency to the Postgres function, making it atomic.

**Tasks**:
- [ ] Add refund logic to DELETE handler using `refundVideoCredits()` helper
- [ ] No separate `credits_refunded` update needed — handled atomically in Postgres

#### Phase 6: Frontend — 402 Handling + Cost Preview

**File**: `src/components/ai-videos/AiVideoStudio.tsx`

Add 402 detection in `handleSubmit()`:

```typescript
if (res.status === 402) {
  const data: { error: string } = await res.json()
  toast.error(data.error || 'Insufficient credits')
  router.refresh() // Refresh header balance
  return
}
```

Also call `router.refresh()` after successful submission to update header balance.

> **Research insight (Performance Oracle)**: `router.refresh()` is acceptable overhead (~50-100ms) for the infrequent submission event. No need for a dedicated balance context at current scale.

**File**: `src/components/ai-videos/VideoGeneratorForm.tsx`

Add dynamic cost preview that updates as user changes duration/resolution/quantity:

```tsx
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'

// Compute client-side (no API call needed)
const costPerVideo = calculateVideoCreditCost(options.duration, options.resolution)
const totalCost = costPerVideo * options.quantity

// Display near the Generate button:
<p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
  Cost: {totalCost} credit{totalCost !== 1 ? 's' : ''}
  {options.quantity > 1 && ` (${costPerVideo} × ${options.quantity})`}
</p>
```

> **Research insight (Performance Oracle)**: No `useMemo` needed — the computation is a trivial multiplication, cheaper than memoization overhead.

**Tasks**:
- [ ] Add 402 handling in `AiVideoStudio.tsx` `handleSubmit()` with typed response
- [ ] Add `router.refresh()` after successful submission
- [ ] Add cost preview to `VideoGeneratorForm.tsx` using `calculateVideoCreditCost`

#### Phase 7: BillingTab — Pricing Grid

**File**: `src/components/settings/BillingTab.tsx`

Replace the existing "Buy 10 Credits — $10" placeholder with a 5-tier pricing grid:

```tsx
import { PRICING_TIERS } from '@/lib/credits/constants'

// Layout: responsive grid with "Most Popular" highlight on Standard tier
<div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
  {PRICING_TIERS.map((tier) => (
    <Card
      key={tier.name}
      className={cn(
        'relative rounded-lg',
        tier.isPopular && 'border-primary shadow-lg ring-1 ring-primary'
      )}
    >
      {tier.isPopular && (
        <Badge className="absolute -top-3 left-1/2 -translate-x-1/2 bg-primary text-primary-foreground">
          Most Popular
        </Badge>
      )}
      <CardHeader className="text-center pb-2">
        <CardTitle className="font-['Saira_Semi_Condensed',sans-serif] text-lg font-semibold">
          {tier.name}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-center">
        <p className="text-3xl font-bold font-['Saira_Semi_Condensed',sans-serif]">
          {tier.credits.toLocaleString()}
        </p>
        <p className="text-sm text-muted-foreground">credits</p>
        <p className="text-2xl font-semibold mt-2">${tier.price}</p>
        <p className="text-xs text-muted-foreground">${tier.perCredit.toFixed(3)}/credit</p>
      </CardContent>
      <CardFooter>
        <Button className="w-full" variant={tier.isPopular ? 'default' : 'outline'} disabled>
          Coming Soon
        </Button>
      </CardFooter>
    </Card>
  ))}
</div>
```

> **Research insight (Best Practices)**: Use shadcn Card/Badge/Button components with semantic tokens. `font-['Saira_Semi_Condensed',sans-serif]` for headings, `font-['Montserrat',sans-serif]` for body per the design system. `border-primary ring-1 ring-primary` for the highlighted tier.

**Optimization (Performance Oracle)**: Eliminate the dual fetch on BillingTab mount. Currently fetches all transactions AND deductions-only in parallel. Instead, fetch once (unfiltered), derive usage history client-side: `const usageHistory = transactions.filter(tx => tx.type === 'deduction')`.

**Tasks**:
- [ ] Import `PRICING_TIERS` from `@/lib/credits/constants`
- [ ] Build responsive pricing grid with shadcn Card components
- [ ] Add "Most Popular" badge on Standard tier
- [ ] Replace existing "Buy Credits" placeholder button
- [ ] Optimize: eliminate dual fetch, derive usage from single transaction list

#### Phase 8: Default Credits Change

**Files**: `src/app/dashboard/layout.tsx`, `src/app/api/credits/route.ts`

Import and use the shared constant:

```typescript
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'

// In auto-initialization:
.insert({ publisher_id: user.id, balance: DEFAULT_CREDIT_BALANCE })
```

**Tasks**:
- [ ] Update `layout.tsx`: import `DEFAULT_CREDIT_BALANCE`, replace hardcoded `1000`
- [ ] Update `credits/route.ts`: import `DEFAULT_CREDIT_BALANCE`, replace hardcoded `1000`
- [ ] No migration for existing users — they keep current balances

## System-Wide Impact

### Interaction Graph

```
Generate button click
  → AiVideoStudio.handleSubmit()
    → POST /api/ai-videos
      → cleanupStaleJobs() [per-row with status guard]
      → Validate inputs (duration/resolution/quantity ranges)
      → calculateVideoCreditCost() [server-side, from validated inputs]
      → deduct_credits() [Postgres SECURITY DEFINER] → credit_transactions INSERT
      → ai_video_generations INSERT (with credit_cost)
      → submitSeedanceJob() [BytePlus API]
        → On failure: refundVideoCredits() → refund_credits() [atomic idempotency]
    → router.refresh()
      → dashboard/layout.tsx re-fetches credits.balance
        → DashboardHeader re-renders with new balance

Poll cycle
  → GET /api/ai-videos/[id]
    → pollSeedanceJob() [BytePlus API]
      → On failure: refundVideoCredits() [atomic via Postgres p_video_gen_id]

DELETE /api/ai-videos/[id]
  → UPDATE status = 'cancelled'
  → refundVideoCredits() [atomic via Postgres p_video_gen_id]
```

### Error Propagation

- `deduct_credits()` RAISE EXCEPTION → caught by Supabase client as `error` → API distinguishes 402 (insufficient) vs 500 (DB error) → frontend shows toast
- `refund_credits()` returns `-1` sentinel (already refunded) → `refundVideoCredits()` returns false → idempotent, no action
- `refund_credits()` network failure → caught in `refundVideoCredits()` try/catch → logged to console → **no user notification** (manual reconciliation)
- Provider submission failure → per-row `refundVideoCredits()` → frontend sees `failed` on next poll

### State Lifecycle Risks

- **Double-refund risk**: Eliminated by moving idempotency check INTO `refund_credits()` Postgres function — flag check + flag set + balance update + transaction log are all atomic in one transaction
- **Orphaned deduction**: If server crashes between deduction and row insert → credits deducted but no row to refund. Low probability; reconciliation query: `SELECT * FROM credit_transactions WHERE type = 'deduction' AND description LIKE 'AI Video%' AND related_run_id IS NULL AND created_at < now() - interval '1 hour'`
- **Stale cleanup + polling race**: Mitigated by status guard on UPDATE (`IN ('pending', 'processing')`) — prevents overwriting concurrently-completed videos

### API Surface Parity

| Interface | Change |
|-----------|--------|
| `POST /api/ai-videos` | Add credit deduction, remove rate limit, return 402 |
| `GET /api/ai-videos/[id]` | Add refund on failure (no stale cleanup here) |
| `DELETE /api/ai-videos/[id]` | Add refund on cancellation |
| `GET /api/credits` | Change default init from 1000 → 240 via constant |
| `GET /api/credits/transactions` | No change (already returns all types) |

## ERD Changes

```mermaid
erDiagram
    credits {
        uuid id PK
        uuid publisher_id FK
        int balance
        timestamp created_at
        timestamp updated_at
    }

    credit_transactions {
        uuid id PK
        uuid publisher_id FK
        text type "purchase|deduction|bonus|refund"
        int amount
        text description
        uuid related_run_id FK "nullable - references ai_video_generations.id"
        text stripe_payment_id "nullable - Phase 2"
        int balance_after
        timestamp created_at
    }

    ai_video_generations {
        uuid id PK
        uuid publisher_id FK
        text prompt
        text model
        text status "pending|processing|completed|failed|cancelled"
        jsonb options
        int credit_cost "NEW - credits charged for this video"
        bool credits_refunded "NEW - idempotent refund guard (set atomically by refund_credits)"
        text external_task_id
        text storage_path
        text video_url
        int duration
        text error_message
        timestamp created_at
        timestamp updated_at
    }

    credits ||--o{ credit_transactions : "tracks balance changes"
    ai_video_generations ||--o{ credit_transactions : "related_run_id"
```

## Acceptance Criteria

### Functional Requirements

- [ ] AI video generation deducts credits upfront: `duration × resolution_multiplier × quantity`
- [ ] 720p and 480p cost 1 credit/sec, 1080p costs 2 credits/sec
- [ ] 402 error returned when insufficient credits, with descriptive message (no balance disclosure)
- [ ] Credits refunded on: provider failure, stale timeout (>30min), user cancellation
- [ ] Refunds are idempotent (atomic via `refund_credits()` Postgres function with `p_video_gen_id`)
- [ ] All deductions and refunds logged in `credit_transactions` with descriptive text
- [ ] AI video transactions appear in BillingTab Transaction History and Usage History tabs
- [ ] 10/hr rate limit removed from AI videos
- [ ] New users initialized with 240 credits (not 1000) via shared constant
- [ ] BillingTab shows 5-tier pricing grid with disabled "Buy" buttons and "Most Popular" on Standard
- [ ] VideoGeneratorForm shows dynamic credit cost preview

### Non-Functional Requirements

- [ ] `deduct_credits()` and `refund_credits()` are SECURITY DEFINER with `SET search_path = public` and `p_amount > 0` guard
- [ ] Functions restricted to `service_role` only (REVOKE from PUBLIC/anon/authenticated)
- [ ] `credit_cost` stored on each `ai_video_generations` row (refund accuracy if pricing changes)
- [ ] `calculateVideoCreditCost()` uses `SeedanceResolution` union type (compile-time exhaustiveness)
- [ ] Server validates duration/resolution/quantity ranges before cost calculation
- [ ] Failed refunds logged but do not crash the request (graceful degradation)
- [ ] Cost preview computed client-side (no API call)

### Quality Gates

- [ ] Build passes (`npm run build`)
- [ ] Existing credit tests still pass (content generation deduction unchanged)
- [ ] Manual test: generate video → verify credits deducted → verify transaction appears in BillingTab
- [ ] Manual test: cancel in-progress video → verify credits refunded exactly once
- [ ] Manual test: insufficient credits → verify 402 error and toast
- [ ] Manual test: negative amount via direct RPC → verify RAISE EXCEPTION

## Dependencies & Prerequisites

- Supabase migration must be applied before backend changes deploy
- Existing `deduct_credit()` / `refund_credit()` (singular) functions remain unchanged
- No Stripe dependency (Phase 2)

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Double-refund | Low (was Medium) | High | Atomic idempotency in `refund_credits()` Postgres function |
| Refund failure | Low | Medium | Log + manual reconciliation; `refundVideoCredits()` catches and logs |
| Concurrent deduction race | Low | Low | Postgres row-level locking via `UPDATE...WHERE balance >= amount` |
| API abuse (no rate limit) | Low | Medium | Credits provide natural throttle; 240 default credits = ~24 videos max |
| Orphaned deduction (crash between deduct and insert) | Very low | Medium | Reconciliation query on `credit_transactions` with `related_run_id IS NULL` |
| Negative amount exploit | Eliminated | Critical | `p_amount > 0` guard in both functions |
| search_path hijacking | Eliminated | Critical | `SET search_path = public` on both functions |
| Stale cleanup overwrites completed video | Eliminated | High | Status guard `IN ('pending', 'processing')` on UPDATE |

## Open Questions (Resolved)

All critical questions from SpecFlow analysis and deep research have been resolved:

| Question | Resolution |
|----------|-----------|
| 480p pricing | 1x multiplier (same as 720p) |
| Multi-quantity deduction | Single total upfront, per-video refund on failure |
| `credit_cost` column | Yes, added to `ai_video_generations` |
| Stale job refund | Per-row loop with status guard + LIMIT(20), in POST route only |
| Idempotency guard | Atomic in `refund_credits()` Postgres function via `p_video_gen_id` |
| Cancellation refund | Yes, via `refundVideoCredits()` helper |
| Cost preview | Yes, client-side via `calculateVideoCreditCost()` with union types |
| Rate limit after removal | Removed entirely — credits sufficient, no concurrent cap needed |
| Refund granularity | Per-video refund transactions (not batched) |
| Refund description format | "AI Video refund — [reason] — [X] credits" |
| Transaction description | Technical only: "AI Video generation — 10s @ 1080p — 20 credits" (no prompt) |
| Pricing grid style | Horizontal card row with "Most Popular" highlight on Standard (600 credits) |
| Usage History tab | Stays deduction-only; refunds in Transaction History |
| Existing users | Keep current balance; only new signups get 240 |
| SQL search_path | `SET search_path = public` on both functions |
| Negative amounts | `p_amount > 0` guard in both functions |
| Function privileges | `REVOKE FROM PUBLIC`, `GRANT TO service_role` only |
| .single() vs .maybeSingle() | Use `.maybeSingle()` for all CAS patterns |
| Dual fetch optimization | Single fetch, derive usage client-side |
| Default balance DRY | `DEFAULT_CREDIT_BALANCE` constant in `src/lib/credits/constants.ts` |

## Key Files

| File | Change |
|------|--------|
| `supabase/migrations/20260312_ai_video_credits.sql` | **NEW** — hardened deduct_credits(), refund_credits() with atomic idempotency, credit_cost column, credits_refunded column, privilege restrictions, composite index |
| `src/lib/credits/constants.ts` | **NEW** — `DEFAULT_CREDIT_BALANCE`, `PRICING_TIERS` |
| `src/lib/credits/refund-video-credits.ts` | **NEW** — `refundVideoCredits()` shared helper |
| `src/lib/ai/ai-video-models.ts` | Tighten `SeedanceFormOptions` types, add `SeedanceResolution`, `RESOLUTION_MULTIPLIERS`, `calculateVideoCreditCost()` |
| `src/types/database.ts` | Add `credit_cost` and `credits_refunded` to `AiVideoGeneration` interface |
| `src/app/api/ai-videos/route.ts` | Remove rate limit, add input validation + credit deduction, store credit_cost |
| `src/app/api/ai-videos/[id]/route.ts` | Add refund on failure via helper, fix stale cleanup race, add cancellation refund |
| `src/components/ai-videos/AiVideoStudio.tsx` | Handle 402, router.refresh() |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Cost preview display |
| `src/components/settings/BillingTab.tsx` | Pricing grid with shadcn Cards, optimize dual fetch |
| `src/app/dashboard/layout.tsx` | Import `DEFAULT_CREDIT_BALANCE`, replace hardcoded 1000 |
| `src/app/api/credits/route.ts` | Import `DEFAULT_CREDIT_BALANCE`, replace hardcoded 1000 |

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-03-12-ai-video-credits-system-brainstorm.md](docs/brainstorms/2026-03-12-ai-video-credits-system-brainstorm.md) — Key decisions: upfront deduction with variable-amount Postgres function, remove rate limit, 5-tier pricing grid (disabled), 240 default credits for new users.

### Internal References

- Architecture decision: `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`
- Initialization gap fix: `docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md`
- BytePlus concurrency: `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`
- Video generator security fixes: `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`
- Seedance polling fix: `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md`
- Existing deduction pattern: `src/app/api/runs/[id]/content/route.ts:230`
- Existing refund pattern: `src/app/api/runs/[id]/content/route.ts:1117-1133`

### External References

- Supabase SECURITY DEFINER best practices: `SET search_path` requirement (CVE-2018-1058)
- Stripe idempotent requests pattern (unique constraint approach)
- PostgreSQL 11+ metadata-only ALTER TABLE for NOT NULL DEFAULT columns
