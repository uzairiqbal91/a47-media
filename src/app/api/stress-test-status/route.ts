/**
 * Stress Test Status — Public read-only endpoint for BytePlus joint monitoring
 *
 * Returns current test status: counts by status, account distribution, timing.
 * Only counts rows from test users (stress-test-*@a47-test.local).
 *
 * Auth: Authorization: Bearer <STRESS_TEST_STATUS_TOKEN> header (timing-safe).
 * No token configured = endpoint disabled (404).
 * Blocked in production (VERCEL_ENV === 'production').
 *
 * GET /api/stress-test-status (with Authorization header)
 */

import { timingSafeEqual } from 'crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export async function GET(req: Request) {
  // Block in production — this is stress-test-only tooling
  if (process.env.VERCEL_ENV === 'production') {
    return NextResponse.json({ error: 'Not available' }, { status: 404 })
  }

  const expectedToken = process.env.STRESS_TEST_STATUS_TOKEN
  if (!expectedToken) {
    return NextResponse.json({ error: 'Stress test monitoring not enabled' }, { status: 404 })
  }

  // Auth: Authorization header only (query params leak into logs)
  const headerToken = req.headers.get('authorization')?.replace('Bearer ', '')

  if (!headerToken || !safeCompare(headerToken, expectedToken)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  // Get test user IDs — paginate to avoid DB errors on large user tables
  const testUserIds: string[] = []
  let page = 1
  const perPage = 100
  while (true) {
    const { data: authUsers, error: authError } = await client.auth.admin.listUsers({ page, perPage })
    if (authError || !authUsers?.users?.length) break
    for (const u of authUsers.users) {
      if (u.email?.match(/^stress-(test|surge|signup|hackathon)-.*@a47-test\.local$/)) {
        testUserIds.push(u.id)
      }
    }
    if (authUsers.users.length < perPage) break
    page++
  }

  if (testUserIds.length === 0) {
    return NextResponse.json({
      status: 'no_test_users',
      message: 'No stress test users found. Run seed-test-users.ts first.',
    })
  }

  // Optional: filter by time (e.g. ?since=2026-03-19T10:00:00Z or ?since=10m for last 10 minutes)
  const sinceParam = url.searchParams.get('since')
  let sinceDate: string | null = null
  if (sinceParam) {
    const minMatch = sinceParam.match(/^(\d+)m$/)
    if (minMatch) {
      sinceDate = new Date(Date.now() - parseInt(minMatch[1]) * 60 * 1000).toISOString()
    } else {
      sinceDate = sinceParam
    }
  }

  // Query all test user video generations
  let query = client
    .from('ai_video_generations')
    .select('id, status, account_index, created_at, updated_at, model, options, completed_via')
    .in('publisher_id', testUserIds)
  if (sinceDate) {
    query = query.gte('created_at', sinceDate)
  }
  const { data: rows, error } = await query.order('created_at', { ascending: true })

  if (error) {
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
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

  // Count by completed_via (webhook vs poll)
  const byCompletedVia: Record<string, number> = {}
  for (const row of allRows) {
    if (row.completed_via) {
      byCompletedVia[row.completed_via] = (byCompletedVia[row.completed_via] || 0) + 1
    }
  }

  // Progress
  const completed = byStatus['completed'] || 0
  const failed = byStatus['failed'] || 0
  const pending = byStatus['pending'] || 0
  const processing = byStatus['processing'] || 0
  const downloading = byStatus['downloading'] || 0
  const inFlight = processing + downloading
  const done = completed + failed
  const progressPct = total > 0 ? Math.round((done / total) * 100) : 0

  const body = {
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
    completed_via: byCompletedVia,
    account_distribution: byAccount,
    timing,
    window: {
      first_submit: firstSubmit,
      last_submit: lastSubmit,
      last_update: lastUpdate,
    },
  }

  // Pretty-print JSON for easier reading in browser
  return new Response(JSON.stringify(body, null, 2), {
    headers: { 'Content-Type': 'application/json' },
  })
}
