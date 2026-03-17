---
status: ready
priority: p1
issue_id: "289"
tags: [code-review, architecture, performance, plan-review, mission-control]
dependencies: []
---

# Agent Chat Needs Fast-Path Inline Execution (Not Cron-Only)

## Problem Statement

The plan decouples agent execution from SSE via a durable Postgres queue + cron drain. This is correct for reliability but creates a latency problem for interactive chat. The plan's NFR requires "Agent chat response starts streaming within 2 seconds" (line 1007), but with a 60-second cron as the only task pickup mechanism, the average wait would be ~30 seconds. The plan mentions "cron every 10s" in a research insight (line 283) but Vercel cron minimum is 60s on most plans.

**Agents:** Architecture Strategist (A4), Performance Oracle (P1)

## Findings

- Plan specifies 60s cron for video queue (proven pattern) but agent chat needs <2s latency
- Vercel cron minimum: 60s (hobby) / 10s (Pro) — 10s still too slow for chat
- At 10s cron: 8,640 invocations/day, most finding zero pending tasks
- The video system solved this with webhook (fast path) + cron (safety net)

## Proposed Solutions

### Option A: Two-path execution (Recommended)
1. **Fast path (chat-triggered):** POST `/api/agent/[workspaceId]/chat` creates `agent_task` row AND immediately starts agent loop inline (within same request, maxDuration=300). SSE streams progress.
2. **Slow path (cron/automation):** 60s cron picks up `pending` tasks (safety net for crashed fast-path, automation triggers).
3. CAS guard prevents double-execution if both paths race.

This mirrors the video system's webhook (fast) + cron (safety net) pattern.
- **Effort:** Small | **Risk:** Low (proven pattern)

## Acceptance Criteria

- [ ] Chat POST endpoint executes agent loop inline (not just enqueue)
- [ ] Cron drain serves as safety net only (60s interval)
- [ ] CAS guard prevents double-execution
- [ ] Plan updated to describe two-path strategy
- [ ] maxDuration=300 on agent chat route

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Architecture + Performance) | Same pattern as video webhook/polling hybrid |

## Resources

- Plan: lines 280-286, 1007
- Proven pattern: `src/lib/ai/drain-pending-jobs.ts`
- Learnings: `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md`
