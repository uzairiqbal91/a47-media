---
status: pending
priority: p2
issue_id: "009"
tags: [code-review, typescript, architecture]
dependencies: []
---

# WizardData Interface Uses any for All Domain Entities

## Problem Statement

`WizardData` is the central data structure flowing through the entire content wizard, and 8 of its fields are typed as `any`. This cascades `any` contamination into every child component (DynamicHub, Step components). There are 40+ `any` usages across the wizard directory. `ContentWizardProps` also uses `any[]` for `lenses` and `formats`.

## Findings

- **Source**: TypeScript Reviewer (CRITICAL-1, CRITICAL-2), Architecture Strategist (D)
- **File**: `src/components/wizard/ContentWizard.tsx` (lines 15-34)
- **Evidence**: `DashboardArticleCard` already has a proper `Article` interface -- the types are known but not shared
- **Also**: Duplicate `Article` interface definitions in `DashboardArticleCard.tsx` and `dashboard/page.tsx`

## Proposed Solutions

### Option A: Define shared wizard types
- Create proper interfaces for `WizardArticle`, `WizardLens`, `WizardFormat`, `WizardAngle`, `WizardStoryboard`
- Share types from `types/wizard.ts` or generate from Supabase
- **Effort**: Medium (2 hrs)
- **Risk**: Low

## Acceptance Criteria

- [ ] `WizardData` fields have proper types (no `any`)
- [ ] `ContentWizardProps` uses typed arrays
- [ ] `DynamicHub` preview components use typed props
- [ ] Single `Article` interface shared across components

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | Types exist in separate components but aren't shared |
