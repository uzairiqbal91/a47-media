---
title: Settings Page Cosmetic UI Without Backend Persistence
category: ui-bugs
tags: [settings, form-persistence, supabase-rls, database-migrations, avatar-upload, credits, notifications, typescript-interfaces]
severity: high
component: SettingsForm, DashboardHeader, DashboardNav
stack: Next.js 14, React 18, TypeScript, Supabase
date_solved: 2026-02-21
---

# Settings Page: Cosmetic UI Without Backend Persistence

## Problem

The Settings page (`/dashboard/settings`) was ~70% cosmetic — components presented a functional interface but lacked backend integration:

**Profile Tab:**
- Phone and timezone fields rendered but the UPDATE query only saved `name`, `bio`, `interests` — phone/timezone were silently discarded
- Avatar color was local state only (no DB column) — reset on every page reload
- "Change Password" button had a handler but no UI element triggered it
- Interests used reference equality comparison (`interests !== publisher?.interests`) which always evaluated to `true` because arrays are compared by reference, causing infinite save loops

**Preferences Tab:**
- All 4 notification toggles were purely `useState` — no backend table existed
- No defaults for wizard (House Lens, Content Format)

**Integrations Tab:**
- Showed Figma/n8n (not user-facing integrations) with non-functional Connect buttons
- "Automated Content Plan" hero banner link was broken

**Missing Entirely:**
- No Billing tab (credits hardcoded to "50" in header)
- No Automations entry in sidebar (page existed but was undiscoverable)
- `NotificationBell` component existed at `/src/components/notifications/NotificationBell.tsx` but `DashboardHeader` used a static `<Bell>` icon

**TypeScript:**
- `Publisher` interface had 4 fields while DB table had 14+ — form used `publisher: any` as workaround

## Root Cause

Multiple interconnected gaps:

1. **Incomplete UPDATE queries** — Profile save handler cherry-picked 3 of 8 fields
2. **No persistence layer** — Preferences had no database table; toggles were cosmetic
3. **Stale TypeScript types** — Interface diverged from schema, forcing `any` workarounds
4. **Reference equality bug** — `useEffect` dependency on array prop triggered infinite re-renders
5. **Async function not awaited** — `createServiceClient()` is async but was called without `await`, causing `"Property 'from' does not exist on type 'Promise<...>'"` build error
6. **Dead component** — NotificationBell was built but never imported into the header
7. **Hardcoded values** — Credits display showed literal "50" instead of querying DB

## Solution

### Database Foundation (5 Migrations)

1. **ALTER `publishers`** — Added `phone`, `timezone`, `avatar_url`, `avatar_color_index`, `default_lens_id` (FK to lenses, ON DELETE SET NULL), `default_format`
2. **CREATE `user_preferences`** — Notification toggles + `automation_rule` with RLS (owner SELECT/INSERT/UPDATE)
3. **CREATE `social_connections`** — Platform CHECK constraint (`facebook|x|linkedin|instagram|youtube|tiktok`) with RLS (owner CRUD)
4. **CREATE `credits`** — Balance tracking, SELECT-only RLS for users, service role for mutations
5. **CREATE `credit_transactions`** — Type CHECK (`purchase|deduction|bonus|refund`), SELECT-only RLS
6. **Storage bucket `profile-avatars`** — Path-scoped upload policy (`{user_id}/avatar.*`)

### Component Rewrites

**SettingsForm.tsx** — Complete rewrite with 4 tabs:
- URL-driven tab selection via `useSearchParams()` (`?tab=billing`)
- Profile: avatar upload via FormData, hybrid interests (18 NYT-style preset chips + free-text), searchable timezone dropdown, ChangePasswordModal
- Preferences: 500ms debounced auto-save via `useRef` timer with UPSERT to `user_preferences`
- Integrations: 6 social platforms with DB connection status
- Billing: delegated to `BillingTab` component

**New components:**
- `HybridInterestsSelector.tsx` — Preset chips + free-text input (max 30 interests, 50 chars each, case-insensitive dedup)
- `ChangePasswordModal.tsx` — Dialog with `supabase.auth.updateUser({ password })`, separate loading state
- `SocialConnectModal.tsx` — "Coming soon" placeholder per platform
- `BillingTab.tsx` — Credit balance hero, transaction/usage history with pagination

**New API routes:**
- `/api/credits` — GET with auto-init (50 credits via `await createServiceClient()`)
- `/api/credits/transactions` — Paginated GET with `?type=` filter
- `/api/settings/avatar` — POST upload (JPEG/PNG/WebP, max 5MB), DELETE remove

### Cross-Cutting

- `DashboardHeader.tsx` — Replaced static bell with `<NotificationBell />`, dynamic credits from DB
- `DashboardNav.tsx` — Added 6th item: Automations (`Wand2` icon, `/dashboard/automations`)
- `dashboard/layout.tsx` — Fetches credits + lens count in parallel, passes to header
- `database.ts` — Publisher expanded 4→14 fields, added 4 new interfaces

### Key Patterns

**Debounced auto-save:**
```typescript
const prefDebounce = useRef<NodeJS.Timeout | null>(null)
const debouncedSavePreferences = useCallback((updates) => {
  if (prefDebounce.current) clearTimeout(prefDebounce.current)
  prefDebounce.current = setTimeout(() => savePreferences(updates), 500)
}, [savePreferences])
```

**UPSERT for preferences:**
```typescript
await supabase.from('user_preferences').upsert(prefData, { onConflict: 'publisher_id' })
```

**Credits auto-initialization (service role):**
```typescript
if (error && error.code === 'PGRST116') {
  const serviceClient = await createServiceClient() // MUST await — it's async
  await serviceClient.from('credits').insert({ publisher_id: user.id, balance: 50 })
}
```

## Prevention Strategies

### 1. Cosmetic UI Without Persistence
- **Catch it early:** When adding UI form fields, require corresponding DB column + UPDATE query inclusion in the same PR
- **Best practice:** Use TypeScript interfaces as the single source of truth — if a field exists in the interface, the UPDATE query must include it
- **Test:** Render form → fill all fields → submit → query DB directly → assert ALL fields persisted

### 2. Reference Equality Bug in useEffect
- **Catch it early:** ESLint `eslint-plugin-react-hooks` with strict exhaustive-deps; any array/object dep must be memoized
- **Best practice:** For comparing arrays from props, use `JSON.stringify()` comparison or `useMemo` to create stable references
- **Pattern:** Save interests via explicit form submit handler, not `useEffect` watching array props

### 3. Async Function Not Awaited
- **Catch it early:** `npm run build` catches this as TypeScript error ("Property 'from' does not exist on type 'Promise'")
- **Best practice:** Document in CLAUDE.md: "`createServiceClient()` is async — always `await` it"
- **Pattern:** Grep for `createServiceClient()` calls without preceding `await`

### 4. Stale TypeScript Interfaces
- **Catch it early:** When adding DB columns via migration, update TypeScript interfaces in the same commit
- **Best practice:** Never use `publisher: any` — if the interface is incomplete, fix the interface
- **Pattern:** Run `supabase gen types` to compare auto-generated types against hand-written ones

### 5. Unused Components
- **Catch it early:** Grep for exported components with zero imports across the codebase
- **Best practice:** When building a component, wire it into its consumer in the same PR
- **Pattern:** Component files should document their primary consumer: `/** Used in: DashboardHeader */`

### 6. Hardcoded Values
- **Catch it early:** Any numeric/string literal in a response that represents user data is suspect
- **Best practice:** All user-specific data must be queried from database, never hardcoded
- **Pattern:** Fetch in layout/page server components and pass as props

## Related Documentation

- **Origin brainstorm:** `docs/brainstorms/2026-02-21-settings-command-center-brainstorm.md`
- **Implementation plan:** `docs/plans/2026-02-21-feat-settings-command-center-redesign-plan.md`
- **Security patterns:** `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` — RLS policies, auth guards, error sanitization
- **UI patterns:** `docs/solutions/ui-bugs/house-lens-creation-ux-interactive-feedback.md` — Debounce patterns, useRef for side effects

## Files Changed

**New (7):**
- `src/components/settings/HybridInterestsSelector.tsx`
- `src/components/settings/ChangePasswordModal.tsx`
- `src/components/settings/SocialConnectModal.tsx`
- `src/components/settings/BillingTab.tsx`
- `src/app/api/settings/avatar/route.ts`
- `src/app/api/credits/route.ts`
- `src/app/api/credits/transactions/route.ts`

**Modified (6):**
- `src/components/settings/SettingsForm.tsx` — Complete rewrite (4 tabs, typed props)
- `src/app/dashboard/settings/page.tsx` — Parallel data fetching for all tabs
- `src/components/dashboard/DashboardHeader.tsx` — NotificationBell + dynamic credits
- `src/components/dashboard/DashboardNav.tsx` — 6th sidebar item (Automations)
- `src/app/dashboard/layout.tsx` — Fetch credits + lens count for header
- `src/types/database.ts` — Publisher expanded, 4 new interfaces

**Database (5 migrations + 1 storage bucket):**
- ALTER publishers, CREATE user_preferences, social_connections, credits, credit_transactions
- Storage bucket: `profile-avatars` with path-scoped RLS
