---
status: complete
priority: p2
issue_id: "035"
tags: [code-review, patterns, wizard-overhaul]
dependencies: []
---

# Rename Right-Panel Components to Use `View` Suffix Consistently

## Problem Statement

Existing right-panel components all use the `View` suffix (`AngleDetailView`, `ContentOutputView`, `StoryboardSectionView`). The plan correctly renames `LensDetailPanel` → `LensDetailView` but leaves three other new components with inconsistent `Panel` suffix.

## Findings

- **Source**: Pattern Recognition Specialist
- Existing convention: `View` = read-only or lightly-interactive detail displays
- No existing `Panel` suffix in `right-panels/` directory
- Plan proposes: `ArticleBrowsePanel`, `ArticleDetailPanel`, `FormatSubcategoryPanel` — all inconsistent

## Proposed Solutions

Rename in the plan:
- `ArticleBrowsePanel.tsx` → `ArticleBrowseView.tsx`
- `ArticleDetailPanel.tsx` → `ArticleDetailView.tsx`
- `FormatSubcategoryPanel.tsx` → `FormatSubcategoryView.tsx`
- `LensDetailView.tsx` — already correct

Reserve `Panel` for top-level containers outside `right-panels/` (like `KeywordSearchPanel`).
- **Effort**: Small (plan edit, no code yet)

## Acceptance Criteria

- [ ] All new right-panel components use `View` suffix
- [ ] Plan file change summary updated

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Follow existing naming conventions — View for right-panel, Panel for left-panel containers |
