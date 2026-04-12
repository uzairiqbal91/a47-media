---
title: Removing Dead Dashboard Routes Without Breaking Bookmarks or Back-Links
category: best-practices
problem_type: refactor_pattern
component: dashboard_routes
date: 2026-04-13
pr: 180
plan: docs/plans/2026-04-13-refactor-remove-dashboard-video-route-plan.md
brainstorm: docs/brainstorms/2026-04-12-remove-heygen-video-route-brainstorm.md
status: resolved
tags: [deprecation, routing, nextjs, scope-discipline, link-audit]
---

# Removing Dead Dashboard Routes Without Breaking Bookmarks or Back-Links

## Problem

When a dashboard feature is retired (here: the HeyGen-powered `/dashboard/video` Video Studio), the naive move is to delete the `page.tsx` file and call it done. That leaves three footguns:

1. **Bookmarks 404.** Users, saved tabs, and external links still point at the route. Deletion turns all of them into silent errors.
2. **Stale back-links.** Other pages in the app may deep-link into the removed route via query params. Here, `/dashboard/articles/[id]?from=video` rendered a "Back to Video" button — deleting the target leaves the button pointing at a 404.
3. **Scope creep.** "Remove the feature" quickly metastasizes into "remove the worker pipeline, env vars, tables, storage assets, related components" — a much larger and riskier PR than the user asked for.

Additional trap: **old planning docs can mislead**. A Feb-2026 brainstorm warned that `TIKTOK_REDIRECT_URI` pointed at `/dashboard/video`. That had been migrated months later to `/dashboard/settings/tiktok-callback`. Trusting the old doc without verifying would have blocked the refactor on a non-existent risk.

## Pattern

### 1. Pick the smallest defensible scope, write it down

Before touching code, explicitly enumerate what is **in** scope and what is **out**. A dead UI feature has at least three scope levels:

| Scope | What it touches | When to pick it |
|---|---|---|
| **UI only** | Route page, nav entries, deep-link back-references | Fastest, reversible. Default when the backend is shared, the worker still runs, or the user wants a quick reduction. |
| **Provider only** | Above + one provider client (e.g. HeyGen) + related env vars. Keeps the feature on a fallback provider. | When the feature may come back but a specific vendor is out. |
| **Full tear-out** | Above + worker pipeline, DB tables, storage assets, all env vars, related components | When the feature is confirmed dead for good and a deep cleanup is the explicit goal. |

Write the out-of-scope list into the plan. It becomes a contract that prevents scope creep during implementation and review.

### 2. Replace, don't delete

For a UI-only removal, ship a 6-line Server Component redirect instead of deleting `page.tsx`:

```tsx
// src/app/dashboard/<dead-route>/page.tsx
import { redirect } from 'next/navigation'

export default function DeadRoutePage() {
  redirect('/dashboard/<replacement-route>')
}
```

Cost: 6 lines. Benefit: bookmarks resolve, deep links resolve, and the redirect is discoverable in analytics (so you can measure decay and delete for real later).

Destination should be the nearest active equivalent — here, `DashboardRouteGuard` was already redirecting gated users to `/dashboard/ai-videos`, which confirmed it as the right target.

### 3. Audit three link surfaces before declaring victory

`grep -rn "<route-path>" src/` catches most hits, but specifically check:

| Surface | Why | Example from PR #180 |
|---|---|---|
| **PAGE_TITLES / breadcrumb maps** | Route→label maps hold orphan entries long after the nav link is gone | `DashboardHeader.tsx:38` had `'/dashboard/video': 'Video Studio'` |
| **Back-link conditionals in other pages** | Pages often branch back-link target on `?from=<origin>` query params | `articles/[id]/page.tsx` had a `?from=video` branch returning `/dashboard/video` |
| **Self-navigation inside the dead component itself** | Client components may `pushState`/`replaceState` to their own route | `VideoStudio.tsx:116` did `replaceState({}, '', '/dashboard/video?tab=library')` |

The third case is subtle: if the component is truly dead (no importers), self-navigation is unreachable and safe to leave. If the component still runs from another entry point, you have a bigger refactor on your hands — surface this early.

### 4. Verify stale references against current reality

Old brainstorms, plans, and `.env.example` comments are write-once and rot fast. Before letting one of them block or mis-scope your refactor:

- `grep -rn "<env-var-name>" src/` for the actual current wiring
- Read the `process.env.<VAR>` call site
- Compare to what the old doc claims

If they disagree, **trust the code, update the doc**. In this PR, the Feb brainstorm's claim that `TIKTOK_REDIRECT_URI` pointed at `/dashboard/video` was wrong — `src/app/api/tiktok/access-token/route.ts:32` and a later plan file both confirmed it had been migrated to `/dashboard/settings/tiktok-callback`.

### 5. Clean up orphaned prop shapes

When you remove the only consumer of a query param, also remove the prop from the page interface. `resolvedSearchParams` binding + `searchParams: Promise<{ from?: string }>` in `ArticlePageProps` became dead weight once the branch collapsed — dropping them keeps the type surface honest and prevents a future reader from thinking `from` is a supported URL contract.

## Acceptance Checklist

Copyable for future deprecation PRs:

- [ ] Scope written down with explicit out-of-scope list (brainstorm or plan)
- [ ] `page.tsx` replaced with a `redirect()` Server Component (not deleted)
- [ ] Grep for route path literal in `src/` returns zero hits in live call sites
- [ ] PAGE_TITLES / breadcrumb / nav maps scrubbed
- [ ] All `?from=<origin>`-style back-link branches in other pages collapsed
- [ ] Orphaned prop-shape entries removed from sibling page interfaces
- [ ] OAuth / webhook / callback env vars verified against current code, not old docs
- [ ] `npm run build` green
- [ ] Manual: hit the old route → confirm redirect
- [ ] Manual: hit the pages that used to deep-link into it → confirm back buttons still work

## Anti-Patterns

- **Hard delete without a redirect.** Turns every stale bookmark into a 404. Save ~6 lines, lose user trust.
- **Grep and stop at the page file.** Misses the three link surfaces above. Always check PAGE_TITLES-style maps and cross-page back-link conditionals.
- **Trusting a 6-month-old brainstorm about env vars.** They rot. Verify against current `process.env.*` call sites.
- **Letting "clean up the codebase" metastasize into the whole backend.** If the user says "UI only," lock it in the plan and hold the line — a follow-up ticket is cheaper than a sprawling PR.
- **Keeping dead components "just in case."** Fine for a scoped interim PR (this one), but file the follow-up ticket immediately so dead code doesn't become permanent.

## Related

- PR: [#180 refactor: redirect /dashboard/video to /dashboard/ai-videos](https://github.com/andreteow/a47-newsroom-platform-andre/pull/180)
- Plan: [2026-04-13-refactor-remove-dashboard-video-route-plan.md](../../plans/2026-04-13-refactor-remove-dashboard-video-route-plan.md)
- Brainstorm: [2026-04-12-remove-heygen-video-route-brainstorm.md](../../brainstorms/2026-04-12-remove-heygen-video-route-brainstorm.md)
- Prior hardening context: [docs/solutions/security-issues/video-studio-monolith-security-refactor.md](../security-issues/video-studio-monolith-security-refactor.md)
