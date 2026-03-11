---
status: pending
priority: p1
issue_id: "120"
tags: [code-review, performance, architecture, rag]
dependencies: []
---

# Blob Cleanup Inside GET Endpoint — Performance + Race Condition

## Problem Statement

`cleanupLegacyBlobs()` runs inside the `GET /api/rag/documents` handler (lines 51-60 of `documents/route.ts`). This GET endpoint is polled every 3 seconds by the brand-rag page when documents are processing. The cleanup:

1. **Violates GET safety**: GET requests should be idempotent and side-effect-free (RFC 7231). This mutates DB data via `serviceClient` (RLS bypass).
2. **Race condition**: If cleanup takes >3s, multiple concurrent cleanup calls run on the same rows. No mutex, no transaction — concurrent read-modify-write on JSONB metadata can corrupt data.
3. **`_blobs_cleaned` flag is useless**: The flag is set on each doc (line 26) but the detection query on line 56 checks `metadata->image_base64 IS NOT NULL`, never checking `_blobs_cleaned`. This means the cleanup reruns on every GET until all blobs are actually deleted.
4. **N+1 updates**: Sequential `UPDATE` per document inside a polled endpoint.

## Findings

- **Security Sentinel**: LOW — cleanup scoped to user's own docs, but no rate limiting
- **Performance Oracle**: CRITICAL — N+1 updates on every 3s poll cycle until complete
- **Architecture Strategist**: HIGH — GET with side effects breaks read safety contract
- **Code Simplicity**: Duplicate of standalone `POST /api/rag/documents/cleanup` route

## Proposed Solutions

### Option A: Remove inline cleanup, use standalone endpoint once (Recommended)
- Delete `cleanupLegacyBlobs()` and lines 51-60 from `documents/route.ts`
- Keep `POST /api/rag/documents/cleanup` for one-time admin use
- Run cleanup via curl/script once, then delete the route too
- **Pros**: Clean separation, no GET side effects, no race condition
- **Cons**: Requires manual one-time run
- **Effort**: Small
- **Risk**: Low

### Option B: Add idempotency guard with per-user flag
- After cleanup, set a flag in publisher record or separate table
- Check flag before running cleanup in GET
- **Pros**: Automatic, runs lazily
- **Cons**: Still puts migration in GET, adds schema complexity
- **Effort**: Medium
- **Risk**: Low

### Option C: Keep inline but add concurrency guard
- Use a database advisory lock or atomic CAS pattern
- Check `_blobs_cleaned` flag in the detection query
- **Pros**: Self-healing
- **Cons**: Over-engineered for a one-time migration
- **Effort**: Medium
- **Risk**: Medium

## Recommended Action

Option A. One-time migrations should not live in hot-path GET endpoints.

## Technical Details

- **Affected files**: `src/app/api/rag/documents/route.ts` (lines 10-60)
- **Related file**: `src/app/api/rag/documents/cleanup/route.ts` (duplicate logic)

## Acceptance Criteria

- [ ] GET /api/rag/documents does not mutate any data
- [ ] Blob cleanup runs at most once via a separate mechanism
- [ ] No race condition possible between concurrent cleanup calls
- [ ] Page polling (3s interval) not blocked by cleanup work

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #95 code review | Multiple agents flagged this independently |

## Resources

- PR #95: https://github.com/andreteow/a47-newsroom-platform-andre/pull/95
- Past solution: `docs/solutions/security-issues/brand-knowledge-rag-code-review-fixes.md` (PR #48 fire-and-forget patterns)
