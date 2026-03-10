---
status: complete
priority: p2
issue_id: "148"
tags: [code-review, design-system, pr-98]
dependencies: []
---

# Design System Violations Remaining in YouTube Modal

## Problem Statement

PR #98 fixed `hover:bg-neutral-100` → `hover:bg-muted` in `VideoLibraryGrid.tsx` but missed the same violations in the YouTube upload modal in `VideoStudio.tsx`. CLAUDE.md explicitly states: "NEVER use `text-neutral-*`, `bg-neutral-*`, `border-neutral-*` hardcoded colors — always use semantic tokens."

## Findings

**Source**: TypeScript reviewer + Architecture strategist (PR #98 review)

**File**: `src/components/video/VideoStudio.tsx`

| Line | Current | Should Be |
|------|---------|-----------|
| 396 | `border-neutral-200` | `border` or `border-border` |
| 404 | `text-neutral-900` | `text-foreground` |
| 405 | `text-neutral-500` | `text-muted-foreground` |
| 410 | `hover:bg-neutral-100` | `hover:bg-muted` |
| 412 | `text-neutral-500` | `text-muted-foreground` |

## Proposed Solutions

### Option A: Fix the 5 token violations (Recommended)
- **Effort**: Small (5 min)
- **Risk**: None

## Acceptance Criteria

- [ ] No `neutral-*` tokens remain in `VideoStudio.tsx` YouTube modal

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created during PR #98 review | PR fixed VideoLibraryGrid but missed VideoStudio modal |
