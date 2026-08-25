---
title: "fix: Mobile responsive sidebar layout"
type: fix
status: completed
date: 2026-03-12
origin: docs/brainstorms/2026-03-12-mobile-responsive-sidebar-brainstorm.md
---

# fix: Mobile Responsive Sidebar Layout

## Overview

On viewports below `lg` (1024px), a blank column appears on the left where the sidebar would be. Content doesn't fill the full screen width, and two header bars stack unnecessarily.

## Problem Statement

`DashboardNav` renders its mobile header (`<div className="lg:hidden">`) as a sibling of the main content area inside a **horizontal flex** container (`layout.tsx` line 50). On mobile:

1. The desktop `<aside>` is `position: fixed` (out of flow) — no problem
2. The mobile header div is **in flow** and participates as a flex-row child
3. This creates a left column (mobile header) + right column (main content) instead of stacking vertically

Additionally, two sticky headers stack on mobile: the navy bar (logo + hamburger) from DashboardNav and the white bar (page title + avatar) from DashboardHeader — wasting vertical space.

(see brainstorm: `docs/brainstorms/2026-03-12-mobile-responsive-sidebar-brainstorm.md`)

## Proposed Solution

Three changes across three files:

### 1. `DashboardNav.tsx` — Sidebar only

Remove the mobile header section entirely (lines 177-211: the `<div className="lg:hidden">` block with Sheet, hamburger button, logo, and hydration guard). The component renders **only** the desktop `<aside>` with hover-expand behavior. Export `navItems` so DashboardHeader can use it.

### 2. `DashboardHeader.tsx` — Absorb mobile header

Render two responsive variants inside a single `<header>`:

- **Mobile (`lg:hidden`)**: Navy (`bg-secondary`) compact bar with hamburger, page title (truncated), notification bell, avatar. Hamburger opens a `Sheet` with the full nav content.
- **Desktop (`hidden lg:block`)**: Current white bar (page title, credits, lenses, notifications, avatar) — unchanged.

DashboardHeader already has `user`, `creditBalance`, `lensCount`, `pathname`, page title logic, NotificationBell, and avatar dropdown. Adding hamburger + Sheet + logo is minimal.

### 3. `layout.tsx` — No structural changes needed

Once DashboardNav stops emitting the `lg:hidden` div, the flex layout works correctly: `DashboardNav` renders only the fixed-position `<aside>` (out of flow on all viewports), and the main content column fills the remaining space.

## Technical Details

### Shared Nav Content

Extract a `NavSheetContent` component from `DashboardNav.sidebarContent()`:

```
src/components/dashboard/NavSheetContent.tsx  (NEW)
```

This component accepts `onClose: () => void` and renders the full nav (logo, nav items with active states, help card). Both `DashboardNav` (desktop sidebar) and `DashboardHeader` (mobile Sheet) import it.

Alternatively, extract `navItems` to a shared config and have both components render their own content. The shared component approach is cleaner since the sidebar and sheet share identical markup.

### State ownership after refactor

| State | Before | After |
|-------|--------|-------|
| `expanded` (hover) | DashboardNav | DashboardNav (unchanged) |
| `mobileOpen` (sheet) | DashboardNav | DashboardHeader |
| `isMounted` (hydration) | DashboardNav | DashboardHeader |
| `pathname` | Both | Both (unchanged) |

### Mobile header layout (left to right)

```
[Hamburger] [Page Title (truncated)] ---- [Bell] [Avatar]
```

- Hamburger on the left (standard mobile pattern)
- Page title with `truncate max-w-[120px] sm:max-w-none`
- Bell + Avatar on the right
- Logo moves inside the Sheet header only (saves horizontal space)
- Credits/Lenses remain hidden on mobile (`hidden sm:flex` → `hidden lg:flex` in the desktop header variant)

### Z-index layering (unchanged)

- Desktop sidebar: `z-40`
- Mobile header (new location): `z-30` (sufficient — it's above page content)
- Sheet overlay: `z-50` (via Portal, above everything)
- FAQ widget: `z-50`

### Missing PAGE_TITLES entries (fix as part of this work)

Add to `DashboardHeader.tsx`:
```typescript
'/dashboard/ai-videos': 'AI Videos',
'/dashboard/help': 'Help & Docs',
```

### Auto-close Sheet on route change

Add `useEffect` watching `pathname` to close Sheet on any navigation (not just direct link clicks):
```typescript
useEffect(() => {
  setMobileOpen(false)
}, [pathname])
```

## Files to Modify

| File | Change |
|------|--------|
| `src/components/dashboard/DashboardNav.tsx` | Remove mobile header section (lines 177-211), remove `mobileOpen`/`isMounted` state, export `navItems` or extract shared component |
| `src/components/dashboard/DashboardHeader.tsx` | Add mobile variant (navy bar + Sheet), add `isMounted` hydration guard, import Sheet + nav content, add missing PAGE_TITLES |
| `src/components/dashboard/NavSheetContent.tsx` | **NEW** — Extracted nav content shared between sidebar and mobile sheet |
| `src/app/dashboard/layout.tsx` | No changes expected (verify after DashboardNav change) |

## Acceptance Criteria

- [x] Mobile viewport (< 1024px): content fills full width, no blank sidebar column
- [x] Mobile viewport: single compact navy header bar (not two stacked headers)
- [x] Hamburger menu opens Sheet with full nav from the left
- [x] Tapping nav item in Sheet closes it and navigates
- [x] Sheet auto-closes on route change (pathname watch)
- [x] Desktop viewport (>= 1024px): no visual changes — hover-expand sidebar + white header
- [x] Page title shows correctly on all routes including AI Videos and Help
- [x] Page title truncates gracefully on narrow viewports (< 375px)
- [x] Hydration guard prevents SSR mismatch for Sheet component
- [x] NotificationBell and Avatar dropdown work correctly in mobile header
- [x] Credits/Lenses metrics visible on desktop, hidden on mobile
- [x] Resize across 1024px breakpoint transitions cleanly (no flash or double-header)

## Edge Cases

- **320px viewport**: 5 elements in one row is tight — page title hidden below `sm`, truncated between `sm` and `md`
- **Sheet + NotificationBell open simultaneously**: Sheet at z-50 via Portal should overlay notification dropdown at z-30
- **Fast resize across breakpoint**: Both responsive variants use `hidden`/`lg:hidden` so exactly one is visible at any time — no flash
- **Browser back/forward**: `pathname` useEffect closes Sheet automatically

## Sources

- **Origin brainstorm:** [docs/brainstorms/2026-03-12-mobile-responsive-sidebar-brainstorm.md](docs/brainstorms/2026-03-12-mobile-responsive-sidebar-brainstorm.md) — Key decisions: sidebar-only DashboardNav, merged mobile header in DashboardHeader, Sheet trigger moves to header
- **Institutional learning:** `docs/solutions/ui-bugs/brand-knowledge-page-missing-from-navigation.md` — Always update both navItems and PAGE_TITLES together
- **Existing patterns:** Library page uses Sheet for mobile filters (`docs/solutions/architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md`)
