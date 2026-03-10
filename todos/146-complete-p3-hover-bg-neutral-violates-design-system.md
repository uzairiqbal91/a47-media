---
status: pending
priority: p3
issue_id: "146"
tags: [code-review, quality, design-system]
dependencies: []
---

# SHARE_PLATFORMS Uses hover:bg-neutral-100 Violating Design System

## Problem Statement

`SHARE_PLATFORMS` entries for TikTok and X use `hover:bg-neutral-100` which violates the project's design system rule: "NEVER use `bg-neutral-*` hardcoded colors — always use semantic tokens." Should use `hover:bg-muted`.

## Findings

- **Source**: Code Simplicity Reviewer, TypeScript Reviewer
- **File**: `src/components/video/VideoLibraryGrid.tsx`, SHARE_PLATFORMS constant

## Proposed Solutions

### Option A: Replace with hover:bg-muted
- **Effort**: Small | **Risk**: None

## Acceptance Criteria
- [ ] No `bg-neutral-*` or `hover:bg-neutral-*` in SHARE_PLATFORMS

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
