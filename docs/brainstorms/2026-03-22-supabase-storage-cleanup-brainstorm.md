# Supabase Storage Cleanup — Stress Test Data

**Date**: 2026-03-22
**Status**: Ready for planning

## What We're Cleaning Up

After the 600-video stress test (Mar 19, 2026), test data is consuming significant Supabase resources.

### Complete Inventory

#### Supabase Storage — `ai_videos` bucket

| Category | Folders | Files | Size | % |
|----------|---------|-------|------|---|
| Test users | 49 | 152 | 2,231 MB (2.18 GB) | 56% |
| Real users | 29 | 262 | 1,733 MB (1.69 GB) | 44% |
| **Total** | **78** | **414** | **3,964 MB (3.87 GB)** | 100% |

- Test files: 147 video/mp4 + 5 image/png
- Real files: 187 video/mp4 + 36 image/jpeg + 26 image/png + 13 image/webp

#### Database — `ai_video_generations` table

| Category | Rows | With Storage | In Supabase | In TOS |
|----------|------|-------------|-------------|--------|
| Test users | 997 | 929 | 60 | 869 |
| Real users | 307 | 211 | 178 | 33 |
| **Total** | **1,304** | **1,140** | **238** | **902** |

#### Database — `ai_image_generations` table

| Category | Rows |
|----------|------|
| Test users | 185 |
| Real users | 9 |
| **Total** | **194** |

#### Auth Users

| Category | Count |
|----------|-------|
| Total auth users | 888 |
| Test users (stress-test-*@a47-test.local) | ~660 |
| Real users | ~228 |

### Other Buckets (20 total)

Only `ai_videos` is affected by stress test data. Other buckets (avatars, figma_templates, podcasts, etc.) are unrelated.

## Why Clean Up

1. **Storage cost**: 2.18 GB of test data in Supabase (56% of bucket)
2. **Database bloat**: 997 test rows in ai_video_generations, 185 in ai_image_generations
3. **Auth user count**: 660 test users inflating user metrics
4. **TOS storage**: 869 test videos on BytePlus TOS (separate billing)

## What to Delete

### Tier 1 — Supabase Storage (highest impact)
- 152 files across 49 test user folders in `ai_videos` bucket
- Saves 2.18 GB immediately

### Tier 2 — Database Rows
- 997 rows from `ai_video_generations` (test user publisher_ids)
- 185 rows from `ai_image_generations` (test user publisher_ids)

### Tier 3 — Auth Users (optional)
- ~660 stress-test-*@a47-test.local accounts
- Keep if planning future stress tests; delete if not

### Tier 4 — TOS Storage (separate)
- 869 test videos on BytePlus TOS
- Requires BytePlus console or TOS SDK cleanup
- Lower priority (different billing)

## Key Decisions

1. **Use test-users.json as source of truth** for identifying test user IDs (599 UUIDs)
2. **Delete storage files first**, then DB rows (avoid orphan references)
3. **Skip auth user deletion for now** — keep for potential future testing
4. **TOS cleanup is separate task** — different access, different billing

## Approach

Write a cleanup script that:
1. Reads test-users.json for the list of test user UUIDs
2. Lists and deletes all files in each test user's folder from `ai_videos` bucket
3. Deletes all `ai_video_generations` rows where publisher_id is a test user
4. Deletes all `ai_image_generations` rows where publisher_id is a test user
5. Logs everything deleted for audit trail
6. Has a dry-run mode for safety

## Open Questions

None — scope is clear. Proceed to planning.
