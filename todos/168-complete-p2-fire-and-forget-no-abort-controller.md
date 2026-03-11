---
status: pending
priority: p2
issue_id: "168"
tags: [code-review, frontend, podcast-merge]
---

# Fire-and-forget article discovery has no AbortController

## Problem Statement

Step3SelectFormat fires off a `fetch('/api/runs/${run.id}/discover-articles')` call without an AbortController. If the user navigates away or the component unmounts, the request continues running server-side (expected for fire-and-forget), but the `.then()` handler will try to update wizard state on an unmounted component.

## Findings

- **Location**: `src/components/wizard/Step3SelectFormat.tsx` — fire-and-forget fetch call
- The `.then()` calls `updateWizardData()` which may warn/error on unmounted component
- Not a crash risk (React 18+ silently ignores state updates on unmounted components) but is a code quality concern
- The fetch itself completing server-side is desirable — only the client-side handlers need cleanup

## Proposed Solutions

### Option A: Add AbortController with cleanup ref
Use a ref to track mount status, skip state updates if unmounted.

- **Effort**: Small
- **Risk**: None

### Option B: Accept as-is
React 18 handles unmounted state updates gracefully. The server-side work completes regardless.

- **Effort**: None
- **Risk**: None — code smell only

## Acceptance Criteria

- [ ] No console warnings when navigating away during article discovery
