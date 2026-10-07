import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  type WorkspaceActorSession,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { SEEDREAM_LAYER_RESERVE_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import {
  listSeedreamLayerJobs,
  queueCarouselSlideLayerJob,
  type SeedreamLayerJobSize,
} from '@/lib/ai/seedream-layer-jobs'

async function authorizedWorkspace(
  id: string,
  userId: string,
): Promise<
  | { ok: false; response: Response }
  | { ok: true; actor: WorkspaceActorSession }
> {
  const service = await createServiceClient()
  const { data: output, error } = await service
    .from('content_outputs')
    .select('id,client_workspace_id')
    .eq('id', id)
    .maybeSingle()
  if (error) return { ok: false, response: NextResponse.json({ error: 'Could not verify content' }, { status: 500 }) }
  if (!output?.client_workspace_id) {
    return { ok: false, response: NextResponse.json({ error: 'Content not found' }, { status: 404 }) }
  }
  const actor = await resolveWorkspaceActor(String(output.client_workspace_id), userId, service, {
    requireOnboarded: true,
  })
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
  return { ok: true, actor }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const { id, variantId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const slideNumber = Number(request.nextUrl.searchParams.get('slide'))
  if (!Number.isInteger(slideNumber) || slideNumber < 1 || slideNumber > 20) {
    return NextResponse.json({ error: 'Invalid slide number' }, { status: 400 })
  }
  const authorized = await authorizedWorkspace(id, user.id)
  if (!authorized.ok) return authorized.response
  const { actor } = authorized
  const { data: variant, error: variantError } = await actor.client
    .from('content_render_variants')
    .select('id')
    .eq('id', variantId)
    .eq('content_output_id', id)
    .eq('client_workspace_id', actor.workspaceId)
    .maybeSingle()
  if (variantError) return NextResponse.json({ error: 'Could not verify carousel render' }, { status: 500 })
  if (!variant) return NextResponse.json({ error: 'Carousel render not found' }, { status: 404 })

  try {
    const decompositions = await listSeedreamLayerJobs(actor.client, {
      sourceKind: 'carousel_slide',
      sourceVariantId: variantId,
      sourceSlideNumber: slideNumber,
    })
    return NextResponse.json({
      decomposition: decompositions[0] ?? null,
      decompositions,
    })
  } catch {
    return NextResponse.json({ error: 'Failed to read saved layers' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const { id, variantId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({})) as Record<string, unknown>
  const slideNumber = Number(body.slideNumber ?? request.nextUrl.searchParams.get('slide'))
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  const size = typeof body.size === 'string' ? body.size : 'auto'
  const requestKey = typeof body.requestKey === 'string' ? body.requestKey.trim() : ''
  if (!Number.isInteger(slideNumber) || slideNumber < 1 || slideNumber > 20) {
    return NextResponse.json({ error: 'Invalid slide number' }, { status: 400 })
  }
  if (!['auto', '1K', '1.5K', '2K'].includes(size)) {
    return NextResponse.json({ error: 'Invalid decomposition size' }, { status: 400 })
  }
  if (prompt.length > 4000 || !/^[0-9a-f-]{36}$/i.test(requestKey)) {
    return NextResponse.json({ error: 'Invalid decomposition request' }, { status: 400 })
  }

  const authorized = await authorizedWorkspace(id, user.id)
  if (!authorized.ok) return authorized.response
  const { actor } = authorized
  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return externalDenial

  try {
    const job = await queueCarouselSlideLayerJob({
      client: actor.client,
      publisherId: user.id,
      workspaceId: actor.workspaceId,
      contentOutputId: id,
      sourceVariantId: variantId,
      slideNumber,
      prompt,
      size: size as SeedreamLayerJobSize,
      requestKey,
    })
    return NextResponse.json({ decomposition: job, reservedCredits: SEEDREAM_LAYER_RESERVE_CENTS }, { status: 202 })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const insufficient = message.toLowerCase().includes('insufficient')
    return NextResponse.json({
      error: insufficient
        ? `You need ${formatUsageDollars(SEEDREAM_LAYER_RESERVE_CENTS)} of usage left to start decomposition`
        : 'Failed to queue layer decomposition',
    }, { status: insufficient ? 402 : 422 })
  }
}
