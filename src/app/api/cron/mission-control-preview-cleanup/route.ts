import { NextResponse } from 'next/server'

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

const BATCH_SIZE = 100
const MAX_ITERATIONS = 10

type CleanupResult = {
  deleted: number
  skippedActive: number
  anomalous: number
  remainingEligible: number
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function parseCleanupResult(value: unknown): CleanupResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = value as Record<string, unknown>
  if (
    !isCount(result.deleted)
    || !isCount(result.skippedActive)
    || !isCount(result.anomalous)
    || !isCount(result.remainingEligible)
  ) return null
  return result as CleanupResult
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const aggregate: CleanupResult & { iterations: number } = {
    deleted: 0,
    skippedActive: 0,
    anomalous: 0,
    remainingEligible: 0,
    iterations: 0,
  }

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    const { data, error } = await service.rpc('cleanup_mission_control_preview', {
      p_limit: BATCH_SIZE,
    })
    if (error) {
      console.error('[mission-control-preview-cleanup] RPC failed', { message: error.message })
      return NextResponse.json({ error: 'Mission Control preview cleanup failed' }, { status: 500 })
    }

    const result = Array.isArray(data) && data.length === 1
      ? parseCleanupResult(data[0])
      : null
    if (!result) {
      console.error('[mission-control-preview-cleanup] malformed RPC result')
      return NextResponse.json({ error: 'Mission Control preview cleanup failed' }, { status: 500 })
    }

    aggregate.deleted += result.deleted
    aggregate.skippedActive += result.skippedActive
    aggregate.anomalous += result.anomalous
    aggregate.remainingEligible = result.remainingEligible
    aggregate.iterations += 1

    if (result.remainingEligible === 0) break
  }

  if (aggregate.anomalous > 0 || aggregate.remainingEligible > 0) {
    await reportOpsAlert(service, {
      kind: 'mission_control_preview_cleanup',
      dedupeKey: 'retention_drift',
      message: 'Mission Control preview retention cleanup needs attention',
      context: aggregate,
    })
  }

  console.log('[mission-control-preview-cleanup] completed', aggregate)
  return NextResponse.json(aggregate)
}
