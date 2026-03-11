---
status: pending
priority: p1
issue_id: "172"
tags: [code-review, frontend, podcast-merge]
---

# Race condition: discovery callback corrupts state on format change

## Problem Statement

If the user selects News Roundup in Step 3 (triggering fire-and-forget discovery), then navigates back and selects a different format, the in-flight discovery `.then()` callback will overwrite `articleDiscoveryStatus` to `'complete'` on the now-non-roundup format. The `STEP_DOWNSTREAM_FIELDS` cleanup fires on format re-selection but there's a race if discovery completes after.

## Findings

- **Location**: `src/components/wizard/Step3SelectFormat.tsx:392-415`
- Discovery takes 10-30s (two AI calls). User can easily change format in that window
- The `.then()` callback does not check whether the format is still News Roundup
- Identified by both architecture-strategist and kieran-typescript-reviewer

## Proposed Solutions

### Option A: Guard callback with format check + AbortController (Recommended)
1. Store an `AbortController` in a ref
2. Abort on format change or component unmount
3. In the `.then()` callback, check current format before updating state

- **Effort**: Small
- **Risk**: None

## Acceptance Criteria

- [ ] Changing format after triggering discovery does not corrupt wizard state
- [ ] Discovery fetch is aborted when format changes
