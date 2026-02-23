---
status: pending
priority: p1
issue_id: "043"
tags: [code-review, wizard-overhaul, race-condition, search]
dependencies: []
---

# Search Flow previewArticle Race Condition — Wrong Article Enters Pipeline

## Problem Statement

The plan's Step 1 redesign allows users to click different search results to preview them in the right panel. If a user clicks article A, then quickly clicks article B before A finishes loading, the preview state could show article B but the wizard's `selectedArticle` could still reference article A. When the user clicks Continue, the wrong article flows into the content pipeline.

## Findings

- **Source**: Races Reviewer
- The `previewArticle` state and `selectedArticle` state are separate concerns that can desync
- Fast clicking between search results while previous article detail is loading creates a race
- This is a data integrity issue — wrong article means wrong content generated
- Similar race exists in the current "Process Article" flow but is less likely because processing takes longer

## Proposed Solutions

1. **Use AbortController per preview request.** When user clicks a new article, abort the previous preview fetch. Only set `selectedArticle` when the user explicitly clicks "Select" or "Continue" — not on preview click.
2. **Separate preview from selection.** Preview is read-only display; selection only happens on explicit user action. The `selectedArticle` in wizard state is only set when Continue is clicked, using whatever article is currently being previewed.
3. **Disable article list during preview loading** with a loading indicator on the clicked item.
- **Effort**: Small-Medium (clear state separation + AbortController)

## Acceptance Criteria

- [ ] Clicking search results only updates preview, not selected article
- [ ] Continue button uses the currently previewed article
- [ ] Rapid clicking between articles doesn't cause state desync
- [ ] Previous preview fetch is cancelled when a new article is clicked

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Separate "preview" state from "selected" state to prevent race conditions in list-detail UIs |
