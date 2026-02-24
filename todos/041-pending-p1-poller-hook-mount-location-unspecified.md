---
status: pending
priority: p1
issue_id: "041"
tags: [code-review, wizard-overhaul, architecture, polling]
dependencies: []
---

# Poller Hook Mount Location Unspecified — Dies on Navigation

## Problem Statement

The plan introduces `useBackgroundJobPoller` for polling generation status, but never specifies WHERE this hook is mounted. If mounted inside the wizard component, it dies when the user navigates away (which is the entire point of Phase 5 — unlock navigation during generation). The hook must be mounted at a layout level that persists across page navigation.

## Findings

- **Source**: Architecture Strategist, Races Reviewer
- Phase 5 explicitly says "user can navigate to other pages via sidebar" during generation
- If the poller is inside any wizard component, it unmounts on navigation → polling stops → toast never fires
- The hook must live in `dashboard/layout.tsx` or a persistent layout wrapper
- `dashboard/layout.tsx` is an async Server Component — cannot use hooks directly
- Need a client component wrapper in the layout for the poller

## Proposed Solutions

1. **Mount poller in a client component within `dashboard/layout.tsx`:**
   - Create `BackgroundJobManager.tsx` as a `'use client'` component
   - Import directly in `layout.tsx` (no `next/dynamic` needed per CLAUDE.md)
   - This component renders nothing visible but runs the polling hook
   - Also renders Sonner `<Toaster />` for toast notifications
2. **Add visibility-gated polling** to prevent polling when tab is hidden:
   - Check `document.hidden` before each poll
   - Listen to `visibilitychange` event to pause/resume
- **Effort**: Medium (new component + layout integration + visibility logic)

## Acceptance Criteria

- [ ] Poller continues running when user navigates away from wizard
- [ ] Poller pauses when browser tab is hidden
- [ ] Poller resumes when tab becomes visible again
- [ ] Toast notifications fire regardless of current page
- [ ] Plan specifies exact mount location for the poller

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Hooks that must survive navigation must be mounted at layout level, not page level |
