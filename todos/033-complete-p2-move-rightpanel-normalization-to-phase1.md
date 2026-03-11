---
status: complete
priority: p2
issue_id: "033"
tags: [code-review, architecture, wizard-overhaul]
dependencies: []
---

# Move `onRightPanelUpdate` Normalization from Phase 6.6 to Phase 1

## Problem Statement

`onRightPanelUpdate` is optional (`?`) in Steps 1-3 but required in Steps 4-7. The plan defers normalization to Phase 6.6, but ALL phases (2-6) depend on this callback being present. Deferring creates a window where optional chaining (`onRightPanelUpdate?.()`) is needed, adding unnecessary null checks.

Additionally, the run status update removal from `Step6ReviewStoryboard.tsx` should happen in Phase 1 or 5, not Phase 6, to prevent dual status update paths.

## Findings

- **Source**: Architecture Strategist, Pattern Recognition Specialist
- `Step1Props.onRightPanelUpdate?:` — optional (line 18)
- `Step2Props.onRightPanelUpdate?:` — optional (line 20)
- `Step3Props.onRightPanelUpdate?:` — optional (line 17)
- `Step4Props.onRightPanelUpdate:` — required (line 15)
- Both reviewers flagged this as "do early, not late"

## Proposed Solutions

1. In Phase 1, change `onRightPanelUpdate` from optional to required in Step1Props, Step2Props, Step3Props
2. In Phase 1, remove the status update from `Step6ReviewStoryboard.tsx` line 451-456 (consolidate to Step 7 only)
- **Effort**: Small (plan reordering + 3 interface changes)

## Acceptance Criteria

- [ ] `onRightPanelUpdate` is required in all step interfaces from Phase 1
- [ ] Status update consolidated to Step 7 before storyboard modifications begin

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Dependencies between phases need explicit ordering |
