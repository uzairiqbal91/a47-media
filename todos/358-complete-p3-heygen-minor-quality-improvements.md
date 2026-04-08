---
status: complete
priority: p3
issue_id: "358"
tags: [code-review, quality, pr-176]
dependencies: []
---

# Minor code quality improvements for HeyGen integration

## Problem Statement
Several minor quality items flagged across review agents that don't block merge but would improve maintainability.

## Findings

### 1. No AbortController on fetch calls
- **Location**: `worker/pipeline/heygen.ts:69-76`
- Individual fetch calls have no per-request timeout. A hung HeyGen API could block for Node.js default socket timeout (~2 min).

### 2. Hardcoded photo IDs lack context comments
- **Location**: `worker/presenters.ts:22, 32`
- `'352f7fe68c6a4b63a53a187e3cee21ee'` and `'cddc5c1478e94d0cb7e7f661a4fae47a'` are production HeyGen account-specific. Add comments.

### 3. Unused reduce accumulator
- **Location**: `worker/scripts/compare-heygen-omnihuman.ts:390`
- `configs.reduce((sum, c) => sum + RUNS_PER_CONFIG, 0)` should be `configs.length * RUNS_PER_CONFIG`

### 4. listTalkingPhotos returns any[]
- **Location**: `worker/scripts/heygen-client.ts:87`
- Should return typed `TalkingPhoto[]` interface

### 5. Timeout mismatch undocumented
- Production: 10min, comparison script: 16min. Rationale not documented.

## Acceptance Criteria
- [ ] Per-fetch AbortController with 30s timeout added
- [ ] Photo ID constants have explanatory comments
- [ ] Unused reduce simplified
- [ ] Timeout difference documented in code comment

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-04-08 | Created from PR #176 code review | Consolidated minor findings from all agents |

## Resources
- PR #176
