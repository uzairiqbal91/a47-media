---
status: pending
priority: p2
issue_id: "021"
tags: [code-review, security, typescript]
dependencies: []
---

# Error Message Leakage in saved-articles/[articleId]/route.ts

## Problem Statement

The PR sanitized error messages in `saved-articles/route.ts` and `search/process/route.ts` but missed the `[articleId]/route.ts` file in the same directory. Both the GET and DELETE handlers still return raw `error.message` from Supabase, which can leak database schema details (table names, column names, constraint names).

## Findings

- **Source**: Security Sentinel (HIGH), TypeScript Reviewer (CRITICAL), Code Simplicity Reviewer (HIGH), Agent-Native Reviewer (CRITICAL)
- **File**: `src/app/api/saved-articles/[articleId]/route.ts` lines 25, 51
- **Pattern**: `return NextResponse.json({ error: error.message }, { status: 500 })` — same pattern already fixed in sibling route

## Proposed Solutions

1. Apply the same sanitization pattern used in the parent route:
   - Line 25 (GET): `console.error('[saved-articles] GET error:', error)` + generic message
   - Line 51 (DELETE): `console.error('[saved-articles] DELETE error:', error)` + generic message
   - **Effort**: Small (2-3 minutes, 4 lines changed)

## Acceptance Criteria

- [ ] GET handler returns generic error message to client
- [ ] DELETE handler returns generic error message to client
- [ ] Full error details logged server-side with `console.error`
- [ ] Build passes

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-21 | Created from PR #25 code review | Inconsistent error sanitization across sibling routes |
