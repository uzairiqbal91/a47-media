/**
 * Cleanup remaining test users that listUsers API can't reach due to pagination bug.
 * Attempts extended pagination first, then prints SQL for manual cleanup via Supabase SQL Editor.
 *
 * Run: NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/stress-test/cleanup-remaining.ts
 */
import { createClient } from '@supabase/supabase-js'

const DRY_RUN = process.argv.includes('--dry-run')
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

async function main() {
  console.log(DRY_RUN ? '\n🔍 DRY RUN\n' : '\n🗑️  CLEANUP REMAINING\n')

  // Try extended pagination (listUsers caps at ~800 users)
  const all: Array<{ id: string; email: string }> = []
  for (let page = 1; page <= 20; page++) {
    const { data } = await supabase.auth.admin.listUsers({ page, perPage: 100 })
    const users = data?.users || []
    if (users.length === 0) break
    all.push(...users.map(u => ({ id: u.id, email: u.email || '' })))
    console.log(`  Page ${page}: ${users.length} users`)
    if (users.length < 100) break
  }

  const testUsers = all.filter(u => TEST_REGEX.test(u.email))
  const realUsers = all.filter(u => u.email.length > 0 && !u.email.includes('@a47-test.local'))

  console.log(`\nFound ${all.length} total, ${testUsers.length} test, ${realUsers.length} real`)

  if (realUsers.length > 0) {
    console.log('\nReal users (preserved):')
    for (const u of realUsers) console.log(`  - ${u.email}`)
  }

  if (testUsers.length > 0 && !DRY_RUN) {
    console.log(`\nDeleting ${testUsers.length} test users...`)
    let deleted = 0
    let failed = 0
    for (const u of testUsers) {
      const { error } = await supabase.auth.admin.deleteUser(u.id)
      if (error) {
        failed++
        if (failed <= 3) console.log(`  Failed: ${u.email}: ${error.message}`)
      } else {
        deleted++
      }
    }
    console.log(`Deleted: ${deleted}, Failed: ${failed}`)
  } else if (testUsers.length === 0) {
    console.log('\n✅ No test users found via API.')
    console.log('\nIf test users remain (invisible to API due to pagination bug),')
    console.log('run this in Supabase SQL Editor:\n')
    console.log('  -- Check remaining test users:')
    console.log("  SELECT id, email FROM auth.users WHERE email LIKE '%@a47-test.local';")
    console.log('')
    console.log('  -- Delete them:')
    console.log("  DELETE FROM auth.users WHERE email LIKE '%@a47-test.local';")
  }
}

main().catch(err => { console.error(err); process.exit(1) })
