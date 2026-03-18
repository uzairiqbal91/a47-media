/**
 * Stress Test Status — Public read-only endpoint for BytePlus joint monitoring
 *
 * Returns current test status: counts by status, account distribution, timing.
 * Only counts rows from test users (stress-test-*@a47-test.local).
 *
 * Auth: Bearer token via STRESS_TEST_STATUS_TOKEN env var (simple shared secret).
 * No token configured = endpoint disabled (404).
 *
 * GET /api/stress-test-status
 * GET /api/stress-test-status?token=<shared-secret>
 */

import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function GET(req: Request) {
  const expectedToken = process.env.STRESS_TEST_STATUS_TOKEN
  if (!expectedToken) {
    return NextResponse.json({ error: 'Stress test monitoring not enabled' }, { status: 404 })
  }

  // Auth: check query param or Authorization header
  const url = new URL(req.url)
  const queryToken = url.searchParams.get('token')
  const headerToken = req.headers.get('authorization')?.replace('Bearer ', '')
  const providedToken = queryToken || headerToken

  if (providedToken !== expectedToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()

  // Get test user IDs
  const { data: authUsers } = await client.auth.admin.listUsers({ perPage: 100 })
  const testUserIds = (authUsers?.users || [])
    .filter(u => u.email?.match(/^stress-test-\d+@a47-test\.local$/))
    .map(u => u.id)

  if (testUserIds.length === 0) {
    return NextResponse.json({
      status: 'no_test_users',
      message: 'No stress test users found. Run seed-test-users.ts first.',
    })
  }

  // Query all test user video generations
  const { data: rows, error } = await client
    .from('ai_video_generations')
    .select('id, status, account_index, created_at, updated_at, model, options')
    .in('publisher_id', testUserIds)
    .order('created_at', { ascending: true })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const allRows = rows || []
  const total = allRows.length

  // Count by status
  const byStatus: Record<string, number> = {}
  for (const row of allRows) {
    byStatus[row.status] = (byStatus[row.status] || 0) + 1
  }

  // Count by account_index (active jobs only)
  const activeRows = allRows.filter(r => ['processing', 'downloading'].includes(r.status))
  const byAccount: Record<string, number> = {}
  for (const row of activeRows) {
    const key = row.account_index != null ? `account_${row.account_index}` : 'unassigned'
    byAccount[key] = (byAccount[key] || 0) + 1
  }

  // Timing stats for completed videos
  const completedRows = allRows.filter(r => r.status === 'completed')
  let timing = null
  if (completedRows.length > 0) {
    const durations = completedRows.map(r => {
      const created = new Date(r.created_at).getTime()
      const updated = new Date(r.updated_at).getTime()
      return (updated - created) / 1000
    })
    durations.sort((a, b) => a - b)

    timing = {
      avg_seconds: Math.round(durations.reduce((a, b) => a + b, 0) / durations.length * 10) / 10,
      min_seconds: Math.round(durations[0] * 10) / 10,
      max_seconds: Math.round(durations[durations.length - 1] * 10) / 10,
      p50_seconds: Math.round(durations[Math.floor(durations.length * 0.5)] * 10) / 10,
      p95_seconds: Math.round(durations[Math.floor(durations.length * 0.95)] * 10) / 10,
    }
  }

  // First and last submission timestamps
  const firstSubmit = allRows.length > 0 ? allRows[0].created_at : null
  const lastSubmit = allRows.length > 0 ? allRows[allRows.length - 1].created_at : null
  const lastUpdate = allRows.length > 0
    ? allRows.reduce((latest, r) => r.updated_at > latest ? r.updated_at : latest, allRows[0].updated_at)
    : null

  // Progress
  const completed = byStatus['completed'] || 0
  const failed = byStatus['failed'] || 0
  const pending = byStatus['pending'] || 0
  const processing = byStatus['processing'] || 0
  const downloading = byStatus['downloading'] || 0
  const inFlight = processing + downloading
  const done = completed + failed
  const progressPct = total > 0 ? Math.round((done / total) * 100) : 0

  return NextResponse.json({
    timestamp: new Date().toISOString(),
    test_users: testUserIds.length,
    total_jobs: total,
    progress_pct: progressPct,
    by_status: byStatus,
    summary: {
      pending,
      in_flight: inFlight,
      completed,
      failed,
      done,
      remaining: total - done,
    },
    account_distribution: byAccount,
    timing,
    window: {
      first_submit: firstSubmit,
      last_submit: lastSubmit,
      last_update: lastUpdate,
    },
  })
}
