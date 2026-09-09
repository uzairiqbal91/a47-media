import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { dispatchSeedreamLayerJobSafely } from '@/lib/ai/seedream-layer-dispatch'
import {
  assertSeedreamLayerRuntimeSafe,
  seedreamLayerOwnEnvironmentFilter,
} from '@/lib/ai/seedream-layer-runtime'

export const maxDuration = 300

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const { originEnv } = assertSeedreamLayerRuntimeSafe()
    const service = await createServiceClient()
    const { data: recovery, error: recoveryError } = await service.rpc(
      'reconcile_stale_image_layer_decompositions',
      { p_origin_env: originEnv },
    )
    if (recoveryError) throw new Error(`Layer queue recovery failed: ${recoveryError.message}`)

    const { data: recoverable, error: recoverableError } = await service
      .from('image_layer_decompositions')
      .select('id')
      .in('status', ['queued', 'persistence_incomplete'])
      .is('workflow_run_id', null)
      .or(seedreamLayerOwnEnvironmentFilter(originEnv))
      .order('created_at', { ascending: true })
      .limit(10)
    if (recoverableError) throw new Error(`Layer workflow recovery scan failed: ${recoverableError.message}`)

    const dispatches = []
    for (const row of recoverable ?? []) {
      dispatches.push(await dispatchSeedreamLayerJobSafely(service, String(row.id)))
    }
    return NextResponse.json({
      success: true,
      originEnv,
      recovery: Array.isArray(recovery) ? recovery[0] ?? null : recovery,
      scanned: recoverable?.length ?? 0,
      started: dispatches.filter(result => result.started).length,
    })
  } catch (error) {
    console.error('[Layer decomposition queue] Recovery failed:', error)
    return NextResponse.json({ success: false, error: 'Layer queue recovery failed' }, { status: 500 })
  }
}
