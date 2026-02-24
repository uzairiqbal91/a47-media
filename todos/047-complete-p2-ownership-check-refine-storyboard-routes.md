---
status: complete
priority: p2
issue_id: "047"
tags: [code-review, wizard-overhaul, security, authorization]
dependencies: []
---

# Ownership Check Needed on Refine AND Storyboard Routes

## Problem Statement

The plan's security section mentions adding ownership checks to the content generation route, but the refine route (`/api/runs/[id]/content/refine/route.ts`) and storyboard route (`/api/runs/[id]/storyboard/route.ts`) also accept a `runId` parameter and modify data. Without ownership verification, any authenticated user could refine or generate storyboards for another user's runs by guessing/enumerating run IDs.

## Findings

- **Source**: Security Sentinel
- Content route: plan adds ownership check (good)
- Refine route: NO ownership check mentioned
- Storyboard route: NO ownership check mentioned
- Run IDs are UUIDs (hard to guess) but not impossible with enumeration
- RLS on `runs` table should catch this IF queries go through the authenticated client — but service client bypasses RLS
- Routes using `createServiceClient()` completely bypass RLS

## Proposed Solutions

1. **Add ownership verification to ALL run-based routes.** Before any mutation, verify `runs.publisher_id = auth.uid()` using the authenticated (non-service) client.
2. **Create a shared `verifyRunOwnership(runId, userId)` utility** used by content, refine, and storyboard routes.
3. **Audit all routes using `createServiceClient()`** to ensure they have explicit ownership checks.
- **Effort**: Small (shared utility + 3 route updates)

## Acceptance Criteria

- [ ] Refine route verifies run ownership before mutation
- [ ] Storyboard route verifies run ownership before mutation
- [ ] Content route verifies run ownership (already planned)
- [ ] Shared utility for ownership verification exists
- [ ] Routes using service client have explicit auth checks

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Service client bypasses RLS — all service client routes need manual auth checks |
