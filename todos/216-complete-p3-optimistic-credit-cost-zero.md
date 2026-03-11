---
status: pending
priority: p3
issue_id: "216"
tags: [code-review, typescript]
---

## Problem Statement

Optimistic video objects in AiVideoStudio.tsx set `credit_cost: 0`. If the UI ever displays credit cost on in-progress cards, it shows the wrong value. The form already computes `totalCreditCost`, so the correct per-video cost is available at the time of the optimistic update.

## Findings

- When a user submits a video generation request, optimistic video objects are inserted into local state immediately.
- These objects hardcode `credit_cost: 0` instead of using the actual computed cost.
- The form already computes `totalCreditCost` from the selected model and options, so the per-video cost is known.
- If any UI element (e.g., VideoCard) renders `credit_cost`, in-progress items will show 0 until the server response replaces them.

## Proposed Solutions

1. Compute `perVideoCost` from the form response or derive it from `totalCreditCost / quantity`.
2. Pass the computed `perVideoCost` into each optimistic video object instead of hardcoding 0.

## Technical Details

### Files

- `src/components/ai-videos/AiVideoStudio.tsx`

### Implementation

In the optimistic update block, replace `credit_cost: 0` with the actual per-video credit cost derived from the form's cost computation.

## Acceptance Criteria

- [ ] Optimistic video objects show accurate `credit_cost` values.
- [ ] The credit cost displayed on in-progress cards matches what the server will return.
