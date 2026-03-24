---
status: pending
priority: p2
issue_id: "229"
tags: [code-review, architecture, consistency, pr-114]
dependencies: []
---

# Mixed Instagram API Versions (v19.0 vs v22.0)

## Problem Statement
Instagram routes use Graph API v19.0, Facebook routes use v22.0. Should be consistent. A shared constant `GRAPH_API_BASE` would prevent this class of inconsistency.

## Affected Files
- `instagram/post-image/route.ts:56` -- v19.0
- `instagram/post-carousel/route.ts:83` -- v19.0
- `facebook/post-photo/route.ts:7` -- v22.0
- `facebook/post-multi-photo/route.ts:7` -- v22.0

## Acceptance Criteria
- [ ] All Graph API calls use same version (v22.0)
- [ ] Version extracted to shared constant

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 architecture review | |
