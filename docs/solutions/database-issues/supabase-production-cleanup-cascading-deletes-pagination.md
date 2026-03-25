---
title: "Supabase Production Cleanup — Cascading Deletes & Pagination Bug"
date: 2026-03-24
category: database-issues
tags:
  - supabase
  - stress-testing
  - database-cleanup
  - pagination
  - referential-integrity
  - listUsers
  - storage
severity: medium
symptoms:
  - "Supabase listUsers API returns 'Database error' beyond ~800 users"
  - ".in() filter URL length exceeds limits when querying 599+ UUIDs"
  - "Referential integrity constraints prevent deletion if parent-child order incorrect"
  - "Storage files scattered across two buckets with userId folder nesting"
  - "~92 test users invisible to API after first cleanup pass"
root_cause: "Supabase Auth pagination has undocumented ~800 user limit; .in() encodes as URL params with ~8KB limit; publishers table uses 'id' not 'publisher_id'; original cleanup script was incomplete"
affected_files:
  - scripts/stress-test/cleanup-safe.ts
  - scripts/stress-test/verify-data.ts
  - scripts/stress-test/cleanup-remaining.ts
  - CLAUDE.md
---

# Supabase Production Cleanup — Cascading Deletes & Pagination Bug

## Problem

After 600-video stress tests, 799+ test users with `@a47-test.local` emails existed in the production Supabase database along with:
- ~1000 video generation rows
- 185 image generation rows
- 599 credit rows
- 1056 transaction rows
- 799 publisher rows
- 342 storage files across 2 buckets

All test data needed to be safely removed while preserving 12+ real users and their data (322 videos, 16 images, etc.).

## Investigation

1. **Reviewed existing cleanup scripts** — Found they were incomplete: missing publishers table, image generations, surge users, and `.in()` batching
2. **Created `verify-data.ts`** — Comprehensive audit of all tables before cleanup
3. **Identified `listUsers` API pagination bug** — API returns "Database error" beyond ~800 users, only showing 800 of 892
4. **Found publishers table schema inconsistency** — Uses `id` column instead of `publisher_id` for user lookups (unlike every other table)
5. **Discovered 200 "surge" test users** — Created by `signup-surge.js` scenario, only in auth (not in `test-users.json`)
6. **Located storage in two separate buckets** — `ai_videos` (157 files) and `ai-generated-images` (185 files), both organized as `{userId}/filename`
7. **Ran dry-run first** — Verified all counts before any destructive operations

## Root Cause

The stress test infrastructure created data across 6 database tables, 2 storage buckets, and the auth system. Three compounding issues:

1. **Incomplete cleanup script**: Original `cleanup-safe.ts` missed publishers table, image generations, image storage bucket, and surge users not tracked in `test-users.json`
2. **`listUsers` pagination bug**: Supabase Admin API returns "Database error" at page 9+ when >800 users exist — some test users were invisible to the API
3. **`.in()` URL length limit**: Supabase encodes `.in('col', ids)` as URL query params; 599 UUIDs (~21KB) exceeds the ~8KB limit

## Solution

### 1. Rewrote `cleanup-safe.ts`

**Complete test user collection:**
- Paginated `listUsers` at 100/page (avoids timeout)
- Merged `test-users.json` + auth API results for complete deduplicated set
- Safety regex validates ALL emails: `/^stress-(test|signup|hackathon|surge)-.*@a47-test\.local$/`
- Script aborts if any email doesn't match

**Batched queries:**
- All `.in()` queries batched at 50 IDs (`BATCH_SIZE` constant)
- `countInBatches_byId()` for publishers table (uses `id` not `publisher_id`)

**8-step deletion order** (respects referential integrity):
1. Credit transactions (`publisher_id`)
2. Credits (`publisher_id`)
3. Video generations (`publisher_id`)
4. Image generations (`publisher_id`)
5. Publishers (`id`)
6. Video storage — `ai_videos` bucket, per-user folders + `/uploads` subfolder
7. Image storage — `ai-generated-images` bucket, per-user folders
8. Auth users — one at a time (no batch API)

**Post-cleanup verification** — re-queries all tables to confirm zero test data remains.

### 2. First Run Results

- Deleted: 799 auth users, 997 videos, 185 images, 599 credits, 1056 transactions, 799 publishers, 157 video files, 185 image files
- All 12 real users preserved with their data intact

### 3. Remaining Users via SQL Editor

~92 test users were invisible to the `listUsers` API (pagination bug). After first run removed 799 users, the API returned "Database error" on even page 1.

Deleted via Supabase SQL Editor:
```sql
DELETE FROM auth.users WHERE email LIKE '%@a47-test.local';
```

### 4. Final Verification

Post-cleanup state (all real data):
- 322 video generations, 16 images, 64 credits, 735 transactions, 66 publishers
- 33 video storage folders, 24 image storage items — all belonging to real users
- 0 test data remaining in any table

## Key Learnings

1. **`listUsers` has a hard pagination limit (~800 users)**: Returns "Database error" beyond this. For bulk user operations, use SQL Editor (`SELECT/DELETE FROM auth.users WHERE ...`) instead.
2. **Always batch `.in()` queries at 50 IDs**: Supabase encodes as URL params; 50 UUIDs stays well under the ~8KB limit.
3. **Publishers table uses `id` not `publisher_id`**: Unlike all other tables. Must use `countInBatches_byId()` / `deleteByIdInBatches()` for this table.
4. **Storage is user-scoped folders**: Files at `{userId}/filename` — cleanup by iterating test user IDs is safe; real user folders are never accessed.
5. **Merge multiple test user sources**: Stress tests create users via different scripts (seed, signup-surge, hackathon). Only merging all sources gives a complete set.
6. **Dry-run before destructive operations**: The `--dry-run` flag caught the missing publishers table and image bucket before any data was deleted.
7. **Deletion order matters**: Foreign key constraints require child tables deleted before parent tables.

## Prevention

- **Use `test-users.json` as registry**: All test scripts should append to this file so cleanup knows about every test user
- **Tag test runs**: Include `test_run_id` in all created records for targeted cleanup
- **Run `verify-data.ts` before and after cleanup**: Confirms real data is untouched
- **For >800 users**: Use SQL Editor directly, not the Admin API
- **Consider `is_test_data` column**: Would allow simple `WHERE is_test_data = true` cleanup queries

## Cleanup Checklist (Future Stress Tests)

- [ ] Run `verify-data.ts` to audit current state
- [ ] Run `cleanup-safe.ts --dry-run` to preview deletions
- [ ] Verify real user count matches expected
- [ ] Verify email regex catches all test patterns
- [ ] Run `cleanup-safe.ts` (live)
- [ ] Check for remaining users via SQL Editor: `SELECT count(*) FROM auth.users WHERE email LIKE '%@a47-test.local'`
- [ ] Delete any remaining via SQL Editor if API pagination fails
- [ ] Run `verify-data.ts` again to confirm clean state

## Related Docs

- [Supabase listUsers Pagination & .in() URL Length Limit](../integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md)
- [Stress Test Production Contamination Audit](../integration-issues/stress-test-production-contamination-audit-and-cleanup.md)
- [BytePlus Stress Testing & Webhook Concurrency](../integration-issues/byteplus-stress-testing-webhook-concurrency-and-completion-tracking.md)
- [Stress Testing Learnings](../../STRESS-TESTING-LEARNINGS.md)
- [Stress Test Results](../../scripts/stress-test/TEST-RESULTS.md)
- [Cleanup Script](../../scripts/stress-test/cleanup-safe.ts)
- [Verify Script](../../scripts/stress-test/verify-data.ts)
