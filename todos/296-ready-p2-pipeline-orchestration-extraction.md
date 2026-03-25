---
status: ready
priority: p2
issue_id: "296"
tags: [code-review, architecture, plan-review, mission-control]
dependencies: []
---

# Pipeline.ts: Extract Orchestration Layer, Not Just Functions

## Problem Statement

The plan places pipeline.ts refactoring in Phase 1B and frames it as extracting importable functions. But the exported functions (`generateAnglesForRun`, `generateStoryboardForRun`, `generateContentForRun`) already have clean signatures. The real coupling is in `executeAutomation()` (line 1143, 1476 lines total) which bundles orchestration logic: stale run cleanup, in-progress guards, lens loading, article selection, angle selection, format routing.

The agent loop and automation cron both need this orchestration. If not extracted, it will be duplicated.

**Agents:** Architecture Strategist (A2), Learnings Researcher (L1)

## Proposed Solutions

### Extract shared orchestration module:
1. `prepareRun()` — stale-run guard, in-progress check, lens loading
2. `routeByFormat()` — format-routing switch (carousel vs video vs text vs audio)
3. Keep `executeAutomation()` as thin wrapper calling shared pieces
4. Agent loop calls same shared orchestrator

**Move to Phase 1A** (parallel with schema work, zero dependency on migrations).

**Effort:** Medium | **Risk:** Low (functions already have clean boundaries)

## Acceptance Criteria

- [ ] Orchestration logic extracted from `executeAutomation()` into shared module
- [ ] Both automation cron and agent loop use shared orchestrator
- [ ] Pipeline refactoring moved to Phase 1A (parallel track)
- [ ] No duplication of stale-run guards or format routing

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Architecture + Learnings) | The pipeline functions are already clean; the orchestration is the real coupling |

## Resources

- `src/lib/automation/pipeline.ts` (1476 lines)
- `src/lib/automation/executor.ts`
