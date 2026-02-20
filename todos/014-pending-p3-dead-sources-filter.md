---
status: pending
priority: p3
issue_id: "014"
tags: [code-review, simplicity]
dependencies: []
---

# selectedSources Filter Does Nothing on Dashboard

## Problem Statement

The dashboard has "Trending", "Recent", "Archives" filter buttons that change visual state but never actually filter articles. The `filteredArticles` memo only checks `searchQuery`, `selectedCategories`, and `selectedRegions` -- `selectedSources` is ignored. This is misleading UX.

## Findings

- **Source**: Code Simplicity Reviewer (#8)
- **File**: `src/app/dashboard/page.tsx` -- `selectedSources` state at line ~85, never used in `filteredArticles` memo

## Proposed Solutions

- Either wire the filter to the query (filter by trending_velocity or date range) or remove the UI buttons
- **Effort**: Small (15 min to remove, 1 hr to implement)

## Acceptance Criteria

- [ ] Source filter buttons either work correctly or are removed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | |
