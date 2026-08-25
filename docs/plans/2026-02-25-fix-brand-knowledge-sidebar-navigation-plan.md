---
title: "fix: Add Brand Knowledge page to sidebar navigation"
type: fix
status: completed
date: 2026-02-25
---

# fix: Add Brand Knowledge page to sidebar navigation

## Overview

The Brand Knowledge page (`/dashboard/brand-rag`) is fully built — with document upload, RAG indexing, document library, and brand news discovery — but is invisible to users because it was never added to the sidebar navigation or header title map. Users can only reach it by typing the URL directly.

## Problem Statement

The page exists at `/src/app/dashboard/brand-rag/page.tsx` but is missing from:
1. The `navItems` array in `DashboardNav.tsx` (sidebar links)
2. The `PAGE_TITLES` map in `DashboardHeader.tsx` (breadcrumb/header title)
3. The CLAUDE.md sidebar documentation (says 7 items, should be 8)

This matches a prior documented issue where the History page was also an "orphan" — see `docs/solutions/architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md`.

## Proposed Solution

Add Brand Knowledge as the 8th sidebar item, positioned **after House Lens** (both are "brand setup" features: voice definition → knowledge enrichment).

## Acceptance Criteria

- [x] Brand Knowledge appears in sidebar navigation between House Lens and Templates
- [x] Sidebar icon is `BookOpen` (matches the page's own stat card icons)
- [x] Active state highlights correctly when on `/dashboard/brand-rag`
- [x] Header shows "Brand Knowledge" as page title (not fallback "Dashboard")
- [x] Collapsed sidebar shows icon with tooltip
- [x] Mobile Sheet drawer shows the item
- [x] CLAUDE.md updated to reflect 8 sidebar items

## MVP

### 1. `src/components/dashboard/DashboardNav.tsx`

Add `BookOpen` to lucide-react imports and insert nav item after House Lens:

```typescript
// Add to imports
import {
  Home,
  Plus,
  Library,
  Eye,
  BookOpen,       // ADD
  LayoutTemplate,
  Wand2,
  Video,
  HelpCircle,
  Menu,
} from 'lucide-react'

// Insert after House Lens in navItems array
const navItems = [
  { label: 'Dashboard', href: '/dashboard', icon: Home },
  { label: 'Create', href: '/dashboard/create', icon: Plus },
  { label: 'My Library', href: '/dashboard/library', icon: Library },
  { label: 'House Lens', href: '/dashboard/lens', icon: Eye },
  { label: 'Brand Knowledge', href: '/dashboard/brand-rag', icon: BookOpen },  // ADD
  { label: 'Templates', href: '/dashboard/templates', icon: LayoutTemplate },
  { label: 'Automations', href: '/dashboard/automations', icon: Wand2 },
  { label: 'Video', href: '/dashboard/video', icon: Video },
]
```

### 2. `src/components/dashboard/DashboardHeader.tsx`

Add entry to `PAGE_TITLES` map:

```typescript
const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/dashboard/create': 'Create Content',
  '/dashboard/library': 'My Library',
  '/dashboard/lens': 'House Lens',
  '/dashboard/brand-rag': 'Brand Knowledge',   // ADD
  '/dashboard/templates': 'Templates',
  '/dashboard/settings': 'Settings',
  '/dashboard/articles': 'Sources',
  '/dashboard/automations': 'Schedule & Automate',
  '/dashboard/video': 'Video Studio',
  '/dashboard/analytics': 'Analytics',
  '/dashboard/history': 'Content Detail',
}
```

### 3. `CLAUDE.md`

Update sidebar nav line from:
```
**Sidebar nav**: 7 items (Dashboard, Create, Library, House Lens, Templates, Automations, Video) + Help link at bottom
```
To:
```
**Sidebar nav**: 8 items (Dashboard, Create, Library, House Lens, Brand Knowledge, Templates, Automations, Video) + Help link at bottom
```

## Context

### Why placement after House Lens?

House Lens defines brand voice via Q&A. Brand Knowledge teaches the AI from documents. These are conceptually related "brand setup" tasks. Placing them adjacent creates a logical grouping before the action-oriented items (Templates, Automations, Video).

### Why `BookOpen` icon?

- Matches the page's own stat card icon (consistency)
- Connotes "documents" and "knowledge"
- Visually distinct from existing sidebar icons (no duplication)

### Layout fit verification

- 8 items at ~44px each = ~352px + logo header (73px) + Help footer (~80px) = ~505px total
- Fits comfortably in standard laptop viewports (768px+)
- Mobile Sheet drawer is full-height — no concern

### Route matching verification

- `/dashboard/brand-rag` has no prefix collision with existing routes
- `isRouteActive()` uses `startsWith(href)` — works correctly
- Closest route is `/dashboard/templates?tab=brand-kit` (different path entirely)

## Optional Follow-ups (separate tasks)

These are not blockers but surfaced during analysis:

1. **Update FAQ chatbot system prompt** (`/src/lib/ai/help-prompts.ts`) to mention Brand Knowledge
2. **Update Help page FAQ** (`/src/app/dashboard/help/page.tsx`) with Brand Knowledge Q&A
3. **Consider OnboardingChecklist** (`/src/components/dashboard/OnboardingChecklist.tsx`) — add "Upload your first brand document" as 3rd step
4. **Update CLAUDE.md Key URLs** section to include `Brand Knowledge: /dashboard/brand-rag`

## Sources

- Navigation pattern: `docs/solutions/ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md`
- Orphan page precedent: `docs/solutions/architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md`
- RAG system code review: `docs/solutions/security-issues/brand-knowledge-rag-code-review-fixes.md`
