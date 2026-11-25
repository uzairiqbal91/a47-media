import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'
import { normalizeOwnedReferenceVideo } from '@/lib/ai/normalize-reference-video'
import { extendClipError } from '@/lib/power-studio/extend-graph'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

export const maxDuration = 120

const BUCKET = 'ai_videos'

// POST /api/v1/ai-videos/[id]/extend-source — copy one finished video into the caller's uploads
// so the usual POST /api/v1/ai-videos can send it to Seedance as the clip to extend. Nothing is charged here.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const capabilityDenial = await forbidIfExternal(serviceClient, user.id, 'own_account')
  if (capabilityDenial) return capabilityDenial
  const guestDenial = guestCheckResponse(await checkGuestGeneration(serviceClient, user.id, 'ai_video_generations', id))
  if (guestDenial) return guestDenial

  const { data: video } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, status, storage_path, storage_provider')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  if (!video) return NextResponse.json({ error: 'Video not found' }, { status: 404 })
  if (video.status !== 'completed') {
    return NextResponse.json({ error: 'Only a finished video can be extended.' }, { status: 409 })
  }
  const sourcePath = typeof video.storage_path === 'string' ? video.storage_path : ''
  if (video.storage_provider !== 'supabase' || !ownedStoragePath(user.id, sourcePath)) {
    return NextResponse.json({ error: 'This video was never saved to your library, so it cannot be extended.' }, { status: 409 })
  }

  // One copy per video: a second Extend of the same video reuses it.
  const uploadPath = `${user.id}/uploads/extend-${video.id}.mp4`
  const copied = await serviceClient.storage.from(BUCKET).copy(sourcePath, uploadPath)
  if (copied.error && !/exists/i.test(copied.error.message)) {
    console.error('[ai-videos] extend-source copy failed:', copied.error.message)
    return NextResponse.json({ error: 'Could not prepare this video.' }, { status: 500 })
  }

  try {
    const prepared = await normalizeOwnedReferenceVideo(uploadPath)
    const lengthError = extendClipError(prepared.durationSec)
    if (lengthError) return NextResponse.json({ error: lengthError }, { status: 400 })
    return NextResponse.json({ url: prepared.url, durationSec: prepared.durationSec })
  } catch (error) {
    console.error('[ai-videos] extend-source prepare failed:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not prepare this video.' }, { status: 400 })
  }
}
