import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import { SEEDREAM_LAYER_RESERVE_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import { slideLayerEditsSchema } from '@/lib/content/slide-layer-edits'
import {
  SlideLayerEditorError,
  loadSlideLayerEditor,
  saveSlideLayerEdits,
  startSlideLayerSplit,
  undoSlideLayerEdit,
} from '@/lib/content/slide-layer-editor'

/** ENG-2237 — the on-slide editor: read a slide's layers, start its split, save an edit. */

// A save waits up to 20 s for another change to this carousel (the shared slide-change hold).
export const maxDuration = 60

const slideSchema = z.coerce.number().int().min(1).max(20)
const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('split'), slide: slideSchema }),
  z.object({ action: z.literal('save'), slide: slideSchema, saveId: z.string().uuid(), edits: slideLayerEditsSchema }),
  z.object({ action: z.literal('undo'), slide: slideSchema, toVariantId: z.string().uuid(), fromVariantId: z.string().uuid() }),
])

async function authorize(contentId: string, variantId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  const service = await createServiceClient()
  const { data: output, error } = await service.from('content_outputs').select('id,client_workspace_id').eq('id', contentId).maybeSingle()
  if (error) return { ok: false, response: NextResponse.json({ error: 'Could not verify content' }, { status: 500 }) } as const
  if (!output?.client_workspace_id) return { ok: false, response: NextResponse.json({ error: 'Content not found' }, { status: 404 }) } as const
  const actor = await resolveWorkspaceActor(String(output.client_workspace_id), user.id, service, { requireOnboarded: true })
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) } as const
  const { data: variant, error: variantError } = await service.from('content_render_variants').select('id,render_metadata')
    .eq('id', variantId).eq('content_output_id', contentId).eq('client_workspace_id', actor.workspaceId).eq('method', 'ai_reference').maybeSingle()
  if (variantError) return { ok: false, response: NextResponse.json({ error: 'Could not verify carousel render' }, { status: 500 }) } as const
  if (!variant) return { ok: false, response: NextResponse.json({ error: 'Carousel render not found' }, { status: 404 }) } as const
  // A deck-layout version keeps its real text layers for export: it is not edited on the slide (the button is hidden too).
  if ((variant.render_metadata as { layout?: unknown } | null)?.layout === 'deck') {
    return { ok: false, response: NextResponse.json({ error: 'This version is built from editable text layers. Use Layers to change it.' }, { status: 409 }) } as const
  }
  return { ok: true, user, service, workspaceId: actor.workspaceId } as const
}

function failure(error: unknown, fallback: string): NextResponse {
  if (error instanceof SlideLayerEditorError) return NextResponse.json({ error: error.message }, { status: error.status })
  const message = error instanceof Error ? error.message : String(error)
  if (/insufficient/i.test(message)) {
    return NextResponse.json({ error: `You need ${formatUsageDollars(SEEDREAM_LAYER_RESERVE_CENTS)} of usage left to prepare this slide for editing.` }, { status: 402 })
  }
  if (/already active for this source|not owned/i.test(message)) {
    return NextResponse.json({ error: 'This slide is already being split into layers. Try again in a minute.' }, { status: 409 })
  }
  if (/different shape/i.test(message)) return NextResponse.json({ error: message }, { status: 409 })
  console.error('[slide-layers]', fallback, message)
  return NextResponse.json({ error: fallback }, { status: 500 })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; variantId: string }> }): Promise<Response> {
  const { id, variantId } = await params
  const slide = slideSchema.safeParse(request.nextUrl.searchParams.get('slide'))
  if (!slide.success) return NextResponse.json({ error: 'Invalid slide number' }, { status: 400 })
  const auth = await authorize(id, variantId)
  if (!auth.ok) return auth.response
  try {
    const view = await loadSlideLayerEditor({ client: auth.service, workspaceId: auth.workspaceId, contentOutputId: id, variantId, position: slide.data })
    return NextResponse.json(view)
  } catch (error) {
    return failure(error, 'This slide could not be opened for editing.')
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; variantId: string }> }): Promise<Response> {
  const { id, variantId } = await params
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  const auth = await authorize(id, variantId)
  if (!auth.ok) return auth.response
  const denial = await assertCanGenerate(auth.service, auth.user.id)
  if (denial) return denial
  const base = { client: auth.service, userId: auth.user.id, workspaceId: auth.workspaceId, contentOutputId: id, variantId, position: parsed.data.slide }
  try {
    if (parsed.data.action === 'split') return NextResponse.json({ split: await startSlideLayerSplit(base) }, { status: 202 })
    if (parsed.data.action === 'undo') {
      await undoSlideLayerEdit({ client: auth.service, userId: auth.user.id, workspaceId: auth.workspaceId, contentOutputId: id, toVariantId: parsed.data.toVariantId, fromVariantId: parsed.data.fromVariantId })
      return NextResponse.json({ ok: true })
    }
    const saved = await saveSlideLayerEdits({ ...base, saveId: parsed.data.saveId, edits: parsed.data.edits })
    return NextResponse.json(saved)
  } catch (error) {
    return failure(error, parsed.data.action === 'split'
      ? 'This slide could not be prepared for editing.'
      : parsed.data.action === 'undo' ? 'The earlier version could not be put back.' : 'The slide could not be saved.')
  }
}
