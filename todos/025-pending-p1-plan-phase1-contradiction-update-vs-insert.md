---
status: pending
priority: p1
issue_id: "025"
tags: [code-review, architecture, wizard-overhaul]
dependencies: []
---

# Plan Contradiction: Phase 1.3 UPDATE-vs-INSERT Conflicts with Simplification

## Problem Statement

Phase 1.3 of the wizard overhaul plan (line 152-153) specifies: "If `wizardData.runId` already exists (user navigated back), UPDATE instead of INSERT." But the Research Insights section (line 223) directly contradicts this: "always clear downstream state + clear `runId`. Don't UPDATE existing runs — just let Step 3 create a fresh one."

This contradiction must be resolved before implementation begins or developers will implement the wrong approach.

## Findings

- **Source**: Architecture Strategist, Code Simplicity Reviewer, DHH Reviewer
- All three reviewers independently flagged this as the top issue
- The UPDATE branch adds complexity (UPDATE-vs-INSERT branching) that the simplification explicitly aims to eliminate
- The "always create fresh" approach is architecturally superior: no branching, orphaned drafts are cheap and filtered from Library

## Proposed Solutions

1. **Remove lines 152-153 from Phase 1.3.** Adopt the simplified approach: always clear `runId` on back-nav, always INSERT at Step 3.
2. Update Phase 1.5 back-navigation handler to always clear `runId` without conditional logic.
- **Effort**: Small (plan edit only, no code)

## Acceptance Criteria

- [ ] Phase 1.3 no longer mentions UPDATE path
- [ ] Back-navigation always clears `runId`
- [ ] Step 3 always INSERTs a new run

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Internal plan contradiction from research agents having different opinions |
