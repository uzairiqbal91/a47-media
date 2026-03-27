/**
 * Live Queue Monitor — BytePlus Stress Test (Enhanced)
 *
 * Polls ai_video_generations every 5s and prints a live dashboard with:
 * - Per-video completion events with timing breakdown
 * - Rolling P50/P95 stats for queue wait, generation, and total time
 * - Reupload status tracking
 * - Slot utilization percentage
 *
 * Usage:
 *   npx tsx scripts/stress-test/monitor-queue.ts
 *
 * Env vars required:
 *   NEXT_PUBLIC_SUPABASE_URL — Supabase project URL
 *   SUPABASE_SERVICE_ROLE_KEY — Service role key (admin access)
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import 'dotenv/config'

const __dirname = dirname(fileURLToPath(import.meta.url))

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey)

const POLL_INTERVAL_MS = 5000
const BATCH_SIZE = 50
const MAX_SLOTS = parseInt(process.env.MAX_GLOBAL_CONCURRENT_JOBS || '200')
const MAX_EVENT_LOG = 10

interface VideoRow {
  id: string
  status: string
  account_index: number | null
  created_at: string
  updated_at: string
  completed_at: string | null
  completed_via: string | null
  reupload_status: string | null
}

interface StatusCounts {
  pending: number
  processing: number
  downloading: number
  completed: number
  failed: number
  cancelled: number
}

// ── In-memory state for per-video timing ──
const statusHistory = new Map<string, { createdAt: number; processingAt: number | null; completedAt: number | null }>()
const completedSet = new Set<string>()
const completionTimes: number[] = []
const queueWaitTimes: number[] = []
const generationTimes: number[] = []
const eventLog: string[] = []

/** Paginate through auth users to find test user IDs */
async function getAllTestUserIds(): Promise<string[]> {
  // Try test-users.json first (fast)
  const usersPath = join(__dirname, 'test-users.json')
  if (existsSync(usersPath)) {
    const jsonUsers = JSON.parse(readFileSync(usersPath, 'utf8')) as Array<{ userId: string }>
    if (jsonUsers.length > 0) {
      return jsonUsers.map(u => u.userId)
    }
  }

  // Fallback: paginate auth API
  const all: string[] = []
  let page = 1
  while (true) {
    const { data } = await supabase.auth.admin.listUsers({ page, perPage: 100 })
    const users = data?.users || []
    if (users.length === 0) break
    const testUsers = users.filter(u => u.email?.match(/^stress-(test|surge|signup|hackathon)-.*@a47-test\.local$/))
    all.push(...testUsers.map(u => u.id))
    if (users.length < 100) break
    page++
  }
  return all
}

/** Query video rows in batches of BATCH_SIZE to avoid URL length limits */
async function queryInChunks(testUserIds: string[]): Promise<VideoRow[]> {
  const allRows: VideoRow[] = []
  for (let i = 0; i < testUserIds.length; i += BATCH_SIZE) {
    const chunk = testUserIds.slice(i, i + BATCH_SIZE)
    const { data, error } = await supabase
      .from('ai_video_generations')
      .select('id, status, account_index, created_at, updated_at, completed_at, completed_via, reupload_status')
      .in('publisher_id', chunk)
      .order('created_at', { ascending: true })
    if (error) {
      console.error(`Chunk query error: ${error.message}`)
      continue
    }
    if (data) allRows.push(...(data as VideoRow[]))
  }
  // Re-sort merged results
  allRows.sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
  return allRows
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.floor(sorted.length * p)
  return sorted[Math.min(idx, sorted.length - 1)]
}

function bar(count: number, max: number, char = '█'): string {
  const width = Math.round((count / Math.max(max, 1)) * 30)
  return char.repeat(width) + '░'.repeat(30 - width)
}

async function pollStatus(testUserIds: string[]) {
  if (testUserIds.length === 0) {
    console.log('No test users found. Run seed-test-users.ts first.')
    process.exit(1)
  }

  const allRows = await queryInChunks(testUserIds)
  const total = allRows.length

  // Count by status
  const counts: StatusCounts = { pending: 0, processing: 0, downloading: 0, completed: 0, failed: 0, cancelled: 0 }
  for (const row of allRows) {
    if (row.status in counts) {
      counts[row.status as keyof StatusCounts]++
    }
  }

  // Track status transitions for per-video timing
  for (const row of allRows) {
    const ts = statusHistory.get(row.id)
    const createdAt = new Date(row.created_at).getTime()

    if (!ts) {
      statusHistory.set(row.id, {
        createdAt,
        processingAt: row.status === 'processing' || row.status === 'downloading' || row.status === 'completed' || row.status === 'failed'
          ? Date.now() : null,
        completedAt: row.completed_at ? new Date(row.completed_at).getTime() : null,
      })
    } else {
      // Detect transition to processing
      if (!ts.processingAt && (row.status === 'processing' || row.status === 'downloading')) {
        ts.processingAt = Date.now()
      }
      // Detect completion
      if (row.completed_at && !ts.completedAt) {
        ts.completedAt = new Date(row.completed_at).getTime()
      }
    }

    // Log new completions
    if ((row.status === 'completed' || row.status === 'failed') && !completedSet.has(row.id)) {
      completedSet.add(row.id)
      const entry = statusHistory.get(row.id)
      if (entry && row.status === 'completed') {
        const totalSec = entry.completedAt
          ? (entry.completedAt - entry.createdAt) / 1000
          : (new Date(row.updated_at).getTime() - entry.createdAt) / 1000
        const queueSec = entry.processingAt ? (entry.processingAt - entry.createdAt) / 1000 : 0
        const genSec = totalSec - queueSec

        completionTimes.push(totalSec)
        queueWaitTimes.push(queueSec)
        generationTimes.push(genSec)

        const via = row.completed_via || 'unknown'
        const line = `✓ ${row.id.slice(0, 8)} completed ${totalSec.toFixed(0)}s (queue: ${queueSec.toFixed(0)}s, gen: ${genSec.toFixed(0)}s) via ${via}`
        eventLog.push(line)
        if (eventLog.length > MAX_EVENT_LOG) eventLog.shift()
      } else if (row.status === 'failed') {
        eventLog.push(`✗ ${row.id.slice(0, 8)} FAILED`)
        if (eventLog.length > MAX_EVENT_LOG) eventLog.shift()
      }
    }
  }

  // Account distribution (active jobs)
  const activeRows = allRows.filter(r => ['processing', 'downloading'].includes(r.status))
  const byAccount: Record<string, number> = {}
  for (const row of activeRows) {
    const key = row.account_index != null ? `Account ${row.account_index}` : 'Unassigned'
    byAccount[key] = (byAccount[key] || 0) + 1
  }

  // Completed via distribution
  const byCompletedVia: Record<string, number> = {}
  for (const row of allRows) {
    if (row.completed_via) {
      byCompletedVia[row.completed_via] = (byCompletedVia[row.completed_via] || 0) + 1
    }
  }

  // Reupload status distribution
  const byReupload: Record<string, number> = {}
  for (const row of allRows) {
    if (row.reupload_status) {
      byReupload[row.reupload_status] = (byReupload[row.reupload_status] || 0) + 1
    }
  }

  // Build display
  const now = new Date().toLocaleTimeString()
  const inFlight = counts.processing + counts.downloading
  const done = counts.completed + counts.failed
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  const slotPct = MAX_SLOTS > 0 ? Math.round((inFlight / MAX_SLOTS) * 100) : 0

  console.clear()
  console.log('╔══════════════════════════════════════════════════════════════╗')
  console.log('║     BYTEPLUS STRESS TEST — ENHANCED LIVE MONITOR           ║')
  console.log(`║     ${now.padEnd(50)}║`)
  console.log('╠══════════════════════════════════════════════════════════════╣')
  console.log(`║  Total jobs:    ${String(total).padStart(4)}                                       ║`)
  console.log(`║                                                            ║`)
  console.log(`║  Pending:       ${String(counts.pending).padStart(4)}  ${bar(counts.pending, total)}  ║`)
  console.log(`║  Processing:    ${String(counts.processing).padStart(4)}  ${bar(counts.processing, total)}  ║`)
  console.log(`║  Downloading:   ${String(counts.downloading).padStart(4)}  ${bar(counts.downloading, total)}  ║`)
  console.log(`║  Completed:     ${String(counts.completed).padStart(4)}  ${bar(counts.completed, total)}  ║`)
  console.log(`║  Failed:        ${String(counts.failed).padStart(4)}  ${bar(counts.failed, total)}  ║`)
  console.log(`║  Cancelled:     ${String(counts.cancelled).padStart(4)}  ${bar(counts.cancelled, total)}  ║`)
  console.log(`║                                                            ║`)
  console.log('╠══════════════════════════════════════════════════════════════╣')
  console.log(`║  Queue depth:   ${String(counts.pending).padStart(4)}  (waiting for slot)                  ║`)
  console.log(`║  In-flight:     ${String(inFlight).padStart(4)} / ${String(MAX_SLOTS).padStart(3)} (${String(slotPct).padStart(3)}%)                        ║`)
  console.log(`║  Done:          ${String(done).padStart(4)} / ${total}                                  ║`)
  console.log(`║  Progress:      ${bar(done, total, '▓')} ${String(pct).padStart(3)}%  ║`)

  // Timing stats
  if (completionTimes.length > 0) {
    const avg = (completionTimes.reduce((a, b) => a + b, 0) / completionTimes.length).toFixed(1)
    const p50 = percentile(completionTimes, 0.5).toFixed(1)
    const p95 = percentile(completionTimes, 0.95).toFixed(1)
    console.log(`║                                                            ║`)
    console.log('╠══════════════════════════════════════════════════════════════╣')
    console.log(`║  TIMING (${completionTimes.length} completed)                                  ║`)
    console.log(`║  Total:    avg ${avg.padStart(6)}s  P50 ${p50.padStart(6)}s  P95 ${p95.padStart(6)}s   ║`)

    if (queueWaitTimes.length > 0) {
      const qAvg = (queueWaitTimes.reduce((a, b) => a + b, 0) / queueWaitTimes.length).toFixed(1)
      const qP50 = percentile(queueWaitTimes, 0.5).toFixed(1)
      const qP95 = percentile(queueWaitTimes, 0.95).toFixed(1)
      console.log(`║  Queue:    avg ${qAvg.padStart(6)}s  P50 ${qP50.padStart(6)}s  P95 ${qP95.padStart(6)}s   ║`)
    }
    if (generationTimes.length > 0) {
      const gAvg = (generationTimes.reduce((a, b) => a + b, 0) / generationTimes.length).toFixed(1)
      const gP50 = percentile(generationTimes, 0.5).toFixed(1)
      const gP95 = percentile(generationTimes, 0.95).toFixed(1)
      console.log(`║  Generate: avg ${gAvg.padStart(6)}s  P50 ${gP50.padStart(6)}s  P95 ${gP95.padStart(6)}s   ║`)
    }
  }

  // Completed via
  if (Object.keys(byCompletedVia).length > 0) {
    console.log(`║                                                            ║`)
    console.log(`║  Completed via:                                            ║`)
    for (const [via, count] of Object.entries(byCompletedVia)) {
      const viaPct = counts.completed > 0 ? Math.round((count / counts.completed) * 100) : 0
      console.log(`║    ${via.padEnd(14)} ${String(count).padStart(4)} (${String(viaPct).padStart(3)}%)                         ║`)
    }
  }

  // Reupload status
  if (Object.keys(byReupload).length > 0) {
    console.log(`║                                                            ║`)
    console.log(`║  Reupload status:                                          ║`)
    for (const [status, count] of Object.entries(byReupload)) {
      console.log(`║    ${status.padEnd(14)} ${String(count).padStart(4)}                                   ║`)
    }
  }

  // Account distribution
  if (Object.keys(byAccount).length > 0) {
    console.log(`║                                                            ║`)
    console.log(`║  Account distribution (active):                            ║`)
    for (const [account, count] of Object.entries(byAccount)) {
      console.log(`║    ${account.padEnd(14)} ${String(count).padStart(3)} active                             ║`)
    }
  }

  console.log('╠══════════════════════════════════════════════════════════════╣')

  // Event log
  if (eventLog.length > 0) {
    console.log('║  RECENT COMPLETIONS:                                       ║')
    for (const line of eventLog) {
      console.log(`║  ${line.slice(0, 58).padEnd(58)}║`)
    }
  }

  console.log('╚══════════════════════════════════════════════════════════════╝')
  console.log('  Press Ctrl+C to stop monitoring')

  return { total, counts, inFlight }
}

async function main() {
  console.log('Fetching test user IDs...')
  const testUserIds = await getAllTestUserIds()
  console.log(`Found ${testUserIds.length} test users. Starting monitor...\n`)

  const interval = setInterval(async () => {
    const result = await pollStatus(testUserIds)

    // Auto-stop when all done
    if (result && result.total > 0 && result.counts.pending === 0 && result.inFlight === 0) {
      console.log('\n✓ All jobs finished! Final summary:')
      console.log(`  Total: ${result.total}`)
      console.log(`  Completed: ${result.counts.completed}`)
      console.log(`  Failed: ${result.counts.failed}`)
      if (completionTimes.length > 0) {
        const avg = (completionTimes.reduce((a, b) => a + b, 0) / completionTimes.length).toFixed(1)
        const p50 = percentile(completionTimes, 0.5).toFixed(1)
        const p95 = percentile(completionTimes, 0.95).toFixed(1)
        console.log(`  Avg: ${avg}s, P50: ${p50}s, P95: ${p95}s`)
      }
      clearInterval(interval)
    }
  }, POLL_INTERVAL_MS)

  // Initial poll
  await pollStatus(testUserIds)
}

main().catch(console.error)
