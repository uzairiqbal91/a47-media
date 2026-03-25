---
name: React hooks violation in ImageLightbox
description: Early return between hooks violates React rules of hooks — will crash at runtime
type: code-review
status: pending
priority: p1
issue_id: "274"
tags: [code-review, react, pr-121]
dependencies: []
---

## Problem Statement

`ImageLightbox.tsx` has an early return `if (!image) return null` on line 41 that sits between `useState`/`useCallback` hooks (lines 36-57) and `useEffect` hooks (lines 60-73). This violates the React Rules of Hooks — hooks must not be called conditionally. React will crash if `images[index]` is `undefined` during any render cycle.

## Findings

- **Source**: TypeScript Reviewer, Architecture Strategist
- **File**: `src/components/ai-images/ImageLightbox.tsx:41`
- Lines 36-38: `useState` hooks
- Lines 46-57: `useCallback` hooks
- Line 41: `if (!image) return null` — **between hooks**
- Lines 60-73: `useEffect` hooks — **called conditionally**

This will crash in React strict mode and is a guaranteed runtime error if images becomes empty while the lightbox is open (e.g., after deleting the last image).

## Proposed Solutions

### Solution 1: Move early return after all hooks (Recommended)
Move the `if (!image) return null` guard to after ALL hook declarations (after line 73).

**Pros**: Minimal change, fixes the violation
**Cons**: None
**Effort**: Small (5 min)
**Risk**: Low

## Technical Details

**Affected files**: `src/components/ai-images/ImageLightbox.tsx`

## Acceptance Criteria

- [ ] All `useState`, `useCallback`, and `useEffect` hooks are declared before any conditional returns
- [ ] Lightbox does not crash when images array becomes empty
- [ ] React strict mode passes without errors

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from PR #121 code review | React hooks violation is a blocking runtime crash |

## Resources

- PR: #121
- React Rules of Hooks: https://react.dev/reference/rules/rules-of-hooks
