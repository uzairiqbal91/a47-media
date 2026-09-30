import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { fetchRun, isApifyConfigured } from '@/lib/ingest/apify'
import { finalizeClaimedIngestRun } from '@/lib/ingest/finalize-run'

export const maxDuration = 300

const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'TIMED-OUT', 'ABORTED'])

/**
 * POST /api/w/[workspaceId]/brand-kit/ingest-runs/reconcile
 *
 * Browser-triggered recovery for local development and delayed webhooks. It never starts an actor:
 * it only asks Apify about this workspace's existing running rows, then settles terminal runs
 * through the same finalizer used by the scheduled reconciler.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }
  if (!isApifyConfigured()) {
    return NextResponse.json({ error: 'Ingestion is not configured' }, { status: 503 })
  }

  const { client } = actor
  const { data: rows } = await client
    .from('brand_kit_ingest_runs')
    .select('id, brand_kit_id, client_workspace_id, external_run_id, source_type, status')
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'running')
    .not('external_run_id', 'is', null)
    .order('updated_at', { ascending: true })
    .limit(5)

  let checked = 0
  let active = 0
  let completed = 0
  let failed = 0

  for (const row of rows ?? []) {
    const typed = row as {
      id: string
      brand_kit_id: string
      client_workspace_id: string | null
      external_run_id: string
      source_type: string
      status: string
    }
    try {
      const run = await fetchRun(typed.external_run_id)
      checked += 1
      if (!run || !TERMINAL.has(run.status)) {
        active += 1
        continue
      }

      // Claim only after Apify says terminal. The webhook uses the same running → ingesting CAS,
      // so exactly one path wins and performs the mirror/enrichment work.
      const { data: claimed } = await client
        .from('brand_kit_ingest_runs')
        .update({ status: 'ingesting', updated_at: new Date().toISOString() })
        .eq('id', typed.id)
        .eq('client_workspace_id', workspaceId)
        .eq('status', 'running')
        .select('id')
        .maybeSingle()
      if (!claimed) continue

      const result = await finalizeClaimedIngestRun(client, typed, run)
      if (result === 'completed') completed += 1
      else failed += 1
    } catch (error) {
      console.error(`[brand-kit/reconcile] ${typed.id} failed:`, (error as Error).message)
    }
  }

  return NextResponse.json({ ok: true, checked, active, completed, failed })
}
