/**
 * Cleanup remaining test users that listUsers API can't reach due to pagination bug.
 * Uses direct SQL query on auth.users via service role.
 */
import { createClient } from '@supabase/supabase-js'

const DRY_RUN = process.argv.includes('--dry-run')
const TEST_REGEX = /^stress-(test|signup|hackathon|surge)-.*@a47-test\.local$/

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

async function main() {
  console.log(DRY_RUN ? '\n🔍 DRY RUN\n' : '\n🗑️  CLEANUP REMAINING\n')

  // Query auth.users directly via RPC/SQL
  const { data: remainingUsers, error } = await supabase.rpc('get_test_users_for_cleanup', {})

  if (error) {
    // Fallback: use listUsers with higher pagination
    console.log('RPC not available, trying listUsers with extended pagination...')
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

    if (testUsers.length === 0) {
      console.log('\n✅ No test users found via API. Trying direct table query...')

      // Try querying auth.users via PostgREST (service role has access)
      const { data: authRows, error: authErr } = await supabase
        .from('users')  // This might not work - auth schema
        .select('id, email')
        .like('email', '%@a47-test.local')

      if (authErr) {
        console.log(`Direct query failed: ${authErr.message}`)
        console.log('\nThe remaining test users are in auth but the API cannot list them.')
        console.log('Options:')
        console.log('1. Delete manually via Supabase dashboard (Auth > Users)')
        console.log('2. Use Supabase SQL Editor: SELECT id, email FROM auth.users WHERE email LIKE \'%@a47-test.local\'')
        console.log('3. Create a database function to list them')

        // Let's try creating a temp function
        console.log('\nAttempting to create helper function...')
        const { error: fnErr } = await supabase.rpc('exec_sql', {
          sql: `SELECT id, email FROM auth.users WHERE email LIKE '%@a47-test.local' LIMIT 200`
        })
        if (fnErr) {
          console.log(`Function approach failed: ${fnErr.message}`)
          console.log('\n📋 Manual cleanup needed. Run this in Supabase SQL Editor:')
          console.log(`
-- First, check remaining test users:
SELECT id, email FROM auth.users WHERE email LIKE '%@a47-test.local';

-- Then delete them (run this AFTER confirming the list above):
DELETE FROM auth.users WHERE email LIKE '%@a47-test.local';
          `)
        }
        return
      }

      console.log(`Found ${authRows?.length || 0} via direct query`)
    }

    if (testUsers.length > 0 && !DRY_RUN) {
      console.log(`\nDeleting ${testUsers.length} test users...`)
      let deleted = 0, failed = 0
      for (const u of testUsers) {
        const { error } = await supabase.auth.admin.deleteUser(u.id)
        if (error) { failed++; if (failed <= 3) console.log(`  Failed: ${u.email}: ${error.message}`) }
        else deleted++
      }
      console.log(`Deleted: ${deleted}, Failed: ${failed}`)
    }
    return
  }

  console.log(`Found ${remainingUsers.length} test users via RPC`)
}

main().catch(err => { console.error(err); process.exit(1) })
