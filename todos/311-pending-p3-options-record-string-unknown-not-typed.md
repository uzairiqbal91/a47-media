---
status: pending
priority: p3
issue_id: "311"
tags: [code-review, typescript, type-safety, pr-122]
dependencies: []
---

# `options` typed as `Record<string, unknown>` instead of `SeedanceFormOptions`

## Problem Statement

`SeedanceFormOptions` exists in `ai-video-models.ts` but is never used. Instead, `SubmitFormData.options`, form state, and callback signatures all use `Record<string, unknown>`, requiring unsafe `as string` casts and losing type safety across the submit flow.

## Findings

- **TypeScript Reviewer**: CRITICAL architectural concern. Connecting the existing type would eliminate a class of casts across 4+ files.

## Proposed Solutions

Replace `Record<string, unknown>` with `SeedanceFormOptions` in the submit path (`SubmitFormData`, `VideoGeneratorForm` state, `VideoRefinementChat` callback).

- **Effort**: Medium (multiple files, but mostly type changes)
- **Risk**: Low

## Acceptance Criteria
- [ ] `SubmitFormData.options` uses `SeedanceFormOptions`
- [ ] No `as string` casts on options fields in prefill logic

## Work Log
- 2026-03-18: Created from PR #122 code review
