import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { loadReelBranding } from '@/lib/clip-reel/reel-brand'
import { reelStyleRecipeSchema } from '@/lib/clip-reel/reel-style-recipe'
import { renderRecipePreview } from '@/lib/clip-reel/reel-style-preview'
import { getReelStyle } from '@/lib/clip-reel/reel-style-store'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1174 — one learned reel style.
 *
 *   GET                         the style, and its sample drawn in this brand's colours, logo and font
 *   POST { action: 'confirm' }  a person has checked the sample: the style can now be used
 *   POST { action: 'make_default' }   new reels use it (confirmed styles only)
 *   POST { action: 'clear_default' }  back to the built-in style chosen in Brand Setup
 *   DELETE                      remove it (a reel already made keeps its look)
 *
 * The workspace's owner or staff; an external reviewer may look, never change.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string; styleId: string }> }

async function authorize(workspaceId: string, mutating: boolean) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }
  if (mutating) {
    const denial = await forbidIfExternal(actor.client, user.id)
    if (denial) return { response: denial }
  }
  return { actor, userId: user.id }
}

const uuid = z.string().uuid()

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId, styleId } = await params
  if (!uuid.safeParse(styleId).success) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const auth = await authorize(workspaceId, false)
  if ('response' in auth) return auth.response
  const style = await getReelStyle(auth.actor.client, workspaceId, styleId).catch(() => null)
  if (!style) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  let preview: { portrait: string; landscape: string } | null = null
  const recipe = style.recipe ? reelStyleRecipeSchema.safeParse(style.recipe) : null
  if (recipe?.success) {
    try {
      preview = await renderRecipePreview(await loadReelBranding(auth.actor.client, workspaceId), recipe.data)
    } catch (error) {
      console.error('[reel-styles] sample could not be drawn', { styleId, error: (error as Error).message })
    }
  }
  return NextResponse.json({
    id: style.id,
    name: style.name,
    status: style.status,
    description: style.description,
    error: style.error,
    isDefault: style.is_default,
    examples: style.examples.map((e) => ({ kind: e.kind, url: e.url ?? null, read: Boolean(e.read), error: e.error ?? null })),
    preview,
  }, { headers: { 'cache-control': 'no-store' } })
}

const actionSchema = z.object({ action: z.enum(['confirm', 'make_default', 'clear_default']) }).strict()

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId, styleId } = await params
  if (!uuid.safeParse(styleId).success) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const auth = await authorize(workspaceId, true)
  if ('response' in auth) return auth.response
  const parsed = actionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  const client = auth.actor.client
  const now = new Date().toISOString()

  if (parsed.data.action === 'clear_default') {
    const { error } = await client.from('brand_reel_styles').update({ is_default: false, updated_at: now }).eq('client_workspace_id', workspaceId).eq('is_default', true)
    return error ? NextResponse.json({ error: 'That could not be saved. Try again.' }, { status: 503 }) : NextResponse.json({ ok: true })
  }

  const style = await getReelStyle(client, workspaceId, styleId).catch(() => null)
  if (!style) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (parsed.data.action === 'confirm') {
    if (style.status !== 'ready' && style.status !== 'confirmed') return NextResponse.json({ error: 'This style has no sample to confirm yet.' }, { status: 409 })
    const { error } = await client.from('brand_reel_styles').update({ status: 'confirmed', confirmed_by: auth.userId, confirmed_at: now, updated_at: now }).eq('id', styleId).eq('client_workspace_id', workspaceId)
    return error ? NextResponse.json({ error: 'That could not be saved. Try again.' }, { status: 503 }) : NextResponse.json({ ok: true })
  }

  // make_default: only a style a person has confirmed.
  if (style.status !== 'confirmed') return NextResponse.json({ error: 'Check and confirm the sample before making this the default.' }, { status: 409 })
  const cleared = await client.from('brand_reel_styles').update({ is_default: false, updated_at: now }).eq('client_workspace_id', workspaceId).eq('is_default', true).neq('id', styleId)
  if (cleared.error) return NextResponse.json({ error: 'That could not be saved. Try again.' }, { status: 503 })
  const { error } = await client.from('brand_reel_styles').update({ is_default: true, updated_at: now }).eq('id', styleId).eq('client_workspace_id', workspaceId)
  // Two people making two styles the default at the same moment: the second is told, not shown a 503.
  if (error?.code === '23505') return NextResponse.json({ error: 'Another style was just made the default. Reload and try again.' }, { status: 409 })
  return error ? NextResponse.json({ error: 'That could not be saved. Try again.' }, { status: 503 }) : NextResponse.json({ ok: true })
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { workspaceId, styleId } = await params
  if (!uuid.safeParse(styleId).success) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const auth = await authorize(workspaceId, true)
  if ('response' in auth) return auth.response
  const { data, error } = await auth.actor.client.from('brand_reel_styles').delete().eq('id', styleId).eq('client_workspace_id', workspaceId).is('kit', null).select('id')
  if (error) return NextResponse.json({ error: 'That could not be deleted. Try again.' }, { status: 503 })
  return (data ?? []).length > 0 ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
