---
title: "Supabase Realtime + Shared Context for Credit Balance Sync (Next.js App Router)"
category: integration-issues
severity: medium
tags:
  - supabase-realtime
  - postgres-changes
  - react-context
  - nextjs-app-router
  - state-sync
  - cross-tab-sync
  - provider-pattern
  - credits
  - billing
  - publication
  - replica-identity
  - rls
module: Credits / Dashboard UI
symptom: "Credit balance shown in four UI surfaces (top-bar header, AI Videos studio, Settings → Billing hero, Mission Control header) drifted out of sync during normal use — generations, refunds, and purchases weren't reflected until full page reload."
root_cause: "Each surface ran an independent RSC-level credits fetch into local useState with no shared state or event bus; AiVideoStudio applied optimistic-only deduction that never reconciled; BillingTab polled only after Stripe redirects; webhook refunds were invisible until reload."
affected_files:
  - src/components/credits/CreditBalanceProvider.tsx
  - src/components/credits/CreditBalanceErrorBoundary.tsx
  - supabase/migrations/20260422_enable_credits_realtime.sql
  - src/app/dashboard/layout.tsx
  - src/app/mission-control/layout.tsx
  - src/app/w/[workspaceId]/layout.tsx
  - src/components/dashboard/DashboardHeader.tsx
  - src/components/mission-control/MissionControlHeader.tsx
  - src/components/ai-videos/AiVideoStudio.tsx
  - src/components/settings/BillingTab.tsx
  - src/components/settings/SettingsForm.tsx
  - src/components/shared/LowCreditBanner.tsx
related_docs:
  - docs/brainstorms/2026-04-22-credits-display-sync-brainstorm.md
  - docs/plans/2026-04-22-fix-credits-display-sync-plan.md
  - docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md
  - docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md
  - docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md
date_solved: 2026-04-22
pr: "#207"
---

# Supabase Realtime + Shared Context for Credit Balance Sync

## Symptom

On 2026-04-22, screenshots showed a user's credit balance rendering four different values simultaneously across the dashboard: top-bar header read **85**, AI Videos studio pill read **55**, Settings → Billing hero read **25**, and `LowCreditBanner` disagreed with all three. The true balance was 25 (Settings was the most recently mounted surface). Credits purchased, deducted, or refunded via webhooks were invisible until the user performed a full page reload, and cross-tab use amplified the drift. Users could not trust any credit number on screen, leading to 402 "insufficient credits" errors on generations the header claimed were affordable.

## Root Cause

Each display ran its own independent server-side fetch at RSC mount time and stored the result in local `useState` — `dashboard/layout.tsx`, `ai-videos/page.tsx`, and `settings/page.tsx` each queried `credits` separately with zero shared state, no event bus, and no Realtime subscription. `AiVideoStudio` applied an optimistic local deduction (`AiVideoStudio.tsx:199-205`) that never reconciled with the server; the `deduct_credits` RPC's return value was discarded at `api/ai-videos/route.ts:395`. `BillingTab` polled `/api/credits` only for 15 seconds after Stripe redirects. Refunds triggered by BytePlus/DashScope webhooks and the reupload cron silently updated the `credits` row, so no UI surface heard about them until the user reloaded. `MissionControlHeader` and the workspace layout had the same bug at neighboring URLs.

## Working Solution

### 1. Migration: add `credits` to the Realtime publication

File: `supabase/migrations/20260422_enable_credits_realtime.sql`

```sql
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
  'Realtime-published via supabase_realtime. Every column of the new row is shipped to the owning browser session on UPDATE (RLS-filtered to auth.uid() = publisher_id). Do NOT add columns containing sensitive data (e.g. stripe_customer_id, admin_note, fraud_flag) without first dropping this table from the publication.';

-- Rollback:
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.credits;
```

Critical notes:

- **`ALTER PUBLICATION ... ADD TABLE` is non-negotiable.** Realtime delivers zero events until the table is a publication member; `.subscribe()` returns `SUBSCRIBED` silently with no indication anything is wrong.
- **`REPLICA IDENTITY DEFAULT` is sufficient.** Supabase delivers the full `payload.new` on UPDATE events regardless — only `payload.old` is truncated to the primary key. `REPLICA IDENTITY FULL` is only needed when you need `payload.old` beyond the PK and is cargo-culted in many guides.
- **`COMMENT ON TABLE` is forward-compat insurance.** Any future sensitive column (`stripe_customer_id`, `admin_note`, `fraud_flag`, etc.) would leak to the owning browser via WAL unless explicitly removed from the publication first.
- **Deploy ordering:** migration must land **before** the app code. Otherwise, clients open subscriptions that deliver nothing until the next deploy.

### 2. Provider + hook

File: `src/components/credits/CreditBalanceProvider.tsx`. Client-only, mounted inside an error boundary. Hydrates from the server RSC's `initialBalance`; subscribes to `postgres_changes` with an RLS-enforced filter; reconciles on `SUBSCRIBED` (only when the initial value is stale); refetches on `visibilitychange` with 500ms debounce + in-flight guard; rebinds auth on `TOKEN_REFRESHED`; tears down on `SIGNED_OUT`.

```tsx
'use client'
import { useMemo, useEffect, useRef, useCallback, useState } from 'react'
import type { RealtimePostgresUpdatePayload } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import type { Credits } from '@/types/database'

const REFRESH_DEBOUNCE_MS = 500
const INITIAL_VALUE_FRESHNESS_MS = 2000

export function CreditBalanceProvider({ userId, initialBalance, children }) {
  const [balance, setBalance] = useState<number | null>(initialBalance)
  const supabase = useMemo(() => createClient(), [])   // memoized = no resubscribe on rerender
  const mountedAtRef = useRef(Date.now())
  const fetchingRef = useRef(false)

  const doRefresh = useCallback(async () => {
    if (fetchingRef.current) return
    fetchingRef.current = true
    try {
      const res = await fetch('/api/credits', { cache: 'no-store' })
      if (res.status === 401 || !res.ok) return
      const { balance } = await res.json()
      if (typeof balance === 'number') setBalance(balance)
    } finally { fetchingRef.current = false }
  }, [])

  useEffect(() => {
    const channel = supabase
      .channel(`credits:${userId}`)
      .on<Credits>('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'credits',
        filter: `publisher_id=eq.${userId}`,
      }, (payload: RealtimePostgresUpdatePayload<Credits>) => {
        const next = payload.new.balance
        if (typeof next === 'number') setBalance(next)
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          const isStale = initialBalance === null ||
            Date.now() - mountedAtRef.current > INITIAL_VALUE_FRESHNESS_MS
          if (isStale) void doRefresh()
        }
      })

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' && session?.access_token) {
        supabase.realtime.setAuth(session.access_token)
      } else if (event === 'SIGNED_OUT') {
        supabase.removeChannel(channel)   // MUST be removeChannel, not unsubscribe
        setBalance(null)
      }
    })

    return () => {
      supabase.removeChannel(channel)
      authSub.subscription.unsubscribe()
    }
  }, [userId, supabase, initialBalance, doRefresh])

  // visibilitychange covers every case Chrome fires focus for; focus alone is redundant
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [refresh])
  // ... `refresh` is the 500ms-debounced wrapper around `doRefresh`
}

export function useCreditBalance() {
  const ctx = useContext(CreditBalanceContext)
  if (!ctx) throw new Error('useCreditBalance must be used within CreditBalanceProvider')
  return ctx
}
```

Wired in at every authenticated shell layout — `src/app/dashboard/layout.tsx`, `src/app/mission-control/layout.tsx`, and `src/app/w/[workspaceId]/layout.tsx` — inside `CreditBalanceErrorBoundary`, so a Provider crash falls back to a null-balance context instead of white-screening the dashboard.

### 3. Display migration

- Delete `displayCredits` state + the optimistic block in `AiVideoStudio.tsx`.
- Delete the `credits` fetches in `ai-videos/page.tsx`, `ai-images/page.tsx`, and `settings/page.tsx`.
- Delete the Stripe-success poll in `BillingTab.tsx`; rewire the celebration animation to a `useEffect` watching context `balance` via `previousBalanceRef`.
- Every surface now reads `const { balance } = useCreditBalance()` and renders with `Intl.NumberFormat(navigator.language).format(Math.max(0, balance))` + Tailwind `tabular-nums`.

## Key Decisions (and what we dropped)

Dropped during the 10-agent deepen-plan pass as YAGNI or actively harmful. Do NOT re-introduce without new evidence:

- **No `lastSeenUpdatedAtRef` monotonic guard.** Realtime delivers WAL-ordered events per channel; out-of-order delivery within a single subscriber is not a concern.
- **No `isConnected` in public context.** No consumer. Tracked internally for console logs only; silent degradation is cleaner than a "Disconnected" chip nobody asked for.
- **No `REPLICA IDENTITY FULL`.** `DEFAULT` already delivers the full new row on UPDATE; `FULL` only widens `payload.old`, which this feature does not read.
- **No `newBalance` return enrichment on `/api/ai-videos`.** Dead code when Realtime is the source of truth, and `setBalance(apiResponse)` would lose a cross-tab race against a concurrent Realtime event.
- **No `focus` listener.** `visibilitychange` fires on every case Chrome would fire `focus` for. Adding `focus` duplicates fetches without adding coverage.

## Prevention

- When adding a UI surface that shows user-scoped data that changes mid-session (credits, quotas, subscription tier, feature flags), mount the existing Provider at the layout level — don't introduce a new server fetch per surface. **The fourth fetch is always the one that drifts.**
- Never combine optimistic local deductions with independent server refetches on other surfaces unless there is a single authoritative reconciliation point. Two sources of truth = guaranteed drift.
- When creating a new authenticated shell route (`/mission-control`, `/w/[workspaceId]`, future `/admin`), audit what shared state the existing `/dashboard` shell provides and mirror it — treat shell parity as a PR template checklist item, not a discovery during QA. (This bug shipped partly because Mission Control never got the fix the first time.)
- Any RPC that mutates a user-scoped counter (`deduct_credits`, `refund_credits`, `grant_credits`) must write through the same row the Realtime subscription watches. If an RPC bypasses the watched table (e.g. writes to a ledger without updating the aggregate), the UI will never see the change.
- Treat "how many places read this value?" as a code-review question. If the answer is `>1` and the value mutates, it belongs in Context + Realtime, not in `useEffect(() => fetch(...), [])`.

## Checklist for the Next Realtime Consumer

Copy-paste this when adding a second/third `postgres_changes` subscription anywhere in the codebase.

1. **Publication membership**: `ALTER PUBLICATION supabase_realtime ADD TABLE public.<your_table>`.
   *Why this matters*: subscriptions return `SUBSCRIBED` silently without this and deliver zero events — you'll spend hours debugging the client before realising the server never published.

2. **RLS is your filter**: Realtime re-evaluates RLS per event against the subscriber's JWT. A `SELECT` policy returning the user's own row gives you per-user delivery for free.
   *Why this matters*: client-side `filter:` clauses can be bypassed; RLS cannot. One policy secures REST and Realtime together.

3. **`REPLICA IDENTITY DEFAULT` is enough** for UPDATE events — `payload.new` is always the full row. Only switch to `FULL` if you specifically need `payload.old` beyond the primary key.
   *Why this matters*: `REPLICA IDENTITY FULL` inflates WAL on hot tables; don't pay the cost unless you need diff semantics.

4. **Cleanup**: always `supabase.removeChannel(channel)` in the `useEffect` return, not just `channel.unsubscribe()`.
   *Why this matters*: under React StrictMode (and on every Fast Refresh in dev) `unsubscribe()` alone leaks the channel registration — you'll accumulate ghost subscribers and eventually hit the per-connection channel cap (100).

5. **Reconcile on `SUBSCRIBED` AND `visibilitychange`**: do a REST fetch when the channel confirms subscription, and again when the tab becomes visible after being hidden.
   *Why this matters*: Realtime drops events during reconnect (sleep/wake, network blip, laptop lid) with no replay buffer. Without reconciliation your UI silently shows stale data until the next mutation.

Bonus: handle `onAuthStateChange('TOKEN_REFRESHED')` → `supabase.realtime.setAuth(newToken)` if the session lives longer than the JWT TTL (~1h). And `SIGNED_OUT` → `removeChannel()` so orphaned channels don't keep firing against a dead JWT.

## Testing Strategy

- **Two-tab Playwright test**: open the app in tab A, mutate the row from tab B (or via authenticated REST), assert tab A's UI updates within ~500ms with no navigation.
- **External SQL smoke**: run `UPDATE public.credits SET balance = balance + 100 WHERE publisher_id = '<test-user>'` in the Supabase SQL editor while the app is open. Proves delivery works independent of any client code path.
- **Sleep/wake manual test**: put the laptop to sleep for 2+ minutes, wake it, confirm the UI reconciles to current server state within a second of focus. Catches the reconnect-gap reconciliation logic.
- **Unit/integration test**: spy on `supabase.removeChannel` in a test render and assert it's called on unmount. Guards against the StrictMode channel leak.

## Related Documentation

**Credit system (prior learnings)**
- [atomic-credit-system-with-postgres-functions](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — Atomic `deduct_credits` / `refund_credits` RPCs. Establishes the `credits` table whose UPDATEs this subscription watches.
- [credit-based-billing-ai-video-generation](../architecture-issues/credit-based-billing-ai-video-generation.md) — Upfront deduct + refund-on-failure billing model. Describes the write side whose results this fix now surfaces reactively.
- [missing-credits-rows-signup-initialization-gap](../database-issues/missing-credits-rows-signup-initialization-gap.md) — Signup gap where `credits` rows were missing. Relevant because Realtime subscriptions silently no-op for users without a row.
- [credits-table-backfill-for-existing-publishers](../data-operations/credits-table-backfill-for-existing-publishers.md) — Backfill for missing credits rows. Same failure mode — this fix depends on the row existing.
- [byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard](../security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md) — Webhook-triggered refund path. One of the async writers whose effect the new Realtime channel surfaces.

**Supabase / Next.js client patterns**
- [supabase-ssr-cookie-api-deprecation-middleware-timeout](./supabase-ssr-cookie-api-deprecation-middleware-timeout.md) — SSR cookie handling. Reminds us why `createBrowserClient()` from `@supabase/ssr` is required for Realtime in client components (JWT auto-attached to the socket).
- [use-callback-stale-closure-video-autosave-failure](../logic-errors/use-callback-stale-closure-video-autosave-failure.md) — Stale-closure class of bug. Relevant to any hook that wires a Realtime callback to state setters.

**This fix**
- [Brainstorm: credits display sync](../../brainstorms/2026-04-22-credits-display-sync-brainstorm.md)
- [Plan: fix credits display sync](../../plans/2026-04-22-fix-credits-display-sync-plan.md) — includes the 10-agent deepen-plan pass findings
- GitHub PR: [#207](https://github.com/andreteow/a47-newsroom-platform-andre/pull/207) (merged 2026-04-22)
