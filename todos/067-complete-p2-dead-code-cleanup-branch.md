---
status: complete
priority: p2
issue_id: "067"
tags: [code-review, dead-code, cleanup]
dependencies: []
---

# Dead Code Cleanup on Branch

## Problem Statement
Several pieces of dead code were identified across the branch that should be removed.

## Findings
- **Source**: Simplicity Reviewer

| Item | File | Issue |
|------|------|-------|
| `VIDEO_TYPE_MAP` | `Step3SelectFormat.tsx:72-76` | Defined but never referenced |
| `REFINEMENT_PRESETS` deprecated export | `format-config.ts:54` | Zero imports anywhere |
| `selectCanStartNew` export | `background-jobs.ts:23-24` | Never imported, only used internally in `addJob` |
| `previewAudioRef` in hook return | `useAudioGeneration.ts:27,144` | Returned but never accessed by consumers |
| Empty arrays for audio/graphics/video | `format-config.ts:42-44` | Redundant — `getRefinementPresets` already falls back to `[]` |
| Duplicate cleanup effects | `useImagePolling.ts:102-107`, `useVideoPolling.ts:102-107` | Redundant standalone cleanup effects |

## Proposed Solutions
Delete each item listed above. For `selectCanStartNew`, inline it as a local function inside `addJob`.
- **Effort**: Small
- **Risk**: Low
- **Estimated LOC reduction**: ~25 lines

## Acceptance Criteria
- [ ] All listed dead code removed
- [ ] `selectCanStartNew` inlined in `addJob`
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
