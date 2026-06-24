import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { z } from 'zod'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_REFS_PER_SHOT = 4

const bodySchema = z.object({ referenceAssetId: z.string().regex(UUID_RE) })

/**
 * Add (POST) / remove (DELETE) a single reference→shot link — the canvas
 * drag-to-assign write path. Serialized per shot via the row-lease so concurrent
 * drags can't collide on the deferrable UNIQUE(shot_id, position). Guards mirror
 * the keyframe route (no change while generating/rendering). Any change to the
 * reference set stales the keyframe (it was conditioned on that set).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: shotId } = await params
  if (!UUID_RE.test(shotId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 })
  const { referenceAssetId } = parsed.data

  // ownership of the shot (RLS) + ownership/same-project of the reference asset
  const { data: shot } = await supabase
    .from('story_shots')
    .select('id, episode_id, story_episodes(project_id)')
    .eq('id', shotId)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  const projectId = (Array.isArray(shot.story_episodes) ? shot.story_episodes[0] : shot.story_episodes)?.project_id

  const { data: asset } = await supabase
    .from('story_reference_assets')
    .select('id, project_id')
    .eq('id', referenceAssetId)
    .eq('publisher_id', user.id)
    .single()
  if (!asset || asset.project_id !== projectId) {
    return NextResponse.json({ error: 'Reference must belong to this project' }, { status: 403 })
  }

  const serviceClient = await createServiceClient()
  const lock = await withAdvisoryLock(serviceClient, hashLockKey(`story-edge:${shotId}`), async () => {
    // re-read busy state inside the lease (keyframe route holds no shared lock)
    const { data: live } = await serviceClient
      .from('story_shots')
      .select('keyframe_status, video_status')
      .eq('id', shotId)
      .single()
    if (!live) return { status: 404 as const, body: { error: 'Shot not found' } }
    if (live.video_status === 'queued' || live.video_status === 'rendering' || live.keyframe_status === 'generating') {
      return { status: 409 as const, body: { error: 'Shot is busy — wait for the current render/keyframe to finish' } }
    }

    const { data: existing } = await serviceClient
      .from('story_shot_references')
      .select('reference_asset_id, position')
      .eq('shot_id', shotId)
    const rows = existing ?? []
    if (rows.some(r => r.reference_asset_id === referenceAssetId)) {
      return { status: 200 as const, body: { ok: true, alreadyLinked: true } } // idempotent
    }
    if (rows.length >= MAX_REFS_PER_SHOT) {
      return { status: 422 as const, body: { error: `A shot can use at most ${MAX_REFS_PER_SHOT} references` } }
    }
    // lowest free position 1..4 from committed rows
    const used = new Set(rows.map(r => r.position))
    let position = 1
    while (used.has(position) && position <= MAX_REFS_PER_SHOT) position++

    const { error: insertError } = await serviceClient
      .from('story_shot_references')
      .insert({ shot_id: shotId, reference_asset_id: referenceAssetId, position })
    if (insertError) {
      console.error('[story-studio] edge add failed:', insertError)
      return { status: 500 as const, body: { error: 'Failed to attach reference' } }
    }
    // staleness: a keyframe AND its motion board were conditioned on the old ref set
    await staleKeyframeIfMaterialized(serviceClient, shotId)
    await clearMotionBoardIfMaterialized(serviceClient, shotId)
    return { status: 201 as const, body: { ok: true, position } }
  })

  if (!lock.acquired) return NextResponse.json({ error: 'Busy — retry shortly', retryable: true }, { status: 409 })
  return NextResponse.json(lock.result.body, { status: lock.result.status })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: shotId } = await params
  if (!UUID_RE.test(shotId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 })

  const { data: shot } = await supabase
    .from('story_shots')
    .select('id, keyframe_status, video_status')
    .eq('id', shotId)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  if (shot.video_status === 'queued' || shot.video_status === 'rendering' || shot.keyframe_status === 'generating') {
    return NextResponse.json({ error: 'Shot is busy — wait for the current render/keyframe to finish' }, { status: 409 })
  }

  // detach only the join row (RLS allows DELETE via shot ownership); never deletes the asset
  const { error } = await supabase
    .from('story_shot_references')
    .delete()
    .eq('shot_id', shotId)
    .eq('reference_asset_id', parsed.data.referenceAssetId)
  if (error) {
    console.error('[story-studio] edge remove failed:', error)
    return NextResponse.json({ error: 'Failed to detach reference' }, { status: 500 })
  }
  const serviceClient = await createServiceClient()
  await staleKeyframeIfMaterialized(serviceClient, shotId)
  await clearMotionBoardIfMaterialized(serviceClient, shotId)
  return NextResponse.json({ ok: true })
}

/** A keyframe is conditioned on its reference set; changing the set stales it. */
async function staleKeyframeIfMaterialized(serviceClient: Awaited<ReturnType<typeof createServiceClient>>, shotId: string) {
  await serviceClient
    .from('story_shots')
    .update({ stale: true })
    .eq('id', shotId)
    .in('keyframe_status', ['ready', 'approved'])
}

/** The motion board is conditioned on the same reference set + keyframe; reset it
 *  (to 'none', nulling the asset) so a stale board isn't reused at render and the UI
 *  offers a fresh Generate. No-op when there's no board. */
async function clearMotionBoardIfMaterialized(serviceClient: Awaited<ReturnType<typeof createServiceClient>>, shotId: string) {
  await serviceClient
    .from('story_shots')
    .update({ motion_board_url: null, motion_board_path: null, motion_board_status: 'none' })
    .eq('id', shotId)
    .neq('motion_board_status', 'none')
}
