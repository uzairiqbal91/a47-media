import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import {
  isApifyConfigured,
  normalizeInstagramUsername,
  startIngest,
  type IngestSourceType,
} from '@/lib/ingest/apify'
import { publicBaseUrl } from '@/lib/net/public-base-url'

/**
 * POST /api/brand-kits/[id]/ingest
 *
 * Kick off an Instagram/YouTube ingest and return 202. It does NOT block: the actor runs for
 * as long as it runs, a webhook lands, and a reconciler catches the webhooks that never do.
 *
 * Advisory-locked per brand kit, so a double-click cannot start two paid Apify runs.
 */

export const maxDuration = 60

const bodySchema = z.object({
  sourceType: z.enum(['instagram', 'youtube']),
  sourceRef: z.string().trim().min(1).max(500),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: brandKitId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!isApifyConfigured()) {
    return NextResponse.json(
      { error: 'Ingestion is not configured (APIFY_TOKEN is unset).' },
      { status: 503 },
    )
  }

  const webhookSecret = process.env.APIFY_WEBHOOK_SECRET
  if (!webhookSecret) {
    // Refuse rather than start an unauthenticated callback. A webhook we cannot authenticate is
    // a webhook anyone can forge, and what it forges becomes the agent's system prompt.
    return NextResponse.json(
      { error: 'Ingestion is not configured (APIFY_WEBHOOK_SECRET is unset).' },
      { status: 503 },
    )
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid ingest request' }, { status: 400 })
  }

  let actorSourceRef = parsed.data.sourceRef
  if (parsed.data.sourceType === 'instagram') {
    try {
      actorSourceRef = normalizeInstagramUsername(parsed.data.sourceRef)
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 })
    }
  }

  const service = await createServiceClient()

  // The brand kit tells us the workspace. Assets are keyed on it, not on the caller — see the
  // migration: `isOwnGeneratedImageUrl` is a `{userId}/` prefix check, and keying on the
  // ingester would break every reference the moment a SECOND staff member used the chat.
  const { data: kit } = await service
    .from('brand_kits')
    .select('id, client_workspace_id')
    .eq('id', brandKitId)
    .maybeSingle()

  if (!kit) return NextResponse.json({ error: 'Brand kit not found' }, { status: 404 })

  const clientWorkspaceId = (kit as { client_workspace_id: string | null }).client_workspace_id
  if (clientWorkspaceId) {
    const actor = await resolveWorkspaceActor(clientWorkspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  }

  const outcome = await withAdvisoryLock(service, hashLockKey(`brand-kit-ingest:${brandKitId}`), async () => {
    // ─── Is one already in flight? ───
    //
    // The advisory lock serializes CONCURRENT clicks — two requests arriving at the same instant.
    // It does nothing about SEQUENTIAL ones: it is released the moment this route returns 202,
    // while the Apify run it started keeps going for minutes. So a second click a few seconds
    // later takes the lock cleanly, inserts a second row, and starts a second PAID actor run on
    // the same profile. Nothing downstream would object — both webhooks would fire, both would
    // mirror the same content-addressed images, and the only trace would be the bill.
    //
    // The check has to live INSIDE the lock, or it is itself a race.
    const { data: inFlight } = await service
      .from('brand_kit_ingest_runs')
      .select('id')
      .eq('brand_kit_id', brandKitId)
      .eq('source_type', parsed.data.sourceType)
      .in('status', ['running', 'ingesting'])
      .limit(1)
      .maybeSingle()

    if (inFlight) {
      return {
        alreadyRunning: true as const,
        runId: (inFlight as { id: string }).id,
      }
    }

    const { data: run, error: insertError } = await service
      .from('brand_kit_ingest_runs')
      .insert({
        brand_kit_id: brandKitId,
        client_workspace_id: clientWorkspaceId,
        actor_user_id: user.id,
        source_type: parsed.data.sourceType satisfies IngestSourceType,
        source_ref: parsed.data.sourceRef,
        status: 'running',
      })
      .select('id')
      .single()

    if (insertError || !run) {
      throw new Error(`Failed to record ingest run: ${insertError?.message}`)
    }

    try {
      const started = await startIngest({
        sourceType: parsed.data.sourceType,
        sourceRef: actorSourceRef,
        webhookUrl: `${publicBaseUrl()}/api/webhook/apify`,
        webhookSecret,
      })

      await service
        .from('brand_kit_ingest_runs')
        .update({
          external_run_id: started.externalRunId,
          actor_id: started.actorId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', run.id)

      return { ingestRunId: run.id, externalRunId: started.externalRunId }
    } catch (e) {
      // The row exists and Apify does not. Mark it failed rather than leave it `running`
      // forever, where the reconciler would poll a run id that was never minted.
      await service
        .from('brand_kit_ingest_runs')
        .update({
          status: 'failed',
          failure_reason: 'actor_start_failed',
          updated_at: new Date().toISOString(),
        })
        .eq('id', run.id)
      throw e
    }
  })

  if (!outcome.acquired) {
    // The LOCK was not acquired — another request for this kit is being processed right now.
    // That is not the same thing as "an ingest is running", and saying so would send the operator
    // looking for a run that may not exist.
    return NextResponse.json(
      { error: 'Another request for this brand kit is in progress. Try again in a moment.' },
      { status: 409 },
    )
  }

  // An ingest is genuinely in flight. Refuse rather than start — and PAY FOR — a second Apify run
  // scraping the same profile.
  if ('alreadyRunning' in outcome.result) {
    return NextResponse.json(
      {
        error: 'An ingest is already running for this brand kit. Wait for it to finish.',
        ingestRunId: outcome.result.runId,
      },
      { status: 409 },
    )
  }

  return NextResponse.json(outcome.result, { status: 202 })
}
