---
status: pending
priority: p3
issue_id: "019"
tags: [code-review, functional-bug]
dependencies: []
---

# Article Detail Save/Share Buttons Not Connected

## Problem Statement

The article detail page has a "Save" button that is a plain `<Button>` with no onClick handler, despite `SaveArticleButton` component existing and working. The "Share" button also has no handler.

## Findings

- **Source**: Agent-Native Reviewer (WARNING-6, WARNING-7)
- **File**: `src/app/dashboard/articles/[id]/page.tsx` (lines 228, 231)

## Proposed Solutions

- Replace plain Save button with `<SaveArticleButton articleId={article.news_id} />`
- Add clipboard copy or Web Share API to Share button
- **Effort**: Small (15 min)

## Acceptance Criteria

- [ ] Save button uses SaveArticleButton component
- [ ] Share button has a working handler (clipboard copy at minimum)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | SaveArticleButton already exists with optimistic updates |
