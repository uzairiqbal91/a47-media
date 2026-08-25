# Credits Display Sync

**Date**: 2026-04-22
**Status**: Brainstorm

## Problem

The user's credit balance is shown in three places and they drift out of sync:

1. **Top bar** (`DashboardHeader.tsx:186`) — shows `85`
2. **AI Videos page** (`AiVideoStudio.tsx:344`) — shows `55` after one generation
3. **Settings / Billing** (`BillingTab.tsx:176`) — shows `25` after another generation

At the moment captured in the screenshots, the true balance is **25** (Settings fetched fresh). The other two are stale snapshots from earlier in the session.

## Root Cause

Each display runs an independent server-side fetch against `supabase.credits` at mount time, then lives in isolated local `useState`. There is no shared state, no event bus, no Realtime subscription, and no `router.refresh()` after credit-spending actions.

- `/dashboard/layout.tsx:27` fetches once, passes `creditBalance` to `DashboardHeader` — never updates.
- `AiVideoStudio` applies an **optimistic local deduction** (`AiVideoStudio.tsx:200-205`) but never reconciles with the server. The API route (`/api/ai-videos/route.ts:395`) calls the `deduct_credits` RPC but discards the returned new balance.
- `BillingTab` polls `/api/credits`, but only for 15 seconds after a Stripe redirect.

Refunds, webhook-triggered credit changes, admin grants, and activity in other tabs are never surfaced until the user navigates.

## What We're Building

A single source of truth for the authenticated user's credit balance, shared by all three displays, that updates in near-real-time as credits change — whether from the current session, a background webhook, or another tab.

## Approach: Shared Context + Supabase Realtime

A `CreditBalanceProvider` mounted at the dashboard layout level. It:

1. Hydrates with the server-fetched balance already passed from `layout.tsx`.
2. Subscribes to `postgres_changes` on the user's row in the `credits` table via Supabase Realtime.
3. Exposes `{ balance, refresh() }` via a `useCreditBalance()` hook.
4. All three displays read from this hook instead of their own local state or props.

Additionally, the `deduct_credits` and `refund_credits` RPC calls in `/api/ai-videos/route.ts` will **return the new balance**, and the API response will include it. `AiVideoStudio` replaces its optimistic deduction with the authoritative number from the API response. Realtime catches anything that wasn't initiated by the current client.

### Why this approach

- **One source of truth**: all three displays render from the same hook, drift becomes structurally impossible.
- **Instant external updates**: webhook refunds, admin grants, and activity in other tabs push to the UI in ~200ms.
- **Swappable transport**: if Realtime becomes problematic at scale, we can swap the subscription inside the provider for polling without touching display components.
- **Small blast radius**: three components change their data source, one provider gets added, one API returns an extra field. No new dependencies.

## Key Decisions

- **Transport**: Supabase Realtime (not polling) — chosen for instant external-change visibility.
- **Optimistic UI**: removed. The server-returned balance from `deduct_credits` is the source of truth; the UI updates the moment the API responds.
- **Scope**: user-level credits only. Lens counts and other dashboard numbers are out of scope.
- **Reconciliation**: if Realtime disconnects, the provider refetches `/api/credits` on reconnect. No periodic polling as a safety net (keeps traffic minimal).
- **Initial load stays server-side**: the layout still fetches credits in the RSC so the first render is never `—`. The provider hydrates from this initial value.

## What Changes

| File | Change |
|------|--------|
| `src/components/providers/CreditBalanceProvider.tsx` | **New.** Provider + `useCreditBalance()` hook. Subscribes to Realtime on mount, unsubscribes on unmount. |
| `src/app/dashboard/layout.tsx` | Wraps children in `<CreditBalanceProvider initialBalance={creditBalance}>`. |
| `src/components/dashboard/DashboardHeader.tsx` | Reads `balance` from hook instead of `creditBalance` prop. |
| `src/components/ai-videos/AiVideoStudio.tsx` | Removes local `displayCredits` state and the optimistic deduction. Reads from hook. |
| `src/components/settings/BillingTab.tsx` | Removes Stripe-success polling (Realtime covers it). Reads from hook. Keeps the Stripe `success=true` toast/flow, just drops the poll loop. |
| `src/app/api/ai-videos/route.ts` | Captures return value from `deduct_credits` RPC, includes `newBalance` in response. |
| `src/lib/credits/refund-video-credits.ts` | Already calls `refund_credits`. No change needed — Realtime picks up the row update. |
| Supabase | Enable Realtime on `credits` table if not already. Confirm RLS policy permits the authed user to subscribe to their own row. |

## Open Questions

1. **Realtime on `credits` table** — is publication already enabled? If not, a one-line SQL migration adds it: `ALTER PUBLICATION supabase_realtime ADD TABLE credits;`. Need to verify in Supabase dashboard at plan time.
2. **RLS for Realtime** — Realtime subscriptions enforce RLS. The existing `credits` RLS policy must allow `SELECT` by `auth.uid() = publisher_id`. Need to confirm at plan time.
3. **Multi-account concurrency at scale** — stress-test cleanup notes mention 600 test users. Realtime pricing on Supabase is per concurrent connection. At current user base this is a non-issue, but worth noting for the 10k-user horizon.

## Resolved Questions

- **Dedup page-level fetches**: Remove the per-page credits fetches in `/dashboard/settings` and `/dashboard/ai-videos`. The layout fetch is the single source of truth; the provider hydrates from it.
- **Focus refetch**: Yes, the provider refetches `/api/credits` on `window.focus` as a cheap safety net against Realtime websocket drops.

## Success Criteria

- Open `/dashboard` in two browser tabs. Spend credits in Tab A. Tab B's header updates within 1 second without navigation or reload.
- Generate a video on `/dashboard/ai-videos`. The moment the API responds, the header, the studio's "credits" display, and (if open) the settings page all show the same new number.
- A Seedance webhook refund (credits returned after a generation failure) surfaces in the UI without the user navigating.
- The header, studio, and settings numbers are **never** different from each other for more than ~200ms.

## Out of Scope

- Lens count syncing (separate issue).
- Workspace-level credit pooling (not a current feature).
- Credit transaction history UI (already handled on settings page).
- Pre-purchase balance "holds" for in-flight video generations (credits are already debited upfront; refunded on failure).
