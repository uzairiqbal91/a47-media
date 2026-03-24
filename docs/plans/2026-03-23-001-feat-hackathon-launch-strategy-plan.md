---
title: "feat: Hackathon Launch Strategy — Focused Experience + Feature Gating + Tiered Credits"
type: feat
status: completed
date: 2026-03-23
origin: docs/brainstorms/2026-03-23-hackathon-launch-strategy-requirements.md
---

# feat: Hackathon Launch Strategy

## Overview

Prepare the A47 Media platform for the Seedance hackathon (March 28, 2026 — 619 attendees). Deliver a focused, high-quality AI Video + AI Image experience while gating unstable platform features behind a whitelist. Implement tiered credit pricing for content outputs and add credit deduction to AI Images.

**Strategy:** Direct-to-creation flow → simplified sidebar → whitelist-based progressive unlock (see origin: `docs/brainstorms/2026-03-23-hackathon-launch-strategy-requirements.md`).

**Landing page reference:** https://hackathon.a47media.com/

## Problem Statement / Motivation

A47's first major user acquisition event puts 619 users (40% decision-makers) on the platform simultaneously. The full platform beyond AI Video/Image is unstable and risks damaging the brand at first impression. We need to:

1. Maximize conversion to paid credits through a focused, delightful experience
2. Avoid confusing users about what A47 is (not "just a video tool" long-term)
3. Gate unstable features without blocking future full-platform reveal

## Proposed Solution

### Phase 1: Pre-Hackathon (March 23–27) — Platform Preparation

All code changes needed before the event.

### Phase 2: Hackathon Day (March 28) — Focused Experience

Simplified sidebar, direct-to-creation redirect, welcome overlay. Schedule: 10:30 hacking begins → 17:15 submission deadline (~7 hours of creation time).

### Phase 3: Post-Hackathon — Manual Whitelist

Selectively unlock full platform for high-value users via direct DB updates. Full platform unlock for all users will be done manually when ready (no automated date-based unlock). Credit expiry will also be handled manually when needed.

---

## Technical Approach

### Task 1: Add `full_platform_access` Column to Publishers Table

**File:** New migration in `supabase/migrations/`

Add a boolean column to the existing `publishers` table. **All existing users get `true`** (they already have full access). **New sign-ups default to `false`** (hackathon users see simplified experience).

```sql
-- Add column with default false (for new users)
ALTER TABLE publishers
  ADD COLUMN full_platform_access boolean NOT NULL DEFAULT false;

-- Set all existing users to full access
UPDATE publishers SET full_platform_access = true;

COMMENT ON COLUMN publishers.full_platform_access IS
  'When true, user sees the full sidebar and can access all platform features. '
  'When false, user sees only AI Videos, AI Images, Settings, Help. '
  'New sign-ups default to false. Existing users were set to true on migration.';
```

**Why `publishers` table:** It's the existing user metadata table, already queried in `dashboard/layout.tsx`. No new table needed.

**Whitelist management:** A47 team updates via Supabase Dashboard → SQL Editor:

```sql
-- Whitelist a single user
UPDATE publishers SET full_platform_access = true WHERE id = '<user-id>';

-- Bulk whitelist
UPDATE publishers SET full_platform_access = true WHERE id IN ('<id1>', '<id2>', ...);

-- Whitelist all users (when ready for full unlock)
UPDATE publishers SET full_platform_access = true;
```

No admin UI needed — the team already uses Supabase Dashboard for operations (see origin: R7).

**Also update:** `src/types/database.ts` — add `full_platform_access: boolean` to the `Publisher` interface.

### Task 2: Conditional Sidebar Rendering

**Files:**
- `src/app/dashboard/layout.tsx` — query `full_platform_access` from publishers
- `src/components/dashboard/NavSheetContent.tsx` — filter `navItems` based on access flag
- `src/components/dashboard/DashboardNav.tsx` — pass access flag down

**Current state:** `NavSheetContent.tsx` exports a static `navItems` array (9 items + Help card at bottom). No conditional rendering exists.

**Implementation:**

1. In `dashboard/layout.tsx`, add `full_platform_access` to the existing publishers query (already fetches publisher data for credits/lens):

```typescript
const { data: publisher } = await supabase
  .from('publishers')
  .select('*, full_platform_access')
  .eq('id', user.id)
  .single()

const isUnlocked = publisher?.full_platform_access ?? false
```

2. Pass `isUnlocked` to `DashboardNav` → `NavSheetContent`.

3. In `NavSheetContent.tsx`, filter `navItems`:

```typescript
const HACKATHON_NAV_HREFS = new Set([
  '/dashboard/ai-videos',
  '/dashboard/ai-images',
  '/dashboard/settings',  // NEW: must be added to navItems
])

const visibleItems = isUnlocked
  ? navItems
  : navItems.filter(item => HACKATHON_NAV_HREFS.has(item.href))
```

**Note — Gap from SpecFlow:** Settings is NOT currently in `navItems`. Must add:

```typescript
{ label: 'Settings', href: '/dashboard/settings', icon: Settings },
```

**Help card:** Already rendered separately at the bottom of `NavSheetContent.tsx`. No change needed — it remains visible for all users.

### Task 3: Server-Side Route Guards for Gated Pages

**File:** `src/app/dashboard/layout.tsx`

**Problem:** Hiding sidebar items is cosmetic. Users can type `/dashboard/create` directly. Without server-side enforcement, "zero exposure to unstable features" (success criteria) is not met.

**Implementation — Allowlist approach in layout guard:**

Use an allowlist (not blocklist) so that any new routes added later are gated by default.

In `dashboard/layout.tsx`, after determining `isUnlocked`:

```typescript
import { redirect } from 'next/navigation'

const ALLOWED_ROUTES_FOR_GATED_USERS = [
  '/dashboard/ai-videos',
  '/dashboard/ai-images',
  '/dashboard/settings',
  '/dashboard/help',
]

// Get pathname — layout receives this from the URL segment context
// Option A: Use next/headers to read x-invoke-path (set by Next.js internals)
// Option B: If unavailable, derive from the matched route segments
// Option C (fallback): Add a lightweight middleware.ts that sets the header
const headersList = await headers()
const pathname = headersList.get('x-invoke-path') || ''

if (!isUnlocked && !ALLOWED_ROUTES_FOR_GATED_USERS.some(r => pathname === r || pathname.startsWith(r + '/'))) {
  redirect('/dashboard/ai-videos')
}
```

**Pathname retrieval caveat:** Next.js layouts don't always expose the full pathname via `headers()`. During implementation, verify that `x-invoke-path` is available. If not, the fallback is to add a minimal `middleware.ts` that sets a custom header:

```typescript
// middleware.ts (only if x-invoke-path is unavailable)
import { NextResponse } from 'next/server'
export function middleware(request: Request) {
  const response = NextResponse.next()
  response.headers.set('x-pathname', new URL(request.url).pathname)
  return response
}
export const config = { matcher: '/dashboard/:path*' }
```

**Why allowlist over blocklist:** New routes are gated by default. No risk of forgetting to add a new feature to the blocklist.

**Redirect behavior:** Silent redirect to `/dashboard/ai-videos`. No error message — avoids confusing hackathon users.

### Task 4: Auth Callback Redirect to AI Videos

**Files:**
- `src/app/auth/callback/route.ts` (line 7)
- `src/app/auth/sign-up/page.tsx` (line ~88)
- `src/app/auth/login/page.tsx` (if it has a redirect)

**Current:**
```typescript
const nextParam = searchParams.get('next') ?? '/dashboard'
```

**Change:** Default redirect to `/dashboard/ai-videos` for all new sign-ups. The layout route guard (Task 3) handles the rest — if a whitelisted user lands on `/dashboard/ai-videos`, they see the full sidebar and can navigate freely. If a non-whitelisted user somehow reaches `/dashboard`, the guard redirects them.

```typescript
const nextParam = searchParams.get('next') ?? '/dashboard/ai-videos'
```

**Why not query whitelist status here:** Adding a DB query to the auth callback slows the critical path during 619 concurrent sign-ups. Whitelisted users land on `/dashboard/ai-videos` but see the full sidebar and can navigate to `/dashboard` from there. This is acceptable.

**Also update:** `src/app/auth/sign-up/page.tsx` (line ~88) — change `router.push('/dashboard')` to `router.push('/dashboard/ai-videos')`.

### Task 5: Welcome Overlay on AI Videos Page

**Files:**
- New component: `src/components/ai-videos/HackathonWelcomeOverlay.tsx`
- `src/app/dashboard/ai-videos/page.tsx` — render overlay conditionally

**Content — use exact theme names and prizes from landing page (https://hackathon.a47media.com/):**

> **Welcome to SEEDANCE**
> Your mission: Create a short AI video in one of three categories.
>
> **AI News Anchor** — Create realistic AI-generated news anchors delivering headlines. *RM 2,000 prize*
>
> **Social Media Brand Avatar** — Design AI avatars for TikTok or Instagram Reels. *RM 2,000 prize*
>
> **AI Explainer** — Produce educational explainer videos using AI. *RM 2,000 prize*
>
> You have **240 credits** to play with. Let's go!
>
> [Start Creating →]

**Implementation:**

```typescript
// HackathonWelcomeOverlay.tsx
'use client'

import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useState, useEffect } from 'react'

const STORAGE_KEY = 'hackathon_welcome_dismissed_v1'

export function HackathonWelcomeOverlay() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!localStorage.getItem(STORAGE_KEY)) {
      setOpen(true)
    }
  }, [])

  const handleDismiss = () => {
    localStorage.setItem(STORAGE_KEY, 'true')
    setOpen(false)
  }

  // Render Dialog with themes, prizes, credit balance, CTA
}
```

**Dismissal persistence:** `localStorage`. Rationale:
- Hackathon is in-person on personal devices — shared computer risk is low
- Avoids a DB write during the 619-user surge
- If overlay reappears (cleared storage), it's a minor nuisance, not a blocker
- Pattern matches existing `GalleryViewToggle.tsx` localStorage usage

**Conditional rendering:** Only render the overlay for non-whitelisted users (pass `isUnlocked` as prop from the layout). Existing full-access users don't need to see the hackathon welcome.

### Task 6: Tiered Credit Pricing for Content Outputs

**Files:**
- `src/app/api/runs/[id]/content/route.ts` (lines 229-242)
- `src/app/api/runs/[id]/content/refine/route.ts`
- New: `src/lib/credits/content-costs.ts`

**Current state:** Both routes call `deduct_credit` (singular) RPC — always deducts exactly 1 credit regardless of format.

**Implementation:**

1. Create a cost lookup:

```typescript
// src/lib/credits/content-costs.ts
export const CONTENT_CREDIT_COSTS: Record<string, number> = {
  text: 1,
  graphic: 5,
  carousel: 5,
  audio: 10,
  video: 30,
}

export function getContentCreditCost(formatType: string): number {
  return CONTENT_CREDIT_COSTS[formatType] ?? 1  // fallback to 1 for unknown types
}
```

2. In `runs/[id]/content/route.ts`, replace `deduct_credit` with `deduct_credits`:

```typescript
import { getContentCreditCost } from '@/lib/credits/content-costs'

const creditCost = getContentCreditCost(format.type)  // type from the format spec

const { data: deductResult, error: deductError } = await serviceClient.rpc('deduct_credits', {
  p_publisher_id: run.publisher_id,
  p_amount: creditCost,
  p_description: `Content generation: ${format.spec_name} (${creditCost} credits)`,
  p_related_id: runId,
})
```

3. Update the error message to reflect variable cost:
```typescript
{ error: `Insufficient credits. You need ${creditCost} credits to generate ${format.spec_name}.` }
```

4. Update refund logic in the same route to refund the correct amount (not just 1).

5. Apply same pattern to `runs/[id]/content/refine/route.ts`.

6. Update `Step6GenerateContent.tsx` client-side copy (line ~848) from "1 credit per generation" to show the actual cost per format.

**Key decision:** Use the existing `deduct_credits` variable-amount RPC (already used by AI Videos). Do NOT create a new RPC — the existing one handles atomic balance check, deduction, and transaction logging.

**Implementation note:** The lookup keys (`text`, `graphic`, `carousel`, `audio`, `video`) must match the actual `format.type` values stored in the database. Verify the exact field name and values during implementation — they may differ (e.g., `article` vs `text`, `infographic` vs `graphic`).

### Task 7: AI Image Credit Deduction

**File:** `src/app/api/ai-images/route.ts`

**Current state:** AI Images have ZERO credit deduction. Rate-limited only (20/day + 4 concurrent). No balance check, no deduction, no refund path.

**Implementation — follow the AI Videos pattern:**

1. After auth/validation, before submitting to BytePlus:

```typescript
const batchCount = validatedCount  // number of images in this request
const creditCost = batchCount      // 1 credit per image

const { data: deductResult, error: deductError } = await serviceClient.rpc('deduct_credits', {
  p_publisher_id: user.id,
  p_amount: creditCost,
  p_description: `AI Image generation: ${batchCount} image(s)`,
  p_related_id: null,
})

if (deductError) {
  return NextResponse.json(
    { error: `Insufficient credits. You need ${creditCost} credits to generate ${batchCount} image(s).` },
    { status: 402 }
  )
}
```

2. Add refund-on-failure in the catch/error path:

```typescript
// If BytePlus submission fails, refund
await serviceClient.rpc('refund_credits', {
  p_publisher_id: user.id,
  p_amount: creditCost,
  p_description: `AI Image refund: generation failed`,
  p_related_id: null,
  p_video_gen_id: null,
})
```

**Note:** The `refund_credits` RPC has an idempotency guard using `p_video_gen_id` (checks `credits_refunded` on `ai_video_generations`). For images, passing `null` for `p_video_gen_id` may bypass the guard or error. **Must test before hackathon.** If it errors on null, create a simpler `refund_image_credits` RPC without the idempotency guard.

### Task 8: Remove Daily Rate Limit on AI Images

**File:** `src/app/api/ai-images/route.ts` (lines 186-223)

**Current:** `MAX_DAILY_GENERATIONS` enforced at 20/day per user.

**Change:** Remove the daily rate limit check entirely. Credits are the natural rate limiter (see origin: R12). Keep `MAX_USER_CONCURRENT` at 4.

Remove:
- The 24-hour usage query
- The `MAX_DAILY_GENERATIONS` constant/import
- The 429 response for daily limit exceeded
- Any client-side "X remaining" display

Keep:
- `MAX_USER_CONCURRENT` (4) check
- The concurrency 429 response

### Task 9: Low-Credit Nudge Banner

**Files:**
- New component: `src/components/shared/LowCreditBanner.tsx`
- `src/app/dashboard/ai-videos/page.tsx`
- `src/app/dashboard/ai-images/page.tsx`

**Implementation:**

```typescript
// LowCreditBanner.tsx
'use client'

const LOW_CREDIT_THRESHOLD = 20

export function LowCreditBanner({ creditBalance }: { creditBalance: number }) {
  if (creditBalance >= LOW_CREDIT_THRESHOLD) return null

  return (
    <div className="bg-primary/10 border border-primary/20 rounded-[4px] px-4 py-3 flex items-center justify-between">
      <p className="text-sm text-foreground">
        Running low on credits? Get more to keep creating.
      </p>
      <a href="/dashboard/settings?tab=billing" className="text-sm font-medium text-primary hover:underline">
        Buy Credits
      </a>
    </div>
  )
}
```

**Stale balance problem:** The server-rendered layout balance goes stale after generations. Solution: the AI Videos and AI Images API responses already return credit info. Update client-side state from these responses and pass to the banner. Use a shared React context or prop drilling from the page component.

**Pragmatic approach for hackathon:** Even if the banner lags by one generation, it still appears. The billing tab in the sidebar is always accessible. This is a "nice to have" polish, not a blocker.

---

## System-Wide Impact

### Interaction Graph

- Auth callback → redirect to `/dashboard/ai-videos` → welcome overlay (non-whitelisted only)
- Dashboard layout → publisher query (+ `full_platform_access`) → sidebar filtering → route guard
- Content API routes → `deduct_credits` RPC (variable amount) → credit transaction log
- AI Images API route → `deduct_credits` RPC (new) → credit transaction log
- AI Images API route → remove daily rate limit check

### Error Propagation

- Credit deduction failure → 402 response → client shows "Insufficient credits" toast (existing pattern)
- Refund failure (AI Images) → credits lost. Mitigation: log refund failures for manual correction. Same risk exists today for AI Videos.
- Publisher query failure → `isUnlocked` defaults to `false` → user sees simplified sidebar (safe default)

### State Lifecycle Risks

- **Race on credit auto-init:** 619 concurrent `upsert` calls. The `onConflict: 'publisher_id', ignoreDuplicates: true` handles this at the Postgres level. PgBouncer should be enabled per prior brainstorm.
- **Whitelist + route guard consistency:** Layout is server-rendered, so `isUnlocked` is always fresh on navigation. No stale state risk.

---

## Acceptance Criteria

### Functional

- [ ] Existing users have `full_platform_access = true` after migration
- [ ] New sign-ups have `full_platform_access = false` by default
- [ ] Non-whitelisted users see only: AI Videos, AI Images, Settings, Help in the sidebar
- [ ] Non-whitelisted users who navigate directly to `/dashboard/create` (or other gated routes) are silently redirected to `/dashboard/ai-videos`
- [ ] Non-whitelisted users who navigate to `/dashboard` are redirected to `/dashboard/ai-videos`
- [ ] Whitelisted users (`full_platform_access = true`) see the full sidebar and can access all routes
- [ ] New sign-ups redirect to `/dashboard/ai-videos` (not `/dashboard`)
- [ ] Welcome overlay appears once on first visit to AI Videos for non-whitelisted users, showing exact landing page theme names + RM 2,000 prizes + 240 credits
- [ ] Welcome overlay does not appear after dismissal (localStorage persisted)
- [ ] Welcome overlay does not appear for whitelisted users
- [ ] Content outputs deduct correct credits: text=1, graphic/carousel=5, audio=10, video=30
- [ ] AI image generation deducts 1 credit per image
- [ ] AI image generation has no daily rate limit (max 4 concurrent unchanged)
- [ ] Low-credit banner appears when balance < 20 on AI Videos and AI Images pages
- [ ] Credit deduction failure returns 402 with clear error message showing required credits
- [ ] A47 team can whitelist users via SQL in Supabase Dashboard

### Non-Functional

- [ ] Auth callback redirect adds zero additional DB queries
- [ ] 619 concurrent sign-ups do not cause connection pool exhaustion
- [ ] All credit operations remain atomic (RPC-based, no check-then-update)

---

## Implementation Order (Recommended)

Priority is: **what must be done before March 28** vs. what can come after.

### Must-Have for Hackathon Day (March 23–27)

| # | Task | Effort | Risk |
|---|------|--------|------|
| 1 | DB migration: `full_platform_access` column (existing=true, new=false) | 15 min | Low |
| 2 | Sidebar conditional rendering + add Settings nav item | 1–2 hr | Medium |
| 3 | Server-side route guards (allowlist approach) | 30 min | Low |
| 4 | Auth callback redirect to `/dashboard/ai-videos` | 30 min | Low |
| 5 | Welcome overlay with exact landing page themes + prizes | 1–2 hr | Low |
| 7 | AI Image credit deduction (1 credit/image) | 1 hr | Medium |
| 8 | Remove AI Image daily rate limit | 15 min | Low |

### Should-Have for Hackathon Day

| # | Task | Effort | Risk |
|---|------|--------|------|
| 9 | Low-credit nudge banner | 1 hr | Low |
| 6 | Tiered content credit pricing (text=1, graphic=5, audio=10, video=30) | 1–2 hr | Medium |

**Note on Task 6 (tiered pricing):** Hackathon users are gated away from `/create`, so tiered pricing only affects existing full-platform users and whitelisted users. Still important to ship before hackathon since the requirement is "effective immediately" (see origin: R10), but lower blast radius if delayed by a day.

### De-Prioritized (Manual When Ready)

- **Full platform unlock for all users** — When ready, run: `UPDATE publishers SET full_platform_access = true;`
- **Credit expiry** — Handle manually via Supabase when needed. No automated mechanism required for now.

---

## Dependencies & Risks

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| `refund_credits` RPC fails for AI Images (null `p_video_gen_id`) | Medium | Test before hackathon. If guard errors on null, create a simpler `refund_image_credits` RPC without the idempotency guard. |
| 619 concurrent credit auto-inits overwhelm Supabase | Low | `upsert` with `ignoreDuplicates` is handled at Postgres level. PgBouncer should be enabled per prior brainstorm. |
| User bypasses sidebar gating via direct URL | Low (with route guard) | Task 3 adds server-side enforcement via allowlist. Without it, risk is high. |
| Email confirmation blocks email/password sign-ups | Medium | Verify Supabase auth settings. Disable email confirmation or guide all users to Google OAuth at the hackathon. |
| Pathname not available in layout for route guard | Medium | Test `x-invoke-path` header first. Fallback: add minimal `middleware.ts` that sets `x-pathname` header (see Task 3). |

---

## Sources & References

### Origin

- **Origin document:** [docs/brainstorms/2026-03-23-hackathon-launch-strategy-requirements.md](docs/brainstorms/2026-03-23-hackathon-launch-strategy-requirements.md) — Key decisions: direct-to-creation flow, manual whitelist, tiered credit pricing, AI image credit deduction + rate limit removal.

### External References

- **Hackathon landing page:** https://hackathon.a47media.com/ — Theme names, prizes (RM 2,000 each), schedule (10:30–17:15)

### Internal References

- Sidebar nav items: `src/components/dashboard/NavSheetContent.tsx:21-31`
- Auth callback redirect: `src/app/auth/callback/route.ts:7`
- Content credit deduction: `src/app/api/runs/[id]/content/route.ts:229-242`
- AI Images API (no credits): `src/app/api/ai-images/route.ts:186-223`
- AI Videos credit pattern: `src/app/api/ai-videos/route.ts` (deduct_credits + refund_credits)
- Credit constants: `src/lib/credits/constants.ts`
- Publisher type: `src/types/database.ts:1-16`
- Dashboard layout: `src/app/dashboard/layout.tsx`
- localStorage pattern: `src/components/shared/GalleryViewToggle.tsx`
- Modal pattern: `src/components/settings/SocialConnectModal.tsx`

### Related Brainstorms

- `docs/brainstorms/2026-03-11-hackathon-load-scaling-brainstorm.md`
- `docs/brainstorms/2026-03-12-hackathon-scaling-risks-brainstorm.md`
- `docs/brainstorms/2026-03-17-hackathon-security-hardening-brainstorm.md`
- `docs/brainstorms/2026-03-12-ai-video-credits-system-brainstorm.md`
- `docs/brainstorms/2026-03-12-stripe-credit-purchase-brainstorm.md`
