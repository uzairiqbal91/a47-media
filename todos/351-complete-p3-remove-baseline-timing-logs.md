---
status: complete
priority: p3
issue_id: "351"
tags: [code-review, cleanup, pr-145]
dependencies: []
---

# Remove Baseline Timing Instrumentation Logs

## Problem Statement

Both webhook and poll handlers include `[baseline-timing]` console.log statements that were added for test measurement. These log on every single video completion in production — unnecessary noise now that test results are captured.

## Findings

- **Files:**
  - `src/app/api/webhook/byteplus-video/route.ts`, line 116
  - `src/app/api/ai-videos/[id]/route.ts`, line 113
- **Agent flagged:** Code Simplicity Reviewer

## Proposed Solutions

Remove both `console.log(\`[baseline-timing]...)` lines.

## Acceptance Criteria

- [ ] No `[baseline-timing]` logs in production code
