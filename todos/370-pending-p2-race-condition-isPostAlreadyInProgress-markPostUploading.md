---
name: Race condition between isPostAlreadyInProgress and markPostUploading
description: Two concurrent /api/social/post requests can both pass the duplicate guard and both submit to Post for Me
type: concurrency
status: pending
priority: p2
issue_id: 370
tags: [code-review, pr-196, concurrency, social-posting]
dependencies: []
---

# Race condition between `isPostAlreadyInProgress` and `markPostUploading`

## Problem Statement

In `src/app/api/social/post/route.ts:65-67`, a duplicate-post guard reads `content_output_posts` for an existing in-progress row, then lines 118-124 write a new `uploading` row. The check and the write are not atomic. Two concurrent POSTs for the same `(contentOutputId, platform)` — e.g. a user double-clicking or a retry — can both observe "not in progress" and both proceed to call Post for Me. Result: duplicate posts published, double credit spend at Post for Me, duplicate webhook events, undefined row state.

Post for Me's `external_id` is set to `contentOutputId`, but Post for Me itself does not deduplicate — duplicate posts will ship.

## Findings

- `src/app/api/social/post/route.ts:65` — `isPostAlreadyInProgress(serviceClient, contentOutputId, platform)`
- `src/app/api/social/post/route.ts:118-124` — `markPostUploading(...)` executes unconditionally after the check.
- `src/lib/social/post-helpers.ts` — (not read in this pass; likely does a SELECT then INSERT or upsert).

## Proposed Solutions

**Option 1 — Upsert with CAS transition (recommended).**
Use a single atomic UPDATE that transitions `status` from NULL / `idle` / `failed` → `uploading`, returning affected rows. If zero rows affected, another request won. Example (pseudo):
```sql
UPDATE content_output_posts
SET status = 'uploading', ...
WHERE content_output_id = $1 AND platform = $2
  AND status NOT IN ('uploading','completed');
```
If no row exists yet, wrap in an upsert with `ON CONFLICT` that only runs UPDATE when status is claimable. Pattern matches existing "CAS transition processing → downloading" used in AI video pipeline (see `CLAUDE.md` idempotency guard).
Effort: M. Risk: low.

**Option 2 — Unique partial index on in-flight status.**
Add a partial unique index: `CREATE UNIQUE INDEX ON content_output_posts (content_output_id, platform) WHERE status = 'uploading'`. Second insert fails with 23505, handler returns 409. Pros: database-level guarantee. Cons: needs migration.
Effort: M. Risk: low.

**Option 3 — App-level mutex via Supabase advisory lock.**
`pg_advisory_xact_lock(hashtext(contentOutputId || platform))` inside a transaction. Pros: no schema change. Cons: serializes otherwise-independent requests per row.
Effort: S. Risk: low.

## Recommended Action

Option 1 + Option 2 combined.

## Technical Details

- **Affected files**:
  - `src/app/api/social/post/route.ts`
  - `src/lib/social/post-helpers.ts`
- **DB**: new partial unique index migration.

## Acceptance Criteria

- [ ] Two concurrent POSTs for the same `(contentOutputId, platform)` produce exactly one Post for Me submission.
- [ ] Second request gets a 409 response.
- [ ] Unit test simulating concurrent requests passes.

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
- Similar pattern: AI video idempotency guard (`CLAUDE.md` → "processing → downloading" CAS)
