import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import {
  seedreamBoundingBoxSelectionSchema,
  seedreamEditSelectionSchema,
} from '@/lib/content/carousel-seedream-edit'
import { listCarouselSeedreamImageEdits, queueCarouselSeedreamImageEdit } from '@/lib/ai/seedream-image-edit-jobs'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import { SEEDREAM_EDIT_CENTS } from '@/lib/usage/prices'

export const maxDuration = 300

const bodySchema = z.object({
  slideIndex: z.number().int().min(0).max(19),
  instruction: z.string().trim().min(3).max(1_000),
  selection: seedreamEditSelectionSchema,
  protectedAreas: z.array(seedreamBoundingBoxSelectionSchema).max(5).optional(),
  requestKey: z.string().uuid(),
}).strict()

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const { id, variantId } = await params
  const slideNumber = Number(request.nextUrl.searchParams.get('slide'))
  if (!Number.isInteger(slideNumber) || slideNumber < 1 || slideNumber > 20) {
    return NextResponse.json({ error: 'Invalid slide number' }, { status: 400 })
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const service = await createServiceClient()
  const { data: output } = await service.from('content_outputs').select('client_workspace_id').eq('id', id).single()
  if (!output?.client_workspace_id) return NextResponse.json({ error: 'Content not found' }, { status: 404 })
  const actor = await resolveWorkspaceActor(String(output.client_workspace_id), user.id, service, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)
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
    const edits = await listCarouselSeedreamImageEdits(actor.client, variantId, slideNumber)
    return NextResponse.json({ edit: edits[0] ?? null, edits })
  } catch {
    return NextResponse.json({ error: 'Could not read saved edits' }, { status: 500 })
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const { id, variantId } = await params
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid edit request' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: output } = await service
    .from('content_outputs')
    .select('id, client_workspace_id')
    .eq('id', id)
    .single()
  if (!output?.client_workspace_id) return NextResponse.json({ error: 'Content not found' }, { status: 404 })

  const workspaceId = String(output.client_workspace_id)
  const actor = await resolveWorkspaceActor(workspaceId, user.id, service, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await assertCanGenerate(service, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  try {
    const edit = await queueCarouselSeedreamImageEdit({
      client: service,
      publisherId: user.id,
      workspaceId,
      contentOutputId: id,
      sourceVariantId: variantId,
      slideNumber: parsed.data.slideIndex + 1,
      instruction: parsed.data.instruction,
      selection: parsed.data.selection,
      protectedAreas: parsed.data.protectedAreas ?? [],
      requestKey: parsed.data.requestKey,
    })
    return NextResponse.json({ edit, reservedCredits: SEEDREAM_EDIT_CENTS }, { status: 202 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Carousel image edit failed'
    const normalized = message.toLowerCase()
    let status = 422
    if (normalized.includes('insufficient')) {
      status = 402
    } else if (normalized.includes('already active')) {
      status = 409
    }
    return NextResponse.json(
      { error: message },
      { status },
    )
  }
}
