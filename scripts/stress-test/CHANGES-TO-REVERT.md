# Stress Test — Changes to Revert After Testing

## Production Code Modified

### 1. `src/lib/ai/ai-video-providers.ts`
**Change**: Added mock provider mode behind `USE_MOCK_PROVIDER=true` env var.
**What was added**:
- `MOCK_ENABLED` constant + `mockJobTimestamps` Map at top of file
- `mockSubmitJob()` function
- `mockPollJob()` function
- Conditional mock returns in `submitSeedanceJob()` and `pollSeedanceJob()`
- Production guard (throws if `USE_MOCK_PROVIDER=true` + `VERCEL_ENV=production`)

**Revert**: Remove all mock-related code. Search for `MOCK` in the file to find all additions.
**Risk if not reverted**: LOW — the mock code only activates when `USE_MOCK_PROVIDER=true`, which is never set in production. The production guard adds an extra safety net. However, it should still be removed to keep the codebase clean.

### 2. `src/app/api/ai-videos/[id]/route.ts`
**Change**: Added mock mode shortcut — skips download/reupload for mock task IDs (prefix `mock-`).
**What was added**: ~10 lines after `if (result.status === 'succeeded' && result.videoUrl)` — checks `row.external_task_id?.startsWith('mock-')` and marks completed directly in DB.
**Revert**: Remove the `if (row.external_task_id?.startsWith('mock-'))` block (~10 lines).
**Risk if not reverted**: LOW — only triggers for task IDs starting with `mock-`, which only exist when mock provider is used.

### 3. `src/app/api/stress-test-status/route.ts`
**Change**: Removed production guard (`VERCEL_ENV === 'production'` → 404) so BytePlus can access the status endpoint during testing.
**Revert**: Add this block back after line `if (!expectedToken)` check:
```typescript
// Production guard — re-enable after hackathon testing
if (process.env.VERCEL_ENV === 'production') {
  return NextResponse.json({ error: 'Not found' }, { status: 404 })
}
```
**Risk if not reverted**: MEDIUM — endpoint exposes test job counts/timing. Protected by shared secret token, but should not be accessible in production long-term.
**Additional change**: Switched from `createServiceClient()` (SSR) to direct `createClient()` (raw Supabase JS) because SSR client's `listUsers` fails with "Database error" on large user tables. Also paginated `listUsers` (100/page) instead of single 1000-page call.

### 4. `src/app/api/webhook/byteplus-video/route.ts`
**Change**: Added `completed_via: 'webhook'` to the DB update when webhook completes a video.
**Revert**: Remove `completed_via: 'webhook',` from the `.update({...})` call (~line 154).
**Risk if not reverted**: NONE — harmless extra column write.

### 5. `src/app/api/ai-videos/[id]/route.ts`
**Change**: Added `completed_via: 'poll'` to the DB update when polling completes a video.
**Revert**: Remove `completed_via: 'poll',` from the `.update({...})` call (~line 148).
**Risk if not reverted**: NONE — harmless extra column write.

### 6. Database: `ai_video_generations` table
**Change**: Added `completed_via TEXT` column (nullable).
**Revert**: `ALTER TABLE ai_video_generations DROP COLUMN IF EXISTS completed_via;`
**Risk if not reverted**: NONE — nullable column, no constraints, no index. Can keep permanently if useful.

## New Files Created (Delete After Testing)

All of these can be safely deleted:

```
scripts/stress-test/                    # Entire directory
├── scenarios/                          # k6 test scripts
│   ├── video-generation.js
│   ├── dashboard-load.js
│   ├── video-playback.js
│   ├── frame-upload.js
│   ├── mass-signup.js
│   ├── signup-surge.js
│   ├── credit-atomicity.js
│   ├── rls-isolation.js
│   └── full-hackathon.js
├── helpers/
│   ├── auth.js
│   └── safety.js
├── assets/
│   ├── test-video.mp4
│   └── test-frame.png
├── seed-test-users.ts
├── cleanup-test-users.ts
├── verify-test-results.ts
├── test-users.json                     # Generated, gitignored
├── README.md
└── CHANGES-TO-REVERT.md              # This file
```

## .gitignore Modified

**Change**: Added `scripts/stress-test/test-users.json`
**Revert**: Remove the line (or keep it — harmless).

## Environment Variables Used (Not Committed)

These are only set locally or on preview deploys, never on production:

| Variable | Purpose | Production? |
|---|---|---|
| `USE_MOCK_PROVIDER=true` | Enables mock video provider | NEVER |
| `MAX_GLOBAL_CONCURRENT_JOBS=50` | Raised for load testing | Keep default (10) |

## Test Data in Supabase (Clean Up!)

**CRITICAL**: Run cleanup before considering testing complete.

### Known Bug: Cleanup Script Pagination

**`cleanup-test-users.ts` has a `listUsers` pagination bug** — it calls `listUsers({ perPage: 1000 })` which fails with "Database error finding users" (HTTP 500) when auth table has 300+ users. **Fix before running**: replace with paginated loop at 100/page (same fix applied to `stress-test-status/route.ts`).

### Current Contamination (Audited March 19, 2026)

| Artifact | Count | Risk |
|----------|-------|------|
| Auth users (stress-test-*) | 50 | LOW — pattern-matched emails |
| Auth users (stress-signup-*) | 25 | LOW — pattern-matched emails |
| Video generation rows | 162 | LOW — RLS-isolated to test users |
| Credit rows | 50 | LOW — no billing impact |
| Mock videos stuck processing | 6 → **FIXED** | Were blocking concurrency slots, marked `failed` |

### Cleanup Steps

```bash
# 1. Fix pagination bug in cleanup script first!
# 2. Then run:
npx tsx scripts/stress-test/cleanup-test-users.ts --dry-run  # Preview
npx tsx scripts/stress-test/cleanup-test-users.ts             # Execute
```

This removes:
- 50 auth users matching `stress-test-*@a47-test.local`
- ~25 signup surge users matching `stress-signup-*@a47-test.local` (created during signup-surge.js test on March 19)
- Their `ai_video_generations` rows (162 rows)
- Their credit rows + transaction logs (50 rows)
- Their storage files in `ai_videos/{userId}/`

## Post-Cleanup Verification

Run these SQL queries in Supabase dashboard to confirm zero test artifacts:

```sql
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local';
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-signup-%@a47-test.local';
SELECT count(*) FROM ai_video_generations WHERE publisher_id IN (
  SELECT id FROM auth.users WHERE email LIKE 'stress-%@a47-test.local'
);
```

All should return 0.
