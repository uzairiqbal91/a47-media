---
status: complete
priority: p1
issue_id: "062"
tags: [code-review, ux, toast, architecture]
dependencies: []
---

# Toast Ownership Split — Dual Producer Race Condition

## Problem Statement
Both `Step6GenerateContent.tsx` and `useBackgroundJobPoller.ts` produce toasts with the same ID (`gen-${runId}`). When Step6 is mounted during generation, both can resolve the same toast creating race conditions. When Step6 unmounts (user navigates away), the poller becomes sole producer — but this conditional ownership is hard to reason about.

## Findings
- **Source**: Architecture Strategist
- **Step6** calls `toast.loading` at start, `toast.success`/`toast.error` on completion
- **Poller** also calls `toast.success`/`toast.error` for completed/failed jobs
- Sonner dedupes by ID so visually it's usually fine, but architecturally messy
- Regeneration reuses the same toast ID, so a second generation's loading toast replaces the first's success

## Proposed Solutions

### Option A: Poller-only resolution (Recommended)
Step6 should only call `toast.loading` for immediate feedback. The poller should be the sole authority for resolving toasts to success/error. Step6 updates local UI state via Zustand `updateJob`.
- **Pros**: Single code path for toast lifecycle, no race condition
- **Cons**: Slight delay (~5s polling interval) between completion and toast
- **Effort**: Small
- **Risk**: Low

### Option B: Step6-only when mounted
Step6 manages toast fully when mounted, poller only produces toasts for unmounted jobs.
- **Pros**: Instant feedback when on Step6
- **Cons**: Complex coordination, needs to track mount state
- **Effort**: Medium
- **Risk**: Medium

## Acceptance Criteria
- [ ] Only one system resolves toasts (loading -> success/error)
- [ ] Regeneration doesn't collide toast IDs
- [ ] Toast appears whether user is on Step6 or navigated away

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
