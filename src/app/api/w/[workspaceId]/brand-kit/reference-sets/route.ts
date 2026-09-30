import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  createReferenceSet,
  defaultUploadSetName,
  deleteReferenceSet,
  isUuid,
  loadReferenceSets,
  materialiseCarouselSet,
  moveReferenceSetItem,
  normaliseSetName,
  ReferenceSetError,
  removeReferenceSetItem,
  renameReferenceSet,
  reorderReferenceSet,
  setReferenceSetItemEnabled,
  setReferenceSetItemRole,
  type ReferenceSet,
} from '@/lib/brand/reference-sets'

/**
 * /api/w/[workspaceId]/brand-kit/reference-sets — ENG-785.
 *
 * A SET is a named, ordered collection of the workspace's reference pictures with one optional
 * Cover, one optional Ending, and many middle slides. Everything here edits the set; the kit's
 * style selection, when it names this set, is re-derived by the database as a side effect of
 * every write (migration 20260922_01), so no branch here writes `visual_identity`.
 *
 * Auth is the assets route's: `resolveWorkspaceActor` (created_by OR is_staff), then every read
 * and write goes through the returned service client, scoped by workspace inside the library.
 *
 *   GET    → { sets: ReferenceSet[] }
 *   POST   { name?, asset_ids[] }                          → create a set from loose pictures
 *   POST   { from_carousel: { ingestRunId, postKey } }     → a scraped carousel becomes a set
 *   PATCH  { set_id, action: 'rename',  name }
 *   PATCH  { set_id, action: 'reorder', asset_ids[] }
 *   PATCH  { set_id, action: 'set_role', asset_id, role: 'cover' | 'closing' | null }
 *   PATCH  { set_id, action: 'set_enabled', asset_id, enabled }
 *   PATCH  { set_id, action: 'remove_item', asset_id }
 *   PATCH  { set_id, action: 'move_item', asset_id, to_set_id }
 *   DELETE { set_id }                                      → the set goes, its pictures stay
 */

type Actor = { client: SupabaseClient; workspaceId: string }

async function authorise(
  params: Promise<{ workspaceId: string }>,
  readOnly = false,
): Promise<{ ok: true; actor: Actor } | { ok: false; response: Response }> {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  // Only the read path (GET passes `readOnly = true`) lets an external Mission Control viewer look
  // (ENG-914). The default is a write: a new caller that forgets the argument is denied, never admitted.
  const actor = readOnly
    ? await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
    : await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
  if (!readOnly) {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return { ok: false, response: capabilityDenial }
  }
  return { ok: true, actor: { client: actor.client, workspaceId } }
}

function failure(error: unknown, verb: string): Response {
  if (error instanceof ReferenceSetError) {
    return NextResponse.json({ error: error.message }, { status: error.status })
  }
  console.error(`[brand-kit/reference-sets] ${verb} failed:`, error)
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
}

async function brandKitIdFor(client: SupabaseClient, workspaceId: string): Promise<string | null> {
  const { data } = await client
    .from('client_workspaces')
    .select('brand_kit_id')
    .eq('id', workspaceId)
    .maybeSingle()
  return ((data as { brand_kit_id?: string | null } | null)?.brand_kit_id) ?? null
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const auth = await authorise(params, true)
  if (!auth.ok) return auth.response
  try {
    const sets = await loadReferenceSets(auth.actor.client, auth.actor.workspaceId)
    return NextResponse.json({ sets })
  } catch (error) {
    return failure(error, 'GET')
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const auth = await authorise(params)
  if (!auth.ok) return auth.response
  const { client, workspaceId } = auth.actor
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  try {
    const brandKitId = await brandKitIdFor(client, workspaceId)
    if (!brandKitId) return NextResponse.json({ error: 'Brand kit not found' }, { status: 404 })

    const fromCarousel = body.from_carousel as { ingestRunId?: unknown; postKey?: unknown } | undefined
    if (fromCarousel && typeof fromCarousel === 'object') {
      const ingestRunId = fromCarousel.ingestRunId
      const postKey = fromCarousel.postKey
      if (!isUuid(ingestRunId) || typeof postKey !== 'string' || postKey.length === 0) {
        return NextResponse.json({ error: 'from_carousel.ingestRunId and from_carousel.postKey are required' }, { status: 400 })
      }
      const name = body.name === undefined ? undefined : normaliseSetName(body.name)
      if (body.name !== undefined && name === null) {
        return NextResponse.json({ error: 'name must be 1–120 characters' }, { status: 400 })
      }
      const result = await materialiseCarouselSet(client, {
        workspaceId,
        brandKitId,
        ingestRunId,
        postKey,
        ...(name ? { name } : {}),
      })
      return NextResponse.json(
        {
          success: true,
          set: result.set,
          created: result.created,
          // ENG-788 — the slides the grader had switched off that came back on by joining the set.
          restored_asset_ids: result.restoredAssetIds,
        },
        { status: result.created ? 201 : 200 },
      )
    }

    // An EMPTY set is allowed: a multi-file upload makes the set first and sends each file with
    // its id, so a failed file leaves a hole, not a broken set (ENG-786).
    const assetIds = Array.isArray(body.asset_ids) ? body.asset_ids.filter(isUuid) : []
    if (!Array.isArray(body.asset_ids) || assetIds.length !== body.asset_ids.length) {
      return NextResponse.json({ error: 'asset_ids must be a list of picture ids' }, { status: 400 })
    }
    const name = body.name === undefined || body.name === null || body.name === ''
      ? defaultUploadSetName()
      : normaliseSetName(body.name)
    if (!name) return NextResponse.json({ error: 'name must be 1–120 characters' }, { status: 400 })
    const set = await createReferenceSet(client, {
      workspaceId,
      brandKitId,
      name,
      origin: 'upload',
      assetIds,
    })
    return NextResponse.json({ success: true, set, created: true }, { status: 201 })
  } catch (error) {
    return failure(error, 'POST')
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const auth = await authorise(params)
  if (!auth.ok) return auth.response
  const { client, workspaceId } = auth.actor
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const setId = body.set_id
  const action = body.action
  if (!isUuid(setId) || typeof action !== 'string') {
    return NextResponse.json({ error: 'set_id and action are required' }, { status: 400 })
  }
  try {
    let set: ReferenceSet
    let extra: Record<string, unknown> = {}
    switch (action) {
      case 'rename': {
        const name = normaliseSetName(body.name)
        if (!name) return NextResponse.json({ error: 'name must be 1–120 characters' }, { status: 400 })
        set = await renameReferenceSet(client, workspaceId, setId, name)
        break
      }
      case 'reorder': {
        const assetIds = Array.isArray(body.asset_ids) ? body.asset_ids.filter(isUuid) : []
        if (!Array.isArray(body.asset_ids) || assetIds.length !== body.asset_ids.length) {
          return NextResponse.json({ error: 'asset_ids must be a list of picture ids' }, { status: 400 })
        }
        set = await reorderReferenceSet(client, workspaceId, setId, assetIds)
        break
      }
      case 'set_role': {
        const role = body.role
        if (!isUuid(body.asset_id) || (role !== 'cover' && role !== 'closing' && role !== null)) {
          return NextResponse.json({ error: "asset_id and role ('cover' | 'closing' | null) are required" }, { status: 400 })
        }
        set = await setReferenceSetItemRole(client, workspaceId, setId, body.asset_id, role)
        break
      }
      case 'set_enabled': {
        if (!isUuid(body.asset_id) || typeof body.enabled !== 'boolean') {
          return NextResponse.json({ error: 'asset_id and a boolean enabled are required' }, { status: 400 })
        }
        const result = await setReferenceSetItemEnabled(client, workspaceId, setId, body.asset_id, body.enabled)
        set = result.set
        extra = { dropped_role: result.droppedRole }
        break
      }
      case 'remove_item': {
        if (!isUuid(body.asset_id)) return NextResponse.json({ error: 'asset_id is required' }, { status: 400 })
        set = await removeReferenceSetItem(client, workspaceId, setId, body.asset_id)
        break
      }
      case 'move_item': {
        if (!isUuid(body.asset_id) || !isUuid(body.to_set_id)) {
          return NextResponse.json({ error: 'asset_id and to_set_id are required' }, { status: 400 })
        }
        const moved = await moveReferenceSetItem(client, workspaceId, setId, body.to_set_id, body.asset_id)
        set = moved.from
        extra = { to_set: moved.to }
        break
      }
      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
    }
    return NextResponse.json({ success: true, set, ...extra })
  } catch (error) {
    return failure(error, `PATCH ${action}`)
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const auth = await authorise(params)
  if (!auth.ok) return auth.response
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  if (!isUuid(body.set_id)) return NextResponse.json({ error: 'set_id is required' }, { status: 400 })
  try {
    await deleteReferenceSet(auth.actor.client, auth.actor.workspaceId, body.set_id)
    return NextResponse.json({ success: true })
  } catch (error) {
    return failure(error, 'DELETE')
  }
}
