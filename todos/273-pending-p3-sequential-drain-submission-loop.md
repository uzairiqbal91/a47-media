---
status: pending
priority: p3
issue_id: "273"
tags: [code-review, performance, pr-119]
dependencies: []
---

# Sequential drain submission loop — slow for many available slots

## Problem Statement

The drain function submits jobs one at a time in a `for...of` loop. Each iteration does CAS claim + API call + update. For 5 available slots at ~4s each, that's 20s wall time. Bounded parallelism (batch of 2-3) would cut this proportionally.

## Findings

- `src/lib/ai/drain-pending-jobs.ts:61-143` — sequential loop
- CAS guard already prevents double-submission, so parallelism is safe
- 429 handling needs special consideration in parallel (break on first 429)

## Proposed Solutions

### Option 1: Batch parallelism with Promise.allSettled

**Approach:** Submit in batches of 2-3, check for 429 in results.

**Effort:** 30 minutes
**Risk:** Low (CAS handles concurrency)

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Performance Oracle agent, PR #119 review
