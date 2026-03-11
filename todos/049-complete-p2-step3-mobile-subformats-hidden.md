---
status: pending
priority: p2
issue_id: "049"
tags: [code-review, wizard-overhaul, mobile, ux]
dependencies: []
---

# Step 3 Mobile Broken — Sub-formats Only in Hidden Right Panel

## Problem Statement

The plan's Step 3 redesign puts main categories (Audio, Text, Graphics, Video) on the left panel and sub-categories on the right panel. On mobile, only the left panel is typically visible (the 40/60 split collapses). Users on mobile would see the 4 categories but have no way to access the sub-format cards.

## Findings

- **Source**: SpecFlow Analyzer
- Current 40/60 split likely collapses to stacked layout on mobile
- If sub-categories are ONLY in the right panel, mobile users are blocked
- The brainstorm document deferred mobile layout ("Focus on desktop card experience first")
- However, current mobile users would have a WORSE experience than before (at least the accordion showed everything)

## Proposed Solutions

1. **On mobile, show sub-categories inline below the selected category** instead of in a separate panel.
2. **Add a "View options" button** on mobile that scrolls to or reveals the right panel content.
3. **Accept the regression for now** — document it as a known limitation, add a follow-up todo for mobile layout.
- **Effort**: Small (plan acknowledgment) to Medium (mobile-specific layout)

## Acceptance Criteria

- [ ] Plan acknowledges mobile limitation for Step 3
- [ ] Either: mobile users can access sub-categories, OR a follow-up task is created
- [ ] No silent regression where mobile users are stuck

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Desktop-first redesigns must explicitly address mobile or document the regression |
