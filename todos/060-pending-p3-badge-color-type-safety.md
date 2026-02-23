---
status: pending
priority: p3
issue_id: "060"
tags: [code-review, wizard-overhaul, typescript]
dependencies: []
---

# Badge Color Type Too Loose — Use Variant Union

## Problem Statement

The plan's WizardCard badge type uses `color: string` which accepts any string value. This allows invalid color values that won't match the component's styling logic. Should use a discriminated union of valid badge variants.

## Findings

- **Source**: TypeScript Reviewer
- Current badge type: `{ label: string; color: string }`
- Should be: `{ label: string; variant: 'primary' | 'secondary' | 'accent' | 'muted' }`
- Using semantic variants instead of raw colors ensures consistency with the design system
- Maps cleanly to shadcn Badge component variants

## Proposed Solutions

1. **Replace `color: string` with `variant` union:**
   ```typescript
   type BadgeVariant = 'primary' | 'secondary' | 'accent' | 'muted';
   type CardBadge = { label: string; variant: BadgeVariant };
   ```
- **Effort**: Tiny (type definition change)

## Acceptance Criteria

- [ ] Badge type uses variant union, not raw string
- [ ] Variants map to design system colors

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Use semantic variants over raw color strings for type safety and design consistency |
