---
status: pending
priority: p2
issue_id: "165"
tags: [code-review, security, podcast-merge]
---

# Service client bypasses RLS for news + run_articles inserts

## Problem Statement

`discover-articles/route.ts` uses `createServiceClient()` to insert into `news` and `run_articles` tables. While the ownership check on the run is done with the user client, the actual inserts bypass RLS. This means a compromised run ID could be used to insert articles linked to someone else's run.

## Findings

- **Location**: `src/app/api/runs/[id]/discover-articles/route.ts:108,130,164`
- Service client is necessary for `news` inserts (editorial table) but `run_articles` could use user client
- The run ownership check on line 39 mitigates the risk, but defense-in-depth suggests using user client where possible

## Proposed Solutions

### Option A: Use user client for run_articles (Recommended)
Keep service client for `news` inserts (needed to write editorial-type rows) but switch to user-authenticated client for `run_articles` inserts.

- **Effort**: Small
- **Risk**: Low — need to verify RLS allows user inserts on run_articles

## Acceptance Criteria

- [ ] run_articles insert uses user-authenticated client
- [ ] news insert continues to use service client (needed for editorial table)
