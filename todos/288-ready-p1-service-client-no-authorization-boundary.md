---
status: ready
priority: p1
issue_id: "288"
tags: [code-review, security, architecture, plan-review, mission-control]
dependencies: []
---

# Service Client Has No Reusable Authorization Boundary

## Problem Statement

Agent pipelines use `createServiceClient()` (bypasses RLS) with "application-level workspace membership checks" (plan line 278). But the plan never defines what those checks look like as a reusable pattern. The existing `createServiceClient()` returns a fully privileged client with zero restrictions. If ANY of the 13 tool executors forgets the membership check, it grants full cross-tenant read/write access.

**Agents:** Security Sentinel (C3), Architecture Strategist (A6)

## Findings

- `createServiceClient()` at `src/lib/supabase/server.ts` returns unrestricted service role client
- 13 agent tool executors will each need manual workspace scoping — single miss = cross-tenant IDOR
- No TypeScript-level enforcement to prevent forgetting the workspace filter
- Plan line 888: "Every tool executor must join resource IDs against client_workspace_id" — but no mechanism ensures this

## Proposed Solutions

### Option A: createWorkspaceScopedClient wrapper (Recommended)
Create a wrapper that verifies membership and auto-scopes queries:
```typescript
function createWorkspaceScopedClient(workspaceId: string, userId: string) {
  // 1. Verify membership (throws if not member)
  // 2. Return scoped helpers that auto-append .eq('client_workspace_id', workspaceId)
}
```
Makes the secure path the easy path. Tool executors ONLY get the scoped client.
- **Effort:** Medium | **Risk:** Low

### Option B: Middleware validation before each tool executor
Check membership at the agent loop level before dispatching to tool executors.
- **Effort:** Small | **Risk:** Medium (still allows raw service client in executor)

## Acceptance Criteria

- [ ] `createWorkspaceScopedClient()` wrapper created in `src/lib/workspace/`
- [ ] All agent tool executors use scoped client, never raw `createServiceClient()`
- [ ] Membership verification throws before returning client
- [ ] Plan document updated with this pattern

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Security + Architecture) | Defense-in-depth: type-level enforcement prevents coding errors |

## Resources

- Plan: lines 278, 888
- Existing: `src/lib/supabase/server.ts:38`
