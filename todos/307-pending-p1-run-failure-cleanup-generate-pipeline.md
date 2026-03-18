---
status: complete
priority: p1
issue_id: "307"
tags: [code-review, bug, mission-control, agent]
dependencies: []
---

# Run Failure Cleanup Missing in executeGenerateFullPipeline

## Problem Statement

When `executeGenerateFullPipeline` calls `prepareRun()` and then `routeByFormat()` throws, the run record remains in `generating` status permanently. The automation path has error handling that marks runs as `failed`, but the agent path lacks this.

**Why it matters**: Orphaned `generating` runs accumulate in the database and may confuse operators reviewing workspace status.

## Findings

- **Source**: Architecture Strategist (BLOCKING), Learnings Researcher (CAS pattern #2)
- **File**: `src/lib/agent/agent-tools.ts:163-259`
- **File**: `src/lib/automation/orchestrator.ts:234-292` — `routeByFormat()` can throw
- `prepareRun()` creates the run record at line 194 before calling `routeByFormat()`

## Proposed Solutions

### Option A: Wrap routeByFormat in try/catch with run status cleanup
```typescript
try {
  await routeByFormat(runId, format, serviceClient, ...)
} catch (err) {
  await serviceClient.from('runs').update({ status: 'failed' }).eq('id', runId)
  throw err // re-throw for agent error handling
}
```
- **Effort**: Small (10 min)

## Acceptance Criteria

- [ ] If routeByFormat throws, the run record is marked as `failed`
- [ ] Agent loop receives the error and reports it to the user
