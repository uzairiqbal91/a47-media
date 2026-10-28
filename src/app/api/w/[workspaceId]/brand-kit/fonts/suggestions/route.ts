/**
 * ENG-1552 — "find my fonts". POST starts a run in the background (202); GET reads the last one.
 * Staff only. Free to the brand: the few cents of vision it costs are A47's.
 */
import { after, NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { isStaffActor, resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { claimFontSuggestions, readFontSuggestions, runFontSuggestions } from '@/lib/brand/font-suggestions'

export const runtime = 'nodejs'
// The run continues after the 202, inside this function's time (about 1 minute measured).
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

type Authorized = { ok: true; client: SupabaseClient; userId: string; brandKitId: string } | { ok: false; response: Response }

async function authorize(workspaceId: string): Promise<Authorized> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
  // As the style rounds: external users are refused first, then anyone who is not staff.
  const external = await forbidIfExternal(actor.client, user.id)
  if (external) return { ok: false, response: external }
  if (!await isStaffActor(actor.client, user.id)) return { ok: false, response: NextResponse.json({ error: 'Only A47 staff can find fonts.' }, { status: 403 }) }
  const { data: workspace } = await actor.client.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).maybeSingle()
  const brandKitId = (workspace as { brand_kit_id?: string | null } | null)?.brand_kit_id
  if (!brandKitId) return { ok: false, response: NextResponse.json({ error: 'Brand kit not found' }, { status: 404 }) }
  return { ok: true, client: actor.client, userId: user.id, brandKitId }
}

export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await readFontSuggestions(auth.client, { workspaceId, brandKitId: auth.brandKitId }))
  } catch (error) {
    console.error('[font-suggestions] read failed', { workspaceId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not read the font suggestions' }, { status: 500 })
  }
}

export async function POST(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId)
  if (!auth.ok) return auth.response
  const input = { workspaceId, brandKitId: auth.brandKitId }
  let claimed: boolean
  try {
    claimed = await claimFontSuggestions(auth.client, { ...input, actorUserId: auth.userId })
  } catch (error) {
    console.error('[font-suggestions] start failed', { workspaceId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not start finding fonts' }, { status: 500 })
  }
  if (!claimed) return NextResponse.json({ error: 'Fonts are already being found for this brand.' }, { status: 409 })
  after(() => runFontSuggestions(auth.client, input))
  return NextResponse.json({ status: 'running', startedAt: new Date().toISOString() }, { status: 202 })
}
