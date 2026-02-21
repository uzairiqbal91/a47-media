---
status: pending
priority: p2
issue_id: "010"
tags: [code-review, design-system]
dependencies: []
---

# 134+ Hardcoded Color Values Despite Semantic Token System

## Problem Statement

Despite establishing a semantic design token system in this PR, there are 134+ occurrences of hardcoded `#FF3C51` and 26+ of `#12122E` across 17 files. The CLAUDE.md explicitly prohibits this. Most critically, the shared `wizard-accordion.tsx` primitive uses hardcoded colors instead of `bg-primary`/`bg-secondary`.

`InterestsModal.tsx` is the worst offender with 13 `gray-*` utilities instead of semantic tokens.

## Findings

- **Source**: TypeScript Reviewer (#8), Architecture Strategist (L), Code Simplicity Reviewer (#5)
- **Key files**: `ScheduleAutomationWizard.tsx` (21 occurrences), `SettingsForm.tsx` (11), `ArticleDetailClient.tsx` (10), `InterestsModal.tsx` (9+), `wizard-accordion.tsx`, `DynamicHub.tsx`
- **CLAUDE.md rule**: "NEVER use hardcoded colors -- always use semantic tokens"

## Proposed Solutions

### Option A: Systematic search-and-replace
- `bg-[#FF3C51]` -> `bg-primary`, `text-[#FF3C51]` -> `text-primary`
- `bg-[#12122E]` -> `bg-secondary`, `text-[#12122E]` -> `text-secondary-foreground`
- `gray-*` in InterestsModal -> `muted-foreground`, `muted`, `border`
- Exception: inside dark backgrounds, `bg-white/10` etc. are per CLAUDE.md rules
- **Effort**: Medium (1-2 hrs)
- **Risk**: Low (visual regression possible, test each page)

## Acceptance Criteria

- [ ] `wizard-accordion.tsx` uses `bg-primary`/`bg-secondary` not hex colors
- [ ] `InterestsModal.tsx` uses semantic tokens not `gray-*`
- [ ] Zero `#FF3C51` in components (use `bg-primary`/`text-primary`)
- [ ] Zero `#12122E` outside dark-surface contexts (use `bg-secondary`)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | Contradicts the PR's own design system migration goal |
