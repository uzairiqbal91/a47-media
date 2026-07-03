import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { buildReelHandover } from '@/lib/reel/build-reel-handover'
import { REEL_VO_BUCKET } from '@/lib/reel/submit-reel'
import { getTrackById, REEL_MUSIC_BUCKET, type ReelSpec } from '@/lib/ai/reel/reel-models'

export const maxDuration = 30

// GET /api/reels/[id]/handover — owner-scoped. Emits the markdown assembly prompt the
// user runs locally (Claude Code / Codex + ffmpeg). 409 until the reel is `ready`;
// embeds only the PERMANENT Supabase urls read off each gen row (never provider CDN urls).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const { data: reel, error } = await serviceClient
    .from('ugc_reels')
    .select('*')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()
  if (error || !reel) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (reel.status !== 'ready') {
    return NextResponse.json({ error: 'Reel is not ready yet', status: reel.status }, { status: 409 })
  }

  // --- presenter (ugc_ad) or voiceover (faceless) master source ---
  let presenterVideoUrl: string | undefined
  let voiceAudioUrl: string | undefined
  if (reel.reel_format === 'ugc_ad' && reel.avatar_generation_id) {
    const { data: avatar } = await serviceClient
      .from('ai_avatar_generations')
      .select('video_url')
      .eq('id', reel.avatar_generation_id)
      .maybeSingle()
    presenterVideoUrl = avatar?.video_url ?? undefined
  } else if (reel.reel_format === 'faceless' && reel.voice_audio_path) {
    const { data } = serviceClient.storage.from(REEL_VO_BUCKET).getPublicUrl(reel.voice_audio_path)
    voiceAudioUrl = data.publicUrl
  }

  // --- b-roll clip urls, in broll_generation_ids order (permanent urls off the gen rows) ---
  const brollIds: string[] = reel.broll_generation_ids ?? []
  const brollClipUrls: string[] = []
  if (brollIds.length > 0) {
    const { data: clips } = await serviceClient
      .from('ai_video_generations')
      .select('id, video_url')
      .in('id', brollIds)
    const urlById = new Map((clips ?? []).map(c => [c.id as string, c.video_url as string | null]))
    for (const clipId of brollIds) {
      const url = urlById.get(clipId)
      if (url) brollClipUrls.push(url) // drop clips that failed / have no permanent url
    }
  }

  // --- music ---
  let musicUrl: string | undefined
  const track = reel.music_track_id ? getTrackById(reel.music_track_id) : undefined
  if (track) {
    const { data } = serviceClient.storage.from(REEL_MUSIC_BUCKET).getPublicUrl(track.path)
    musicUrl = data.publicUrl
  }

  const markdown = buildReelHandover({
    reelFormat: reel.reel_format,
    reelSpec: reel.reel_spec as ReelSpec,
    presenterVideoUrl,
    voiceAudioUrl,
    brollClipUrls,
    musicUrl,
    aspectRatio: reel.aspect_ratio ?? '9:16',
  })

  return new NextResponse(markdown, {
    status: 200,
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  })
}
