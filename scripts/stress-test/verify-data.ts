/**
 * Verify test vs real data before cleanup.
 * Run: npx tsx scripts/stress-test/verify-data.ts
 */
import { createClient } from '@supabase/supabase-js'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

const TEST_PATTERN = '@a47-test.local'

async function getAllAuthUsers() {
  const allUsers: Array<{ id: string; email: string }> = []
  let page = 1
  while (true) {
    const { data } = await supabase.auth.admin.listUsers({ page, perPage: 100 })
    const users = data?.users || []
    if (users.length === 0) break
    allUsers.push(...users.map(u => ({ id: u.id, email: u.email || '' })))
    if (users.length < 100) break
    page++
  }
  return allUsers
}

async function main() {
  console.log('Fetching all auth users (paginated at 100)...\n')
  const allUsers = await getAllAuthUsers()

  const testUsers = allUsers.filter(u => u.email.includes(TEST_PATTERN))
  const realUsers = allUsers.filter(u => u.email.length > 0 && !u.email.includes(TEST_PATTERN))
  const testUserIds = testUsers.map(u => u.id)

  console.log('=== AUTH USERS ===')
  console.log(`Total: ${allUsers.length}`)
  console.log(`Test users (${TEST_PATTERN}): ${testUsers.length}`)
  console.log(`Real users: ${realUsers.length}`)
  console.log(`Real user emails:`)
  for (const u of realUsers) {
    console.log(`  - ${u.email} (${u.id})`)
  }

  // Count totals
  const { count: totalVideos } = await supabase.from('ai_video_generations').select('*', { count: 'exact', head: true })
  const { count: totalImages } = await supabase.from('ai_image_generations').select('*', { count: 'exact', head: true })
  const { count: totalCredits } = await supabase.from('credits').select('*', { count: 'exact', head: true })
  const { count: totalTxns } = await supabase.from('credit_transactions').select('*', { count: 'exact', head: true })

  console.log('\n=== TABLE TOTALS ===')
  console.log(`ai_video_generations: ${totalVideos}`)
  console.log(`ai_image_generations: ${totalImages}`)
  console.log(`credits: ${totalCredits}`)
  console.log(`credit_transactions: ${totalTxns}`)

  // Count per real user
  console.log('\n=== REAL USER DATA (will NOT be deleted) ===')
  for (const u of realUsers) {
    const { count: vids } = await supabase.from('ai_video_generations').select('*', { count: 'exact', head: true }).eq('publisher_id', u.id)
    const { count: imgs } = await supabase.from('ai_image_generations').select('*', { count: 'exact', head: true }).eq('publisher_id', u.id)
    const { count: creds } = await supabase.from('credits').select('*', { count: 'exact', head: true }).eq('publisher_id', u.id)
    console.log(`  ${u.email}: ${vids} videos, ${imgs} images, ${creds} credit rows`)
  }

  // Count test user data (what WILL be deleted)
  // Query in chunks of 50 due to .in() URL limit
  let testVideoCount = 0
  let testImageCount = 0
  let testCreditCount = 0
  let testTxnCount = 0

  for (let i = 0; i < testUserIds.length; i += 50) {
    const chunk = testUserIds.slice(i, i + 50)
    const { count: v } = await supabase.from('ai_video_generations').select('*', { count: 'exact', head: true }).in('publisher_id', chunk)
    const { count: img } = await supabase.from('ai_image_generations').select('*', { count: 'exact', head: true }).in('publisher_id', chunk)
    const { count: c } = await supabase.from('credits').select('*', { count: 'exact', head: true }).in('publisher_id', chunk)
    const { count: t } = await supabase.from('credit_transactions').select('*', { count: 'exact', head: true }).in('publisher_id', chunk)
    testVideoCount += v || 0
    testImageCount += img || 0
    testCreditCount += c || 0
    testTxnCount += t || 0
  }

  console.log('\n=== TEST USER DATA (will be deleted) ===')
  console.log(`Test video rows: ${testVideoCount}`)
  console.log(`Test image rows: ${testImageCount}`)
  console.log(`Test credit rows: ${testCreditCount}`)
  console.log(`Test transaction rows: ${testTxnCount}`)

  // Sanity check: test + real should equal total
  console.log('\n=== SANITY CHECK ===')
  const realVideoTotal = (totalVideos || 0) - testVideoCount
  const realImageTotal = (totalImages || 0) - testImageCount
  console.log(`Real videos (total - test): ${realVideoTotal}`)
  console.log(`Real images (total - test): ${realImageTotal}`)
  console.log(`Real credits (total - test): ${(totalCredits || 0) - testCreditCount}`)

  // Check storage
  console.log('\n=== STORAGE (ai_videos bucket) ===')
  let testStorageFiles = 0
  let realStorageFiles = 0
  // Check a sample of test users
  const sampleTest = testUsers.slice(0, 5)
  for (const u of sampleTest) {
    const { data: files } = await supabase.storage.from('ai_videos').list(u.id)
    testStorageFiles += files?.length || 0
  }
  console.log(`Sample test users (${sampleTest.length}): ${testStorageFiles} files`)

  for (const u of realUsers) {
    const { data: files } = await supabase.storage.from('ai_videos').list(u.id)
    const { data: uploads } = await supabase.storage.from('ai_videos').list(`${u.id}/uploads`)
    const count = (files?.length || 0) + (uploads?.length || 0)
    realStorageFiles += count
    console.log(`Real user ${u.email}: ${count} storage files`)
  }

  // Verify test-users.json matches
  console.log('\n=== TEST-USERS.JSON VALIDATION ===')
  const fs = await import('fs')
  const path = await import('path')
  const jsonPath = path.join(process.cwd(), 'scripts/stress-test/test-users.json')
  const jsonUsers: Array<{ email: string; userId: string }> = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  console.log(`JSON file entries: ${jsonUsers.length}`)

  const jsonIds = new Set(jsonUsers.map(u => u.userId))
  const authTestIds = new Set(testUsers.map(u => u.id))

  const inJsonNotAuth = jsonUsers.filter(u => !authTestIds.has(u.userId))
  const inAuthNotJson = testUsers.filter(u => !jsonIds.has(u.id))

  console.log(`In JSON but not in auth (already deleted?): ${inJsonNotAuth.length}`)
  console.log(`In auth but not in JSON (dynamic/surge users): ${inAuthNotJson.length}`)
  if (inAuthNotJson.length > 0) {
    console.log(`  Dynamic user emails:`)
    for (const u of inAuthNotJson.slice(0, 10)) {
      console.log(`    - ${u.email}`)
    }
    if (inAuthNotJson.length > 10) console.log(`    ... and ${inAuthNotJson.length - 10} more`)
  }

  // Final summary
  console.log('\n=============================')
  console.log('CLEANUP WILL DELETE:')
  console.log(`  ${testUsers.length} auth users`)
  console.log(`  ${testVideoCount} video generation rows`)
  console.log(`  ${testImageCount} image generation rows`)
  console.log(`  ${testCreditCount} credit rows`)
  console.log(`  ${testTxnCount} transaction rows`)
  console.log(`  + storage files for all test users`)
  console.log('')
  console.log('CLEANUP WILL NOT TOUCH:')
  console.log(`  ${realUsers.length} real auth users`)
  console.log(`  ${realVideoTotal} real video rows`)
  console.log(`  ${realImageTotal} real image rows`)
  console.log(`  ${realStorageFiles} real storage files`)
  console.log('=============================')
}

main().catch(err => { console.error(err); process.exit(1) })
