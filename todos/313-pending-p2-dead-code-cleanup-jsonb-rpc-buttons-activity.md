---
status: complete
priority: p2
issue_id: "313"
tags: [code-review, simplicity, mission-control]
dependencies: []
---

# Dead Code Cleanup: RPC Call, Non-Functional Buttons, Fake Activity Panel

## Problem Statement

Several dead code paths add confusion and waste resources:
1. `jsonb_array_append` RPC call runs every agent loop iteration, always fails, silently swallowed (13 LOC)
2. SmartAssembly has 4 buttons with no onClick handlers (Export ZIP, Regenerate Scene, Swap with Upload, Approve & Publish)
3. Agent Activity panel shows "Idle" for every workspace with a misleading animated "Live" badge
4. Dead `steps` variable in ChatMessage.tsx
5. Unused `content_preview` message type
6. Unused `enforceTextLimits` import in confidence-scorer.ts

## Findings

- **Source**: Code Simplicity Reviewer (#5,6,8,9,10), TypeScript Reviewer (P1-1)
- `src/lib/agent/agent-loop.ts:287-299` — failing RPC every iteration
- `src/components/video-assembly/SmartAssembly.tsx:128-135,237-246` — 4 dead buttons
- `src/components/mission-control/MissionControlDashboard.tsx:202-242` — fake live panel
- `src/components/workspace/ChatMessage.tsx:68` — dead `steps` variable
- `src/lib/agent/confidence-scorer.ts:8` — unused import

## Proposed Solutions

Remove all dead code. For the Agent Activity panel, either remove it or replace with a simple static "No active tasks" message without the fake "Live" indicator.

- **Effort**: Small (30 min)

## Acceptance Criteria

- [ ] `jsonb_array_append` RPC block removed from agent loop
- [ ] Non-functional SmartAssembly buttons removed
- [ ] Agent Activity panel removed or shows real data
- [ ] Dead variables, types, and imports cleaned up
