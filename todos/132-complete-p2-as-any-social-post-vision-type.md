---
status: complete
priority: p2
issue_id: "132"
tags: [code-review, typescript, type-safety, pr-96]
dependencies: []
---

# Missing Type for Social Post Vision Analysis — `as any` in View

## Problem Statement

`DocumentAnalysisView.tsx` casts `visual_analysis as any` to handle the social post vision schema, which has a completely different shape from `DocumentVisualAnalysis` (with `products_detected`, `visual_brand_signals`, `post_type`, etc.). This defeats TypeScript's value across 160 lines of JSX with multiple `as string[]` casts.

Additionally, `process/route.ts` casts `parseAIResponse(visionResult) as DocumentVisualAnalysis` for social post results, but the actual shape doesn't match.

## Findings

- **Source**: TypeScript Reviewer, Architecture Strategist
- **Evidence**: `DocumentAnalysisView.tsx` line ~184: `const va = visual_analysis as any`
- **Evidence**: `process/route.ts` line ~315: unsafe `as DocumentVisualAnalysis` cast
- **Also flagged**: 160-line IIFE in JSX should be extracted to a `SocialPostVisualSection` component

## Proposed Solutions

### Option A: Define `SocialPostVisualAnalysis` interface + extract component (Recommended)
1. Add interface to `src/types/brand-rag.ts`
2. Use union type: `DocumentVisualAnalysis | SocialPostVisualAnalysis | null`
3. Extract IIFE to `SocialPostVisualSection` component
- **Effort**: Medium
- **Risk**: Low

## Acceptance Criteria

- [ ] `SocialPostVisualAnalysis` interface defined in `src/types/brand-rag.ts`
- [ ] No `as any` casts in `DocumentAnalysisView.tsx`
- [ ] IIFE extracted to named component
- [ ] Process route uses correct type for social post vision results

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | Past PR #92 also flagged overly strict AI types |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
- Past finding: `docs/solutions/architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md`
