---
status: pending
priority: p3
issue_id: "312"
tags: [code-review, agent-native, api-design, pr-122]
dependencies: []
---

# Error categorization not exposed in API response (agent parity gap)

## Problem Statement

`categorizeVideoError()` runs client-side in `VideoRow.tsx`. Agents polling `GET /api/ai-videos/[id]` receive raw `error_message` but not the friendly `{ label, suggestion }`. To get the same context as UI users, agents must duplicate the pattern-matching logic.

## Findings

- **Agent-Native Reviewer**: Low-effort, high-value enrichment. ~5 lines in the GET route.

## Proposed Solutions

Add `error_label` and `error_suggestion` fields to the GET response when `status === 'failed'`.

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] GET response for failed videos includes `error_label` and `error_suggestion`

## Work Log
- 2026-03-18: Created from PR #122 code review
