---
status: pending
priority: p1
issue_id: "044"
tags: [code-review, wizard-overhaul, architecture, state-management]
dependencies: []
---

# STEP_DOWNSTREAM_FIELDS + Background runId Creates Wrong-Format Content

## Problem Statement

The plan says "skip clearing runId if background job active" to preserve the background generation reference. But `STEP_DOWNSTREAM_FIELDS` controls what state is cleared when a user navigates back. If the user changes the format (e.g., from Audio to Video) while a background Audio job is running, the old runId is preserved — and the new generation overwrites or conflicts with the running job's output.

Additionally, `STEP_DOWNSTREAM_FIELDS.format` in `types/wizard.ts` is missing `'videoType'` and `'aspectRatio'`, so changing format doesn't clear these fields.

## Findings

- **Source**: Architecture Strategist, Races Reviewer
- The plan's "skip clearing runId if background job active" creates a direct conflict with format changes
- The Zustand background jobs store should track jobs INDEPENDENTLY of wizard state
- Wizard state should clear normally on back-navigation (including runId)
- Background job tracking in Zustand survives wizard state resets because it's separate
- Missing `videoType` in `STEP_DOWNSTREAM_FIELDS.format` is a confirmed existing bug

## Proposed Solutions

1. **Let wizard state clear normally.** Remove the "skip clearing runId" logic. Zustand store tracks background jobs by runId independently — the wizard doesn't need to know about running jobs.
2. **Fix `STEP_DOWNSTREAM_FIELDS.format`** to include `'videoType'` and `'aspectRatio'`.
3. **On wizard reset**, the old runId is gone from wizard state but the Zustand job still polls and fires a toast when complete. User clicks toast to view result.
- **Effort**: Small (plan edit + add missing fields to STEP_DOWNSTREAM_FIELDS)

## Acceptance Criteria

- [ ] Wizard state clears normally on back-navigation (no special runId handling)
- [ ] Zustand background jobs track independently of wizard state
- [ ] Changing format clears `videoType` and `aspectRatio`
- [ ] Background jobs complete and toast even after wizard state reset
- [ ] No wrong-format content can be generated

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Background job tracking must be independent of ephemeral wizard state |
