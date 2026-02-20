---
status: pending
priority: p3
issue_id: "017"
tags: [code-review, security]
dependencies: []
---

# Error Messages Leak Internal Details to Client

## Problem Statement

Multiple API routes return `error.message` directly to the client. Supabase error messages can contain table names, column names, constraint names, and RLS policy details, helping attackers map the database schema.

## Findings

- **Source**: Security Sentinel (HIGH-04)
- **Files**: `src/app/api/saved-articles/route.ts` (line 64), `src/app/api/articles/[id]/extract/route.ts` (line 79), `src/app/api/search/process/route.ts` (line 147)

## Proposed Solutions

- Log full error server-side, return generic message to client
- **Effort**: Small (30 min)

## Acceptance Criteria

- [ ] API routes return generic error messages (not raw Supabase errors)
- [ ] Full errors still logged server-side for debugging

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | |
