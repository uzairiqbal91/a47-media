---
status: pending
priority: p3
issue_id: "317"
tags: [code-review, architecture, mission-control, agent]
dependencies: []
---

# Agent Loop: Wall-Clock Budget Tracking + Timeout Cleanup

## Problem Statement

1. Agent loop has no wall-clock budget tracking — can exhaust 300s timeout mid-tool-call with no graceful shutdown
2. SmartAssembly 60s timeout not cleared on unmount (setState on unmounted component)
3. `generate_full_pipeline` blocks SSE stream for 30-120s — no per-iteration timeout on OpenRouter calls

## Findings

- **Source**: Architecture Strategist (HIGH), Performance Oracle (P1-1,3), TypeScript Reviewer (P2-11)
- `src/lib/agent/agent-loop.ts` — no elapsed time check
- `src/components/video-assembly/SmartAssembly.tsx:95` — `setTimeout` not cleared
- These are acceptable for V1 internal use but should be addressed for reliability

## Proposed Solutions

### Fix 1: Add budget check at top of each iteration
If <60s remaining, force `paused` status and inform user.

### Fix 2: Clear SmartAssembly timeout on unmount via useRef

### Fix 3: (Follow-up) Make generate_full_pipeline async — return job ID, add check_pipeline_status tool

- **Effort**: Small (Fix 1-2: 30 min), Large (Fix 3: separate PR)

## Acceptance Criteria

- [ ] Agent loop gracefully pauses when nearing timeout
- [ ] SmartAssembly timeout cleaned up on unmount
