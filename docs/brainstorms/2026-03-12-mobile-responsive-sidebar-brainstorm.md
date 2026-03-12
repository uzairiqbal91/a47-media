# Brainstorm: Mobile Responsive Sidebar Fix

**Date:** 2026-03-12
**Status:** Ready for planning

## What We're Building

Fix the mobile/narrow viewport layout so the sidebar doesn't waste horizontal space and the content fills the full screen width. On mobile, merge the two header bars (navy mobile header + white DashboardHeader) into a single compact bar.

## The Problem

On viewports below `lg` (1024px), a blank column appears on the left where the sidebar would be. The content area doesn't fill the full width.

**Root cause:** `DashboardNav` renders its mobile header (`<div className="lg:hidden">`) as a sibling of the main content area inside a **horizontal flex** container (`flex` in `layout.tsx` line 50). On mobile:
- The desktop `<aside>` is `position: fixed` (out of flow) — no problem
- The mobile header div is **in flow** and participates as a flex-row child
- This creates a left column (mobile header) + right column (main content) layout instead of stacking vertically

Additionally, two header bars stack on mobile: the navy bar (logo + hamburger) from DashboardNav and the white bar (page title + avatar) from DashboardHeader. This wastes precious vertical space.

## Why This Approach

**Chosen approach: Move mobile header inside the main content column + merge headers**

### What changes:

1. **DashboardNav** becomes sidebar-only — remove the mobile header markup from this component entirely
2. **DashboardHeader** absorbs mobile responsibilities:
   - On mobile (below `lg`): shows logo, hamburger menu trigger, page title, notification bell, and avatar in one compact bar
   - On desktop (`lg`+): shows the current white header bar (page title, credits, lenses, notifications, avatar)
3. **layout.tsx** stays clean — `DashboardNav` only renders the fixed sidebar, main content column stacks `DashboardHeader` + `<main>` vertically

### Why not the alternatives:

- **flex-col on mobile**: Switching flex direction by breakpoint works but is less intuitive and couples the layout container to the nav component's internal structure
- **Fixed-position mobile header**: Requires manual top padding management and creates z-index coordination issues with the existing DashboardHeader

## Key Decisions

1. **Single merged mobile header** — Logo + hamburger + page title + bell + avatar in one navy bar on mobile
2. **DashboardNav = sidebar only** — No mobile header markup in the nav component
3. **DashboardHeader owns mobile header** — It already has page title logic, user props, and notification bell; adding hamburger + logo is minimal
4. **Sheet trigger moves to DashboardHeader** — The hamburger button and Sheet component for the mobile nav drawer move into DashboardHeader (visible only below `lg`)
5. **Navy background on mobile header** — Match current brand styling (the mobile bar is navy, not white)

## Scope

### In scope:
- Fix the blank sidebar column on mobile viewports
- Merge two header bars into one on mobile
- Move Sheet (hamburger menu) trigger from DashboardNav to DashboardHeader
- Content fills full width on mobile (remove wasted space)

### Out of scope:
- Redesigning the sidebar itself
- Changing desktop behavior (hover-expand sidebar stays as-is)
- Adding new mobile-specific features (bottom nav, gestures, etc.)
- Changing content layout within individual pages

## Files to Modify

- `src/components/dashboard/DashboardNav.tsx` — Remove mobile header section, keep sidebar-only
- `src/components/dashboard/DashboardHeader.tsx` — Add mobile variant with logo, hamburger, Sheet trigger
- `src/app/dashboard/layout.tsx` — Possibly minor cleanup (should mostly work once nav stops emitting the mobile div)

## Open Questions

None — scope is well-defined.
