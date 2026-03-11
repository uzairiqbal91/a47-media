---
status: complete
priority: p2
issue_id: "070"
tags: [code-review, agent-native, automation]
dependencies: []
---

# Automation Pipeline Cannot Select Video Type

## Problem Statement
The UI allows selecting a video type (presenter/voiceover/kinetic) stored on `runs.video_type_id`. The automation pipeline creates runs without `video_type_id`. The content route for video format requires `run.video_types` to be present — automated video generation will fail or use null config.

## Findings
- **Source**: Agent-Native Reviewer
- **File**: `src/lib/automation/pipeline.ts`, lines 1113-1125 (run insert)
- Content route for video needs `videoType.worker_mode`

## Proposed Solutions
Add `video_type_id` to automation configuration (new column on `automations` or part of `selection_criteria`). Pipeline includes it when inserting the run record.
- **Effort**: Medium (DB migration + pipeline update)
- **Risk**: Low

## Acceptance Criteria
- [ ] Automation config supports video type preference
- [ ] Pipeline includes `video_type_id` in run creation
- [ ] Automated video generation works end-to-end

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
