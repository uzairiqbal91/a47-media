# ENG-1252 How it works Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Execute sequentially in the main session, as required by this repository's Codex tool mapping. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Explain consumer creation in four reusable steps, automatically shown until dismissed on the account and permanently available in the Help Center.

**Architecture:** Store a separate nullable dismissal timestamp on `publishers`. The dashboard home reads it using the authenticated Supabase client and renders the existing dialog around a shared steps component. A session-scoped POST endpoint saves dismissal; both Help Center designs render the same component without changing account state.

**Tech Stack:** Existing Next.js App Router, React, Supabase, Radix dialog, Lucide icons, Sonner, Tailwind theme tokens, Vitest/Testing Library, and the existing Postgres integration harness. No new packages.

**Spec:** [Design](../specs/2026-10-26-eng-1252-how-it-works-design.md)

## Global Constraints

- Consumer `/dashboard` and `/dashboard/help` only; support both values of `isCreatorNewDirectionEnabled()`.
- Exactly four steps, decorative icons, visible numbers, one or two plain sentences each. Use the design's proposed copy; Andre must confirm final copy before shipping.
- Existing accounts also start unseen. No dismissal backfill and no reuse of `creator_onboarding_completed_at`.
- Podcast is omitted because its consumer route redirects to Mission Control. No retired tools, amounts, or fixed reset weekdays.
- Preserve existing ownership policies and authenticated clients. No billing, credit, service-authorization, or workspace changes.
- Keep the current linked worktree and ticket branch `shiwei/eng1252-onboarding-tips`; changing its name is unnecessary.
- Temporary `docs/superpowers/**` files must be removed before a PR is ready. Keep durable context in ENG-1252.

## Review Focus

1. Simultaneous or repeated dismissals must succeed without replacing the first timestamp. Task 1 pins the conditional update and the already-saved response.
2. A failed read or a failed save is not a successful dismissal. Tasks 1 and 3 exercise database errors, missing rows, HTTP failures, rejected fetches, and explicit Retry.
3. Navigating away, returning through browser history, or refreshing during a save must not discard a confirmed dismissal. Task 3 covers keepalive/cached-route behavior; Task 4 checks real browser history and a second session.
4. Existing signup completion must not suppress the guide, and account switching must not inherit another account's UI state. Tasks 1 and 3 cover separate state and account-keyed rendering.
5. Automatic opening has no trigger for focus restoration. Task 3 tests a stable focus target, trapped Tab navigation, Escape, and no focus theft when navigating away.

## Task 1: Account persistence and authenticated dismissal

**Files:**
- Create via `supabase migration new dashboard_how_it_works`: one generated file in `supabase/migrations/`.
- Modify `src/types/database.ts`, only `Database.public.Tables.publishers.Row/Insert/Update`.
- Create `src/app/api/dashboard/how-it-works/dismiss/route.ts` and colocated `route.test.ts`.
- Modify `__tests__/security/external-review-only-inventory.test.ts`, `HOUSEKEEPING` entry.
- Create `__tests__/integration/dashboard-how-it-works.test.ts`.

**Interfaces:**
- Database field: `dashboard_how_it_works_dismissed_at timestamptz`, nullable, no non-null default. The migration performs no data update.
- `POST(): Promise<NextResponse>` at `/api/dashboard/how-it-works/dismiss`; no body, target account, or client timestamp required. Success: `200 { ok: true }`; unauthenticated: 401; missing own profile: 404; database failure: 500 with a generic error.
- Typed Row field `string | null`; optional Insert/Update fields `string | null`. Do not add a required field to the separate hand-written `Publisher` interface used by unrelated fixtures/forms.

- [ ] **Step 1 — Write failing route and database tests.** Model the route mock on `api/onboarding/complete/route.test.ts`. Authenticate account A; assert all updates use `.eq('id', A)`, write only the server-generated dismissal timestamp, and include `.is('dashboard_how_it_works_dismissed_at', null)`. A forged request body naming account B must not target B. Unauthenticated/auth-error requests never query or mutate publishers. An already saved row, including a zero-row conditional update caused by a concurrent save, returns 200 and keeps its timestamp. Missing profile returns 404; update/read errors return 500. In the Postgres test use `seedUser`, `asRole`, and `asAdmin`: assert new profiles start null, the owner can set their flag, an unrelated account/anon cannot read or change it, and signup completion is unchanged. Inspect the migration for the absence of a dismissal backfill; the browser acceptance test will cover a pre-existing account.

```ts
expect(response.status).toBe(200)
expect(await response.json()).toEqual({ ok: true })
expect(after.dashboard_how_it_works_dismissed_at).toBe(firstDismissal)
expect(after.creator_onboarding_completed_at).toEqual(before.creator_onboarding_completed_at)
expect(intruderUpdate.rowCount).toBe(0)
```

- [ ] **Step 2 — Run the route tests before implementation.** `npx vitest run src/app/api/dashboard/how-it-works/dismiss/route.test.ts` must fail because the handler is absent. Run the new integration test with the existing disposable database harness; a missing-column failure is the expected initial result.
- [ ] **Step 3 — Implement schema, types, handler, and inventory entry.** Inspect installed `supabase --help`/migration help before generating the file; check the current Supabase changelog and relevant official update/filter/auth documentation before implementation. Add only the column and its description. Authenticate with `createClient().auth.getUser()`. Use a conditional update scoped to `user.id`; when it returns no row, read that same profile to distinguish an existing dismissal from a missing profile or error. Handle database errors and unexpected exceptions without a success response. Classify the endpoint as own-account housekeeping, matching `/api/onboarding/complete`. No extra grants, triggers, RPCs, or new persistence helper are needed.
- [ ] **Step 4 — Verify persistence and access checks.** Run the route test plus `npx vitest run __tests__/security/external-review-only-inventory.test.ts`. Run `npm run test:integration -- __tests__/integration/dashboard-how-it-works.test.ts`; the harness replays the schema first. Use its existing `TEST_ADMIN_DATABASE_URL` setup with local/disposable Postgres, never a staging or production URL. Expected: all selected tests pass; repeated calls preserve the timestamp.
- [ ] **Step 5 — Commit the focused deliverable.** Include migration, generated database type edits, handler, inventory classification, and their tests. Message: `ENG-1252: persist dashboard guide dismissal per account`.

## Task 2: Shared steps and both Help Center designs

**Files:**
- Create `src/components/help/HowItWorksSteps.tsx` and `src/components/help/__tests__/HowItWorksSteps.test.tsx`.
- Modify `src/app/dashboard/help/page.tsx`; create colocated `page.test.tsx`.

**Interfaces:**
- `HowItWorksSteps({ onNavigate }: { onNavigate?: () => void }): React.JSX.Element` renders only the four-step ordered list. It owns the single copy and icon mapping. Internal Next links call the optional callback as they are activated, preserving normal and modified-click navigation.
- Help-page sections provide their own `h2` heading **How it works** and use the shared list above `HelpSearch`. Viewing Help Center never calls the dismissal endpoint.

- [ ] **Step 1 — Write failing component/page tests.** Assert one ordered list with exactly four list items, numbered 1–4, the four exact headings from the design, decorative icons hidden from assistive technology, and the existing studio/Library/usage destinations. Assert no podcast or retired-tool copy. Render the Help page with each flag value and an authenticated mock; the guide precedes the search and is present regardless of dismissal state. Preserve existing unauthenticated redirects. Assert search/topic behavior still works in the existing HelpSearch suite.

```ts
expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(4)
expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/dashboard/library')
expect(screen.getByRole('link', { name: 'Settings → Usage' })).toHaveAttribute('href', '/dashboard/settings?tab=usage')
```

- [ ] **Step 2 — Verify the new tests fail.** `npx vitest run src/components/help/__tests__/HowItWorksSteps.test.tsx src/app/dashboard/help/page.test.tsx` must fail on the absent component/section.
- [ ] **Step 3 — Implement the list and Help sections.** Reuse Lucide icons and existing theme/typography tokens. Use readable stacked items on narrow screens and a compact two-column list where space permits. Keep ordinary links at least 44px tall and focus-visible. Make the guide a separate top section; preserve the current five Getting started destination cards, FAQs, and search behavior without rewriting `HelpSearch`.
- [ ] **Step 4 — Run focused verification.** `npx vitest run src/components/help/__tests__/HowItWorksSteps.test.tsx src/app/dashboard/help/page.test.tsx src/components/help/__tests__/HelpSearch.test.tsx` must pass.
- [ ] **Step 5 — Commit the focused deliverable.** Message: `ENG-1252: add shared four-step guide to Help Center`.

## Task 3: Automatic dialog and all dismissal paths

**Files:**
- Create `src/components/dashboard/HowItWorksDialog.tsx` and `src/components/dashboard/__tests__/HowItWorksDialog.test.tsx`.
- Modify `src/app/dashboard/page.tsx`; create colocated `page.test.tsx`.

**Interfaces:**
- `HowItWorksDialog(): React.JSX.Element` initially opens when mounted. The server mounts it only after a successful own-profile read with a null dismissal timestamp, with `key={user.id}` to isolate account state.
- One local dismissal handler closes immediately and POSTs to Task 1's endpoint with `keepalive: true`. It suppresses duplicate requests while one is pending, but allows an explicit retry after failure. On success call `router.refresh()` to invalidate stale client route data.
- The shared list receives this handler through `onNavigate`. The dialog's Help Center link also saves dismissal. Keep native link navigation; do not await a database response before letting the person leave.
- Render both home variants inside a stable wrapper with `id="dashboard-home"` and `tabIndex={-1}`. On closing while still on Home, restore focus there; when navigating away, preserve navigation's own focus handling.

- [ ] **Step 1 — Write failing dialog/page tests.** Cover null versus non-null flags in both home branches, previously completed signup onboarding with a null guide flag, and unauthenticated redirects. If the flag read fails or returns no profile, Home still renders, a diagnostic is logged, no dismissal is written, and the next server read can try again; do not cache the failure as dismissed. Test mounting a second account after the first account closed its guide. For Got it, close button, Escape, outside click, and a step/footer link, assert immediate close and exactly one pending keepalive POST. Keep the request unresolved in the test to prove closing/navigation is not blocked. On HTTP/network failure show **We couldn't save your choice. This guide may appear again.** with a working **Retry** action; only confirmed success refreshes the router. Verify the dialog's accessible name/description, Tab containment, and Home focus restoration.

```ts
expect(screen.getByRole('dialog', { name: 'How it works' })).toBeInTheDocument()
await user.keyboard('{Escape}')
expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
expect(fetch).toHaveBeenCalledWith('/api/dashboard/how-it-works/dismiss', { method: 'POST', keepalive: true })
expect(document.getElementById('dashboard-home')).toHaveFocus()
```

- [ ] **Step 2 — Verify tests fail before implementation.** `npx vitest run src/components/dashboard/__tests__/HowItWorksDialog.test.tsx src/app/dashboard/page.test.tsx` must fail on the missing dialog/integration.
- [ ] **Step 3 — Implement the local dialog and page integration.** Reuse `Dialog`, `DialogContent kind="form"`, `DialogTitle`, `DialogDescription`, `DialogFooter`, and `Button`. Use the design's title/introduction/footer/Got it copy and Task 2's exact steps. Apply portal-local creator theme classes and viewport-constrained scrolling; do not modify the shared dialog primitive. Read only `dashboard_how_it_works_dismissed_at` for the authenticated publisher in Home. Keep the existing home/audio feature logic. Do not mount the automatic dialog in dashboard layout, Help Center, or agency routes. A failed save must not open the guide again during the same page visit; the toast explains the next-visit consequence.
- [ ] **Step 4 — Run focused regressions.** `npx vitest run src/components/dashboard/__tests__/HowItWorksDialog.test.tsx src/app/dashboard/page.test.tsx src/app/dashboard/help/page.test.tsx src/app/dashboard/layout.test.tsx src/app/api/onboarding/complete/route.test.ts src/components/ui/__tests__/dialog.test.tsx` must pass. Add no browser-storage seen flag and no dependency.
- [ ] **Step 5 — Review scope and commit.** Apply the React quality checklist and sequential `deslop-council` review to changed components only. Fix material findings, rerun affected checks, then commit: `ENG-1252: show dashboard guide until account dismissal`.

## Task 4: Full verification and staging acceptance

**Files:** No additional product files are expected. Record acceptance evidence on ENG-1252; remove the temporary design/plan from a ready PR.

**Interfaces:** Consumes Tasks 1–3. Produces a reviewable branch and staging evidence for each acceptance requirement; deployment and copy confirmation remain explicit checkpoints, not assumed successes.

- [ ] **Step 1 — Verify the complete diff.** Run `npm run test:run`, `npm run test:integration`, `npm run build`, `npm run docs:check`, and `git diff --check`. Confirm migration-fresh-replay CI passes. Compare failing test names against `main` if failures appear; a red main stops integration. Do not upgrade dependencies or dismiss failures as inherited. Keep unavailable checks explicitly recorded until they can run.
- [ ] **Step 2 — Check the local UI in a real browser.** At 375px and desktop width in light/dark modes, verify readable steps, no horizontal overflow, scroll access to all actions, visible focus, accurate dialog name/description, Tab containment, Escape, and restored Home focus. Check both dashboard designs. Confirm links resolve correctly, keyboard navigation and Help search still work, and opening Help Center leaves the dismissal timestamp unchanged. Fail a dismissal request and exercise Retry. Validate back/forward navigation after saving and leaving through a step link.
- [ ] **Step 3 — Obtain final copy confirmation and prepare release.** Present the actual implementation and proposed four-step copy to Andre before shipping, per ENG-1252. Use the repository's deployment skills/workflow to prepare the staging release. Confirm the exact staging Supabase project and branch before any remote migration; apply only this reviewed non-billing migration, before code that selects its column. Do not bulk-push unrelated pending migrations or merge into `main`. Capture migration and deployment identifiers. If rollout must be undone, revert the UI/API and leave the harmless dismissal column/data intact.
- [ ] **Step 4 — Verify staging at `https://stg.a47media.com`.** Use a pre-existing account whose new flag is null: open Home, confirm four steps, dismiss, refresh, navigate away/back, then sign in as the same account in a separate browser/session with empty browser storage. The guide must stay closed, with the saved timestamp unchanged. A second undismissed account must still see it. Check both Help designs and the mobile/theme/keyboard cases. These checks need an authenticated staging session; report precisely if unavailable instead of claiming they passed.
- [ ] **Step 5 — Complete the handoff.** Keep ENG-1252 In Progress until staging acceptance is real. Remove temporary `docs/superpowers/**` artifacts before ready review; retain copy/architecture/verification context in Linear. If creating a PR, include ENG-1252 in its title, link it to the issue, attach it to this chat, and distinguish verified checks from pending copy or staging work. Do not mark the issue done on local tests alone.

## Plan review outcome

Sequential devil-review: proceed with the scoped design. Added the required account-housekeeping security inventory classification; explicit zero-row/race handling; router cache invalidation; keepalive navigation saves; read-failure behavior; and focus restoration for a dialog with no trigger. Kept the existing five Help destination cards because replacing them is outside this issue. No package, shared dialog API, signup onboarding, or billing changes are warranted.

Execution method is already set by repository instructions: sequential work in this session. Implementation has not started. Review this plan before beginning Task 1.
