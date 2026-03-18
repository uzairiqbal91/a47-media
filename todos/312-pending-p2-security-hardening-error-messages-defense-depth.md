---
status: complete
priority: p2
issue_id: "312"
tags: [code-review, security, mission-control]
dependencies: []
---

# Security Hardening: Error Messages, Defense-in-Depth Filters

## Problem Statement

Multiple low-severity security items that collectively improve the security posture:
1. Supabase error messages leaked to client (table names, column info)
2. DELETE/PATCH workspace handlers missing explicit `created_by` filter (relies solely on RLS)
3. Content feed missing explicit workspace ownership check

## Findings

- **Source**: Security Sentinel (P3-01, P3-02), TypeScript Reviewer (P3-13)
- Error leaks: `src/app/api/content-feed/route.ts:115`, `src/app/api/workspaces/route.ts:120`, `src/app/api/workspaces/[id]/route.ts:37,131`
- Missing created_by: `src/app/api/workspaces/[id]/route.ts:137-155` (DELETE), line 116-121 (PATCH)
- Content feed: `src/app/api/content-feed/route.ts:35-39`

## Proposed Solutions

### Fix 1: Replace raw error.message with generic messages + server-side logging
### Fix 2: Add `.eq('created_by', user.id)` to PATCH/DELETE handlers
### Fix 3: Add `.eq('created_by', user.id)` to content feed workspace check

- **Effort**: Small (30 min total)

## Acceptance Criteria

- [ ] No Supabase error details returned to client
- [ ] All workspace mutations include explicit `created_by` filter
- [ ] Content feed workspace check includes ownership filter
