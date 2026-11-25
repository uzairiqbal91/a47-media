import { NextRequest, NextResponse } from 'next/server'
import {
  EXTEND_TEMPLATE_ID,
  applyExtendBoard,
  buildExtendGraph,
  extendClipError,
  isExtendLength,
  parseExtendPositions,
} from '@/lib/power-studio/extend-graph'
import { parseGraphStateInput } from '@/lib/power-studio/graph-state'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  AI_VIDEO_BUCKET,
  studioPublicObjectUrl,
  videoObjectPathForSign,
} from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'

export const maxDuration = 30

const MAX_PROJECTS_PER_USER = parseInt(process.env.MAX_POWER_STUDIO_PROJECTS ?? '50', 10) || 50
const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function clipDuration(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * Copy a finished clip the person owns into their uploads folder, then save
 * a Power Studio project with that clip already wired into Seedance.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  const body = (await request.json().catch(() => null)) as {
    generationId?: unknown
    addedSeconds?: unknown
    prompt?: unknown
    positions?: unknown
    graph?: unknown
  } | null
  const generationId = typeof body?.generationId === 'string' ? body.generationId : ''
  const addedSeconds = body?.addedSeconds
  if (!GENERATION_ID.test(generationId)) {
    return NextResponse.json({ error: 'Pick a finished clip to extend.' }, { status: 400 })
  }
  if (!isExtendLength(addedSeconds)) {
    return NextResponse.json({ error: 'Extend adds 5 or 10 seconds.' }, { status: 400 })
  }

  const { data: row, error } = await supabase
    .from('ai_video_generations')
    .select('id, publisher_id, status, duration_sec, storage_path, storage_provider, video_url')
    .eq('id', generationId)
    .eq('publisher_id', user.id)
    .maybeSingle()

  if (error) {
    console.error('[power-studio] extend canvas lookup failed', error.message)
    return NextResponse.json({ error: 'Could not load that clip.' }, { status: 500 })
  }
  if (!row || row.status !== 'completed') {
    return NextResponse.json({ error: 'That clip is not ready to extend.' }, { status: 404 })
  }

  const durationSec = clipDuration(row.duration_sec)
  const clipError = extendClipError(durationSec)
  if (clipError || durationSec == null) {
    return NextResponse.json(
      { error: clipError ?? 'This clip has no length on file, so it cannot be extended.' },
      { status: 400 },
    )
  }

  const guestDenial = guestCheckResponse(await checkGuestGeneration(await createServiceClient(), user.id, 'ai_video_generations', row.id))
  if (guestDenial) return guestDenial
  const sourcePath = videoObjectPathForSign(row)
  if (!sourcePath) {
    return NextResponse.json({ error: 'This clip is not stored where we can attach it.' }, { status: 400 })
  }

  const destPath = sourcePath.includes('/uploads/')
    ? sourcePath
    : `${user.id}/uploads/extend-${row.id}.mp4`

  if (destPath !== sourcePath) {
    const service = await createServiceClient()
    const bucket = service.storage.from(AI_VIDEO_BUCKET)
    const copied = await bucket.copy(sourcePath, destPath)
    if (copied.error) {
      const existing = await bucket.info(destPath)
      if (existing.error || !existing.data) {
        console.error('[power-studio] extend canvas copy failed', copied.error.message)
        return NextResponse.json({ error: 'Could not attach this clip.' }, { status: 500 })
      }
    }
  }

  const { count } = await supabase
    .from('power_studio_projects')
    .select('id', { count: 'exact', head: true })
    .eq('publisher_id', user.id)
  if ((count ?? 0) >= MAX_PROJECTS_PER_USER) {
    return NextResponse.json(
      { error: `Project limit reached (${MAX_PROJECTS_PER_USER}). Delete an old project first.` },
      { status: 429 },
    )
  }

  const clip = {
    clipUrl: studioPublicObjectUrl(AI_VIDEO_BUCKET, destPath),
    durationSec,
    generationId: row.id,
    addedSeconds,
    prompt: body?.prompt,
    positions: parseExtendPositions(body?.positions),
  }
  let graphState = buildExtendGraph(clip)
  if (body?.graph != null) {
    const parsed = parseGraphStateInput(body.graph)
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status })
    }
    graphState = applyExtendBoard(parsed.state, clip)
  }

  const { data: project, error: insertError } = await supabase
    .from('power_studio_projects')
    .insert({
      publisher_id: user.id,
      name: `Extend +${addedSeconds}`,
      template_id: EXTEND_TEMPLATE_ID,
      graph_state: graphState,
    })
    .select('id, name, template_id, created_at, updated_at')
    .single()

  if (insertError || !project) {
    console.error('[power-studio] extend canvas create failed', insertError)
    return NextResponse.json({ error: 'Failed to create project' }, { status: 500 })
  }

  return NextResponse.json(
    {
      project: {
        id: project.id,
        name: project.name,
        templateId: project.template_id,
        createdAt: project.created_at,
        updatedAt: project.updated_at,
      },
    },
    { status: 201 },
  )
}
