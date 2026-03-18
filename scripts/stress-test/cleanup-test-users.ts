/**
 * Cleanup Test Users — Remove All Stress Test Data
 *
 * Safely removes all test users, their data, and storage files.
 * ONLY touches users matching stress-test-*@a47-test.local pattern.
 *
 * Usage:
 *   npx tsx scripts/stress-test/cleanup-test-users.ts --dry-run   # preview
 *   npx tsx scripts/stress-test/cleanup-test-users.ts              # execute
 *
 * Also cleans up mass-signup test users (stress-signup-*, stress-hackathon-*).
 *
 * Env vars required:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync, unlinkSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DRY_RUN = process.argv.includes('--dry-run')

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

// Safety: ONLY match test email patterns
const TEST_EMAIL_PATTERNS = [
  'stress-test-%@a47-test.local',
  'stress-signup-%@a47-test.local',
  'stress-hackathon-%@a47-test.local',
]

async function main() {
  console.log(DRY_RUN ? '\n🔍 DRY RUN — no changes will be made\n' : '\n🗑️  CLEANUP — removing test data\n')

  // 1. Find all test users in auth.users
  console.log('1. Finding test users...')
  const { data: authUsers, error: listError } = await supabase.auth.admin.listUsers({
    perPage: 1000,
  })

  if (listError) {
    console.error('Failed to list users:', listError)
    process.exit(1)
  }

  const testUserEmails = authUsers.users.filter(u =>
    TEST_EMAIL_PATTERNS.some(pattern => {
      const prefix = pattern.replace('%', '')
      return u.email?.startsWith(prefix.split('@')[0].replace('-', '').length > 0 ? prefix.split('%')[0] : '')
    }) ||
    u.email?.match(/^stress-(test|signup|hackathon)-.*@a47-test\.local$/)
  )

  console.log(`   Found ${testUserEmails.length} test users`)

  if (testUserEmails.length === 0) {
    console.log('\n✅ No test users found — nothing to clean up')
    return
  }

  const testUserIds = testUserEmails.map(u => u.id)

  // 2. Reset stuck jobs to failed (crash recovery)
  console.log('\n2. Resetting stuck jobs...')
  const { data: stuckJobs } = await supabase
    .from('ai_video_generations')
    .select('id, status')
    .in('publisher_id', testUserIds)
    .in('status', ['pending', 'processing', 'downloading'])

  if (stuckJobs && stuckJobs.length > 0) {
    console.log(`   Found ${stuckJobs.length} stuck jobs`)
    if (!DRY_RUN) {
      await supabase
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Cleaned up by stress test cleanup script' })
        .in('id', stuckJobs.map(j => j.id))
    }
  }

  // 3. Delete video generation rows
  console.log('\n3. Deleting video generation rows...')
  const { count: videoCount } = await supabase
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .in('publisher_id', testUserIds)

  console.log(`   Found ${videoCount ?? 0} video rows`)
  if (!DRY_RUN && videoCount && videoCount > 0) {
    const { error } = await supabase
      .from('ai_video_generations')
      .delete()
      .in('publisher_id', testUserIds)
    if (error) console.warn(`   ⚠️  Delete error: ${error.message}`)
    else console.log(`   ✅ Deleted ${videoCount} rows`)
  }

  // 4. Delete credit rows
  console.log('\n4. Deleting credit rows...')
  const { count: creditCount } = await supabase
    .from('credits')
    .select('*', { count: 'exact', head: true })
    .in('publisher_id', testUserIds)

  console.log(`   Found ${creditCount ?? 0} credit rows`)
  if (!DRY_RUN && creditCount && creditCount > 0) {
    const { error } = await supabase
      .from('credits')
      .delete()
      .in('publisher_id', testUserIds)
    if (error) console.warn(`   ⚠️  Delete error: ${error.message}`)
    else console.log(`   ✅ Deleted ${creditCount} rows`)
  }

  // 5. Delete credit transaction logs (if table exists)
  console.log('\n5. Deleting credit transaction logs...')
  const { count: txCount } = await supabase
    .from('credit_transactions')
    .select('*', { count: 'exact', head: true })
    .in('publisher_id', testUserIds)

  if (txCount !== null) {
    console.log(`   Found ${txCount} transaction rows`)
    if (!DRY_RUN && txCount > 0) {
      const { error } = await supabase
        .from('credit_transactions')
        .delete()
        .in('publisher_id', testUserIds)
      if (error) console.warn(`   ⚠️  Delete error: ${error.message}`)
      else console.log(`   ✅ Deleted ${txCount} rows`)
    }
  }

  // 6. Delete storage files
  console.log('\n6. Deleting storage files...')
  for (const userId of testUserIds) {
    const { data: files } = await supabase.storage
      .from('ai_videos')
      .list(userId, { limit: 1000 })

    if (files && files.length > 0) {
      console.log(`   User ${userId}: ${files.length} files`)
      if (!DRY_RUN) {
        // List recursively (uploads subfolder too)
        const allPaths: string[] = []
        for (const f of files) {
          allPaths.push(`${userId}/${f.name}`)
        }
        // Also check uploads/
        const { data: uploadFiles } = await supabase.storage
          .from('ai_videos')
          .list(`${userId}/uploads`, { limit: 1000 })
        if (uploadFiles) {
          for (const f of uploadFiles) {
            allPaths.push(`${userId}/uploads/${f.name}`)
          }
        }
        if (allPaths.length > 0) {
          const { error } = await supabase.storage.from('ai_videos').remove(allPaths)
          if (error) console.warn(`   ⚠️  Storage delete: ${error.message}`)
        }
      }
    }
  }

  // 7. Delete auth users
  console.log('\n7. Deleting auth users...')
  let deleted = 0
  for (const user of testUserEmails) {
    if (DRY_RUN) {
      console.log(`   Would delete: ${user.email}`)
    } else {
      const { error } = await supabase.auth.admin.deleteUser(user.id)
      if (error) {
        console.warn(`   ⚠️  Delete ${user.email}: ${error.message}`)
      } else {
        deleted++
      }
    }
  }
  if (!DRY_RUN) console.log(`   ✅ Deleted ${deleted} auth users`)

  // 8. Remove test-users.json
  const jsonPath = join(__dirname, 'test-users.json')
  if (existsSync(jsonPath)) {
    if (DRY_RUN) {
      console.log('\n8. Would delete test-users.json')
    } else {
      unlinkSync(jsonPath)
      console.log('\n8. ✅ Deleted test-users.json')
    }
  }

  // 9. Verification queries
  console.log('\n' + '='.repeat(50))
  console.log('VERIFICATION — Run these in Supabase SQL editor:')
  console.log('='.repeat(50))
  console.log(`
SELECT count(*) AS remaining_test_users
FROM auth.users
WHERE email ~ '^stress-(test|signup|hackathon)-.*@a47-test\\.local$';

SELECT count(*) AS remaining_video_rows
FROM ai_video_generations
WHERE publisher_id IN (
  SELECT id FROM auth.users
  WHERE email ~ '^stress-(test|signup|hackathon)-.*@a47-test\\.local$'
);

SELECT count(*) AS remaining_credit_rows
FROM credits
WHERE publisher_id IN (
  SELECT id FROM auth.users
  WHERE email ~ '^stress-(test|signup|hackathon)-.*@a47-test\\.local$'
);
`)

  console.log(DRY_RUN ? '\n🔍 DRY RUN complete — no changes made' : '\n✅ Cleanup complete!')
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
