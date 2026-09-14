# Mission Control Preview UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the authenticated, role-routed, orange-and-white Mission Control preview with four seeded clients, six interactive tabs, and browser-memory-only demo state, while leaving real agent chat disabled for Plan B.

**Architecture:** Split the current `/mission-control` route tree with an internal `(staff)` route group so the live workbench keeps its shell while `/mission-control/preview/**` receives consumer chrome. A typed fixture module and one client-side `PreviewSessionProvider` own all visual state; preview components never import Supabase, production workspace providers, live loaders, or production mutation APIs.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Tailwind semantic tokens, shadcn/Radix primitives, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-09-14-mission-control-preview-design.md`

## Global Constraints

- Signed-in non-staff users entering `/mission-control` land at `/mission-control/preview`; staff keep the live route.
- Staff and non-staff may open `/mission-control/preview`; signed-out users return there after login.
- The non-staff navigation item is the only persistent **Preview** label. Do not add “fictional data,” “read-only preview,” or “demo workspace” labels inside pages.
- The overview says “Mission Control is coming soon.” Add no request-access, waitlist, upgrade, contact, or other conversion CTA.
- Use `.theme-creator`, Inter, white/light-neutral surfaces, orange accents, soft radii, hairline borders, restrained elevation, and compact spacing.
- Exactly six client destinations ship: Today, Agent Chat, Content, Brand, Automations, and Connectors. Do not add Agent Config.
- Ship Meranti Coffee, Lumen Health, Northbank Homes, and Arc & Stone as deterministic fixtures.
- Brand changes are visual only. Content, automation, and connector simulations update only the mounted preview session.
- Approve, Publish, OAuth, uploads, media generation, credit use, production workspace links, and production API calls are absent.
- Refresh restores fixture state. Client-side navigation inside the preview preserves it.
- Add no dependency.

---

### Task 1: Preserve a safe preview return through authentication

**Files:**
- Create: `src/lib/auth/safe-next-path.ts`
- Create: `src/lib/auth/__tests__/safe-next-path.test.ts`
- Modify: `src/app/auth/login/page.tsx`
- Modify: `src/app/auth/callback/route.ts`
- Create: `src/app/auth/__tests__/login-page.test.tsx`
- Create: `src/app/auth/callback/route.test.ts`

**Interfaces:**
- Produces: `safeNextPath(value: string | null | undefined): string`.
- Consumes: `DEFAULT_DASHBOARD_ROUTE`.

- [ ] **Step 1: Write the failing path-validation tests**

```ts
import { describe, expect, it } from 'vitest'
import { safeNextPath } from '../safe-next-path'

describe('safeNextPath', () => {
  it.each([
    null, '', 'https://evil.example/x', '//evil.example/x', '/\\evil.example',
    '/api/agent/x', '/auth/login', '/mission-control', '/mission-control/preview#fragment',
    '/mission-control/preview/%2f%2fevil.example',
  ])('rejects %s', (value) => {
    expect(safeNextPath(value)).toBe('/dashboard')
  })

  it('keeps a Mission Control preview path', () => {
    expect(safeNextPath('/mission-control/preview/meranti-coffee')).toBe('/mission-control/preview/meranti-coffee')
  })
})
```

- [ ] **Step 2: Run the helper test and verify it fails**

Run: `npm run test:run -- src/lib/auth/__tests__/safe-next-path.test.ts`

Expected: FAIL because `safe-next-path.ts` does not exist.

- [ ] **Step 3: Implement the same-origin path validator**

```ts
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

export function safeNextPath(value: string | null | undefined): string {
  if (!value || value.includes('\\') || value.includes('#') || /%2f|%5c/i.test(value)) {
    return DEFAULT_DASHBOARD_ROUTE
  }
  try {
    const parsed = new URL(value, 'https://a47.local')
    if (parsed.origin !== 'https://a47.local') return DEFAULT_DASHBOARD_ROUTE
    const path = parsed.pathname
    if (path !== '/mission-control/preview' && !path.startsWith('/mission-control/preview/')) {
      return DEFAULT_DASHBOARD_ROUTE
    }
    return `${path}${parsed.search}`
  } catch {
    return DEFAULT_DASHBOARD_ROUTE
  }
}
```

- [ ] **Step 4: Add failing login and OAuth-return tests**

Render `?next=/mission-control/preview`, submit password login, and expect `router.push('/mission-control/preview')`. For Google sign-in, expect `redirectTo` to end with `/auth/callback?next=%2Fmission-control%2Fpreview`. An unsafe `next=//evil.example` must use `/dashboard`.

For an OAuth cancellation, expect the callback to redirect to `/auth/login?error=...&next=%2Fmission-control%2Fpreview`, so the retry keeps the preview return.

- [ ] **Step 5: Use the validator in password login, Google OAuth, and callback exchange**

```ts
const next = safeNextPath(searchParams.get('next'))
router.push(next)

// OAuth option
redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`
```

Replace the callback route's inline sanitizer with `safeNextPath(nextParam)`.
When returning an OAuth error to login, preserve the sanitized `next` query parameter.

- [ ] **Step 6: Run focused authentication tests**

Run: `npm run test:run -- src/lib/auth/__tests__/safe-next-path.test.ts src/app/auth/__tests__/login-page.test.tsx src/app/auth/callback/route.test.ts`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/auth src/app/auth/login/page.tsx src/app/auth/callback/route.ts src/app/auth/__tests__/login-page.test.tsx src/app/auth/callback/route.test.ts
git commit -m "feat: preserve safe Mission Control preview returns"
```

### Task 2: Separate live and preview route shells

**Files:**
- Move: `src/app/mission-control/layout.tsx` → `src/app/mission-control/(staff)/layout.tsx`
- Move: `src/app/mission-control/page.tsx` → `src/app/mission-control/(staff)/page.tsx`
- Move: `src/app/mission-control/archived/**` → `src/app/mission-control/(staff)/archived/**`
- Move: `src/app/mission-control/onboard/**` → `src/app/mission-control/(staff)/onboard/**`
- Create: `src/app/mission-control/preview/layout.tsx`
- Modify: `__tests__/app/mission-control/page-filter.test.ts`
- Modify: `__tests__/app/mission-control-workspace-mobile-chrome.test.ts`
- Modify: `__tests__/lib/clients/workspace-completion-and-confirmation.test.ts`
- Modify: `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`

**Interfaces:**
- Produces: unchanged staff URLs through the URL-transparent `(staff)` group.
- Produces: an authenticated creator-styled layout for `/mission-control/preview/**`.
- Consumes: the existing staff layout without changing its live loaders or gate order.

- [ ] **Step 1: Write failing redirect and shell-contract tests**

Update `page-filter.test.ts` so a successful `is_staff = false` result expects `/mission-control/preview` before any staff workspace read. A failed role RPC must throw the existing infrastructure error and must not create a service client or silently show the preview. Update the existing mobile-chrome source contract so it expects separate staff and preview layouts, while leaving route ownership to the mandatory production build in Step 6.

- [ ] **Step 2: Run the tests and verify they fail**

Run: `npm run test:run -- __tests__/app/mission-control/page-filter.test.ts __tests__/app/mission-control-workspace-mobile-chrome.test.ts __tests__/lib/clients/workspace-completion-and-confirmation.test.ts __tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`

Expected: FAIL because the files have not moved and the redirect is `/dashboard`.

- [ ] **Step 3: Move the staff tree and change only the non-staff destination**

```bash
mkdir -p 'src/app/mission-control/(staff)'
git mv src/app/mission-control/layout.tsx 'src/app/mission-control/(staff)/layout.tsx'
git mv src/app/mission-control/page.tsx 'src/app/mission-control/(staff)/page.tsx'
git mv src/app/mission-control/archived 'src/app/mission-control/(staff)/archived'
git mv src/app/mission-control/onboard 'src/app/mission-control/(staff)/onboard'
```

In the moved root page, preserve the RPC error separately from a real non-staff result:

```ts
const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
if (staffError) throw new Error('Unable to verify Mission Control access')
if (!isStaff) redirect('/mission-control/preview')
```

- [ ] **Step 4: Implement the authenticated creator preview layout**

Authenticate with `createClient().auth.getUser()` and redirect a missing user to `/auth/login?next=%2Fmission-control%2Fpreview`. Read the current credit balance and publisher display fields with the authenticated client. Use `null` credit and user-metadata display fallbacks when either row is absent; do not copy the dashboard layout's service-role publisher repair or credit auto-initialization writes into the preview route. Then render:

```tsx
<div className="theme-creator flex h-dvh w-full overflow-hidden bg-background">
  <CreditBalanceErrorBoundary>
    <CreditBalanceProvider userId={user.id} initialBalance={creditBalance}>
      <DashboardNav user={user} avatarUrl={avatarUrl} publisherName={publisherName} isStaff={isStaff} />
      <div className="flex h-dvh flex-1 flex-col overflow-hidden transition-[padding] duration-200 lg:pl-48 lg:peer-data-[collapsed=true]:pl-20">
        <DashboardHeader user={user} avatarUrl={avatarUrl} publisherName={publisherName} isStaff={isStaff} />
        <main className="flex-1 overflow-y-auto px-3 py-4 mobile-nav-clearance sm:px-4 lg:px-6 lg:py-5">{children}</main>
      </div>
      <MobileTabBar isStaff={isStaff} />
      <AppToaster />
    </CreditBalanceProvider>
  </CreditBalanceErrorBoundary>
</div>
```

Do not import `WorkspaceSidebar`, `MissionControlHeader`, `listStaffClientWorkspaces`, or `DashboardRouteGuard`.

- [ ] **Step 5: Update source-path tests after the move**

Run `rg -n "src/app/mission-control/(layout|page|onboard|archived)" __tests__ src docs` and point every source-reading test at `src/app/mission-control/(staff)/**`. This includes `__tests__/lib/clients/workspace-completion-and-confirmation.test.ts`, `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`, and the onboarding badge tests. Preserve assertions covering provider placement, mobile-bar placement, onboarding, archived-client authorization, and the staff check preceding `createServiceClient()`.

- [ ] **Step 6: Run routing tests and build**

Run: `npm run test:run -- __tests__/app/mission-control/page-filter.test.ts __tests__/app/mission-control-workspace-mobile-chrome.test.ts __tests__/lib/clients/workspace-completion-and-confirmation.test.ts __tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`

Run: `npm run build`

Expected: PASS with one App Router owner for each Mission Control URL.

- [ ] **Step 7: Commit**

```bash
git add src/app/mission-control __tests__/app/mission-control/page-filter.test.ts __tests__/app/mission-control-workspace-mobile-chrome.test.ts __tests__/lib/clients/workspace-completion-and-confirmation.test.ts __tests__/lib/clients/unlock-gate-moves-to-lens.test.ts
git commit -m "feat: split live and preview Mission Control shells"
```

### Task 3: Expose role-correct navigation

**Files:**
- Modify: `src/lib/dashboard/nav-items.ts`
- Modify: `src/components/dashboard/NavSheetContent.tsx`
- Modify: `src/components/dashboard/MobileTabBar.tsx`
- Test: `src/components/dashboard/__tests__/NavSheetContent.test.tsx`
- Test: `src/components/dashboard/__tests__/MobileTabBar.test.tsx`

**Interfaces:**
- Produces: `navItemsForRole(isStaff: boolean): readonly NavItem[]` and `NavItem.badge?: 'Preview'`.
- Consumes: `/mission-control` for staff and `/mission-control/preview` for non-staff.

- [ ] **Step 1: Write failing role-specific navigation tests**

```ts
it('shows the preview destination to non-staff', () => {
  render(<NavSheetContent isStaff={false} />)
  const link = screen.getByRole('link', { name: /Mission Control/ })
  expect(link).toHaveAttribute('href', '/mission-control/preview')
  expect(within(link).getByText('Preview')).toBeInTheDocument()
})

it('keeps the live destination for staff', () => {
  render(<NavSheetContent isStaff />)
  expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('href', '/mission-control')
  expect(screen.queryByText('Preview')).not.toBeInTheDocument()
})
```

Update mobile tests so both roles receive Mission Control in More with the correct href; the mobile row remains named “Mission Control.”

- [ ] **Step 2: Run tests and verify they fail**

Run: `npm run test:run -- src/components/dashboard/__tests__/NavSheetContent.test.tsx src/components/dashboard/__tests__/MobileTabBar.test.tsx`

Expected: FAIL because non-staff currently receive no Mission Control item.

- [ ] **Step 3: Implement the navigation model**

```ts
export interface NavItem {
  label: string
  href: string
  icon: LucideIcon
  badge?: 'Preview'
}

export function navItemsForRole(isStaff: boolean): readonly NavItem[] {
  const missionControl = isStaff
    ? { label: 'Mission Control', href: '/mission-control', icon: LayoutDashboard }
    : { label: 'Mission Control', href: '/mission-control/preview', icon: LayoutDashboard, badge: 'Preview' as const }
  return [...navItems, missionControl]
}
```

Use this function in desktop and mobile navigation. Render the badge only with expanded desktop labels. Treat `/mission-control/preview/**` as active without matching `/mission-controlx`.

- [ ] **Step 4: Run navigation tests**

Run: `npm run test:run -- src/components/dashboard/__tests__/DashboardNav.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/components/dashboard/__tests__/MobileTabBar.test.tsx`

Expected: PASS with exactly one Mission Control destination per role.

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/nav-items.ts src/components/dashboard/NavSheetContent.tsx src/components/dashboard/MobileTabBar.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/components/dashboard/__tests__/MobileTabBar.test.tsx
git commit -m "feat: expose Mission Control preview navigation"
```

### Task 4: Define deterministic fixtures and mounted-session state

**Files:**
- Create: `src/lib/mission-control/preview/types.ts`
- Create: `src/lib/mission-control/preview/fixtures.ts`
- Create: `src/lib/mission-control/preview/state.ts`
- Create: `src/lib/mission-control/preview/__tests__/fixtures.test.ts`
- Create: `src/lib/mission-control/preview/__tests__/state.test.ts`
- Create: `src/components/mission-control/preview/PreviewSessionProvider.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewSessionProvider.test.tsx`
- Modify: `src/app/mission-control/preview/layout.tsx`

**Interfaces:**
- Produces: `PreviewClientSlug`, `PreviewClient`, `PreviewSessionState`, and the absolute/idempotent `PreviewSessionPatch` union.
- Produces: `createPreviewSessionState()`, `applyPreviewPatch()`, `commitPatch(patch): Promise<void>`, and `usePreviewSession()`.
- Consumes: no production IDs, loaders, clients, providers, or database types.

- [ ] **Step 1: Write fixture and reducer tests**

```ts
it('ships the approved clients with unique slugs', () => {
  expect(PREVIEW_CLIENTS.map((client) => client.slug)).toEqual([
    'meranti-coffee', 'lumen-health', 'northbank-homes', 'arc-and-stone',
  ])
  expect(new Set(PREVIEW_CLIENTS.map((client) => client.slug)).size).toBe(4)
})

it('applies an absolute connector patch without mutating the seed', () => {
  const state = createPreviewSessionState()
  const patch: PreviewSessionPatch = {
    type: 'connector.connection.set', clientSlug: 'meranti-coffee', platform: 'linkedin', connected: true, accountName: 'Meranti Coffee',
  }
  const next = applyPreviewPatch(state, patch)
  expect(applyPreviewPatch(next, patch)).toEqual(next)
  expect(next.clients['meranti-coffee'].connectors.linkedin.connected).toBe(true)
  expect(createPreviewSessionState().clients['meranti-coffee'].connectors.linkedin.connected).toBe(false)
})

it('cannot represent approval or publishing', () => {
  expect(PREVIEW_CONTENT_STATUSES).toEqual([
    'brief', 'draft', 'needs_edits', 'ready_for_review', 'scheduled',
  ])
  expect(JSON.stringify(createPreviewSessionState())).not.toMatch(/approved|published/)
})
```

Add patch cases for content save/schedule/status, automation save/enabled-state, connector connection-state, and Brand drafts. Every patch describes the final value (`enabled: false`, `connected: true`, target status/time); do not define `toggle` operations. Approval and publish states must be absent from the types.

- [ ] **Step 2: Run tests and verify they fail**

Run: `npm run test:run -- src/lib/mission-control/preview/__tests__/fixtures.test.ts src/lib/mission-control/preview/__tests__/state.test.ts`

Expected: FAIL because the preview domain does not exist.

- [ ] **Step 3: Define the preview domain**

```ts
export const PREVIEW_CLIENT_SLUGS = ['meranti-coffee', 'lumen-health', 'northbank-homes', 'arc-and-stone'] as const
export type PreviewClientSlug = (typeof PREVIEW_CLIENT_SLUGS)[number]
export const PREVIEW_CONTENT_STATUSES = ['brief', 'draft', 'needs_edits', 'ready_for_review', 'scheduled'] as const
export type PreviewContentStatus = (typeof PREVIEW_CONTENT_STATUSES)[number]
export type PreviewClientTab = 'today' | 'chat' | 'content' | 'brand' | 'automations' | 'connectors'

export type PreviewSessionPatch =
  | { type: 'session.reset' }
  | { type: 'content.saved'; clientSlug: PreviewClientSlug; content: PreviewContent }
  | { type: 'content.status.set'; clientSlug: PreviewClientSlug; contentId: string; status: PreviewContentStatus; scheduledFor: string | null }
  | { type: 'automation.saved'; clientSlug: PreviewClientSlug; automation: PreviewAutomation }
  | { type: 'automation.enabled.set'; clientSlug: PreviewClientSlug; automationId: string; enabled: boolean }
  | { type: 'connector.connection.set'; clientSlug: PreviewClientSlug; platform: PreviewConnectorPlatform; connected: boolean; accountName: string | null }
  | { type: 'brandDraft.saved'; clientSlug: PreviewClientSlug; brand: PreviewBrand }

export interface PreviewSessionState {
  clients: Record<PreviewClientSlug, PreviewClientState>
  brandDrafts: Record<PreviewClientSlug, PreviewBrand>
}
```

Derive totals through selectors; do not store duplicate totals.

- [ ] **Step 4: Implement fixtures, selectors, and the patch reducer**

Use this stable overview seed; totals must derive to 4 active clients, 8 items needing review, and 14 scheduled items:

| Client | Industry | Health | Needs review | Scheduled | Seed content themes |
|---|---|---|---:|---:|---|
| Meranti Coffee | Food & beverage | Healthy | 2 | 4 | Brew guide, weekend tasting, cold-brew launch |
| Lumen Health | Healthcare | Needs attention | 3 | 2 | Sleep myths, hydration checklist, clinic hours |
| Northbank Homes | Property | Healthy | 1 | 5 | First-home deposit guide, market update, open home |
| Arc & Stone | Design studio | Setting up | 2 | 3 | Material spotlight, studio tour, small-space brief |

Give every client one item in each of `brief`, `draft`, `ready_for_review`, and `scheduled`, then add extra review/scheduled items needed to reach the table counts. Dates are fixed offsets from the injected session clock (`+1d`, `+2d`, and so on), so test fixtures stay deterministic without aging in production. Each client starts with one enabled and one disabled automation plus LinkedIn and Instagram fictional account choices in mixed connection states.

Use `structuredClone(PREVIEW_SEED)` in `createPreviewSessionState`. `applyPreviewPatch(state, patch)` validates entity membership and returns a new state without mutating the seed. Export `getPreviewClient`, `previewClientHref`, `previewTabHref`, and `previewOverviewTotals`. Every URL builder returns `/mission-control/preview/**`; fixture values contain no UUID-shaped IDs or production route strings.

- [ ] **Step 5: Implement and mount the stable provider API**

```tsx
export function PreviewSessionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(applyPreviewPatch, undefined, createPreviewSessionState)
  const commitPatch = useCallback(async (patch: PreviewSessionPatch) => { dispatch(patch) }, [])
  const reset = useCallback(() => dispatch({ type: 'session.reset' }), [])
  return <PreviewSessionContext.Provider value={{ state, commitPatch, reset }}>{children}</PreviewSessionContext.Provider>
}
```

`applyPreviewPatch` handles `session.reset` by returning a fresh cloned seed. Child tabs call only `commitPatch`, which Plan B can persist without changing their API. Mount the provider in the preview layout so client-side navigation preserves state and a refresh remounts it.

- [ ] **Step 6: Run domain and provider tests**

Run: `npm run test:run -- src/lib/mission-control/preview src/components/mission-control/preview/__tests__/PreviewSessionProvider.test.tsx`

Expected: PASS, including patch idempotency and a remount reset test.

- [ ] **Step 7: Commit**

```bash
git add src/lib/mission-control/preview src/components/mission-control/preview/PreviewSessionProvider.tsx src/components/mission-control/preview/__tests__/PreviewSessionProvider.test.tsx src/app/mission-control/preview/layout.tsx
git commit -m "feat: add isolated Mission Control preview state"
```

### Task 5: Build the overview, client shell, Today, and chat presentation

**Files:**
- Create: `src/app/mission-control/preview/page.tsx`
- Create: `src/app/mission-control/preview/[clientSlug]/layout.tsx`
- Create: `src/app/mission-control/preview/[clientSlug]/page.tsx`
- Create: `src/app/mission-control/preview/[clientSlug]/chat/page.tsx`
- Create: `src/components/mission-control/preview/PreviewOverview.tsx`
- Create: `src/components/mission-control/preview/PreviewClientHeader.tsx`
- Create: `src/components/mission-control/preview/PreviewClientTabs.tsx`
- Create: `src/components/mission-control/preview/PreviewToday.tsx`
- Create: `src/components/mission-control/preview/PreviewAgentConversationView.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewOverview.test.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewClientTabs.test.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewToday.test.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewAgentConversationView.test.tsx`

**Interfaces:**
- Consumes: `usePreviewSession`, fixture selectors, and route builders from Task 4.
- Produces: `PreviewAgentConversationView(props)` for Plan B's streaming container.
- Produces: the route hierarchy `/preview/[clientSlug]` plus `/chat`, `/content`, `/brand`, `/automations`, and `/connectors`.

- [ ] **Step 1: Write failing overview and route-safety tests**

```ts
it('links every client only into the preview tree', () => {
  render(<PreviewOverview />)
  expect(screen.getByRole('heading', { name: 'Mission Control is coming soon' })).toBeInTheDocument()
  for (const link of screen.getAllByRole('link', { name: /Open client/i })) {
    expect(link.getAttribute('href')).toMatch(/^\/mission-control\/preview\/[a-z0-9-]+$/)
    expect(link.getAttribute('href')).not.toContain('/w/')
  }
  expect(screen.queryByRole('link', { name: /request access|join|upgrade|contact/i })).not.toBeInTheDocument()
  expect(screen.queryByText(/fictional data|read-only preview|demo workspace/i)).not.toBeInTheDocument()
})
```

Add tests for derived totals, unknown-slug `notFound()`, the exact six tabs, active `aria-current`, and the mobile Setup overflow.

- [ ] **Step 2: Run tests and verify they fail**

Run: `npm run test:run -- src/components/mission-control/preview/__tests__/PreviewOverview.test.tsx src/components/mission-control/preview/__tests__/PreviewClientTabs.test.tsx src/components/mission-control/preview/__tests__/PreviewToday.test.tsx src/components/mission-control/preview/__tests__/PreviewAgentConversationView.test.tsx`

Expected: FAIL because the routes and components do not exist.

- [ ] **Step 3: Implement overview and client resolution**

Resolve `params.clientSlug` through `getPreviewClient`; unknown values call `notFound()`. The overview leads with the exact heading “Mission Control is coming soon,” then renders only fixture-derived totals and client cards. Add no request-access, waitlist, upgrade, contact, create, archive, overflow, or edit action.

- [ ] **Step 4: Implement exactly six destinations**

```ts
export const PREVIEW_TABS = [
  { id: 'today', label: 'Today', suffix: '' },
  { id: 'chat', label: 'Agent Chat', suffix: '/chat' },
  { id: 'content', label: 'Content', suffix: '/content' },
  { id: 'brand', label: 'Brand', suffix: '/brand' },
  { id: 'automations', label: 'Automations', suffix: '/automations' },
  { id: 'connectors', label: 'Connectors', suffix: '/connectors' },
] as const
```

Desktop renders the strip. Mobile keeps Today, Agent Chat, and Content directly reachable and puts Brand, Automations, and Connectors in the existing `BottomSheet` pattern labelled Setup.

- [ ] **Step 5: Implement Today and the controlled chat view**

```ts
export interface PreviewAgentViewProps {
  messages: readonly ChatMessageData[]
  status: 'ready' | 'submitted' | 'streaming' | 'error' | 'rate-limited' | 'unavailable'
  error?: string | null
  remainingTurns: number
  onSend: (text: string) => void | Promise<void>
}
```

Reuse `ChatMessage` and tool-activity grouping for presentation only. Plan A passes `status="unavailable"`, `remainingTurns={10}`, and a no-op `onSend`; the composer says “Agent preview is temporarily unavailable.” Do not create canned replies and do not import `useChat` or an agent API.

- [ ] **Step 6: Run presentation tests**

Run: `npm run test:run -- src/components/mission-control/preview/__tests__/PreviewOverview.test.tsx src/components/mission-control/preview/__tests__/PreviewClientTabs.test.tsx src/components/mission-control/preview/__tests__/PreviewToday.test.tsx src/components/mission-control/preview/__tests__/PreviewAgentConversationView.test.tsx`

Expected: PASS; chat cannot issue a request.

- [ ] **Step 7: Commit**

```bash
git add src/app/mission-control/preview src/components/mission-control/preview
git commit -m "feat: build Mission Control preview workspace shell"
```

### Task 6: Build Content and Brand interactions

**Files:**
- Create: `src/app/mission-control/preview/[clientSlug]/content/page.tsx`
- Create: `src/app/mission-control/preview/[clientSlug]/brand/page.tsx`
- Create: `src/components/mission-control/preview/PreviewContent.tsx`
- Create: `src/components/mission-control/preview/PreviewContentDetail.tsx`
- Create: `src/components/mission-control/preview/PreviewBrand.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewContent.test.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewBrand.test.tsx`

**Interfaces:**
- Consumes: `commitPatch(patch: PreviewSessionPatch)` from Task 4.
- Produces: pre-approval content changes visible to Today and later preview-agent patches.
- Produces: Brand form state that never changes the fixed agent-context fixture.

- [ ] **Step 1: Write failing interaction tests**

Test filtering, opening a detail sheet, editing a title, scheduling a draft, and moving an item only among `brief`, `draft`, `needs_edits`, `ready_for_review`, and `scheduled`. Assert no Approve or Publish control exists.

For Brand, edit voice and audience, click Save, assert session-success feedback, and assert the original `client.brand` fixture remains unchanged.

- [ ] **Step 2: Run tests and verify they fail**

Run: `npm run test:run -- src/components/mission-control/preview/__tests__/PreviewContent.test.tsx src/components/mission-control/preview/__tests__/PreviewBrand.test.tsx`

Expected: FAIL because the components do not exist.

- [ ] **Step 3: Implement Content with reducer actions only**

```ts
commitPatch({ type: 'content.saved', clientSlug, content: { ...content, title } })
commitPatch({ type: 'content.status.set', clientSlug, contentId, status: 'scheduled', scheduledFor })
commitPatch({ type: 'content.status.set', clientSlug, contentId, status: 'ready_for_review', scheduledFor: null })
```

Use existing Dialog or `BottomSheet` primitives. Do not use `fetch`, server actions, production content IDs, or `/api/content-feed/**`.

- [ ] **Step 4: Implement Brand as a separate visual draft**

Initialize fields from the fixed brand fixture into `state.brandDrafts[clientSlug]`. Save calls `commitPatch({ type: 'brandDraft.saved', clientSlug, brand })` and announces “Brand setup saved for this session.” Do not write to `client.brand`.

- [ ] **Step 5: Run tests**

Run: `npm run test:run -- src/components/mission-control/preview/__tests__/PreviewContent.test.tsx src/components/mission-control/preview/__tests__/PreviewBrand.test.tsx`

Expected: PASS with `global.fetch` mocked to throw if called.

- [ ] **Step 6: Commit**

```bash
git add 'src/app/mission-control/preview/[clientSlug]/content' 'src/app/mission-control/preview/[clientSlug]/brand' src/components/mission-control/preview
git commit -m "feat: add preview content and brand interactions"
```

### Task 7: Build Automations and simulated Connectors

**Files:**
- Create: `src/app/mission-control/preview/[clientSlug]/automations/page.tsx`
- Create: `src/app/mission-control/preview/[clientSlug]/connectors/page.tsx`
- Create: `src/components/mission-control/preview/PreviewAutomations.tsx`
- Create: `src/components/mission-control/preview/PreviewConnectors.tsx`
- Create: `src/components/mission-control/preview/PreviewConnectorDialog.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewAutomations.test.tsx`
- Create: `src/components/mission-control/preview/__tests__/PreviewConnectors.test.tsx`

**Interfaces:**
- Consumes: `commitPatch(patch: PreviewSessionPatch)` from Task 4.
- Produces: session-only state for Today and Plan B tools.
- Must not consume: `WorkspaceConnectors`, OAuth modals/routes, or production automation hooks.

- [ ] **Step 1: Write failing simulation tests**

```ts
it('connects a fictional account without a request', async () => {
  const fetchSpy = vi.spyOn(global, 'fetch').mockRejectedValue(new Error('network forbidden'))
  renderPreview(<PreviewConnectors clientSlug="meranti-coffee" />)
  await userEvent.click(screen.getByRole('button', { name: 'Connect LinkedIn' }))
  await userEvent.click(screen.getByRole('button', { name: 'Use Meranti Coffee' }))
  expect(screen.getByText('Connected')).toBeInTheDocument()
  expect(fetchSpy).not.toHaveBeenCalled()
})
```

Add automation cases for create, edit, enable, disable, and remount reset.

- [ ] **Step 2: Run tests and verify they fail**

Run: `npm run test:run -- src/components/mission-control/preview/__tests__/PreviewAutomations.test.tsx src/components/mission-control/preview/__tests__/PreviewConnectors.test.tsx`

Expected: FAIL because the components do not exist.

- [ ] **Step 3: Implement automation controls against the reducer**

Create and edit forms accept name, cadence, channel, and enabled state. Validate a non-empty name, a known cadence, and a fixture-catalogue channel. Save calls `commitPatch({ type: 'automation.saved', ... })`; the switch calls `commitPatch({ type: 'automation.enabled.set', ... })` with the final boolean.

- [ ] **Step 4: Implement the fictional connector chooser**

List fixture accounts such as “Meranti Coffee” on LinkedIn and “@meranticoffee” on Instagram. Selection and Disconnect both call `commitPatch({ type: 'connector.connection.set', ... })` with the final connection state. Do not request credentials or imitate OAuth consent.

- [ ] **Step 5: Run tests**

Run: `npm run test:run -- src/components/mission-control/preview/__tests__/PreviewAutomations.test.tsx src/components/mission-control/preview/__tests__/PreviewConnectors.test.tsx`

Expected: PASS with no network calls.

- [ ] **Step 6: Commit**

```bash
git add 'src/app/mission-control/preview/[clientSlug]/automations' 'src/app/mission-control/preview/[clientSlug]/connectors' src/components/mission-control/preview
git commit -m "feat: simulate preview automations and connectors"
```

### Task 8: Verify the visual preview as an independent release

**Files:**
- Test: preview, navigation, auth, and existing live Mission Control suites

**Interfaces:**
- Consumes: the complete Plan A feature.
- Produces: a shippable visual preview with chat safely unavailable until Plan B.

- [ ] **Step 1: Run focused tests**

```bash
npm run test:run -- \
  src/lib/auth/__tests__/safe-next-path.test.ts \
  src/app/auth/__tests__/login-page.test.tsx \
  src/app/auth/callback/route.test.ts \
  __tests__/app/mission-control/page-filter.test.ts \
  __tests__/app/mission-control-workspace-mobile-chrome.test.ts \
  __tests__/lib/clients/workspace-completion-and-confirmation.test.ts \
  __tests__/lib/clients/unlock-gate-moves-to-lens.test.ts \
  src/components/dashboard/__tests__/DashboardNav.test.tsx \
  src/components/dashboard/__tests__/NavSheetContent.test.tsx \
  src/components/dashboard/__tests__/MobileTabBar.test.tsx \
  src/lib/mission-control/preview \
  src/components/mission-control/preview
```

Expected: PASS.

- [ ] **Step 2: Run static and production checks**

```bash
npx tsc --noEmit
npm run build
npm run docs:check
git diff --check
```

Expected: all commands exit 0. The build is mandatory because route-group ownership is not proven by TypeScript.

- [ ] **Step 3: Run responsive and keyboard smoke tests**

At widths 320, 390, 768, 1,024, 1,440, and 2,560 verify no page-level horizontal scroll; all six tabs are reachable; safe-area clearance and 44px targets hold; focus is visible; dialogs trap and return focus; selected states are announced; and reduced motion is respected.

Verify staff `/mission-control` still renders the live workbench, non-staff `/mission-control` reaches the preview, direct preview access works for both roles, and refresh resets simulated changes.

- [ ] **Step 4: Confirm browser network isolation**

Exercise Brand, Content, Automations, Connectors, and the disabled chat composer. Expected requests are Next route navigation and static assets only. There must be no `/api/w/**`, `/api/agent/**`, `/api/content-feed/**`, OAuth, media-provider, credit mutation, or publishing request.

- [ ] **Step 5: Commit verification-only fixes**

```bash
git add src/app/mission-control src/components/mission-control/preview src/lib/mission-control/preview src/lib/dashboard src/components/dashboard src/app/auth src/lib/auth __tests__
git commit -m "test: verify Mission Control visual preview"
```

Skip the commit when verification required no changes.
