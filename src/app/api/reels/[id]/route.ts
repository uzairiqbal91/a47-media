import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveReelStatus,
  REEL_VO_BUCKET,
  type AvatarStatusRow,
  type BrollStatusRow,
} from '@/lib/reel/submit-reel'
import type { PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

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

  // Paper-explainer has its OWN status flow (cutsheet cuts, not A/B-roll segments, + the
  // awaiting_review gate). Resolve it separately — the UGC resolveReelStatus would flash it ready
  // (no `segments`) and applyBrollFallback would crash on a `cuts` spec. Returns early.
  if (reel.reel_format === 'paper_explainer') {
    return paperStatusResponse(reel, serviceClient)
  }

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

  const brollGenerationIds: (string | null)[] = Array.isArray(reel.broll_generation_ids) ? reel.broll_generation_ids : []
  // Null slots (submit-failed clips) have no gen row — filter them before the .in() lookup, but
  // keep them in brollGenerationIds so resolveReelStatus preserves index↔segment alignment.
  const brollLookupIds = brollGenerationIds.filter((x): x is string => !!x)
  let brollRows: BrollStatusRow[] = []
  if (brollLookupIds.length) {
    const { data } = await serviceClient
      .from('ai_video_generations')
      .select('id, status, reupload_status, video_url')
      .in('id', brollLookupIds)
    brollRows = (data as BrollStatusRow[] | null) ?? []
  }

  const resolved = resolveReelStatus({ reel, avatarRow, brollRows, brollGenerationIds })
  const assets = {
    presenterUrl: resolved.presenterUrl,
    brollUrls: resolved.brollUrls,
    voiceUrl: resolveVoiceUrl(serviceClient, reel.voice_audio_path as string | null),
    // Progressive-preview signal: per-recorded-clip state + the plan's expected b-roll count.
    brollClips: resolved.brollClips,
    expectedBrollCount: resolved.expectedBrollCount,
  }

  // ---- persist a terminal transition (CAS) ----
  // Claim ONLY from 'generating_assets' — a reel still 'deriving' is mid-build (processReelGeneration
  // hasn't finished submitting assets), so a poll must never flip it terminal (its own catch handles
  // deriving→failed). This is the second layer guarding against a premature 'ready'.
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
      .eq('status', 'generating_assets')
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

/**
 * Paper-explainer status resolution — cutsheet cuts + the awaiting_review gate, isolated from the
 * UGC resolver. `ready` ONLY when we're past approval (stills exist + status generating_assets)
 * and no Seedance clip is still pending — resolved EXPLICITLY, not via broll_generation_ids !== null
 * (that column defaults to '{}'). Never touches deriving/awaiting_review/failed (CAS gated on
 * generating_assets). Returns the contact-sheet cuts + per-clip states for the UI.
 */
async function paperStatusResponse(
  reel: Record<string, unknown>,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
): Promise<NextResponse> {
  const spec = reel.reel_spec as PaperCutSheet | null
  const cuts = spec?.cuts ?? []
  const clipIds = Array.isArray(reel.broll_generation_ids) ? (reel.broll_generation_ids as string[]) : []

  let clipRows: BrollStatusRow[] = []
  if (clipIds.length) {
    const { data } = await serviceClient
      .from('ai_video_generations')
      .select('id, status, reupload_status, video_url')
      .in('id', clipIds)
    clipRows = (data as BrollStatusRow[] | null) ?? []
  }
  const rowById = new Map(clipRows.map((r) => [r.id, r]))

  // Post-approve (generating_assets) means generatePaperClips has already run, so every seedance
  // cut that was going to get a clip has a clipGenerationId. A cut still lacking one here never
  // submitted a clip (its still failed, or the clip submit failed) — that is TERMINAL, not
  // pending. Treating it as 'pending' would keep `anyPending` true forever and the reel could
  // never resolve `ready` (the handover falls back to the still for such a cut). Pre-approve, a
  // clip-less seedance cut simply hasn't started yet → 'pending' (the ready CAS is gated off
  // anyway), so only the post-approve phase collapses a missing clip to terminal.
  const isPostApprovePhase = reel.status === 'generating_assets'

  const clips = cuts.filter((c) => c.tier === 'seedance').map((c) => {
    const row = c.clipGenerationId ? rowById.get(c.clipGenerationId) : undefined
    const state: 'ready' | 'pending' | 'failed' = !c.clipGenerationId
      ? (isPostApprovePhase ? 'failed' : 'pending')
      : !row ? 'pending'
      : (row.status === 'failed' || row.status === 'cancelled') ? 'failed'
      : (row.status === 'completed' && row.reupload_status === 'completed') ? 'ready'
      : 'pending'
    return { cutId: c.id, state, url: state === 'ready' ? (row?.video_url ?? null) : null }
  })

  const postApprove = isPostApprovePhase && cuts.some((c) => !!c.stillUrl)
  const anyPending = clips.some((c) => c.state === 'pending')
  let out = reel
  if (postApprove && !anyPending) {
    const { data: claimed } = await serviceClient
      .from('ugc_reels')
      .update({ status: 'ready', completed_at: new Date().toISOString() })
      .eq('id', reel.id as string)
      .eq('status', 'generating_assets')
      .select('*')
      .maybeSingle()
    out = claimed ?? reel
  }

  const contactSheet = cuts.map((c) => ({
    cutId: c.id, tier: c.tier, style: c.style, startS: c.startS, endS: c.endS,
    stillUrl: c.stillUrl ?? null, onScreenText: c.onScreenText, voText: c.voText,
  }))
  return NextResponse.json({ reel: out, paper: { cuts: contactSheet, clips } })
}
