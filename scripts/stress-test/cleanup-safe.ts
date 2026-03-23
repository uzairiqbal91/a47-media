/**
 * Safe cleanup — uses test-users.json to delete ONLY test data.
 * Run: npx tsx scripts/stress-test/cleanup-safe.ts --dry-run
 * Run: npx tsx scripts/stress-test/cleanup-safe.ts
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'fs'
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

async function main() {
  console.log(DRY_RUN ? '\n🔍 DRY RUN — no changes will be made\n' : '\n🗑️  CLEANUP — removing test data\n')

  // Load test users from JSON
  const usersPath = join(__dirname, 'test-users.json')
  const users: Array<{ email: string; userId: string }> = JSON.parse(readFileSync(usersPath, 'utf8'))
  const userIds = users.map(u => u.userId)
  console.log(`Loaded ${users.length} test users from test-users.json`)

  // Safety: verify ALL emails match test pattern
  const badEmails = users.filter(u => !u.email.match(/^stress-(test|signup|hackathon|surge)-.*@a47-test\.local$/))
  if (badEmails.length > 0) {
    console.error('SAFETY: Found non-test emails! Aborting:', badEmails.map(u => u.email))
    process.exit(1)
  }

  // 1. Check video generations
  const { data: videos } = await supabase
    .from('ai_video_generations')
    .select('id, publisher_id, status')
    .in('publisher_id', userIds)
  console.log(`\n1. Video generations: ${videos?.length ?? 0} rows`)

  // 2. Check credits
  const { data: credits } = await supabase
    .from('credits')
    .select('id, publisher_id')
    .in('publisher_id', userIds)
  console.log(`2. Credit rows: ${credits?.length ?? 0}`)

  // 3. Check credit_transactions
  const { data: txns } = await supabase
    .from('credit_transactions')
    .select('id, publisher_id')
    .in('publisher_id', userIds)
  console.log(`3. Credit transaction rows: ${txns?.length ?? 0}`)

  if (DRY_RUN) {
    console.log('\n--- DRY RUN complete. Run without --dry-run to execute. ---')
    return
  }

  // Also find dynamically-created surge/signup users (not in test-users.json)
  const { data: authList } = await supabase.auth.admin.listUsers({ perPage: 1000 })
  const dynamicUsers = (authList?.users || []).filter(u =>
    u.email?.match(/^stress-(surge|signup)-.*@a47-test\.local$/) &&
    !userIds.includes(u.id)
  )
  if (dynamicUsers.length > 0) {
    console.log(`\nFound ${dynamicUsers.length} dynamically-created test users (surge/signup)`)
    userIds.push(...dynamicUsers.map(u => u.id))
    users.push(...dynamicUsers.map(u => ({ email: u.email!, userId: u.id })))
  }

  // DELETE in order: transactions -> credits -> videos -> storage -> auth users
  console.log('\nDeleting...')

  // Delete credit transactions
  if (txns && txns.length > 0) {
    const { error } = await supabase.from('credit_transactions').delete().in('publisher_id', userIds)
    console.log(`  Credit transactions: ${error ? 'ERROR ' + error.message : 'OK'}`)
  }

  // Delete credits
  if (credits && credits.length > 0) {
    const { error } = await supabase.from('credits').delete().in('publisher_id', userIds)
    console.log(`  Credits: ${error ? 'ERROR ' + error.message : 'OK'}`)
  }

  // Delete video generations
  if (videos && videos.length > 0) {
    const { error } = await supabase.from('ai_video_generations').delete().in('publisher_id', userIds)
    console.log(`  Video generations: ${error ? 'ERROR ' + error.message : 'OK'}`)
  }

  // Delete storage files
  for (const user of users) {
    const { data: files } = await supabase.storage.from('ai_videos').list(user.userId)
    if (files && files.length > 0) {
      const paths = files.map(f => `${user.userId}/${f.name}`)
      // Also check uploads subfolder
      const { data: uploads } = await supabase.storage.from('ai_videos').list(`${user.userId}/uploads`)
      if (uploads && uploads.length > 0) {
        paths.push(...uploads.map(f => `${user.userId}/uploads/${f.name}`))
      }
      if (paths.length > 0) {
        await supabase.storage.from('ai_videos').remove(paths)
        console.log(`  Storage ${user.email}: ${paths.length} files removed`)
      }
    }
  }

  // Delete auth users
  let deleted = 0
  let failed = 0
  for (const user of users) {
    const { error } = await supabase.auth.admin.deleteUser(user.userId)
    if (error) {
      failed++
      if (failed <= 3) console.log(`  Auth delete failed for ${user.email}: ${error.message}`)
    } else {
      deleted++
    }
  }
  console.log(`  Auth users: ${deleted} deleted, ${failed} failed`)

  console.log('\n✅ Cleanup complete!')
}

main().catch(err => { console.error(err); process.exit(1) })
