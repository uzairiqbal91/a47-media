---
status: pending
priority: p2
issue_id: "115"
tags: [code-review, architecture, dry]
dependencies: []
---

# Duplicate analysis chunk building code across two routes

## Problem Statement

`documents/analyze/route.ts` (lines 169-213) and `process/route.ts` (lines 313-365) contain near-identical logic for building analysis chunks from synthesis and visual analysis results, then storing them as vectors. The `process/route.ts` version has two extra blocks (brand_personality_traits, style_direction) that `analyze/route.ts` lacks.

This PR had to apply the same optional chaining fix in both files, demonstrating the maintenance burden.

## Proposed Solutions

### Option A: Extract shared utility (recommended)
- Create `src/lib/rag/analysis-chunks.ts` with `buildAnalysisChunks(fileName, synthesis, visualAnalysis): string[]`
- Call from both routes
- Pros: Single source of truth, ~45 LOC net reduction
- Cons: New file
- Effort: Small
- Risk: Low

## Acceptance Criteria

- [ ] Chunk building logic exists in one place only
- [ ] Both routes produce identical chunk output for the same inputs

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |
