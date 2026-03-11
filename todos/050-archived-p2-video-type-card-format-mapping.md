---
status: pending
priority: p2
issue_id: "050"
tags: [code-review, wizard-overhaul, video, architecture]
dependencies: []
---

# Video Type Card-to-Format Mapping Unspecified

## Problem Statement

The plan's Step 3 redesign shows Video sub-categories as cards (Presenter, Voiceover, Kinetic), but doesn't specify how selecting a video sub-type card maps to the existing `videoType` field in wizard state and the `video_types` database table. The current flow sets `videoType` separately in Step 5 (storyboard) — moving it to Step 3 changes the data flow.

## Findings

- **Source**: Architecture Strategist, SpecFlow Analyzer
- Current wizard stores format as a string (e.g., "Video") and `videoType` as a separate field
- `video_types` table has: `id`, `type_name`, `description`, etc.
- The plan shows video sub-types as cards but doesn't specify:
  - Does selecting "Presenter" card set both `format` and `videoType`?
  - Is `videoType` still a separate wizard state field or merged into format selection?
  - How does this interact with Step 5 storyboard which currently uses `videoType`?

## Proposed Solutions

1. **Merge video type into format selection.** When user selects "Presenter" card, set `format = 'Video'` AND `videoType = 'presenter'` simultaneously. Step 5 storyboard reads from `videoType` as before.
2. **Document the mapping explicitly in the plan** — which card value maps to which `video_types` row.
- **Effort**: Small (plan clarification + minor state logic)

## Acceptance Criteria

- [ ] Plan specifies how video sub-type cards map to `videoType` state
- [ ] Card selection sets both format and videoType
- [ ] Step 5 storyboard still receives correct `videoType`
- [ ] Database `video_types` table alignment documented

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Card-based selection UIs need explicit mapping to data model fields |
