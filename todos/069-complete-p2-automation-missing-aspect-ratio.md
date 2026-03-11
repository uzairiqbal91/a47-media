---
status: complete
priority: p2
issue_id: "069"
tags: [code-review, agent-native, automation]
dependencies: []
---

# Automation Pipeline Cannot Specify Infographic Aspect Ratio

## Problem Statement
The content API route accepts `aspect_ratio` in the request body, and the UI sends it. However, the automation pipeline's `generateContentForRun()` calls `GENERATE_INFOGRAPHIC_PROMPT` without any dimensions parameter — it always generates default 9:16.

## Findings
- **Source**: Agent-Native Reviewer
- **File**: `src/lib/automation/pipeline.ts`, lines 387-442
- No way for an automation to specify aspect ratio

## Proposed Solutions
Add optional `aspectRatio` parameter to `generateContentForRun()` and thread it through to the prompt and image gen. Add `aspect_ratio` as a field on automation configuration.
- **Effort**: Small-Medium
- **Risk**: Low

## Acceptance Criteria
- [ ] `generateContentForRun` accepts optional aspect ratio
- [ ] Automation config supports aspect ratio preference
- [ ] Default remains 9:16 for backward compatibility

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
