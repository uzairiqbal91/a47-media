import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { buildReelHandover } from '@/lib/reel/build-reel-handover'
import { buildPaperHandover } from '@/lib/reel/build-paper-handover'
import { REEL_VO_BUCKET } from '@/lib/reel/submit-reel'
import { getTrackById, REEL_MUSIC_BUCKET, type ReelSpec } from '@/lib/ai/reel/reel-models'
import type { PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

// Light work (a few Supabase selects + getPublicUrl, no provider calls) — 30s matches the sibling
// status route and makes the intended budget explicit rather than a platform default.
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

  // Paper-explainer emits a different recipe (text cards + Ken-Burns + decimated clips + EDL mux).
  if (reel.reel_format === 'paper_explainer') {
    return paperHandoverResponse(reel, serviceClient)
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
  const brollIds: (string | null)[] = reel.broll_generation_ids ?? []
  const brollLookupIds = brollIds.filter((x): x is string => !!x)
  let brollClipUrls: (string | null)[] = []
  if (brollLookupIds.length > 0) {
    const { data: clips } = await serviceClient
      .from('ai_video_generations')
      .select('id, video_url')
      .in('id', brollLookupIds)
    const urlById = new Map((clips ?? []).map(c => [c.id as string, c.video_url as string | null]))
    if (reel.reel_format === 'faceless') {
      // Faceless KEEPS a failed b-roll segment (hold-frame), so reel_spec still has all N segments —
      // keep brollClipUrls 1:1 with them (null where the clip failed to submit/render) so the
      // builder's hold-frame fallback lands on the RIGHT segment. Compacting would shift every
      // later clip onto the wrong VO span.
      brollClipUrls = brollIds.map(id => (id ? (urlById.get(id) ?? null) : null))
    } else {
      // ugc_ad DROPS a failed span (the persisted adjustedSpec removed it), so the surviving ready
      // urls already align 1:1 with the adjusted spec's remaining b-roll segments — compact.
      for (const id of brollIds) {
        if (!id) continue
        const url = urlById.get(id)
        if (url) brollClipUrls.push(url)
      }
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

/** Build the paper-explainer handover markdown from the stored cutsheet + permanent still/clip/VO urls. */
async function paperHandoverResponse(
  reel: Record<string, unknown>,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
): Promise<NextResponse> {
  const spec = reel.reel_spec as PaperCutSheet | null
  if (!spec || !reel.voice_audio_path) {
    return NextResponse.json({ error: 'Paper explainer is missing its cutsheet or voiceover' }, { status: 409 })
  }

  const stillsByCutId: Record<string, string> = {}
  for (const c of spec.cuts) if (c.stillUrl) stillsByCutId[c.id] = c.stillUrl

  const clipIds = Array.isArray(reel.broll_generation_ids) ? (reel.broll_generation_ids as string[]) : []
  const clipsByCutId: Record<string, string> = {}
  if (clipIds.length) {
    const { data } = await serviceClient.from('ai_video_generations').select('id, video_url').in('id', clipIds)
    const urlByGenId = new Map((data ?? []).map((r) => [r.id as string, r.video_url as string | null]))
    for (const c of spec.cuts) {
      if (c.tier === 'seedance' && c.clipGenerationId) {
        const url = urlByGenId.get(c.clipGenerationId)
        if (url) clipsByCutId[c.id] = url
      }
    }
  }

  const voUrl = serviceClient.storage.from(REEL_VO_BUCKET).getPublicUrl(reel.voice_audio_path as string).data.publicUrl
  const markdown = buildPaperHandover({ cutSheet: spec, stillsByCutId, clipsByCutId, voUrl })
  return new NextResponse(markdown, { status: 200, headers: { 'Content-Type': 'text/markdown; charset=utf-8' } })
}
