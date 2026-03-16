---
status: pending
priority: p2
issue_id: "272"
tags: [code-review, architecture, pr-119]
dependencies: []
---

# Drain function has no model filter — will break if non-Seedance model added

## Problem Statement

`drainPendingJobs` fetches all pending rows regardless of model and submits them all via `submitSeedanceJob`. If a non-BytePlus model is re-added (e.g., DashScope Wan), the drain would blindly submit non-Seedance rows to the wrong API.

## Findings

- `src/lib/ai/drain-pending-jobs.ts:46-52` — no `.eq('model', 'seedance-1-5')` filter
- `MODEL_LABELS` still references `wan-2-6-t2v` for historical display
- Currently only one model exists, but this is fragile defensive code

## Proposed Solutions

### Option 1: Add model filter to drain query (Recommended)

**Approach:** Add `.eq('model', 'seedance-1-5')` to the pending rows query.

**Effort:** 1 line, 2 minutes
**Risk:** Low

## Acceptance Criteria

- [ ] Drain only processes Seedance rows
- [ ] Non-Seedance pending rows are ignored (not failed)

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Architecture Strategist agent, PR #119 review
