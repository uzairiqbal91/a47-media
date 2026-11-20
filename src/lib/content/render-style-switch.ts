/**
 * ENG-1547 — paint the queued version a style switch opens, then select it when every slide landed.
 *
 * POST /style-choice only queues. This picks that row up and paints it in the choice stored ON THE
 * VERSION (`render_metadata.styleChoice`). The run's `style_choice` keeps naming the set on screen
 * until this version is selected; the selection itself writes the new choice to the run
 * (`syncStyleChoiceWithSelection`), whether the render selected it or a person did later. A failed
 * or killed paint leaves the chip, and any later re-render of the old deck, on the old set (ENG-1656).
 *
 * The switch marks on the version survive the render's whole-object metadata write (a trigger in
 * `20261025_02`), so the free-switch cap keeps counting it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  completeCarouselRenderVariant,
  mapCarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import { readDeckLayoutRecord } from '@/lib/content/carousel-deck-layout-record'
import { renderCarouselVariantsForRun } from '@/lib/content/render-carousel-variants'

export async function renderQueuedStyleSwitch(params: {
  client: SupabaseClient
  workspaceId: string
  contentOutputId: string
  variantId: string
  actorUserId?: string | null
  /** The route's end (epoch ms), so the slide plan is sized on the time that is left. */
  deadlineAt?: number
}): Promise<{ ok: boolean; selected: boolean; error?: string }> {
  const { data, error } = await params.client
    .from('content_render_variants')
    .select('*')
    .eq('id', params.variantId)
    .eq('content_output_id', params.contentOutputId)
    .eq('client_workspace_id', params.workspaceId)
    .maybeSingle()
  if (error) throw new Error(`style switch render: could not read the version: ${error.message}`)
  if (!data) return { ok: false, selected: false, error: 'Switch version not found' }

  const variant = mapCarouselRenderVariant(data as Record<string, unknown>)
  if (variant.renderMetadata.styleSwitch !== true) {
    return { ok: false, selected: false, error: 'Not a style switch version' }
  }
  if (variant.status !== 'queued') {
    return { ok: false, selected: variant.isSelected, error: 'Switch version was already picked up' }
  }
  const { data: claimed } = await params.client
    .from('content_render_variants')
    .update({ status: 'rendering', updated_at: new Date().toISOString() })
    .eq('id', variant.id)
    .eq('status', 'queued')
    .select('id')
    .maybeSingle()
  if (!claimed) return { ok: false, selected: false, error: 'Switch version was already picked up' }

  const styleChoice = variant.renderMetadata.styleChoice ?? null
  // ENG-2229 — a switch keeps the layout of the version on screen: a deck-layout carousel is never repainted.
  const { data: onScreen, error: onScreenError } = await params.client
    .from('content_render_variants')
    .select('render_metadata')
    .eq('content_output_id', params.contentOutputId)
    .eq('client_workspace_id', params.workspaceId)
    .eq('is_selected', true)
    .maybeSingle()
  if (onScreenError) console.warn('[style-switch] could not read the version on screen; painting the switch', { variantId: variant.id, error: onScreenError.message })
  const layout = readDeckLayoutRecord((onScreen as { render_metadata?: unknown } | null)?.render_metadata) ? 'deck' as const : undefined
  let painted: Awaited<ReturnType<typeof renderCarouselVariantsForRun>>
  try {
    painted = await renderCarouselVariantsForRun({
      runId: variant.runId,
      client: params.client,
      method: 'ai_reference',
      expectedWorkspaceId: params.workspaceId,
      actorUserId: params.actorUserId ?? null,
      unattended: true,
      ...(params.deadlineAt !== undefined ? { deadlineAt: params.deadlineAt } : {}),
      styleSwitch: { variantId: variant.id, styleChoice },
      ...(layout ? { layout } : {}),
    })
  } catch (renderError) {
    // A throw before the renderer settled the row would leave it `rendering`, blocking the next
    // switch until the reaper. No vendor charge rides on this row, so failing it is safe.
    await settleUnfinished(params.client, variant.id, renderError)
    throw renderError
  }
  // A renderer that returned early ("Not a carousel") never opened or settled the row.
  if (!painted.ok) await settleUnfinished(params.client, variant.id, painted.error ?? 'Style switch render failed')

  const { data: after, error: afterError } = await params.client
    .from('content_render_variants')
    .select('is_selected, status')
    .eq('id', variant.id)
    .maybeSingle()
  if (afterError) throw new Error(`style switch render: could not read the version back: ${afterError.message}`)
  const selected = (after as { is_selected?: unknown } | null)?.is_selected === true
  return {
    ok: painted.ok,
    selected,
    ...(!painted.ok ? { error: painted.error ?? 'Style switch render failed' } : {}),
  }
}

async function settleUnfinished(client: SupabaseClient, variantId: string, cause: unknown): Promise<void> {
  try {
    const { data } = await client
      .from('content_render_variants')
      .select('status')
      .eq('id', variantId)
      .maybeSingle()
    const status = (data as { status?: unknown } | null)?.status
    if (status !== 'queued' && status !== 'rendering') return
    await completeCarouselRenderVariant({
      client,
      variantId,
      status: 'failed',
      imageUrls: [],
      renderMetadata: {
        renderer: 'ai_reference',
        error: (cause instanceof Error ? cause.message : String(cause)).slice(0, 1_000),
      },
    })
  } catch (settleError) {
    console.error('[style-switch-render] could not settle the unfinished switch:', settleError)
  }
}
