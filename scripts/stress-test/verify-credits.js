/**
 * Credit accuracy verification — run after any stress test
 *
 * Checks that credits deducted match videos generated, and no double-charges or missed refunds.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/stress-test/verify-credits.js
 */

const { createClient } = require('@supabase/supabase-js')

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

async function main() {
  // 1. Get all test users
  const { data: users } = await client.auth.admin.listUsers()
  const testUsers = users.users.filter(u => u.email?.match(/^stress-test-\d+@a47-test\.local$/))

  if (testUsers.length === 0) {
    console.log('No test users found. Nothing to verify.')
    return
  }

  console.log(`Found ${testUsers.length} test users\n`)

  let totalIssues = 0

  for (const user of testUsers) {
    // Get video generations
    const { data: videos } = await client
      .from('ai_video_generations')
      .select('id, status, credit_cost')
      .eq('publisher_id', user.id)

    if (!videos || videos.length === 0) continue

    const completed = videos.filter(v => v.status === 'completed')
    const failed = videos.filter(v => v.status === 'failed')
    const pending = videos.filter(v => ['pending', 'processing', 'downloading'].includes(v.status))

    const totalCharged = videos.reduce((sum, v) => sum + (v.credit_cost || 0), 0)
    const failedCost = failed.reduce((sum, v) => sum + (v.credit_cost || 0), 0)

    // Get credit balance
    const { data: creditRow } = await client
      .from('credits')
      .select('balance')
      .eq('publisher_id', user.id)
      .single()

    // Get credit transactions (deductions + refunds)
    const { data: txns } = await client
      .from('credit_transactions')
      .select('amount, description')
      .eq('publisher_id', user.id)

    const deductions = (txns || []).filter(t => t.amount < 0)
    const refunds = (txns || []).filter(t => t.amount > 0 && t.description?.includes('refund'))
    const totalDeducted = deductions.reduce((sum, t) => sum + Math.abs(t.amount), 0)
    const totalRefunded = refunds.reduce((sum, t) => sum + t.amount, 0)
    const netCharged = totalDeducted - totalRefunded

    // Expected: completed videos should be charged, failed should be refunded
    const expectedCharge = completed.reduce((sum, v) => sum + (v.credit_cost || 0), 0)

    const issues = []
    if (pending.length > 0) {
      issues.push(`${pending.length} still pending/processing`)
    }
    if (Math.abs(netCharged - expectedCharge) > 0.01) {
      issues.push(`Net charged ${netCharged} != expected ${expectedCharge} (for ${completed.length} completed videos)`)
    }
    if (failed.length > 0 && totalRefunded < failedCost) {
      issues.push(`Failed videos cost ${failedCost} but only ${totalRefunded} refunded`)
    }

    if (issues.length > 0) {
      console.log(`❌ ${user.email}: ${videos.length} videos (${completed.length} ok, ${failed.length} failed, ${pending.length} active)`)
      console.log(`   Balance: ${creditRow?.balance ?? 'N/A'} | Deducted: ${totalDeducted} | Refunded: ${totalRefunded} | Net: ${netCharged}`)
      issues.forEach(i => console.log(`   ISSUE: ${i}`))
      totalIssues += issues.length
    } else if (videos.length > 0) {
      console.log(`✓ ${user.email}: ${completed.length} completed, ${failed.length} failed (refunded). Net charged: ${netCharged}`)
    }
  }

  console.log(`\n${totalIssues === 0 ? '✓ All credits accurate!' : `❌ ${totalIssues} issue(s) found`}`)
}

main().catch(console.error)
