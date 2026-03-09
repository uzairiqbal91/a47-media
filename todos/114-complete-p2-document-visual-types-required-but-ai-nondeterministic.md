---
status: pending
priority: p2
issue_id: "114"
tags: [code-review, type-safety, ai-integration]
dependencies: []
---

# DocumentVisualAnalysis/DocumentSynthesis fields required but AI output non-deterministic

## Problem Statement

`brand-rag.ts` changed `DocumentVisualAnalysis` and `DocumentSynthesis` from all-optional fields to all-required fields. These types are populated by `parseAIResponse()` using an unsafe `as` cast from AI-generated JSON. AI responses routinely omit fields, so making them required creates false type safety -- TypeScript won't warn about missing null checks, but runtime values can still be `undefined`.

## Findings

- Old types used `description?: string` (optional) -- callers were forced to handle missing data
- New types use `description: string` (required) -- callers assume data is always present
- Runtime guards (optional chaining like `?.length > 0`) are still in place in components, so no crashes expected
- But the types now lie about guarantees the AI does not provide

## Proposed Solutions

### Option A: Keep fields optional (recommended)
- Revert `DocumentVisualAnalysis` and `DocumentSynthesis` to optional fields
- Pros: Types match runtime reality, forces proper null handling
- Cons: More verbose access patterns
- Effort: Small
- Risk: Low

### Option B: Add runtime validation with Zod
- Validate AI output with a Zod schema before the cast
- Pros: True type safety with runtime guarantees
- Cons: More code, schema maintenance
- Effort: Medium
- Risk: Low

## Acceptance Criteria

- [ ] Types accurately reflect that AI-generated fields may be missing
- [ ] No `as` cast without validation on AI output

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |
