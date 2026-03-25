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
import { createClient } from '@supabase/supabase-js'
import { timingSafeEqual } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// ── Row types for type-safe query results ──

interface VideoRow {
  id: string
  status: string
  account_index: number | null
  created_at: string
  updated_at: string
  completed_at: string | null
  model: string
  options: Record<string, unknown>
  completed_via: string | null
  processing_started_at: string | null
  reupload_status: string | null
  reupload_completed_at: string | null
}

interface ImageRow {
  id: string
  status: string
  created_at: string
  updated_at: string
  size: string
  batch_id: string | null
}

interface TimedRow {
  created_at: string
  updated_at: string
  status: string
  completed_at?: string | null
  processing_started_at?: string | null
}

export async function GET(req: Request) {
  try {
  // Gate: endpoint is disabled unless STRESS_TEST_STATUS_TOKEN is set in env.
  // Enable via Vercel dashboard when running stress tests, remove after.
  const expectedToken = process.env.STRESS_TEST_STATUS_TOKEN
  if (!expectedToken) {
    return NextResponse.json({ error: 'Stress test monitoring not enabled' }, { status: 404 })
  }

  // Auth: check query param or Authorization header
  const url = new URL(req.url)
  const queryToken = url.searchParams.get('token')
  const headerToken = req.headers.get('authorization')?.replace('Bearer ', '')
  const providedToken = queryToken || headerToken

  if (!providedToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // timingSafeEqual requires equal-length buffers
  const a = Buffer.from(providedToken)
  const b = Buffer.from(expectedToken)
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  // Get test user IDs from test-users.json (fast, avoids slow listUsers pagination)
  let testUserIds: string[] = []
  try {
    const testUsersPath = join(process.cwd(), 'scripts', 'stress-test', 'test-users.json')
    const testUsers = JSON.parse(readFileSync(testUsersPath, 'utf-8')) as Array<{ userId?: string }>
    testUserIds = testUsers.map(u => u.userId).filter((id): id is string => Boolean(id))
  } catch {
    // Fallback: paginate auth API (slow with many users)
    for (let p = 1; p <= 20; p++) {
      const { data: authPage, error: authPageErr } = await client.auth.admin.listUsers({ page: p, perPage: 200 })
      if (authPageErr || !authPage?.users?.length) break
      for (const u of authPage.users) {
        if (u.email?.match(/^stress-(test|surge|signup|hackathon)-.*@a47-test\.local$/)) {
          testUserIds.push(u.id)
        }
      }
      if (authPage.users.length < 200) break
    }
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

  // Helper: compute timing stats from rows with created_at/updated_at/completed_at
  function computeTiming(rows: TimedRow[]) {
    const completed = rows.filter(r => r.status === 'completed')
    if (completed.length === 0) return null

    // Total time: created_at → completed_at (or updated_at fallback)
    const durations = completed.map(r => {
      const end = r.completed_at
        ? new Date(r.completed_at).getTime()
        : new Date(r.updated_at).getTime()
      return (end - new Date(r.created_at).getTime()) / 1000
    })
    durations.sort((a, b) => a - b)

    const pct = (arr: number[], p: number) => Math.round(arr[Math.floor(arr.length * p)] * 10) / 10

    const stats = (arr: number[]) => {
      if (arr.length === 0) return null
      const sorted = [...arr].sort((a, b) => a - b)
      return {
        avg_seconds: Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length * 10) / 10,
        min_seconds: Math.round(sorted[0] * 10) / 10,
        max_seconds: Math.round(sorted[sorted.length - 1] * 10) / 10,
        p50_seconds: pct(sorted, 0.5),
        p95_seconds: pct(sorted, 0.95),
      }
    }

    // Queue wait: created_at → processing_started_at
    const queueWaits = completed
      .filter(r => r.processing_started_at)
      .map(r => (new Date(r.processing_started_at!).getTime() - new Date(r.created_at).getTime()) / 1000)

    // Generation time: processing_started_at → completed_at
    const genTimes = completed
      .filter(r => r.processing_started_at && r.completed_at)
      .map(r => (new Date(r.completed_at!).getTime() - new Date(r.processing_started_at!).getTime()) / 1000)

    return {
      count: completed.length,
      total: stats(durations),
      queue_wait: stats(queueWaits),
      generation: stats(genTimes),
    }
  }

  // Helper: compute summary from rows
  function computeSummary(allRows: TimedRow[]) {
    const byStatus: Record<string, number> = {}
    for (const row of allRows) {
      byStatus[row.status] = (byStatus[row.status] || 0) + 1
    }
    const completed = byStatus['completed'] || 0
    const failed = byStatus['failed'] || 0
    const pending = byStatus['pending'] || 0
    const processing = byStatus['processing'] || 0
    const downloading = byStatus['downloading'] || 0
    const inFlight = processing + downloading
    const done = completed + failed
    const total = allRows.length
    return {
      total,
      progress_pct: total > 0 ? Math.round((done / total) * 100) : 0,
      by_status: byStatus,
      summary: { pending, in_flight: inFlight, completed, failed, done, remaining: total - done },
      timing: computeTiming(allRows),
      window: {
        first_submit: allRows.length > 0 ? allRows[0].created_at : null,
        last_submit: allRows.length > 0 ? allRows[allRows.length - 1].created_at : null,
        last_update: allRows.length > 0
          ? allRows.reduce((latest: string, r) => r.updated_at > latest ? r.updated_at : latest, allRows[0].updated_at)
          : null,
      },
    }
  }

  // ── Chunk helper: .in() breaks with 599 IDs (URL too long). Query in batches of 50. ──
  async function queryInChunks(
    table: string,
    select: string,
    ids: string[],
    sinceFilter: string | null,
  ): Promise<{ data: TimedRow[]; error: string | null }> {
    const chunkSize = 50
    const allRows: TimedRow[] = []
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize)
      let q = client.from(table).select(select).in('publisher_id', chunk)
      if (sinceFilter) q = q.gte('created_at', sinceFilter)
      const { data, error } = await q.order('created_at', { ascending: true })
      if (error) return { data: [], error: error.message }
      if (data) allRows.push(...(data as unknown as TimedRow[]))
    }
    // Re-sort since we merged chunks
    allRows.sort((a, b) => a.created_at < b.created_at ? -1 : 1)
    return { data: allRows, error: null }
  }

  // ── VIDEO GENERATIONS ──
  const { data: videoRows, error: videoError } = await queryInChunks(
    'ai_video_generations',
    'id, status, account_index, created_at, updated_at, completed_at, processing_started_at, model, options, completed_via, reupload_status, reupload_completed_at',
    testUserIds,
    sinceDate,
  )

  // ── IMAGE GENERATIONS ──
  const { data: imageRows, error: imageError } = await queryInChunks(
    'ai_image_generations',
    'id, status, created_at, updated_at, size, batch_id',
    testUserIds,
    sinceDate,
  )

  if (videoError || imageError) {
    return NextResponse.json({ error: videoError || imageError }, { status: 500 })
  }

  const allVideoRows = (videoRows || []) as VideoRow[]
  const allImageRows = (imageRows || []) as ImageRow[]

  // Video-specific: account distribution + completed_via
  const activeVideoRows = allVideoRows.filter(r => ['processing', 'downloading'].includes(r.status))
  const byAccount: Record<string, number> = {}
  for (const row of activeVideoRows) {
    const key = row.account_index != null ? `account_${row.account_index}` : 'unassigned'
    byAccount[key] = (byAccount[key] || 0) + 1
  }
  const byCompletedVia: Record<string, number> = {}
  for (const row of allVideoRows) {
    if (row.completed_via) {
      byCompletedVia[row.completed_via] = (byCompletedVia[row.completed_via] || 0) + 1
    }
  }

  // Reupload status distribution
  const byReupload: Record<string, number> = {}
  for (const row of allVideoRows) {
    if (row.reupload_status) {
      byReupload[row.reupload_status] = (byReupload[row.reupload_status] || 0) + 1
    }
  }

  // Reupload timing (completed_at → reupload_completed_at)
  const reuploadDurations = allVideoRows
    .filter(r => r.reupload_status === 'completed' && r.completed_at && r.reupload_completed_at)
    .map(r => (new Date(r.reupload_completed_at!).getTime() - new Date(r.completed_at!).getTime()) / 1000)
    .sort((a, b) => a - b)

  const reuploadTiming = reuploadDurations.length > 0 ? {
    count: reuploadDurations.length,
    avg_seconds: Math.round(reuploadDurations.reduce((a, b) => a + b, 0) / reuploadDurations.length * 10) / 10,
    p50_seconds: Math.round(reuploadDurations[Math.floor(reuploadDurations.length * 0.5)] * 10) / 10,
    p95_seconds: Math.round(reuploadDurations[Math.floor(reuploadDurations.length * 0.95)] * 10) / 10,
  } : null

  // Image-specific: concurrency over time (max concurrent processing at any point)
  let peakImageConcurrency = 0
  if (allImageRows.length > 0) {
    // Count images that were processing at each image's start time
    const completed = allImageRows.filter(r => r.status === 'completed')
    for (const row of completed) {
      const start = new Date(row.created_at).getTime()
      const concurrent = completed.filter(r => {
        const rStart = new Date(r.created_at).getTime()
        const rEnd = new Date(r.updated_at).getTime()
        return rStart <= start && rEnd >= start
      }).length
      if (concurrent > peakImageConcurrency) peakImageConcurrency = concurrent
    }
  }

  const videoStats = computeSummary(allVideoRows)
  const imageStats = computeSummary(allImageRows)

  const body = {
    timestamp: new Date().toISOString(),
    test_users: testUserIds.length,
    videos: {
      ...videoStats,
      completed_via: byCompletedVia,
      account_distribution: byAccount,
      reupload: {
        by_status: byReupload,
        timing: reuploadTiming,
      },
    },
    images: {
      ...imageStats,
      peak_concurrency: peakImageConcurrency,
    },
    // Legacy flat fields for backwards compat
    total_jobs: videoStats.total,
    progress_pct: videoStats.progress_pct,
  }

  // Pretty-print JSON for easier reading in browser
  return new Response(JSON.stringify(body, null, 2), {
    headers: { 'Content-Type': 'application/json' },
  })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error'
    console.error('[stress-test-status] Unhandled error:', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
