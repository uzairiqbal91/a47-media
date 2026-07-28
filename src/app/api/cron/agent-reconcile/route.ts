import { NextResponse } from 'next/server'

import { reconcileAgentTasks } from '@/lib/agent/durable/reconciler'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

const BATCH_SIZE = 25

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const results = await reconcileAgentTasks({ batchSize: BATCH_SIZE })
  return NextResponse.json({
    processed: results.length,
    repaired: results.filter((result) => result.outcome === 'repaired').length,
    escalated: results.filter((result) => result.outcome === 'escalated').length,
    unchanged: results.filter((result) => result.outcome === 'unchanged').length,
    results,
  })
}
