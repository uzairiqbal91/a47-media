---
status: complete
priority: p2
issue_id: "355"
tags: [code-review, architecture, yagni, pr-176]
dependencies: []
---

# HeyGen code duplication and bloat (732 lines removable)

## Problem Statement
The PR adds 2,473 lines but only ~304 lines are production code (heygen.ts core: 247, scene-processor: 40, presenters: 17). The remaining non-doc code is duplicated or one-time tooling:
- `worker/scripts/heygen-client.ts` (213 lines) duplicates ~80% of `worker/pipeline/heygen.ts`
- `worker/scripts/compare-heygen-omnihuman.ts` (447 lines) is a one-time benchmark
- `uploadTalkingPhoto()` (72 lines) is a one-time setup utility exported from production module

## Findings

### 1. Duplicate HeyGen client (213 lines)
- `heygen-client.ts` reimplements `heygenFetch`, submit, poll — same as `heygen.ts`
- Comment says "No codebase dependencies" but already imports `generateOmniHuman` from pipeline
- If HeyGen API changes, both files must update in lockstep

### 2. Comparison script on main (447 lines)
- One-time evaluation tool with test matrix abstraction, ffprobe analysis, JSON reporting
- Migration decision is made — script has no ongoing value on main
- Could be `configs.length * RUNS_PER_CONFIG` instead of a `reduce` (line 390)

### 3. uploadTalkingPhoto in production module (72 lines)
- Photo IDs already captured and hardcoded in `presenters.ts`
- Function will never be called from production code
- Exported from production module, implying it's part of the API surface

## Proposed Solutions

### Option A: Clean up all three (Recommended)
1. Delete `heygen-client.ts`, have comparison script import from `pipeline/heygen.ts`
2. Move comparison script to `scripts/evaluation/` or delete
3. Move `uploadTalkingPhoto` to `worker/scripts/upload-heygen-photo.ts`
- **Effort**: Medium (1-2 hours)
- **Estimated savings**: ~732 lines removed

### Option B: Defer — accept bloat for now
- **Pros**: No risk of breaking anything
- **Cons**: Maintenance burden, drift risk

## Technical Details
- **Affected files**: `worker/scripts/heygen-client.ts`, `worker/scripts/compare-heygen-omnihuman.ts`, `worker/pipeline/heygen.ts`

## Acceptance Criteria
- [ ] Only one HeyGen API client exists
- [ ] `uploadTalkingPhoto` not exported from production module
- [ ] Comparison script either deleted, moved, or justified

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-04-08 | Created from PR #176 code review | Simplicity + Architecture reviewers both flagged |

## Resources
- PR #176
