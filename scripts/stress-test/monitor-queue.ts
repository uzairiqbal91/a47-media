/**
 * Live Queue Monitor — BytePlus Stress Test
 *
 * Polls ai_video_generations every 5s and prints a live dashboard.
 * Run alongside k6 to observe queue behavior in real-time.
 *
 * Usage:
 *   npx tsx scripts/stress-test/monitor-queue.ts
 *
 * Env vars required:
 *   NEXT_PUBLIC_SUPABASE_URL — Supabase project URL
 *   SUPABASE_SERVICE_ROLE_KEY — Service role key (admin access)
 */

import { createClient } from '@supabase/supabase-js'
import 'dotenv/config'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey)

const TEST_USER_PATTERN = 'stress-test-%@a47-test.local'
const POLL_INTERVAL_MS = 5000

interface StatusCounts {
  pending: number
  processing: number
  downloading: number
  completed: number
  failed: number
  cancelled: number
}

interface AccountDistribution {
  [accountIndex: string]: number
}

async function getTestUserIds(): Promise<string[]> {
  const { data, error } = await supabase.rpc('get_test_user_ids_for_monitor', {})
    .select('*')

  // Fallback: query auth.users directly (service role)
  const { data: users } = await supabase.auth.admin.listUsers({ perPage: 100 })
  return (users?.users || [])
    .filter(u => u.email?.match(/^stress-test-\d+@a47-test\.local$/))
    .map(u => u.id)
}

async function pollStatus(testUserIds: string[]) {
  if (testUserIds.length === 0) {
    console.log('No test users found. Run seed-test-users.ts first.')
    process.exit(1)
  }

  const { data: rows, error } = await supabase
    .from('ai_video_generations')
    .select('id, status, account_index, created_at, updated_at')
    .in('publisher_id', testUserIds)
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Query error:', error.message)
    return
  }

  const allRows = rows || []
  const total = allRows.length

  // Count by status
  const counts: StatusCounts = {
    pending: 0,
    processing: 0,
    downloading: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
  }
  for (const row of allRows) {
    if (row.status in counts) {
      counts[row.status as keyof StatusCounts]++
    }
  }

  // Count by account_index (only active jobs)
  const activeRows = allRows.filter(r => ['processing', 'downloading'].includes(r.status))
  const accountDist: AccountDistribution = {}
  for (const row of activeRows) {
    const key = row.account_index != null ? `Account ${row.account_index}` : 'Unassigned'
    accountDist[key] = (accountDist[key] || 0) + 1
  }

  // Calculate timing
  const completedRows = allRows.filter(r => r.status === 'completed')
  let avgCompletionTime = 0
  if (completedRows.length > 0) {
    const times = completedRows.map(r => {
      const created = new Date(r.created_at).getTime()
      const updated = new Date(r.updated_at).getTime()
      return (updated - created) / 1000
    })
    avgCompletionTime = times.reduce((a, b) => a + b, 0) / times.length
  }

  // Build display
  const now = new Date().toLocaleTimeString()
  const bar = (count: number, max: number, char = '█') => {
    const width = Math.round((count / Math.max(max, 1)) * 30)
    return char.repeat(width) + '░'.repeat(30 - width)
  }

  console.clear()
  console.log('╔══════════════════════════════════════════════════════════╗')
  console.log('║     BYTEPLUS STRESS TEST — LIVE QUEUE MONITOR          ║')
  console.log(`║     ${now}                                        ║`)
  console.log('╠══════════════════════════════════════════════════════════╣')
  console.log(`║  Total jobs:    ${String(total).padStart(4)}                                   ║`)
  console.log(`║                                                        ║`)
  console.log(`║  Pending:       ${String(counts.pending).padStart(4)}  ${bar(counts.pending, total)}║`)
  console.log(`║  Processing:    ${String(counts.processing).padStart(4)}  ${bar(counts.processing, total)}║`)
  console.log(`║  Downloading:   ${String(counts.downloading).padStart(4)}  ${bar(counts.downloading, total)}║`)
  console.log(`║  Completed:     ${String(counts.completed).padStart(4)}  ${bar(counts.completed, total)}║`)
  console.log(`║  Failed:        ${String(counts.failed).padStart(4)}  ${bar(counts.failed, total)}║`)
  console.log(`║  Cancelled:     ${String(counts.cancelled).padStart(4)}  ${bar(counts.cancelled, total)}║`)
  console.log(`║                                                        ║`)
  console.log('╠══════════════════════════════════════════════════════════╣')
  console.log(`║  Queue depth:   ${String(counts.pending).padStart(4)}  (waiting for slot)              ║`)
  console.log(`║  In-flight:     ${String(counts.processing + counts.downloading).padStart(4)}  (processing + downloading)      ║`)
  console.log(`║  Done:          ${String(counts.completed).padStart(4)} / ${total}                              ║`)

  if (avgCompletionTime > 0) {
    console.log(`║  Avg time:      ${avgCompletionTime.toFixed(1)}s per video                      ║`)
  }

  if (Object.keys(accountDist).length > 0) {
    console.log(`║                                                        ║`)
    console.log('║  Account Distribution (active jobs):                   ║')
    for (const [account, count] of Object.entries(accountDist)) {
      console.log(`║    ${account.padEnd(14)} ${String(count).padStart(3)} active                         ║`)
    }
  }

  console.log('╠══════════════════════════════════════════════════════════╣')

  // Progress percentage
  const pct = total > 0 ? Math.round((counts.completed / total) * 100) : 0
  const progressBar = bar(counts.completed, total, '▓')
  console.log(`║  Progress: ${progressBar} ${String(pct).padStart(3)}% ║`)

  console.log('╚══════════════════════════════════════════════════════════╝')
  console.log('  Press Ctrl+C to stop monitoring')

  // Return for final summary
  return { total, counts, avgCompletionTime }
}

async function main() {
  console.log('Fetching test user IDs...')
  const testUserIds = await getTestUserIds()
  console.log(`Found ${testUserIds.length} test users. Starting monitor...\n`)

  let lastResult: any = null

  const interval = setInterval(async () => {
    lastResult = await pollStatus(testUserIds)

    // Auto-stop when all done
    if (lastResult && lastResult.total > 0 && lastResult.counts.pending === 0 && lastResult.counts.processing === 0 && lastResult.counts.downloading === 0) {
      console.log('\n✓ All jobs finished! Final summary:')
      console.log(`  Total: ${lastResult.total}`)
      console.log(`  Completed: ${lastResult.counts.completed}`)
      console.log(`  Failed: ${lastResult.counts.failed}`)
      console.log(`  Avg completion time: ${lastResult.avgCompletionTime.toFixed(1)}s`)
      clearInterval(interval)
    }
  }, POLL_INTERVAL_MS)

  // Initial poll
  await pollStatus(testUserIds)
}

main().catch(console.error)
