---
title: "chore: Clean up stress test data from Supabase"
type: chore
status: active
date: 2026-03-22
brainstorm: docs/brainstorms/2026-03-22-supabase-storage-cleanup-brainstorm.md
---

# Clean Up Stress Test Data from Supabase

## Overview

The 600-video stress test (Mar 19) left 2.18 GB of test data in Supabase storage and ~1,200 test rows in the database. This plan creates a one-time cleanup script to remove all test artifacts safely.

## Problem Statement

| Resource | Test Data | Real Data | Test % |
|----------|-----------|-----------|--------|
| Storage (`ai_videos` bucket) | 152 files / 2.18 GB | 262 files / 1.69 GB | 56% |
| `ai_video_generations` rows | 997 | 307 | 76% |
| `ai_image_generations` rows | 185 | 9 | 95% |
| Auth users | ~660 | ~228 | 74% |

Test users are identified by `scripts/stress-test/test-users.json` (599 UUIDs, emails matching `stress-test-*@a47-test.local`).

## Proposed Solution

A Node.js cleanup script at `scripts/stress-test/cleanup.ts` with:
- **Dry-run mode** (default) — logs what would be deleted without touching anything
- **Execute mode** (`--execute`) — performs the actual deletion
- **Audit log** — writes a JSON report of everything deleted

## Implementation Plan

### Phase 1: Script — `scripts/stress-test/cleanup.ts`

Single file, no new dependencies. Uses `@supabase/supabase-js` (already installed).

#### Step 1: Load test user IDs

```typescript
// scripts/stress-test/cleanup.ts
import { createClient } from '@supabase/supabase-js'
import fs from 'fs'
import path from 'path'

const testUsers: { userId: string }[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'test-users.json'), 'utf-8')
)
const testIds = new Set(testUsers.map(u => u.userId))
// 599 UUIDs
```

#### Step 2: Delete storage files (Tier 1)

For each of the 49 test user folders in `ai_videos`:

1. List all objects with prefix `{userId}/` (includes `uploads/` subfolder)
2. Collect file paths
3. Call `storage.from('ai_videos').remove(paths)` in batches of 100

```typescript
async function deleteStorageFiles(supabase, testIds, dryRun) {
  let totalDeleted = 0
  let totalBytes = 0

  for (const userId of testIds) {
    // List files in user folder
    const { data: files } = await supabase.storage
      .from('ai_videos')
      .list(userId, { limit: 500 })

    if (!files?.length) continue

    const paths = files
      .filter(f => f.metadata) // actual files, not subfolders
      .map(f => `${userId}/${f.name}`)

    // Also check uploads/ subfolder
    const { data: uploads } = await supabase.storage
      .from('ai_videos')
      .list(`${userId}/uploads`, { limit: 500 })

    if (uploads?.length) {
      paths.push(...uploads
        .filter(f => f.metadata)
        .map(f => `${userId}/uploads/${f.name}`))
    }

    if (!paths.length) continue

    const bytes = files
      .filter(f => f.metadata)
      .reduce((sum, f) => sum + (f.metadata?.size || 0), 0)

    if (dryRun) {
      console.log(`[DRY RUN] Would delete ${paths.length} files from ${userId} (${(bytes/1024/1024).toFixed(1)} MB)`)
    } else {
      // Supabase .remove() accepts up to 100 paths at a time
      for (let i = 0; i < paths.length; i += 100) {
        const batch = paths.slice(i, i + 100)
        const { error } = await supabase.storage
          .from('ai_videos')
          .remove(batch)
        if (error) console.error(`  Storage delete error for ${userId}:`, error.message)
      }
      console.log(`Deleted ${paths.length} files from ${userId}`)
    }

    totalDeleted += paths.length
    totalBytes += bytes
  }

  return { totalDeleted, totalBytes }
}
```

**Expected**: 152 files, ~2.18 GB deleted.

#### Step 3: Delete DB rows (Tier 2)

Delete from `ai_video_generations` and `ai_image_generations` where `publisher_id` is a test user.

Supabase `.in()` has a URL length limit (~50 UUIDs). Batch in chunks.

```typescript
async function deleteDbRows(supabase, testIds, table, dryRun) {
  const ids = Array.from(testIds)
  let totalDeleted = 0

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50)

    if (dryRun) {
      const { count } = await supabase
        .from(table)
        .select('id', { count: 'exact', head: true })
        .in('publisher_id', chunk)
      totalDeleted += (count || 0)
    } else {
      const { data, error } = await supabase
        .from(table)
        .delete()
        .in('publisher_id', chunk)
        .select('id')
      if (error) console.error(`  DB delete error (${table}):`, error.message)
      totalDeleted += (data?.length || 0)
    }
  }

  return totalDeleted
}
```

**Expected**: 997 rows from `ai_video_generations`, 185 from `ai_image_generations`.

#### Step 4: Audit log

Write results to `scripts/stress-test/cleanup-report-YYYY-MM-DD.json`:

```json
{
  "date": "2026-03-22T...",
  "dryRun": false,
  "storage": {
    "filesDeleted": 152,
    "bytesFreed": 2339373056
  },
  "database": {
    "ai_video_generations": 997,
    "ai_image_generations": 185
  },
  "authUsers": "skipped"
}
```

#### Step 5: Main entry point

```typescript
const dryRun = !process.argv.includes('--execute')

if (dryRun) {
  console.log('=== DRY RUN MODE (pass --execute to delete) ===\n')
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!  // service role needed to bypass RLS
)

const storageResult = await deleteStorageFiles(supabase, testIds, dryRun)
const videoRows = await deleteDbRows(supabase, testIds, 'ai_video_generations', dryRun)
const imageRows = await deleteDbRows(supabase, testIds, 'ai_image_generations', dryRun)

// Write report
const report = { ... }
fs.writeFileSync(
  path.join(__dirname, `cleanup-report-${new Date().toISOString().slice(0,10)}.json`),
  JSON.stringify(report, null, 2)
)

console.log('\n=== SUMMARY ===')
console.log(`Storage: ${storageResult.totalDeleted} files (${(storageResult.totalBytes/1024/1024).toFixed(0)} MB)`)
console.log(`DB ai_video_generations: ${videoRows} rows`)
console.log(`DB ai_image_generations: ${imageRows} rows`)
```

### Phase 2: Run the script

```bash
# Step 1: Dry run (default) — verify counts match brainstorm
npx tsx scripts/stress-test/cleanup.ts

# Step 2: Execute for real
npx tsx scripts/stress-test/cleanup.ts --execute
```

### Phase 3: Verify (manual)

After execution:
- [ ] Check Supabase dashboard > Storage > `ai_videos` — should show ~1.69 GB, 29 folders
- [ ] Check `ai_video_generations` row count — should be ~307
- [ ] Check `ai_image_generations` row count — should be ~9
- [ ] Spot-check a real user's videos still load in the app

### Out of Scope

- **Auth user cleanup**: Keep test accounts for future stress tests
- **TOS storage cleanup**: Separate billing, requires BytePlus console/SDK — do separately
- **Credit ledger cleanup**: Test user credit transactions stay (no user-facing impact)

## Acceptance Criteria

- [ ] Dry run reports correct counts (152 files, 997 video rows, 185 image rows)
- [ ] Execute mode deletes all test data without touching real user data
- [ ] Cleanup report JSON written to `scripts/stress-test/`
- [ ] Real user videos still accessible after cleanup
- [ ] Supabase storage drops from ~3.87 GB to ~1.69 GB

## Risk Analysis

| Risk | Mitigation |
|------|-----------|
| Accidentally delete real user data | test-users.json is source of truth; dry-run first |
| Supabase rate limits | Batch storage deletes in groups of 100, DB deletes in chunks of 50 |
| Partial failure mid-run | Script is idempotent — safe to re-run; audit log tracks progress |
| RLS blocks service-role deletes | Using `SUPABASE_SERVICE_ROLE_KEY` which bypasses RLS |

## References

- Brainstorm: `docs/brainstorms/2026-03-22-supabase-storage-cleanup-brainstorm.md`
- Test users: `scripts/stress-test/test-users.json` (599 UUIDs)
- Stress test results: MEMORY.md (600 video test, Mar 19)
- Existing delete pattern: `src/app/api/ai-videos/[id]/route.ts:220-253`
- Storage remove API: `serviceClient.storage.from('ai_videos').remove(paths)`
