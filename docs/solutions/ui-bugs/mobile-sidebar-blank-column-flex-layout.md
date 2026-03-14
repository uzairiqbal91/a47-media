---
title: "Mobile sidebar blank column — flex layout sibling bug"
category: ui-bugs
date: 2026-03-12
tags: [responsive, mobile, flex-layout, sidebar, css, dashboard-layout]
module: Dashboard Layout
severity: high
---

# Mobile Sidebar Blank Column — Flex Layout Sibling Bug

## Problem

On viewports below `lg` (1024px), a blank column appeared on the left side of the dashboard, and content did not fill the full screen width. Additionally, two header bars stacked on mobile (navy mobile header + white DashboardHeader), wasting vertical space.

## Root Cause

`DashboardNav` rendered two elements inside a `React.Fragment`:
1. A desktop `<aside>` with `position: fixed` (out of document flow) — fine
2. A mobile header `<div className="lg:hidden">` — **in document flow**

The parent container in `layout.tsx` was `<div className="flex h-screen">` (flex-row by default). On mobile, the `lg:hidden` div became a **flex-row child** sitting horizontally beside the main content column, creating a narrow left column instead of stacking vertically as a header bar.

```
Before (broken):
┌─────────────────────────────┐
│ [mobile-header] │ [content] │  ← flex-row siblings
│  (nav column)   │           │
└─────────────────────────────┘

After (fixed):
┌─────────────────────────────┐
│ [merged mobile header bar]  │  ← inside content column
├─────────────────────────────┤
│ [full-width content]        │
└─────────────────────────────┘
```

## Solution

Three-file refactor:

### 1. Extract `NavSheetContent.tsx` (NEW)

Shared nav content (logo, nav items, help card) used by both desktop sidebar and mobile Sheet. Accepts `onClose` callback and `showLabels` boolean.

### 2. Simplify `DashboardNav.tsx` → sidebar only

Removed the entire `<div className="lg:hidden">` mobile header block (Sheet, hamburger, hydration guard). Component now renders only the desktop `<aside>` using `NavSheetContent`.

### 3. Expand `DashboardHeader.tsx` → absorbs mobile header

Renders two responsive variants:
- **Mobile (`lg:hidden`)**: Navy `bg-secondary` compact bar with hamburger (Sheet trigger), truncated page title, notification bell, avatar
- **Desktop (`hidden lg:block`)**: Unchanged white bar with page title, credits, lenses, notifications, avatar

Key additions:
- `isMounted` hydration guard for Sheet (moved from DashboardNav)
- `useEffect` on `pathname` to auto-close Sheet on route change
- Missing `PAGE_TITLES` entries: `'/dashboard/ai-videos': 'AI Videos'`, `'/dashboard/help': 'Help & Docs'`

## Prevention

**When placing components inside a flex container, verify that all children participate in the layout as intended.** A component rendering a Fragment with multiple children can create unexpected flex items. If a child should be visually "stacked" above content rather than beside it, it must be inside the column-direction flex child — not a sibling of it.

**Rule of thumb**: In a `flex` (row) parent, `position: fixed` elements are out of flow, but `position: sticky` or static elements are flex items and take up horizontal space.
