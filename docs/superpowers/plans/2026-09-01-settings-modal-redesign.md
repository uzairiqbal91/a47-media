# Settings Modal Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Complete every checkbox test-first.

**Goal:** Replace the creator Settings page with a route-aware modal, simplify Profile to three fields, and move transaction history from Credits to Usage.

**Architecture:** Reuse the shared Radix Dialog in a client shell rendered by both the canonical Settings route and a dashboard parallel/intercepted route. Split BillingTab by responsibility; keep all APIs and database contracts unchanged.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Radix Dialog, Tailwind CSS, Supabase, Vitest, Testing Library.

**Spec:** docs/superpowers/specs/2026-09-01-settings-modal-redesign.md

## Global Constraints

- No new dependency, database change, or credit/checkout contract change.
- Preserve current uncommitted dashboard-shell work with surgical edits.
- Keep tab=billing as a Credits alias for Stripe returns.
- Keep stored legacy profile columns and the avatar API; remove only their Profile UI.

---

### Task 1: Route-aware modal shell

**Files:**
- Create: src/components/settings/SettingsDialog.tsx
- Create: src/components/settings/SettingsRouteContent.tsx
- Create: src/components/settings/__tests__/SettingsDialog.test.tsx
- Create: src/app/dashboard/@modal/default.tsx
- Create: src/app/dashboard/@modal/(.)settings/page.tsx
- Modify: src/app/dashboard/settings/page.tsx
- Modify: src/app/dashboard/layout.tsx
- Create: __tests__/app/settings-modal-route.test.ts

**Interfaces:** SettingsDialog accepts user, publisher, and closeMode ('back' or 'dashboard'). SettingsRouteContent performs the existing authenticated publisher load and throws on a publisher read failure rather than rendering empty editable fields. DashboardLayout accepts a modal React node.

- [ ] Write failing SettingsDialog tests asserting: an accessible dialog named Settings; full-screen behavior below the lg breakpoint; explicit safe-top and safe-bottom padding; Escape and the built-in Close control in dashboard mode call router.replace('/dashboard'); Close in back mode calls router.back(). These catch lost modal semantics, unsafe-area overlap, unsafe direct-history navigation, and broken intercepted return. Leave exact desktop geometry to browser verification rather than coupling tests to every Tailwind utility.
- [ ] Run `npx vitest run src/components/settings/__tests__/SettingsDialog.test.tsx`; verify it fails because SettingsDialog does not exist.
- [ ] Implement SettingsDialog with the shared Dialog, DialogContent, DialogTitle, and DialogDescription. Use full-screen sizing through 1023px, switch to the bounded two-column surface at lg, consume --safe-top/--safe-bottom, and give the content column independent scrolling.
- [ ] Move the current page's auth/publisher query into SettingsRouteContent. Throw on query failure. Canonical Settings passes closeMode dashboard; intercepted Settings passes closeMode back. Add a null @modal default.
- [ ] Add the modal slot after the scroll-container div but before the closing CreditBalanceProvider. This keeps it outside main while preserving the provider BillingTab requires.
- [ ] Add a new structural test asserting the parallel default/intercepted routes exist and the modal appears after </main> but before </CreditBalanceProvider>. Do not edit the currently dirty dashboard-layout-mobile-chrome test or its unrelated pre-existing pl-20/pl-24 mismatch.
- [ ] Run `npx vitest run src/components/settings/__tests__/SettingsDialog.test.tsx __tests__/app/settings-modal-route.test.ts`; verify PASS.

### Task 2: Usage tab and Credits split

**Files:**
- Create: src/components/settings/UsageTab.tsx
- Create: src/components/settings/__tests__/UsageTab.test.tsx
- Modify: src/components/settings/SettingsForm.tsx
- Modify: src/components/settings/BillingTab.tsx
- Modify: src/components/settings/__tests__/SettingsForm.test.tsx
- Modify: src/components/settings/__tests__/BillingTab.test.tsx
- Modify: src/lib/activity/normalize.ts
- Modify: src/lib/activity/normalize.test.ts
- Modify surgically: src/lib/help/faq-entries.ts
- Modify surgically: src/lib/help/__tests__/faq-entries.test.ts

**Interfaces:** UsageTab fetches GET /api/credits/transactions?limit=20 and owns loading, empty, error/retry, and transaction rows. BillingTab retains balance, packages, checkout, purchase success, and cancellation. SettingsForm recognizes profile, security, credits, and usage.

- [ ] Add failing SettingsForm tests: selecting usage calls router.replace('/dashboard/settings?tab=usage', { scroll: false }); tab=usage renders a Usage heading and Usage content; tab=billing still renders Credits.
- [ ] Add failing UsageTab tests using literal responses: empty transactions show No credit activity yet; a 500 History unavailable response shows an alert and Retry activity; retry loads the empty state; +30 uses primary tone and -4 uses destructive tone.
- [ ] Remove the old transaction-error test from BillingTab only after equivalent Usage coverage exists. Add an assertion that BillingTab does not request /api/credits/transactions on mount.
- [ ] Run `npx vitest run src/components/settings/__tests__/SettingsForm.test.tsx src/components/settings/__tests__/UsageTab.test.tsx src/components/settings/__tests__/BillingTab.test.tsx`; verify RED because Usage is absent.
- [ ] Add Usage to SECTIONS with an existing Lucide icon and description 'Your credit activity and balance changes.' Move transaction state, fetch, retry, date/amount formatting, and rows from BillingTab to UsageTab.
- [ ] Keep Billing balance animation and Stripe success/cancel behavior, but remove transaction fetching and Recent activity.
- [ ] Change normalized credit activity from View billing/?tab=billing to View usage/?tab=usage. Keep purchase prompts on Credits.
- [ ] Change only the generation-failure and credits-and-refunds help copy/actions from Billing/Credits to Usage. Preserve every other existing uncommitted Help edit, and keep buy/top-up actions on Credits.
- [ ] Run `npx vitest run src/components/settings/__tests__/SettingsForm.test.tsx src/components/settings/__tests__/UsageTab.test.tsx src/components/settings/__tests__/BillingTab.test.tsx src/lib/activity`; verify PASS.

### Task 3: Simplified Profile

**Files:**
- Modify: src/components/settings/ProfileTab.tsx
- Modify: src/components/settings/__tests__/ProfileTab.test.tsx

**Interface:** Public props stay unchanged. Submit writes exactly name, bio, and updated_at before filtering by authenticated user ID.

- [ ] Replace old Profile expectations with a failing test asserting Display name, disabled Email, and Bio exist while Timezone, Phone number, Upload profile photo, Interests, and avatar-colour controls do not.
- [ ] Add a failing submit test that edits name/bio and expects update({ name: 'Updated name', bio: 'Updated bio', updated_at: expect.any(String) }) exactly.
- [ ] Run `npx vitest run src/components/settings/__tests__/ProfileTab.test.tsx`; verify RED because legacy controls and payload remain.
- [ ] Remove avatar/timezone/phone/interests state, handlers, refs, effects, icons, and imports. Preserve feedback, save state, Supabase update, and user-ID filter. Do not delete the avatar route or interests component.
- [ ] Run `npx vitest run src/components/settings/__tests__/ProfileTab.test.tsx`; verify PASS.

### Task 4: Verification

- [ ] Run `npx vitest run src/components/settings src/components/dashboard/__tests__/DashboardHeader.test.tsx src/components/dashboard/__tests__/DashboardNav.test.tsx src/components/dashboard/__tests__/MobileTabBar.test.tsx __tests__/app/settings-modal-route.test.ts src/lib/activity src/lib/help/__tests__/faq-entries.test.ts`; require zero failures in this change's scope. Record the unrelated pre-existing dashboard-layout-mobile-chrome pl-20/pl-24 failure separately rather than rewriting it.
- [ ] Run `npx tsc --noEmit`, `git diff --check`, and `npm run build`; require exit 0. The build validates the intercepted-route tree.
- [ ] Browser-check 390, 768, 1024, and 1440 pixels: preserved dimmed background; full-screen mobile/tablet through 1023px; centered two-column desktop at lg; safe areas; focus trap; Escape/backdrop/close; safe direct-load close; three-field Profile; Credits without history; purchase sheet above Settings; one loaded and one error/retry Usage state.
- [ ] Re-read the approved spec against the final diff and confirm no unrelated working-tree edits were staged or rewritten.
