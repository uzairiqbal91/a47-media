import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveReelStatus,
  REEL_VO_BUCKET,
  type AvatarStatusRow,
  type BrollStatusRow,
} from '@/lib/reel/submit-reel'

export const maxDuration = 30

// GET /api/reels/[id] — owner-scoped status. Computes readiness from the referenced
// presenter + b-roll rows (permanent urls off the gen rows) and persists terminal
// transitions with a CAS that claims only from a non-terminal status.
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

  // ---- fetch the referenced asset rows (read the PERMANENT url off each gen row) ----
  let avatarRow: AvatarStatusRow | null = null
  if (reel.reel_format === 'ugc_ad' && reel.avatar_generation_id) {
    const { data } = await serviceClient
      .from('ai_avatar_generations')
      .select('status, reupload_status, video_url')
      .eq('id', reel.avatar_generation_id)
      .maybeSingle()
    avatarRow = (data as AvatarStatusRow | null) ?? null
  }

  const brollGenerationIds: string[] = Array.isArray(reel.broll_generation_ids) ? reel.broll_generation_ids : []
  let brollRows: BrollStatusRow[] = []
  if (brollGenerationIds.length) {
    const { data } = await serviceClient
      .from('ai_video_generations')
      .select('id, status, reupload_status, video_url')
      .in('id', brollGenerationIds)
    brollRows = (data as BrollStatusRow[] | null) ?? []
  }

  const resolved = resolveReelStatus({
    reel, avatarRow, brollRows, brollGenerationIds,
    brollIdsWritten: reel.broll_generation_ids !== null,
  })
  const assets = {
    presenterUrl: resolved.presenterUrl,
    brollUrls: resolved.brollUrls,
    voiceUrl: resolveVoiceUrl(serviceClient, reel.voice_audio_path as string | null),
    // Progressive-preview signal: per-recorded-clip state + the plan's expected b-roll count.
    brollClips: resolved.brollClips,
    expectedBrollCount: resolved.expectedBrollCount,
  }

  // ---- persist a terminal transition (CAS: claim only from a non-terminal status) ----
  // A reel that is already terminal simply doesn't match the filter, so this no-ops.
  if (resolved.status === 'ready' || resolved.status === 'failed') {
    const { data: claimed } = await serviceClient
      .from('ugc_reels')
      .update({
        status: resolved.status,
        warnings: resolved.warnings,
        completed_at: new Date().toISOString(),
        ...(resolved.adjustedSpec ? { reel_spec: resolved.adjustedSpec } : {}),
      })
      .eq('id', reel.id)
      .in('status', ['deriving', 'generating_assets'])
      .select('*')
      .maybeSingle()

    return NextResponse.json({ reel: claimed ?? reel, assets, warnings: resolved.warnings })
  }

  return NextResponse.json({ reel, assets, warnings: resolved.warnings })
}

function resolveVoiceUrl(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
  voiceAudioPath: string | null,
): string | null {
  if (!voiceAudioPath) return null
  return serviceClient.storage.from(REEL_VO_BUCKET).getPublicUrl(voiceAudioPath).data.publicUrl
}
