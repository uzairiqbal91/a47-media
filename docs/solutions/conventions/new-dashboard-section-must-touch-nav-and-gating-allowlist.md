---
title: "A new dashboard section must be added to BOTH nav-items.ts AND the gated-user route allowlist — nav alone renders a link the guard bounces"
date: "2026-08-03"
category: "conventions"
module: "src/lib/dashboard/nav-items.ts, src/lib/constants/feature-gating.ts, src/components/dashboard/DashboardRouteGuard.tsx"
problem_type: "convention"
component: "frontend_stimulus"
severity: "medium"
applies_when:
  - adding a new /dashboard/* section or page
  - reviewing a PR that touches nav-items.ts without touching feature-gating.ts (or vice versa)
  - debugging a report of "clicking X in the sidebar sends me to AI Videos"
tags:
  - dashboard
  - navigation
  - feature-gating
  - route-guard
  - full-platform-access
  - access-model-split
---

# A new dashboard section needs nav-items.ts AND the gating allowlist

## Context

Shipping the AI Voice studio (`/dashboard/ai-voice`, Aug 2026), the section was added to
`src/lib/dashboard/nav-items.ts` — the sidebar rendered the link — but clicking it bounced
straight back to `/dashboard/ai-videos`. No error, no 403, nothing in the server log except a
successful `GET /dashboard/ai-voice 200` followed immediately by a `GET /dashboard/ai-videos 200`.

The bounce comes from `DashboardRouteGuard`, a client-side guard mounted in the dashboard
layout: for any user with `full_platform_access = false` — the **default**, since it is a
dormant legacy flag almost nobody has set — every `/dashboard/*` path not in
`ALLOWED_ROUTES_FOR_GATED_USERS` (`src/lib/constants/feature-gating.ts`) is
`router.replace`'d to `/dashboard/ai-videos`.

So the nav and the guard hold two independent copies of "which sections exist", and nothing
enforces the pairing. This is the same bug class this repo has shipped twice before in the
workspace section ("a list surface and its detail surface must share one access model"):
one surface says the thing exists, a second surface's separate allowlist says it doesn't.

## Guidance

Adding a dashboard section means touching **two** files, always together:

```ts
// 1. src/lib/dashboard/nav-items.ts — renders the sidebar link
{ label: 'AI Voice', href: '/dashboard/ai-voice', icon: AudioLines },

// 2. src/lib/constants/feature-gating.ts — lets gated users actually reach it
export const ALLOWED_ROUTES_FOR_GATED_USERS = [
  ...
  '/dashboard/ai-voice',
]
```

When reviewing a PR that adds a nav entry, grep for the same path in
`feature-gating.ts`; when one appears without the other, that is the bug, not a style nit.

The symptom signature is distinctive and worth remembering: **navigation "works" (200 in the
server log) and is then silently replaced client-side** — because the guard is a client
component doing `router.replace` in a `useEffect`, not middleware. Server logs show two
successful GETs back to back; the browser console shows the pathname flip.

## Why This Matters

- The failure is silent and looks like a router bug, not an access-control miss — no 4xx
  anywhere. It costs real debugging time precisely because everything reports success.
- `full_platform_access = false` is the default state, so the bounce hits **every ordinary
  user** while often being invisible to whoever built the feature (staff accounts may be
  unlocked), letting it survive to production.
- The route guard reads its allowlist from a constants file that lives in neither the nav
  nor the page tree — nothing about building a page surfaces its existence.

## When to Apply

Any new `/dashboard/*` section, and any review of a change to `nav-items.ts`,
`feature-gating.ts`, or `DashboardRouteGuard.tsx`.

## Examples

The AI Voice fix (one line, after the studio was fully built and tested):

```ts
// src/lib/constants/feature-gating.ts
export const ALLOWED_ROUTES_FOR_GATED_USERS = [
  '/dashboard/ai-videos',
  '/dashboard/ai-avatars',
  '/dashboard/ai-images',
  '/dashboard/ai-voice',   // ← the missing pairing
  '/dashboard/story-studio',
  '/dashboard/reels',
  '/dashboard/settings',
  '/dashboard/help',
]
```

A durable fix would derive the guard's allowlist from `navItems` itself (every linked
section is reachable; gate only the extras) — noted as a candidate refactor, not done in the
AI Voice PR to keep it surgical.
