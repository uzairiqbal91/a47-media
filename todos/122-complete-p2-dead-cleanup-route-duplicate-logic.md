---
status: pending
priority: p2
issue_id: "122"
tags: [code-review, architecture, rag]
dependencies: ["120"]
---

# Dead Cleanup Route — Duplicate of Inline Logic

## Problem Statement

`POST /api/rag/documents/cleanup` (48 lines) is never called from any frontend code or script. The same cleanup logic already runs inline in `GET /api/rag/documents`. This is a DRY violation — two copies of the same blob-stripping code.

## Proposed Solutions

### Option A: Delete cleanup route, fix inline logic per todo #120
- If todo #120 removes inline cleanup: keep this route as the one-time mechanism, then delete after use
- If todo #120 keeps inline cleanup: delete this route entirely
- **Effort**: Small

## Technical Details

- **Affected file**: `src/app/api/rag/documents/cleanup/route.ts` (entire file)

## Acceptance Criteria

- [ ] Only one copy of blob cleanup logic exists
- [ ] If standalone route is kept, it's documented as admin-only

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #95 code review | |
