import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import {
  seedreamBoundingBoxSelectionSchema,
  seedreamEditSelectionSchema,
} from '@/lib/content/carousel-seedream-edit'
import { editSeedreamCarouselVariant } from '@/lib/content/edit-seedream-carousel-variant'
import { listCarouselRenderVariants } from '@/lib/content/carousel-render-variants'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

export const maxDuration = 300

const bodySchema = z.object({
  slideIndex: z.number().int().min(0).max(19),
  instruction: z.string().trim().min(3).max(1_000),
  selection: seedreamEditSelectionSchema,
  protectedAreas: z.array(seedreamBoundingBoxSelectionSchema).max(5).optional(),
}).strict()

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

  try {
    const variant = await editSeedreamCarouselVariant({
      client: service,
      workspaceId,
      contentOutputId: id,
      sourceVariantId: variantId,
      slideIndex: parsed.data.slideIndex,
      instruction: parsed.data.instruction,
      selection: parsed.data.selection,
      protectedAreas: parsed.data.protectedAreas,
    })
    return NextResponse.json({
      success: true,
      variant,
      variants: await listCarouselRenderVariants(service, id),
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Carousel image edit failed' },
      { status: 422 },
    )
  }
}
