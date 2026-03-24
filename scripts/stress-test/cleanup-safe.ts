/**
 * Safe cleanup — deletes ALL test users (@a47-test.local) and their data.
 *
 * Sources test users from BOTH test-users.json AND auth (for dynamic surge users).
 * Batches .in() queries at 50 IDs to avoid URL length limits.
 *
 * Run: NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/stress-test/cleanup-safe.ts --dry-run
 * Run: NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/stress-test/cleanup-safe.ts
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DRY_RUN = process.argv.includes('--dry-run')
const BATCH_SIZE = 50
const TEST_PATTERN = '@a47-test.local'
const TEST_REGEX = /^stress-(test|signup|hackathon|surge)-.*@a47-test\.local$/

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

/** Paginate through all auth users (100 per page to avoid timeouts) */
async function getAllAuthUsers() {
  const all: Array<{ id: string; email: string }> = []
  let page = 1
  while (true) {
    const { data } = await supabase.auth.admin.listUsers({ page, perPage: 100 })
    const users = data?.users || []
    if (users.length === 0) break
    all.push(...users.map(u => ({ id: u.id, email: u.email || '' })))
    if (users.length < 100) break
    page++
  }
  return all
}

/** Count rows matching test user IDs in batches of BATCH_SIZE (by publisher_id) */
async function countInBatches(table: string, userIds: string[]): Promise<number> {
  let total = 0
  for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
    const chunk = userIds.slice(i, i + BATCH_SIZE)
    const { count } = await supabase.from(table).select('*', { count: 'exact', head: true }).in('publisher_id', chunk)
    total += count || 0
  }
  return total
}

/** Count rows matching test user IDs by 'id' column (for publishers table) */
async function countInBatches_byId(table: string, userIds: string[]): Promise<number> {
  let total = 0
  for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
    const chunk = userIds.slice(i, i + BATCH_SIZE)
    const { count } = await supabase.from(table).select('*', { count: 'exact', head: true }).in('id', chunk)
    total += count || 0
  }
  return total
}

/** Delete rows by 'id' column in batches */
async function deleteByIdInBatches(table: string, userIds: string[]): Promise<{ deleted: number; errors: string[] }> {
  let deleted = 0
  const errors: string[] = []
  for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
    const chunk = userIds.slice(i, i + BATCH_SIZE)
    const { error, count } = await supabase.from(table).delete({ count: 'exact' }).in('id', chunk)
    if (error) {
      errors.push(`Batch ${i}-${i + chunk.length}: ${error.message}`)
    } else {
      deleted += count || 0
    }
  }
  return { deleted, errors }
}

/** Delete rows matching test user IDs in batches of BATCH_SIZE */
async function deleteInBatches(table: string, userIds: string[]): Promise<{ deleted: number; errors: string[] }> {
  let deleted = 0
  const errors: string[] = []
  for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
    const chunk = userIds.slice(i, i + BATCH_SIZE)
    const { error, count } = await supabase.from(table).delete({ count: 'exact' }).in('publisher_id', chunk)
    if (error) {
      errors.push(`Batch ${i}-${i + chunk.length}: ${error.message}`)
    } else {
      deleted += count || 0
    }
  }
  return { deleted, errors }
}

async function main() {
  console.log(DRY_RUN ? '\n🔍 DRY RUN — no changes will be made\n' : '\n🗑️  CLEANUP — removing test data\n')

  // === STEP 1: Collect ALL test user IDs from both sources ===
  console.log('Step 1: Collecting test user IDs...')

  // Source A: test-users.json
  const usersPath = join(__dirname, 'test-users.json')
  let jsonUsers: Array<{ email: string; userId: string }> = []
  if (existsSync(usersPath)) {
    jsonUsers = JSON.parse(readFileSync(usersPath, 'utf8'))
    console.log(`  test-users.json: ${jsonUsers.length} entries`)
  } else {
    console.log('  test-users.json: not found (skipping)')
  }

  // Source B: all auth users matching test pattern
  const allAuthUsers = await getAllAuthUsers()
  const authTestUsers = allAuthUsers.filter(u => u.email.includes(TEST_PATTERN))
  const realUsers = allAuthUsers.filter(u => u.email.length > 0 && !u.email.includes(TEST_PATTERN))
  console.log(`  Auth test users: ${authTestUsers.length}`)
  console.log(`  Auth real users: ${realUsers.length}`)
  console.log(`  Auth total: ${allAuthUsers.length}`)

  // Merge into deduplicated set
  const testUserMap = new Map<string, string>() // id -> email
  for (const u of jsonUsers) testUserMap.set(u.userId, u.email)
  for (const u of authTestUsers) testUserMap.set(u.id, u.email)

  const testUserIds = Array.from(testUserMap.keys())
  const testUserEntries = Array.from(testUserMap.entries()).map(([id, email]) => ({ userId: id, email }))
  console.log(`  Deduplicated test users: ${testUserIds.length}`)

  // === SAFETY CHECK: verify ALL emails match test pattern ===
  const badEmails = testUserEntries.filter(u => !u.email.match(TEST_REGEX))
  if (badEmails.length > 0) {
    console.error('\n❌ SAFETY ABORT: Found non-test emails in deletion set:')
    for (const u of badEmails.slice(0, 10)) {
      console.error(`  - ${u.email} (${u.userId})`)
    }
    process.exit(1)
  }
  console.log('  ✅ All emails match test pattern\n')

  // === STEP 2: Count what will be deleted (batched) ===
  console.log('Step 2: Counting test data...')
  const videoCount = await countInBatches('ai_video_generations', testUserIds)
  const imageCount = await countInBatches('ai_image_generations', testUserIds)
  const creditCount = await countInBatches('credits', testUserIds)
  const txnCount = await countInBatches('credit_transactions', testUserIds)
  // publishers table uses 'id' not 'publisher_id'
  const pubCount = await countInBatches_byId('publishers', testUserIds)

  console.log(`  ai_video_generations: ${videoCount} rows`)
  console.log(`  ai_image_generations: ${imageCount} rows`)
  console.log(`  credits: ${creditCount} rows`)
  console.log(`  credit_transactions: ${txnCount} rows`)
  console.log(`  publishers: ${pubCount} rows`)
  console.log(`  auth users: ${testUserIds.length}`)

  // === STEP 3: Verify real user data won't be touched ===
  console.log('\nStep 3: Verifying real user safety...')
  const { count: totalVideos } = await supabase.from('ai_video_generations').select('*', { count: 'exact', head: true })
  const { count: totalImages } = await supabase.from('ai_image_generations').select('*', { count: 'exact', head: true })

  const realVideos = (totalVideos || 0) - videoCount
  const realImages = (totalImages || 0) - imageCount
  console.log(`  Real videos preserved: ${realVideos}`)
  console.log(`  Real images preserved: ${realImages}`)
  console.log(`  Real users preserved: ${realUsers.length}`)
  for (const u of realUsers) {
    console.log(`    - ${u.email}`)
  }

  // Sanity: total should add up
  const totalAuth = authTestUsers.length + realUsers.length
  if (totalAuth !== allAuthUsers.length) {
    console.error(`\n❌ SANITY FAIL: ${authTestUsers.length} test + ${realUsers.length} real != ${allAuthUsers.length} total`)
    process.exit(1)
  }
  console.log(`  ✅ Sanity check passed: ${authTestUsers.length} + ${realUsers.length} = ${allAuthUsers.length}`)

  if (DRY_RUN) {
    console.log('\n--- DRY RUN complete. Run without --dry-run to execute. ---')
    return
  }

  // === STEP 4: Delete in order (referential integrity) ===
  console.log('\nStep 4: Deleting test data...\n')

  // 4a. Credit transactions
  console.log('  [1/8] Credit transactions...')
  const txnResult = await deleteInBatches('credit_transactions', testUserIds)
  console.log(`    Deleted: ${txnResult.deleted}${txnResult.errors.length ? ' (errors: ' + txnResult.errors.length + ')' : ''}`)

  // 4b. Credits
  console.log('  [2/8] Credits...')
  const creditResult = await deleteInBatches('credits', testUserIds)
  console.log(`    Deleted: ${creditResult.deleted}${creditResult.errors.length ? ' (errors: ' + creditResult.errors.length + ')' : ''}`)

  // 4c. Video generations
  console.log('  [3/8] Video generations...')
  const videoResult = await deleteInBatches('ai_video_generations', testUserIds)
  console.log(`    Deleted: ${videoResult.deleted}${videoResult.errors.length ? ' (errors: ' + videoResult.errors.length + ')' : ''}`)

  // 4d. Image generations
  console.log('  [4/8] Image generations...')
  const imageResult = await deleteInBatches('ai_image_generations', testUserIds)
  console.log(`    Deleted: ${imageResult.deleted}${imageResult.errors.length ? ' (errors: ' + imageResult.errors.length + ')' : ''}`)

  // 4e. Publishers rows (uses 'id' not 'publisher_id')
  console.log('  [5/8] Publishers...')
  const pubResult = await deleteByIdInBatches('publishers', testUserIds)
  console.log(`    Deleted: ${pubResult.deleted}${pubResult.errors.length ? ' (errors: ' + pubResult.errors.length + ')' : ''}`)

  // 4f. Video storage files (ai_videos bucket)
  console.log('  [6/8] Video storage...')
  let storageDeleted = 0
  for (const user of testUserEntries) {
    for (const subfolder of ['', '/uploads']) {
      const path = user.userId + subfolder
      const { data: files } = await supabase.storage.from('ai_videos').list(path)
      if (files && files.length > 0) {
        const paths = files.map(f => `${path}/${f.name}`)
        await supabase.storage.from('ai_videos').remove(paths)
        storageDeleted += paths.length
      }
    }
  }
  console.log(`    Deleted: ${storageDeleted} files`)

  // 4g. ai-generated-images storage
  console.log('  [7/8] Image storage...')
  let imgStorageDeleted = 0
  for (const user of testUserEntries) {
    const { data: imgFiles } = await supabase.storage.from('ai-generated-images').list(user.userId)
    if (imgFiles && imgFiles.length > 0) {
      const paths = imgFiles.map(f => `${user.userId}/${f.name}`)
      await supabase.storage.from('ai-generated-images').remove(paths)
      imgStorageDeleted += paths.length
    }
  }
  console.log(`    Deleted: ${imgStorageDeleted} files`)

  // 4h. Auth users (one at a time — no batch API)
  console.log('  [8/8] Auth users...')
  let authDeleted = 0
  let authFailed = 0
  for (const user of testUserEntries) {
    const { error } = await supabase.auth.admin.deleteUser(user.userId)
    if (error) {
      authFailed++
      if (authFailed <= 3) console.log(`    Failed: ${user.email}: ${error.message}`)
    } else {
      authDeleted++
    }
  }
  console.log(`    Deleted: ${authDeleted}, Failed: ${authFailed}`)

  // === STEP 5: Post-cleanup verification ===
  console.log('\nStep 5: Post-cleanup verification...')
  const postAuthUsers = await getAllAuthUsers()
  const postTestUsers = postAuthUsers.filter(u => u.email.includes(TEST_PATTERN))
  const postRealUsers = postAuthUsers.filter(u => u.email.length > 0 && !u.email.includes(TEST_PATTERN))
  const postVideos = await countInBatches('ai_video_generations', testUserIds)
  const postImages = await countInBatches('ai_image_generations', testUserIds)
  const postPubs = await countInBatches_byId('publishers', testUserIds)

  console.log(`  Remaining test auth users: ${postTestUsers.length} (expected: 0)`)
  console.log(`  Remaining test videos: ${postVideos} (expected: 0)`)
  console.log(`  Remaining test images: ${postImages} (expected: 0)`)
  console.log(`  Remaining test publishers: ${postPubs} (expected: 0)`)
  console.log(`  Real users intact: ${postRealUsers.length} (expected: ${realUsers.length})`)

  if (postTestUsers.length === 0 && postVideos === 0 && postImages === 0 && postPubs === 0 && postRealUsers.length === realUsers.length) {
    console.log('\n✅ Cleanup verified! All test data removed, all real data intact.')
  } else {
    console.log('\n⚠️  Some data may remain. Check counts above.')
  }
}

main().catch(err => { console.error(err); process.exit(1) })
