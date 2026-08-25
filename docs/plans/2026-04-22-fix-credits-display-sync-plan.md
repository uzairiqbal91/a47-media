---
title: Fix Credits Display Sync Across Dashboard
type: fix
status: completed
date: 2026-04-22
origin: docs/brainstorms/2026-04-22-credits-display-sync-brainstorm.md
deepened: 2026-04-22
---

# Fix Credits Display Sync Across Dashboard

## Enhancement Summary

**Deepened on:** 2026-04-22
**Sections enhanced:** all — rewrite after 10 parallel reviews (architecture, security, performance, data-integrity, simplicity, TypeScript, pattern-consistency, framework-docs, hardening, learnings)

### Key Improvements After Review

1. **Scope widened** to include `MissionControlHeader` (`/mission-control`) — same bug, trivial to fix in the same PR by wrapping Mission Control's layout in the same Provider. Workspace pages (`/w/[workspaceId]/*`) confirmed to not display credits, so stay out of scope.
2. **Simplifications** — dropped four speculative pieces: (a) `lastSeenUpdatedAtRef` monotonic guard (Realtime delivers WAL-ordered events per channel; no need), (b) `isConnected` from public context (no consumer), (c) `REPLICA IDENTITY FULL` on `credits` (Supabase DEFAULT already delivers full `payload.new` on UPDATEs — confirmed via framework docs), (d) the `focus` listener (`visibilitychange` alone covers every case Chrome fires `focus` on).
3. **API enrichment removed** — the planned `newBalance` return on `/api/ai-videos` was dead code once Realtime is the primary source. Do not change `api/ai-videos/route.ts`.
4. **TypeScript tightened** — replace the `payload.new as {...}` cast with `RealtimePostgresUpdatePayload<Database['public']['Tables']['credits']['Row']>`. Memoize the browser Supabase client to avoid resubscribe-on-rerender.
5. **Provider directory corrected** — `src/components/providers/` does not exist in this codebase. Match the `WorkspaceProvider` precedent (`src/components/workspace/WorkspaceProvider.tsx`): create at `src/components/credits/CreditBalanceProvider.tsx`.
6. **Refresh debouncing + in-flight guard** — on rapid `visibilitychange` storms (Cmd-Tab), avoid hammering `/api/credits`. Debounce 500ms with a `fetchingRef` guard.
7. **Migration simplified + rollback documented** — idempotent `ADD TABLE` only, no `REPLICA IDENTITY` change, inline rollback SQL as comment, `COMMENT ON TABLE credits` warning that the table is Realtime-published (any future sensitive column would leak to the owning browser).
8. **Hardening** — null-state UI contract per surface; `Intl.NumberFormat` for balance rendering; pluralized `+N credit/credits` copy in BillingTab; error boundary around Provider; clamp `Math.max(0, balance)` at render; `SIGNED_OUT` and `/api/credits` 401 handling.
9. **Operational ordering** — apply migration first, then deploy app code (minimizes window where Realtime channel opens but events aren't published).

### New Considerations Discovered

- **Supabase `REPLICA IDENTITY DEFAULT` already includes the full new row** on UPDATE events (only OLD is truncated to PK). Framework docs research confirmed this; the original plan's `REPLICA IDENTITY FULL` was cargo-culted from older docs.
- **Realtime's replication slot is shared**: a slow/stuck subscriber anywhere in the project can crash the slot and *drop buffered events*. Mandatory reconcile-on-`SUBSCRIBED` via REST fetch is non-optional in production — documented as the primary safety net.
- **`setAuth()` is idempotent and does not require resubscribing** existing channels — it refreshes the RLS policy cache on the open socket. But call it from `onAuthStateChange('TOKEN_REFRESHED')`, not on every render.
- **Channel-per-connection hard cap is 100**. Not a concern here (we only open one) but belongs in the future-consumer checklist.
- **`credit_balance_ceiling` CHECK (≤ 100,000)**: means the header can render 6 digits. Use `Intl.NumberFormat` and `tabular-nums` to prevent layout shift.

---

## Overview

The user's credit balance is shown in four places (dashboard header, AI Videos studio, Settings → Billing hero, Mission Control header) and they drift out of sync during normal use. This plan replaces the independent fetches with a single shared `CreditBalanceProvider`, backed by a **Supabase Realtime subscription on the user's `credits` row**, mounted in both the `/dashboard` layout and the `/mission-control` layout. All displays read from the provider's hook, so any change — deduct, refund, purchase, admin adjustment — propagates to every display in every open tab within ~200ms.

## Problem Statement

**Observed** (screenshots 2026-04-22):

| Display | Value | File |
|---|---|---|
| Top bar | 85 | `src/components/dashboard/DashboardHeader.tsx:186` |
| AI Videos | 55 | `src/components/ai-videos/AiVideoStudio.tsx:344` |
| Settings | 25 | `src/components/settings/BillingTab.tsx:176-180` |

**True balance:** 25 (Settings was freshly navigated to; it fetched on load).

**Why they drift:**

1. Each display reads credits from a **separate server-side fetch** — `layout.tsx:27`, `ai-videos/page.tsx:30`, `settings/page.tsx` — with no shared state.
2. `AiVideoStudio` applies an **optimistic local deduction** (`AiVideoStudio.tsx:200-205`) that never reconciles with the server; the `deduct_credits` RPC's return value is discarded at `api/ai-videos/route.ts:395`.
3. The header's `creditBalance` prop is a frozen snapshot; it never refetches after the initial layout render.
4. `BillingTab` has a 15-second poll loop but only on the Stripe post-purchase redirect — useless for every other credit-spending action.
5. Refunds triggered by BytePlus/DashScope webhooks and the reupload cron update the `credits` row silently; no UI surface hears about it until the user reloads.
6. `MissionControlHeader` (`/mission-control`) has the same problem — its own fetch in `mission-control/layout.tsx:23-30`, no live updates.

**Impact:** Users cannot trust any credit number they see. A user at 25 real credits might attempt a generation that the header says (falsely) is affordable, hit a 402, and blame the app.

## Proposed Solution

Introduce `CreditBalanceProvider` — a client-side React Context mounted inside both the `/dashboard` layout and the `/mission-control` layout. It:

1. **Hydrates** with `initialBalance` from the server layout (no flash of `—`).
2. **Subscribes** to `postgres_changes` on `public.credits` with `filter: publisher_id=eq.<uuid>`. Each row update pushes the new balance into context state.
3. **Reconciles on subscribe** — after `status === 'SUBSCRIBED'`, if the initial balance is stale (no initial value OR the layout fetch was >2s ago), fetches `/api/credits` once to catch writes that landed between RSC render and websocket open. Silent no-op otherwise.
4. **Rebinds auth on token refresh** via `onAuthStateChange('TOKEN_REFRESHED')` → `supabase.realtime.setAuth(newToken)`. Also tears the channel down on `SIGNED_OUT`.
5. **Refetches on `visibilitychange`** as a safety net against dropped sockets on sleep/network flap. Debounced to 500ms with an in-flight guard.
6. **Exposes** `{ balance, refresh }` via `useCreditBalance()`. `isConnected` is tracked internally for logging only, not exposed.

All display components rewritten to read from `useCreditBalance()`. Optimistic deduction in `AiVideoStudio` is removed — Realtime is the authoritative source. BillingTab's Stripe-success poll is removed — Realtime covers it. The `AnimatedCreditCounter` celebration animation is rewired to fire on any balance increase via a `useEffect` watching context balance.

### Why Realtime as the single source (not API response)

The brainstorm considered returning `newBalance` from `deduct_credits` and calling `setBalance` directly from the API response. Analysis during planning (SpecFlow) showed this introduces a cross-tab race: Tab A's API response can arrive *after* Tab B's Realtime event, overwriting truth with a stale number. Making Realtime the sole source eliminates the race — the WAL serializes writes, each event carries the committed balance in commit order to every subscribed channel. The `/api/ai-videos` response doesn't need to include the balance; we don't add the API enrichment.

## Technical Approach

### Architecture

```
┌── dashboard/layout.tsx (RSC)     ┌── mission-control/layout.tsx (RSC)
│   fetches initial balance        │   fetches initial balance
│                                  │
│   <CreditBalanceProvider         │   <CreditBalanceProvider
│       userId={user.id}           │       userId={user.id}
│       initialBalance={bal}>      │       initialBalance={bal}>
│     <DashboardHeader />          │     <MissionControlHeader />
│     <main>{children}</main>      │     <main>{children}</main>
│   </CreditBalanceProvider>       │   </CreditBalanceProvider>
└──────────────────────────────────┴────────────────────────────────
                         │
                         ▼
              Supabase Realtime channel
              topic: `credits:<userId>`  (distinct per tab instance)
                         │
                         ▼
              ON postgres_changes(UPDATE, public.credits)
              filter: publisher_id=eq.<userId>
                         │
                         ▼
                  setBalance(payload.new.balance)
```

### Files Affected

| File | Change | Reason |
|------|--------|--------|
| `src/components/credits/CreditBalanceProvider.tsx` | **New.** Client component. Context + hook + subscription lifecycle. | Single source of truth. Colocated under `components/credits/` — matches `WorkspaceProvider` precedent. |
| `src/components/credits/CreditBalanceErrorBoundary.tsx` | **New.** Wraps Provider; falls back to `balance: null` context on crash. | Don't white-screen the dashboard if the Provider throws. |
| `src/app/dashboard/layout.tsx` | Wrap `<DashboardHeader>` + `<main>` in `<CreditBalanceErrorBoundary><CreditBalanceProvider>`. Drop the `creditBalance` prop plumbing to `DashboardHeader`. | Provider scope covers every `/dashboard/*` page. |
| `src/app/mission-control/layout.tsx` | Same wrap + prop cleanup. | Include Mission Control in scope (architect's recommendation; 4-line change). |
| `src/components/dashboard/DashboardHeader.tsx` | Drop `creditBalance` prop; read from `useCreditBalance()`. Render via `Intl.NumberFormat(navigator.language).format(balance)`. | Live updates + i18n-ready. |
| `src/components/mission-control/MissionControlHeader.tsx` | Drop `creditBalance` prop; read from hook. Same `Intl.NumberFormat`. | Same fix, same place. |
| `src/components/ai-videos/AiVideoStudio.tsx` | Remove `displayCredits` state + optimistic deduction (lines 52, 200-205, 344). Read from hook. | Kill the stale optimistic number. |
| `src/app/dashboard/ai-videos/page.tsx` | Remove the `credits` fetch (lines 29-33) + `creditBalance` prop. | Layout is the only credit fetcher. |
| `src/components/shared/LowCreditBanner.tsx` | Read balance from hook instead of prop. | Same data, live. |
| `src/components/settings/BillingTab.tsx` | Remove `initialBalance` prop + Stripe-success poll (lines 36-64) + `fetchTransactions` poll dependency. Read from hook. Rewire celebration animation to `useEffect` watching context balance. Pluralize celebration copy. | Realtime replaces the 15s poll; animation still fires on any balance-up event. |
| `src/app/dashboard/settings/page.tsx` | Remove the `credits` fetch + `initialBalance` prop. | Deduplicate. |
| `supabase/migrations/20260422_enable_credits_realtime.sql` | **New.** `ALTER PUBLICATION supabase_realtime ADD TABLE public.credits;` (idempotent) + `COMMENT ON TABLE` warning. Rollback SQL as comment. | Realtime emits nothing until the table is in the publication. |
| `CLAUDE.md` (Critical Gotchas → Database) | Add one line: "`credits` is in `supabase_realtime` publication — no sensitive columns may be added without dropping realtime first." | Prevent future accidental PII leak via WAL. |
| `docs/solutions/ui-issues/credit-display-sync-via-realtime.md` | **New.** Checklist-style learning for the next Realtime consumer: (1) SUBSCRIBED-reconcile fetch, (2) TOKEN_REFRESHED re-auth, (3) visibilitychange refetch, (4) StrictMode `removeChannel` cleanup, (5) publication migration. | Institutional knowledge for next time. |

No changes to `src/app/api/ai-videos/route.ts` — the proposed `newBalance` enrichment was dropped as dead code. No changes to `supabase/migrations/` beyond the new publication migration.

### Implementation Phases

#### Phase 1: Infrastructure (Migration + Provider + Error Boundary)

**Migration**: `supabase/migrations/20260422_enable_credits_realtime.sql`

```sql
-- =============================================================
-- Enable Realtime on public.credits so the browser can subscribe
-- to postgres_changes on the user's own row.
--
-- REPLICA IDENTITY DEFAULT is sufficient — Supabase delivers the
-- full payload.new on UPDATE events; only payload.old is truncated
-- to the primary key, which we don't need.
--
-- Rollback:
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.credits;
-- =============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'credits'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.credits;
  END IF;
END$$;

COMMENT ON TABLE public.credits IS
  'Realtime-published via supabase_realtime. Every column in the new row is shipped to the owning browser session on UPDATE. Do NOT add columns containing sensitive data (stripe_customer_id, admin_note, fraud_flag, etc.) without first dropping the table from the publication.';
```

**Apply via Supabase MCP** (`mcp__supabase__apply_migration`) against `a47-news-neon`.

**Verification SQL:**
```sql
-- Confirm publication membership
SELECT * FROM pg_publication_tables WHERE tablename = 'credits';
-- Confirm SELECT policy still exists (prerequisite for Realtime delivery)
SELECT policyname FROM pg_policies WHERE tablename = 'credits';
```

**Deploy ordering:** migration first, then app code. If the app code ships first, subscriptions succeed but deliver zero events until the migration runs — users see stale values until a focus event triggers the reconcile fetch.

**New file**: `src/components/credits/CreditBalanceProvider.tsx`

```tsx
'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { RealtimePostgresUpdatePayload } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/types/database'

type CreditsRow = Database['public']['Tables']['credits']['Row']

type Ctx = {
  balance: number | null
  refresh: () => Promise<void>
}

const CreditBalanceContext = createContext<Ctx | null>(null)

const REFRESH_DEBOUNCE_MS = 500
const INITIAL_VALUE_FRESHNESS_MS = 2000

export function CreditBalanceProvider({
  userId,
  initialBalance,
  children,
}: {
  userId: string
  initialBalance: number | null
  children: React.ReactNode
}) {
  const [balance, setBalance] = useState<number | null>(initialBalance)
  const supabase = useMemo(() => createClient(), [])
  const mountedAtRef = useRef(Date.now())
  const fetchingRef = useRef(false)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const doRefresh = useCallback(async () => {
    if (fetchingRef.current) return
    fetchingRef.current = true
    try {
      const res = await fetch('/api/credits', { cache: 'no-store' })
      if (res.status === 401) {
        // Auth gone — let the app's auth guard redirect on next navigation.
        return
      }
      if (!res.ok) return
      const data = (await res.json()) as { balance?: number }
      if (typeof data.balance === 'number') setBalance(data.balance)
    } catch {
      // Silent: next Realtime event or visibility change will reconcile
    } finally {
      fetchingRef.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    return new Promise<void>((resolve) => {
      debounceTimerRef.current = setTimeout(async () => {
        await doRefresh()
        resolve()
      }, REFRESH_DEBOUNCE_MS)
    })
  }, [doRefresh])

  // Realtime subscription — one channel per user per tab, cleaned up on unmount.
  useEffect(() => {
    const channel = supabase
      .channel(`credits:${userId}`)
      .on<CreditsRow>(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'credits',
          filter: `publisher_id=eq.${userId}`,
        },
        (payload: RealtimePostgresUpdatePayload<CreditsRow>) => {
          const next = payload.new.balance
          if (typeof next === 'number') setBalance(next)
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          // Reconcile any writes that landed between RSC render and socket open.
          const isStale =
            initialBalance === null ||
            Date.now() - mountedAtRef.current > INITIAL_VALUE_FRESHNESS_MS
          if (isStale) void doRefresh()
        }
      })

    // Handle JWT refresh + sign-out on the same socket.
    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        supabase.realtime.setAuth(session.access_token)
      } else if (event === 'SIGNED_OUT') {
        supabase.removeChannel(channel)
        setBalance(null)
      }
    })

    return () => {
      supabase.removeChannel(channel)
      authSub.subscription.unsubscribe()
    }
  }, [userId, supabase, initialBalance, doRefresh])

  // Refetch on tab visible — catches sleep/wake and dropped sockets.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    }
  }, [refresh])

  return (
    <CreditBalanceContext.Provider value={{ balance, refresh }}>
      {children}
    </CreditBalanceContext.Provider>
  )
}

export function useCreditBalance() {
  const ctx = useContext(CreditBalanceContext)
  if (!ctx) throw new Error('useCreditBalance must be used within CreditBalanceProvider')
  return ctx
}
```

**New file**: `src/components/credits/CreditBalanceErrorBoundary.tsx`

Classical React error boundary that wraps the Provider. If the Provider's effects crash, render children with a minimal null-balance fallback context so the dashboard continues to function without live credits. Log the error to the console (or Sentry if installed).

**Layout wiring**: `src/app/dashboard/layout.tsx` and `src/app/mission-control/layout.tsx` both wrap their content in `<CreditBalanceErrorBoundary><CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>...`. Drop the `creditBalance` prop that was previously passed to `DashboardHeader` / `MissionControlHeader`.

#### Phase 2: Display Component Migration

**Null-state UI contract** (applied uniformly):

| Surface | When `balance === null` |
|---|---|
| `DashboardHeader` | em-dash `—` with `aria-label="Credits loading"` (existing behavior) |
| `MissionControlHeader` | em-dash `—` same pattern |
| `AiVideoStudio` "X credits" pill | skeleton div matching the 3-digit width — do **not** render `0` (would falsely imply insufficient credits) |
| `BillingTab` hero | skeleton for the number; keep "Credits Available" label to reserve layout height |
| `LowCreditBanner` | render `null` (avoid false-positive low warning) |

**Rendering**: use `Intl.NumberFormat(navigator.language || 'en-US').format(balance)` and Tailwind `tabular-nums`. Clamp with `Math.max(0, balance)` at the render layer (a negative balance would signal a bug; render as 0 but log).

**`DashboardHeader.tsx` / `MissionControlHeader.tsx`** — replace `creditBalance` prop read with hook:

```tsx
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
// ...
const { balance } = useCreditBalance()
// Replace raw `{creditBalance ?? '—'}` with formatted display (see above).
// Remove `creditBalance` from Props.
```

**`AiVideoStudio.tsx`** — delete lines 52, 199-205, update 341-346:

```tsx
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
// Remove `const [displayCredits, setDisplayCredits] = useState(...)` (line 52)
// Remove `creditBalance` from AiVideoStudioProps
// Remove the optimistic block at lines 199-205 entirely

const { balance } = useCreditBalance()
// At line 341: render using the hook's balance + Intl.NumberFormat
```

**`BillingTab.tsx`** — remove `initialBalance` prop + Stripe-success poll (lines 36-64), rewire animation:

```tsx
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'

export function BillingTab() {
  const { balance } = useCreditBalance()
  const [shouldAnimateCounter, setShouldAnimateCounter] = useState(false)
  const [celebrationCredits, setCelebrationCredits] = useState<number | null>(null)
  const previousBalanceRef = useRef<number | null>(null)

  // Fire animation whenever balance increases (Stripe, admin grant, refund)
  useEffect(() => {
    if (balance === null) return
    const prev = previousBalanceRef.current
    if (prev !== null && balance > prev) {
      setCelebrationCredits(balance - prev)
      setShouldAnimateCounter(true)
    }
    previousBalanceRef.current = balance
  }, [balance])

  // Keep the success/cancel toast behavior; drop the poll.
  useEffect(() => {
    const success = searchParams.get('success')
    const cancelled = searchParams.get('cancelled')
    if (success === 'true') {
      router.replace('/dashboard/settings?tab=billing')
      fetchTransactions() // balance comes from Realtime; only refresh tx history
    } else if (cancelled === 'true') {
      toast('Purchase cancelled. No charges were made.')
      router.replace('/dashboard/settings?tab=billing')
    }
  }, [searchParams, router])

  // Pluralize celebration copy
  const celebrationCopy = celebrationCredits
    ? `Powered up! +${Intl.NumberFormat().format(celebrationCredits)} ${celebrationCredits === 1 ? 'credit' : 'credits'}`
    : null
  // ...
}
```

**`LowCreditBanner.tsx`** — read from hook; render `null` when balance is null.

**Page files** — `ai-videos/page.tsx` and `settings/page.tsx`: remove the `credits` server fetches; remove the `creditBalance` / `initialBalance` props passed to children.

#### Phase 3: Testing + Documentation

**Manual smoke tests** (capture screenshots for the PR):

1. **Cross-tab sync**: Open `/dashboard` in two tabs. Submit a video in Tab A. Tab B's header updates within 1 second without any user action.
2. **Webhook refund**: Submit a video that fails. Header deducts on submit, refunds within ~30s when the webhook fires. No navigation required.
3. **Stripe purchase**: Click "Buy Credits" → complete Stripe → redirect back. BillingTab animation fires when the webhook lands and Realtime pushes the new balance; the header also updates.
4. **Sleep + wake**: Sleep the laptop with a dashboard tab open. Wake 30+ minutes later, focus the tab. Provider refetches `/api/credits` and shows the correct balance even if the socket was killed.
5. **Token refresh**: With a tab open across the ~1h JWT TTL, trigger a refund externally via SQL and observe the UI update (verifies `setAuth` re-binding works).
6. **Mission Control parity**: Navigate `/dashboard` → `/mission-control`. Balance shown in both headers is identical at all times.

**Integration test** (optional, time-permitting): `tests/integration/credit-sync.spec.ts` using Playwright multi-tab context.

**Write learning doc**: `docs/solutions/ui-issues/credit-display-sync-via-realtime.md` — checklist for the next Realtime consumer (SUBSCRIBED reconcile, TOKEN_REFRESHED re-auth, visibilitychange refetch, StrictMode cleanup, publication migration).

**Update CLAUDE.md** — one-line gotcha under Database section about `credits` being in the `supabase_realtime` publication (no sensitive columns without removal).

## Alternative Approaches Considered

1. **Polling-only** (no Realtime). Context with a 10-60s interval. Rejected — no sub-second feedback on refunds, still gets racey across tabs.
2. **`router.refresh()` after each mutation**. No provider, just re-run the RSC tree. Rejected — doesn't cover webhooks, admin grants, Stripe in other tabs.
3. **SWR/React Query keyed on `/api/credits`**. Rejected — adds a data-fetching library for one feature; codebase has no other SWR/React Query users.
4. **Return new balance from `/api/ai-videos` and `setBalance` directly**. Brainstorm's original preference. Rejected — direct `setBalance(apiResponse)` loses a race on concurrent tabs (SpecFlow gap, confirmed by architecture review).

## System-Wide Impact

### Interaction Graph

- **User submits video** → `POST /api/ai-videos` → `serviceClient.rpc('deduct_credits')` → UPDATE `public.credits` → WAL → `supabase_realtime` → filter match → RLS check → every subscribed tab receives `payload.new.balance` → context state updates → every display re-renders with new balance.
- **Seedance webhook fires (refund)** → `POST /api/webhook/byteplus-video` → `refundVideoCredits()` → `serviceClient.rpc('refund_credits')` → UPDATE → same fan-out.
- **Stripe webhook (purchase)** → `POST /api/webhook/stripe` → credits row updated → Realtime event → BillingTab's `useEffect` watches balance, triggers celebration animation.
- **Reupload cron / emergency scripts** → UPDATE `public.credits` → same fan-out.
- **Navigation between `/dashboard` and `/mission-control`** → layout unmount/remount → Provider also remounts (new subscription) → initialBalance from the new layout's server fetch covers the remount flash. Reconcile runs if elapsed since mount > 2s.

### Error & Failure Propagation

- **Realtime `CHANNEL_ERROR` / `TIMED_OUT` / `CLOSED`**: balance stays at last known value; `visibilitychange` refetch is the safety net. User-invisible degradation. Logged to console.
- **RLS denies delivery** (policy misconfigured): events silently never arrive. The existing policy (`20260312_ai_video_credits_review_fixes.sql:11-14`) is correct; verify in the migration's post-apply SQL.
- **JWT expires mid-session** (success path): existing channels stop receiving filtered events until `setAuth` runs. Handled by `onAuthStateChange('TOKEN_REFRESHED')`.
- **JWT refresh fails** (revoked / network partition): `TOKEN_REFRESHED` never fires; `/api/credits` returns 401 on next refresh; Provider silently no-ops. The auth guard in the layout catches this on the next navigation and redirects to `/auth/login`.
- **`deduct_credits` RPC fails** (insufficient balance): existing 402 response unchanged. No credits row change → no Realtime event → no UI update. Correct.
- **Publication missing** (forgot migration): subscriptions succeed but receive zero events. Visibility refetch masks this but reverts behavior to polling-on-visible. Caught by verification SQL in Phase 1.
- **Supabase fully unreachable**: Provider keeps last balance. After 3 consecutive `refresh()` failures, emit a console warning (ops signal); no user-facing toast yet (fold in only if support tickets surface).
- **Provider throws at mount**: `CreditBalanceErrorBoundary` catches and renders children with null-balance fallback context. Dashboard continues functioning.

### State Lifecycle Risks

- **Two tabs, concurrent deduct**: WAL serializes the UPDATEs. Both tabs receive both events *in commit order* on their respective channels. Final state converges.
- **Layout hydration lag** (RSC → socket open): `initialBalance` from the RSC fetch covers it. `SUBSCRIBED` reconcile runs only if `initialBalance === null` or elapsed > 2s, avoiding wasted work on every page load.
- **StrictMode double-mount (dev)**: `supabase.removeChannel(channel)` in cleanup is mandatory. `reactStrictMode` is currently off in this codebase (`next.config.js`), but the cleanup must be correct for when it's enabled later.
- **User switches account mid-session**: `SIGNED_OUT` handler removes the channel + clears balance. Next sign-in starts with a fresh `userId` prop from the re-rendered layout.

### API Surface Parity

Four credit displays now share the same hook:
- `DashboardHeader.tsx`
- `MissionControlHeader.tsx`
- `AiVideoStudio.tsx`
- `BillingTab.tsx` + `LowCreditBanner.tsx`

No other surface displays the user's credit balance. Confirmed by grepping `creditBalance|Credits|credit_balance` across `src/`.

### Integration Test Scenarios

1. **Cross-tab sync** — two tabs, deduct in one, assert sync in the other within 1s.
2. **Webhook refund** — submit failing video, assert balance restores without navigation.
3. **Stripe purchase** — complete checkout, assert celebration animation + balance update across all surfaces.
4. **Sleep + wake** — socket drop, visibilitychange refetch recovers.
5. **Token refresh** — trigger refund externally during JWT refresh, assert event still delivered.
6. **Mission Control parity** — navigate between `/dashboard` and `/mission-control`, numbers match.

## Acceptance Criteria

### Functional

- [ ] At any moment on `/dashboard/*` or `/mission-control/*`, the header, AI Videos pill, Settings hero, and `LowCreditBanner` all display **identical** balances (within 200ms).
- [ ] Generating a video deducts credits from every open display within 1 second, no manual navigation.
- [ ] A webhook-triggered refund propagates to every open display within 1 second of the webhook firing.
- [ ] A Stripe purchase shows the new balance + "Powered up! +N credits" animation on BillingTab with correct pluralization.
- [ ] Balance renders with locale-aware thousands separator (`Intl.NumberFormat`).
- [ ] `LowCreditBanner` appears/disappears reactively as balance crosses the threshold.
- [ ] Tabs opened while offline / after websocket drop reconcile on `visibilitychange`.
- [ ] Mission Control header stays in sync with the rest of the dashboard.

### Non-Functional

- [ ] No more than 1 `/api/credits` call per `visibilitychange` burst per tab (debounced, in-flight-guarded).
- [ ] One Realtime channel per logged-in tab, cleaned up on unmount.
- [ ] No ghost channels under React StrictMode (verified by logging channel count in dev).
- [ ] No measurable initial-page-render regression.
- [ ] No flash of `—` on first paint (initial balance from RSC fetch).

### Quality Gates

- [ ] Migration applied to `a47-news-neon`; `pg_publication_tables` shows `credits`.
- [ ] `grep -r "creditBalance" src/components/` returns no hits in DashboardHeader/MissionControlHeader (prop removed).
- [ ] `grep -rn "displayCredits" src/` returns no hits (state removed).
- [ ] `grep -rn "pollForBalance" src/` returns no hits (Stripe poll removed).
- [ ] `npm run build` passes with no new TS errors.
- [ ] All six manual smoke scenarios pass with screenshots in the PR.

## Success Metrics

- **Correctness**: zero user reports of credit-mismatch across displays post-deploy.
- **Latency**: Realtime-delivered updates arrive within 500ms of the DB UPDATE (measured via devtools + server logs).
- **Reliability**: no increase in 402 "insufficient credits" errors from users who thought they had more.

## Dependencies & Prerequisites

- Supabase Realtime service (already running for this project).
- Existing SELECT RLS policy `Users can view own credits` on `public.credits` (confirmed at `supabase/migrations/20260312_ai_video_credits_review_fixes.sql:11-14`).
- `@supabase/ssr` browser client (`src/lib/supabase/client.ts`) — JWT auto-attached.
- Generated DB types at `@/types/database` (`Database['public']['Tables']['credits']['Row']`) — confirm exists before relying on the typed subscription.

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Forgetting the publication migration in deploy | Medium | High (silent no-op) | Migration committed in same PR. Verification SQL post-apply. Deploy migration first. |
| Realtime replication slot crash (slow-subscriber elsewhere) drops our events | Low | Medium | Reconcile-on-SUBSCRIBED + visibilitychange refetch both mask missed events. |
| `REPLICA IDENTITY DEFAULT` omits `balance` from `payload.new` on UPDATE | Very low | High (subscription works but doesn't update UI) | Supabase docs confirm full new row is delivered. Smoke test scenario #2 verifies. If wrong, switch migration to `REPLICA IDENTITY FULL` — reviewed as safe in data-integrity review. |
| Future sensitive column added to `credits` leaks via Realtime | Medium (months/years out) | High | `COMMENT ON TABLE` warning + CLAUDE.md Database gotchas entry. PR template reviewer catches on credits-table changes. |
| JWT refresh fails (revoked session) — stale balance indefinitely | Low | Low | `/api/credits` 401 is a no-op; next navigation triggers auth-guard redirect to `/auth/login`. |
| Rapid `visibilitychange` storm overwhelms `/api/credits` | Low | Low | 500ms debounce + in-flight guard inside Provider. |
| StrictMode double-mount creates ghost channels | Zero in prod (StrictMode off), High in dev | Low | `supabase.removeChannel()` cleanup. Log channel count in dev to verify. |
| `/mission-control` layout unmount/remount on navigation burns the RSC fetch | Medium | Low (one extra query per nav) | Same as today — accept. Reconcile `initialBalance !== null` gate prevents extra `/api/credits` fetch. |
| Provider crash white-screens the dashboard | Low | High | `CreditBalanceErrorBoundary` renders children with null-balance fallback. |
| BillingTab celebration animation fires on first mount (initial `previousBalanceRef = null`) | Low | Cosmetic | Guard: only trigger when `prev !== null && balance > prev`. |
| `credit_balance_ceiling` (100k) layout overflow in header | Low | Cosmetic | `Intl.NumberFormat` + `tabular-nums` + responsive max-width; smoke-test at narrow viewport. |
| Clock skew breaks monotonic event ordering | N/A | N/A | Dropped the monotonic guard entirely — Realtime WAL serializes per-channel; no guard needed. |

## Resource Requirements

- One engineer, ~5-7 hours implementation + ~2 hours testing (slight increase over the brainstorm's 4-6h estimate, to cover Mission Control + hardening additions).
- No infra changes beyond the migration.

## Future Considerations

- If a second Realtime consumer is added (live agent task status, workspace-scoped credits, etc.), extract a generic `useRealtimeRow(table, filter, rowExtractor)` hook. Until then, the Provider stays one-off.
- If websocket concurrency becomes a pricing concern at thousands of users, switch to Supabase Broadcast-from-server pattern.
- Optional: expose `isConnected` later if support tickets indicate users are confused by stale numbers post-disconnect. For now, silent degradation is cleaner.

## Documentation Plan

- `CLAUDE.md` Critical Gotchas → Database: add one line about `credits` being in the `supabase_realtime` publication.
- `docs/solutions/ui-issues/credit-display-sync-via-realtime.md` — new learning doc with the five-point Realtime consumer checklist.

## Open Questions

All questions from the brainstorm were resolved during planning:

- ~~Mission Control scope~~ → **Resolved: included in scope.** The fix is 4 lines in the layout and avoids leaving the same bug at a neighboring URL.
- ~~Expose `isConnected` in UI~~ → **Resolved: no, silent degradation.** Revisit only if users report confusion.
- ~~RLS on credits~~ → **Resolved: existing policy is correct.**
- ~~Realtime publication state~~ → **Resolved: `credits` is NOT currently in publication; migration adds it.**
- ~~Optimistic UI~~ → **Resolved: removed.** Realtime latency is well within acceptable UX window.

## Sources & References

### Origin

- **Brainstorm**: [docs/brainstorms/2026-04-22-credits-display-sync-brainstorm.md](../brainstorms/2026-04-22-credits-display-sync-brainstorm.md)
- Key decisions carried forward:
  - Shared `CreditBalanceProvider` as single source of truth.
  - Supabase Realtime as transport (not polling).
  - Remove optimistic deduction + per-page server fetches.
  - `visibilitychange` refetch as Realtime-drop safety net.
- Amendments during planning (after parallel review): scope widened to Mission Control; dropped monotonic guard / `isConnected` / REPLICA IDENTITY FULL / API enrichment / focus listener as YAGNI; added debounce + error boundary + null-state UI contract + i18n + pluralization.

### Internal References

- `src/app/dashboard/layout.tsx:26-31` — existing credits fetch in RSC.
- `src/app/mission-control/layout.tsx:23-30` — same pattern in Mission Control.
- `src/components/dashboard/DashboardHeader.tsx:181-188` — stale top-bar credit display.
- `src/components/mission-control/MissionControlHeader.tsx:59-64` — stale Mission Control display.
- `src/components/ai-videos/AiVideoStudio.tsx:52,199-205,341-346` — optimistic deduct to remove.
- `src/components/settings/BillingTab.tsx:21,36-78,176-180` — Stripe poll to remove + animation to rewire.
- `src/app/api/credits/route.ts` — GET endpoint returns `{ balance }`; reused by `refresh()`.
- `src/lib/supabase/client.ts` — browser client using `@supabase/ssr` (JWT auto-synced).
- `src/components/workspace/WorkspaceProvider.tsx` — Context precedent to follow.
- `supabase/migrations/20260312_ai_video_credits.sql` — `deduct_credits` / `refund_credits` RPCs.
- `supabase/migrations/20260312_ai_video_credits_review_fixes.sql:8-19` — RLS policies.
- `next.config.js:39` — `connect-src wss://*.supabase.co` already in CSP.
- `docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md` — prior context: dashboard layout is the authoritative credits fetch site.

### External References

- [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)
- [Supabase Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)
- [Supabase Realtime Concepts + Architecture](https://supabase.com/docs/guides/realtime/concepts)
- [Supabase Realtime Limits](https://supabase.com/docs/guides/realtime/limits)
- [Supabase Troubleshooting: Silent Disconnections](https://supabase.com/docs/guides/troubleshooting/realtime-handling-silent-disconnections-in-backgrounded-applications-592794)
- [Supabase Troubleshooting: TooManyChannels](https://supabase.com/docs/guides/troubleshooting/realtime-too-many-channels-error)

### Related Work

- `docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md` — credits-init edge case; dashboard layout as source of truth.
