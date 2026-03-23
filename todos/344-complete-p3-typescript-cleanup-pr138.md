---
status: complete
priority: p3
issue_id: "344"
tags: [code-review, typescript, quality, pr-138]
dependencies: []
---

# TypeScript Cleanup: Redundant Casts and Duplicate Imports

## Problem Statement

Three minor TypeScript quality issues in PR #138:

1. **Redundant `as string` casts** (route.ts lines 131, 133): `prompt` is already validated as `string` at line 77. The casts are unnecessary and mask potential logic errors.

2. **Duplicate imports** (topic-classifier.ts, search-topic-context.ts): Both files import from `./openrouter` on two separate lines instead of one combined import.

3. **Empty string instead of null** for `webSearchContext`: Using `let webSearchContext = ''` makes the "no context" state implicit. `string | null` would be more explicit.

## Proposed Solutions

1. Remove `as string` on lines 131, 133 of route.ts
2. Merge imports: `import { callOpenRouter, HAIKU_MODEL } from './openrouter'`
3. Optionally use `let webSearchContext: string | null = null`

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] No redundant type assertions
- [ ] Single import line per source module
- [ ] (Optional) Explicit null for "no context" state

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-23 | Created from PR #138 code review | TypeScript + Simplicity reviewers |
