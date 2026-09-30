import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { selectCarouselRenderVariant } from '@/lib/content/carousel-render-variants'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 30

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const { id, variantId } = await params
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
  const actor = await resolveWorkspaceActor(String(output.client_workspace_id), user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return externalDenial

  const { data: variant } = await service
    .from('content_render_variants')
    .select('id, content_output_id, client_workspace_id')
    .eq('id', variantId)
    .eq('content_output_id', id)
    .eq('client_workspace_id', output.client_workspace_id)
    .single()
  if (!variant) return NextResponse.json({ error: 'Render variant not found' }, { status: 404 })

  try {
    await selectCarouselRenderVariant({ client: service, variantId, contentOutputId: id, actorUserId: user.id })
    return NextResponse.json({ success: true, selectedVariantId: variantId })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Variant could not be selected' },
      { status: 422 },
    )
  }
}
