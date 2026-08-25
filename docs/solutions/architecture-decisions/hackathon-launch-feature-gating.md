---
title: "Hackathon Launch Strategy: Feature Gating for Seedance 2.0 Event"
category: architecture_decision
date: 2026-03-23
tags:
  - hackathon
  - feature-gating
  - credits
  - tiered-pricing
  - user-acquisition
  - ai-video
  - ai-images
  - rls
  - chat-sanitization
severity: P0
modules:
  - dashboard-layout
  - sidebar-navigation
  - auth-flow
  - ai-images-api
  - content-generation-api
  - help-chatbot
  - credits
pr: "#137"
---

# Hackathon Launch Strategy: Feature Gating, Tiered Credits, and Onboarding

## Problem

A47 Media needed to onboard 619 hackathon attendees (Seedance 2.0, March 28, 2026) onto a platform where most features beyond AI Video and AI Image generation were unstable. Unrestricted access would expose half-built workflows (content creation wizard, library, templates, automations) and damage brand perception at the company's first major user acquisition event. 40% of attendees were decision-makers — first impressions mattered.

Additionally:
- The credit system had a flat 1-credit-per-output model that underpriced expensive operations (video generation = 30x the compute cost of text)
- The AI Images route had zero credit deduction — generation was entirely free
- The help documentation and chatbot knowledge base contained no information about AI Video, AI Image, credits, or the hackathon

(auto memory [claude]) A47 is a service-as-software agency, not SaaS — internal operators are the users. This hackathon represented a strategic shift toward direct external user acquisition.

## Root Cause

No feature gating, tiered pricing, or hackathon onboarding existed. The platform was designed for internal operators with full access. A coordinated set of changes was needed across auth, UI, API routes, database, and help content.

## Investigation Steps

1. Audited all auth entry points (callback, login, signup) — all redirected to `/dashboard` (the trending news page, irrelevant for hackathon users)
2. Mapped the sidebar nav — 9 items, all visible to every user, no conditional rendering
3. Traced the credit deduction flow in content route — found 10+ early-return error paths after `deduct_credits` RPC that leaked credits (no refund call)
4. Confirmed AI Images route had zero credit integration — generation was free, only rate-limited at 20/day
5. Checked RLS policies on `publishers` table — authenticated users could UPDATE their own row, meaning any `full_platform_access` flag would be self-promotable
6. Identified duplicated route allowlists in sidebar filter and route guard components
7. Reviewed chat endpoint — history array accepted any `role` including `system`, enabling prompt injection

## Solution

**8 coordinated changes across 30 files (PR #137).**

### 1. Feature Gating (DB + RLS + UI + Guard)

**Database:** Two migrations:
- `full_platform_access BOOLEAN NOT NULL DEFAULT false` on `publishers`. Existing users backfilled to `true`.
- RLS trigger `prevent_self_update_full_platform_access()` blocks authenticated users from changing the flag. Only `service_role` can promote.

**Shared constant** (`src/lib/constants/feature-gating.ts`):
```ts
export const ALLOWED_ROUTES_FOR_GATED_USERS = [
  '/dashboard/ai-videos',
  '/dashboard/ai-images',
  '/dashboard/settings',
  '/dashboard/help',
]
```

**Client-side route guard** (`DashboardRouteGuard.tsx`): Uses `usePathname` + `useEffect` to redirect gated users away from restricted routes. Checks prefix matching for nested routes.

**Sidebar filtering**: `NavSheetContent` imports the shared constant and filters nav items when `isUnlocked=false`. The flag is fetched server-side in `dashboard/layout.tsx`.

**Whitelist management**: Manual SQL via Supabase Dashboard:
```sql
UPDATE publishers SET full_platform_access = true WHERE id = '<user-id>';
```

### 2. Tiered Content Credit Pricing

**Cost lookup** (`src/lib/credits/content-costs.ts`):
```ts
type ContentFormatType = 'text' | 'graphic' | 'audio' | 'video'
export const CONTENT_CREDIT_COSTS: Record<ContentFormatType, number> = {
  text: 1, graphic: 5, audio: 10, video: 30,
}
export function getContentCreditCost(formatType: string): number {
  return CONTENT_CREDIT_COSTS[formatType.toLowerCase() as ContentFormatType] ?? 1
}
```

Replaced `deduct_credit` (singular, always 1) with `deduct_credits` (variable amount) in content + refine routes.

### 3. Credit Refund Safety Pattern

The critical pattern — define a refund helper right after deduction, call it on every exit:
```ts
let creditCost = 0
try {
  creditCost = getContentCreditCost(format.format)
  await serviceClient.rpc('deduct_credits', { p_amount: creditCost, ... })

  const refundCredits = async (reason: string) => {
    await serviceClient.rpc('refund_credits', {
      p_amount: creditCost, p_description: `Failed: ${reason}`, ...
    })
  }

  // Every early return after this calls refundCredits()
  if (someError) { await refundCredits('storyboard missing'); return ... }
} catch (error) {
  // Outer catch also refunds if creditCost > 0
}
```

### 4. AI Image Credit Deduction

Added `deduct_credits` RPC to `ai-images/route.ts` (1 credit/image). Two refund paths:
- **Insert failure**: Full `creditCost` refunded
- **Per-image failure**: After `Promise.allSettled`, failed image count refunded

Daily rate limit (`MAX_DAILY_GENERATIONS`) removed — credits are the natural limiter. Concurrency limit (max 4) retained for infrastructure protection.

### 5. Chat History Sanitization

```ts
const sanitizedHistory = history
  .slice(-10)
  .filter((msg): msg is ChatMessage =>
    (msg.role === 'user' || msg.role === 'assistant') &&
    typeof msg.content === 'string' &&
    msg.content.length <= MAX_MESSAGE_LENGTH
  )
```

### 6. Welcome Overlay + Low Credit Banner

- `HackathonWelcomeOverlay`: shadcn Dialog with localStorage dismissal. Shows three competition themes with RM 2,000 prizes. Uses semantic sidebar color tokens.
- `LowCreditBanner`: Appears when `creditBalance < 20`. Links to billing.

### 7. Help & Chatbot Overhaul

System prompt updated with: hackathon info (schedule, themes, prizes, Luma/landing page), AI Video/Image guides, complete credit pricing table. FAQs rewritten. Suggested questions updated.

## Prevention Strategies

### Credit Billing Integrity
- **Always** use a `refundCredits` helper defined immediately after deduction, called on every early-return error path
- **Always** use atomic Postgres RPCs (`deduct_credits`, `refund_credits`) — never check-then-deduct at the application layer
- **Always** log deductions and refunds as immutable `credit_transactions` rows
- **Test**: Mock downstream AI calls to throw after deduction; verify refund row exists

### Feature Flag Protection
- **Always** add RLS trigger or policy preventing self-update of flag columns on user-owned tables
- **Always** validate feature access server-side in API routes, not just UI
- **Test**: Attempt `supabase.from('publishers').update({ full_platform_access: true })` as authenticated user; verify rejection

### Shared Constants
- **Always** extract business rules that appear in multiple files to a single shared module
- **Never** use "keep in sync with X" comments as a substitute for a shared import

### Chat/LLM Input Sanitization
- **Always** allowlist roles (`user`, `assistant` only) and enforce length limits on user-provided chat history
- **Never** pass `req.body.messages` directly to the LLM without validation

## Related Documentation

- [Atomic Credit System](atomic-credit-system-with-postgres-functions.md) — Foundation architecture for credit RPCs
- [Credit-Based Billing for AI Videos](../architecture-issues/credit-based-billing-ai-video-generation.md) — Variable-amount deduction pattern
- [AI Video Concurrency Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — Per-user rate limit pattern
- [AI Image Studio Implementation](../integration-issues/byteplus-seedream-ai-image-studio-implementation.md) — Original AI Images setup (daily limit now removed)
- [Stripe Credit Purchase Integration](../integration-issues/stripe-checkout-credit-purchase-integration.md) — Buy Credits flow
- [Credit Refund Idempotency](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — `refund_credits` idempotency guard
- [Missing Credits Rows](../database-issues/missing-credits-rows-signup-initialization-gap.md) — Auto-initialization for new users

### Documents That Need Updating (Post-Hackathon)

- `CLAUDE.md` line 65: Remove "Daily rate limit: 20 images/day" — no longer applies
- `docs/solutions/integration-issues/byteplus-seedream-ai-image-studio-implementation.md`: Remove daily rate limit references
- `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`: Note that content outputs now use tiered pricing via `deduct_credits` (variable), not flat `deduct_credit` (1)

## Key Files

| File | Role |
|------|------|
| `supabase/migrations/20260323_add_full_platform_access.sql` | Feature flag column |
| `supabase/migrations/20260323_protect_full_platform_access.sql` | RLS trigger |
| `src/lib/constants/feature-gating.ts` | Shared allowed routes |
| `src/lib/credits/content-costs.ts` | Tiered pricing lookup |
| `src/components/dashboard/DashboardRouteGuard.tsx` | Client-side route guard |
| `src/components/ai-videos/HackathonWelcomeOverlay.tsx` | Welcome overlay |
| `src/components/shared/LowCreditBanner.tsx` | Low credit nudge |
| `src/app/api/ai-images/route.ts` | Credit deduction + rate limit removal |
| `src/app/api/runs/[id]/content/route.ts` | Tiered pricing + refund safety |
| `src/lib/ai/help-prompts.ts` | Chatbot knowledge base |
