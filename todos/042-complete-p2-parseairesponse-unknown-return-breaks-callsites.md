---
status: complete
priority: p1
issue_id: "042"
tags: [code-review, wizard-overhaul, typescript, breaking-change]
dependencies: []
---

# parseAIResponse `unknown` Return Type Breaks 27 Call Sites

## Problem Statement

The plan changes `parseAIResponse()` return type from `any` to `unknown` for type safety. This is correct in principle, but there are ~27 call sites across the codebase that currently rely on the `any` return type. Changing to `unknown` without a migration strategy will cause TypeScript compilation errors across the entire project.

## Findings

- **Source**: TypeScript Reviewer
- `parseAIResponse()` is used in: wizard steps, API routes, content generation, storyboard, angles, carousel, audio, infographic, video pipelines
- Each call site currently does `const result = parseAIResponse(text)` and immediately accesses properties like `result.angles`, `result.sections`, etc.
- With `unknown` return, every call site needs explicit type narrowing or a type assertion
- Doing this all at once is a large blast radius change

## Proposed Solutions

1. **Use generic overload instead of `unknown`:**
   ```typescript
   function parseAIResponse<T = unknown>(text: string): T
   // Call sites: const result = parseAIResponse<AngleResponse>(text)
   ```
   This gives type safety where callers opt in, without breaking existing sites.
2. **Phase the migration:** First add the generic overload (backward compatible), then migrate call sites one-by-one in follow-up commits.
3. **Add Zod validation at call sites** instead of trusting the return type — parse with a schema per format.
- **Effort**: Medium (generic overload is small, but migrating 27 sites is incremental work)

## Acceptance Criteria

- [ ] `parseAIResponse` has a type-safe signature (generic or `unknown`)
- [ ] No existing call sites break on the initial change
- [ ] Migration path documented for updating call sites
- [ ] At least critical call sites (content API, storyboard API) use typed responses

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Generic overloads are better than `unknown` for gradual migration of widely-used functions |
