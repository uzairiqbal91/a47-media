---
status: pending
priority: p3
issue_id: "180"
tags: [code-review, cleanup, podcast-merge]
---

# Unused imports Loader2 and Newspaper in Step3SelectFormat

## Problem Statement

`Loader2` and `Newspaper` are imported from lucide-react but never used in the component.

## Findings

- **Location**: `src/components/wizard/Step3SelectFormat.tsx:5`

## Proposed Solutions

Remove the unused imports.

## Acceptance Criteria

- [ ] No unused imports in Step3SelectFormat.tsx
