---
status: pending
priority: p2
issue_id: "315"
tags: [code-review, architecture, mission-control]
dependencies: []
---

# Incomplete Orchestrator Extraction — Duplication with pipeline.ts

## Problem Statement

`orchestrator.ts` extracts `prepareRun()` and `routeByFormat()` as shared functions, but `executeAutomation()` in `pipeline.ts` was NOT refactored to call them. The same pipeline logic (stale run cleanup, in-progress guard, lens loading, article selection, duplicate guard, run creation) exists in two places. Bug fixes to one copy won't benefit the other.

## Findings

- **Source**: Architecture Strategist (HIGH priority)
- `src/lib/automation/orchestrator.ts` — new extraction
- `src/lib/automation/pipeline.ts:1143+` — old inline implementation still intact
- Classic Extract-and-Forget pattern that leads to behavioral drift

## Proposed Solutions

### Option A: Refactor executeAutomation to delegate to orchestrator
Automation-specific concerns (notifications, stats) become pre/post hooks around `prepareRun()` + `routeByFormat()`.

- **Pros**: Single source of truth for pipeline logic
- **Cons**: Requires careful testing of automation cron
- **Effort**: Medium (1-2 hours)

## Acceptance Criteria

- [ ] `executeAutomation()` calls `prepareRun()` and `routeByFormat()` from orchestrator
- [ ] Automation-specific logic (notifications, stats) preserved as wrappers
- [ ] Automation cron continues working correctly
