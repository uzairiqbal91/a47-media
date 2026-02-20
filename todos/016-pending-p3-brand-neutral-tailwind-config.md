---
status: pending
priority: p3
issue_id: "016"
tags: [code-review, simplicity, design-system]
dependencies: []
---

# Remove brand and neutral Color Palettes from Tailwind Config

## Problem Statement

Tailwind config defines `brand` (alias for `primary`) and `neutral` color palettes. CLAUDE.md explicitly forbids using `bg-brand`, `text-brand`, and `text-neutral-*` utilities. Keeping them in config invites violations.

Also: `font-heading` is defined but never used (all code uses `font-display` or inline font strings).

## Findings

- **Source**: Code Simplicity Reviewer (#9, #10, #11)
- **File**: `tailwind.config.ts` (lines 53-58, 71-83)

## Proposed Solutions

- Remove `brand` and `neutral` from tailwind.config.ts
- Remove unused `font-heading` definition
- **Effort**: Small (10 min)

## Acceptance Criteria

- [ ] `brand` color group removed from tailwind config
- [ ] `neutral` color palette removed from tailwind config
- [ ] `font-heading` removed
- [ ] Build passes, no visual regressions

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | |
