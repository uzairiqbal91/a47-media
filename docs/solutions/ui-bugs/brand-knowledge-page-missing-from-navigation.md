---
title: Brand Knowledge Page Orphaned from Dashboard Navigation
category: ui-bugs
severity: medium
module: Dashboard Navigation
tags: [navigation, sidebar, discoverability, routing, orphaned-page, brand-rag]
date_resolved: 2026-02-25
symptoms:
  - Brand Knowledge page exists at /dashboard/brand-rag but not visible in sidebar
  - Page only accessible by direct URL navigation
  - Users cannot discover the feature through UI
  - Header breadcrumb shows fallback "Dashboard" instead of "Brand Knowledge"
root_cause: Page route and components built but never wired into DashboardNav navItems array or DashboardHeader PAGE_TITLES map
affected_files:
  - src/components/dashboard/DashboardNav.tsx
  - src/components/dashboard/DashboardHeader.tsx
  - CLAUDE.md
---

# Brand Knowledge Page Orphaned from Dashboard Navigation

## Problem

The Brand Knowledge page (`/dashboard/brand-rag`) was fully implemented — document upload, RAG indexing, document library, and brand news discovery all working — but completely invisible to users. The page could only be reached by typing the URL directly into the browser.

This is the **second occurrence** of this pattern. The History page (`/dashboard/history`) was previously orphaned in the same way before being consolidated into the Library page.

## Root Cause

The `navItems` array in `DashboardNav.tsx` is the single source of truth for sidebar links, and the `PAGE_TITLES` map in `DashboardHeader.tsx` controls header breadcrumbs. When a new page route is created without entries in both, it becomes an "orphan page" — technically functional but undiscoverable.

The page route and all its components were created in a prior session, but the navigation wiring was missed. The CLAUDE.md documentation also still referenced "7 sidebar items" without Brand Knowledge.

## Solution

Three files updated — one import addition, one nav item insertion, one PAGE_TITLES entry, one documentation update.

### 1. `src/components/dashboard/DashboardNav.tsx`

Added `BookOpen` to lucide-react imports and inserted nav item after House Lens:

```typescript
import {
  Home,
  Plus,
  Library,
  Eye,
  BookOpen,       // Added
  LayoutTemplate,
  Wand2,
  Video,
  HelpCircle,
  Menu,
} from 'lucide-react'

const navItems = [
  { label: 'Dashboard', href: '/dashboard', icon: Home },
  { label: 'Create', href: '/dashboard/create', icon: Plus },
  { label: 'My Library', href: '/dashboard/library', icon: Library },
  { label: 'House Lens', href: '/dashboard/lens', icon: Eye },
  { label: 'Brand Knowledge', href: '/dashboard/brand-rag', icon: BookOpen },  // Added
  { label: 'Templates', href: '/dashboard/templates', icon: LayoutTemplate },
  { label: 'Automations', href: '/dashboard/automations', icon: Wand2 },
  { label: 'Video', href: '/dashboard/video', icon: Video },
]
```

**Placement rationale**: House Lens defines brand voice via Q&A. Brand Knowledge teaches the AI from documents. Both are "brand setup" tasks — placing them adjacent creates a logical grouping before action-oriented items (Templates, Automations, Video).

**Icon rationale**: `BookOpen` matches the page's own stat card icons, connotes "documents" and "knowledge", and is visually distinct from existing sidebar icons.

### 2. `src/components/dashboard/DashboardHeader.tsx`

Added `/dashboard/brand-rag` to the `PAGE_TITLES` map:

```typescript
const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/dashboard/create': 'Create Content',
  '/dashboard/library': 'My Library',
  '/dashboard/lens': 'House Lens',
  '/dashboard/brand-rag': 'Brand Knowledge',   // Added
  '/dashboard/templates': 'Templates',
  // ... rest unchanged
}
```

Without this, `getPageTitle()` would fall through to `startsWith` matching and then the default `'Dashboard'`, showing the wrong header.

### 3. `CLAUDE.md`

Updated sidebar nav specification:

```
- **Sidebar nav**: 8 items (Dashboard, Create, Library, House Lens, Brand Knowledge, Templates, Automations, Video) + Help link at bottom
```

## Verification

- Next.js build passed with no errors
- Route matching verified: `/dashboard/brand-rag` has no prefix collision with existing routes
- `isRouteActive()` uses `startsWith(href)` — active state highlights correctly
- Layout verified: 8 items at ~44px each + logo header + help footer = ~505px, fits in 768px+ viewports
- Mobile Sheet drawer is full-height — no overflow concern

## Prevention: Checklist for Adding New Dashboard Pages

This is the second time a page was orphaned. Follow this checklist to prevent recurrence:

### Before building the page
- [ ] Decide on route, sidebar label, icon, and header title

### Navigation wiring (do this FIRST)
- [ ] Add entry to `navItems` in `src/components/dashboard/DashboardNav.tsx`
- [ ] Add entry to `PAGE_TITLES` in `src/components/dashboard/DashboardHeader.tsx`
- [ ] Update sidebar count in `CLAUDE.md` (Design System > Sidebar nav)
- [ ] Verify sidebar renders correctly with new link

### After implementation
- [ ] Click sidebar link — page renders without 404
- [ ] Verify header shows correct title (not fallback "Dashboard")
- [ ] Check active state highlights in sidebar
- [ ] Test collapsed sidebar tooltip and mobile Sheet drawer

## Key Insight

Navigation is a "meta" concern — it doesn't affect the page's functionality, so developers treat it as an afterthought. But for users, **navigation IS the feature**. Without it, the page might as well not exist. A page that "works" but can't be found is not a working feature.

The fix is process, not code: wire navigation entries **before** (or simultaneously with) building the page, not after.

## Related Documentation

- [Library Page Overhaul (orphaned History page precedent)](../architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md)
- [Settings Page (prior DashboardNav modification — added Automations as 6th item)](../ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md)
- [Brand Knowledge RAG Code Review Fixes](../security-issues/brand-knowledge-rag-code-review-fixes.md)
- [Next.js 16 Dynamic Import SSR (DashboardNav import pattern)](../build-errors/next-dynamic-ssr-false-server-component.md)
