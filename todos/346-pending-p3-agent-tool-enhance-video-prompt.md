---
status: pending
priority: p3
issue_id: "346"
tags: [code-review, agent-native, pr-138]
dependencies: []
---

# Missing Agent Tool for enhance-prompt

## Problem Statement

The UI has an "Enhance" button in `VideoGeneratorForm.tsx` that calls `POST /api/ai-videos/enhance-prompt`. The workspace agent has no equivalent tool. An operator saying "enhance this video prompt" gets no tool-backed response. This is a pre-existing gap but is deepened by PR #138's web search enrichment.

## Proposed Solutions

Add an `enhance_video_prompt` agent tool in `src/lib/agent/agent-tools.ts` that calls the same enhancement pipeline (or POSTs to the API route internally).

- **Effort**: Medium
- **Risk**: Low
- **Note**: Follow-up PR, not blocking for PR #138.

## Acceptance Criteria
- [ ] Agent can enhance video prompts with same quality as UI

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-23 | Created from PR #138 code review | Agent-Native reviewer finding |
