---
status: ready
priority: p2
issue_id: "293"
tags: [code-review, typescript, plan-review, mission-control]
dependencies: []
---

# Type All JSONB Columns + Define Shared Union Types

## Problem Statement

The plan's own principle is "type ALL JSONB columns" (line 108), but several critical JSONB columns and string literals are left untyped:

1. `agent_tasks.input` / `agent_tasks.output` / `agent_tasks.steps` — 3 JSONB columns with no TypeScript interfaces
2. `enabledTools` Zod schema uses `z.string()` instead of `z.enum()` — accepts any string
3. `AgentMessageMetadata` — all fields optional, no per-message_type discrimination
4. No shared union types for `ContentFormat`, `ReviewStatus`, `AgentTaskStatus`, etc.
5. `AgentSSEEvent.tool_call_result.result` typed as `unknown`

**Agents:** TypeScript Reviewer (T1, T2, T10, T11)

## Proposed Solutions

Define all types before writing any code:
- `AgentTaskInput` / `AgentTaskOutput` as discriminated unions per `task_type`
- `AgentTaskStep` interface for steps array
- `AgentToolName` const array → derive type + Zod enum from single source
- `ContentFormat`, `ReviewStatus`, `AgentTaskStatus`, `TriggerType`, `MessageRole`, `MessageType` as union types
- `AgentMessageMetadata` as discriminated union per `message_type`
- `ConfidenceBreakdown` type for scorer transparency

**Effort:** Medium | **Risk:** Low

## Acceptance Criteria

- [ ] All JSONB columns have TypeScript interfaces + Zod validators
- [ ] `enabledTools` uses `z.enum()` derived from const array
- [ ] Shared union types defined in `src/lib/agent/types.ts`
- [ ] Metadata discriminated by message_type

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (TypeScript Reviewer) | Define types BEFORE implementation — prevents JSONB shape mismatches in production |
