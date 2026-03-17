---
status: ready
priority: p2
issue_id: "301"
tags: [code-review, frontend, plan-review, mission-control]
dependencies: []
---

# Prevent Stale Closures in ChatPanel Polling + Batch Realtime Messages

## Problem Statement

Two proven learnings from the codebase that must be applied to ChatPanel:

1. **Stale closures:** Zustand store values captured at render time become stale inside `setTimeout`/`setInterval` callbacks. Must use `getState()` for fresh reads in async contexts. (Proven by wizard polling bugs)

2. **Batch Realtime messages:** During agent runs, 10-20 broadcast events arrive in rapid succession. Each triggers a React state update → 20 re-renders. Use RAF-batching (same pattern as `KonvaCanvas.tsx` fontSize writebacks).

**Agents:** Learnings Researcher (L3), Performance Oracle (P5)

## Proposed Solutions

1. All async callbacks in ChatPanel use `useChatStore.getState()` instead of captured values
2. Realtime subscription handler uses `requestAnimationFrame` buffer to batch message upserts
3. Add comments explaining why `.getState()` is used (prevent future "cleanup")

**Effort:** Small | **Risk:** Low (proven patterns)

## Acceptance Criteria

- [ ] ChatPanel polling uses `.getState()` for all store reads in async callbacks
- [ ] Realtime message handler uses RAF-batching
- [ ] Comments explain the pattern

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Learnings + Performance) | Proven patterns from wizard + carousel editor |

## Resources

- `docs/solutions/security-issues/multi-agent-code-review-wizard-overhaul.md` (stale closures section)
- `src/components/carousel-editor/KonvaCanvas.tsx` (RAF-batching pattern)
