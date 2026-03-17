---
status: ready
priority: p1
issue_id: "290"
tags: [code-review, architecture, plan-review, mission-control]
dependencies: []
---

# Agent Pause/Resume Mechanism for Multi-Turn Conversations

## Problem Statement

The plan says "Loop until `complete_task` is called or max 15 iterations" (line 484). But when the agent asks a clarifying question ("Which format would you prefer?"), the loop must pause and wait for the next user message. The plan does not describe this pause/resume mechanism. The task cannot stay `running` during the wait (30-min stale cleanup), and cannot be `completed` (work is unfinished).

**Agents:** Architecture Strategist (A5)

## Findings

- `paused` status exists in CHECK constraint (line 264) but no usage is described
- No mechanism to resume a paused task when user replies
- Stale cleanup would mark a waiting task as `failed` after 30 minutes
- `complete_task` is binary (done/not done) — no "blocked" or "waiting" signal

## Proposed Solutions

### Option A: Paused status with conversation-resuming tasks (Recommended)
When agent returns text without calling `complete_task`:
1. Set task status to `paused`
2. Persist conversation state (already done via `agent_messages`)
3. Exit the loop
4. On next user message, create a new task referencing same `conversation_id`, resume from context

Stale cleanup excludes `paused` tasks (or uses longer timeout for them).
- **Effort:** Medium | **Risk:** Low

### Option B: Extend complete_task with status variants
Add `{ status: 'success' | 'partial' | 'blocked', blocked_reason?: string }` to complete_task.
Agent calls `complete_task({ status: 'blocked', blocked_reason: 'waiting_for_user_input' })`.
- **Effort:** Small | **Risk:** Medium (conflates completion with pausing)

## Acceptance Criteria

- [ ] Agent tasks support `paused` status with defined resume mechanism
- [ ] Stale cleanup excludes or extends timeout for `paused` tasks
- [ ] Next user message in same conversation resumes from context
- [ ] Plan updated with pause/resume flow

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Architecture Strategist) | Multi-turn agents need explicit pause semantics |
