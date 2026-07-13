import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getTrackById, REEL_FORMATS, maxScriptChars, type ReelSpec } from '@/lib/ai/reel/reel-models'
import { isAllowedImageHost } from '@/lib/ai/ai-image-models'
import { assertValidReelSpec } from '@/lib/ai/reel/reel-spec-core'
import {
  createReelPending,
  processReelGeneration,
  ReelInFlightError,
  ReelSubmitError,
} from '@/lib/reel/submit-reel'
import { AvatarSubmitError } from '@/lib/ai/avatar-submit'

// Row insert returns 202 immediately; spec derivation + presenter/VO + b-roll run in after().
export const maxDuration = 300

// The script cap is format-aware (maxScriptChars): ugc_ad = 900 (the HeyGen avatar's hard DB
// limit — the presenter speaks the whole script), faceless = 3000 (ElevenLabs TTS, no avatar
// limit). The zod schema uses the widest cap as a sane upper bound; the exact per-format cap
// is enforced after we know the reelFormat (below).
const HARD_MAX_SCRIPT_CHARS = 3000
const PAGE_SIZE = 50

// This endpoint only handles the shared UGC submit path (ugc_ad + faceless). The
// paper_explainer format has its own front door (POST /api/reels/paper-explainer) and a
// different reel_spec shape (PaperCutSheet, not ReelSpec) — accepting it here would create a
// format/spec-mismatched row that spends b-roll credits yet can never resolve `ready`.
const UGC_SUBMIT_FORMATS = REEL_FORMATS.filter((f) => f !== 'paper_explainer')

const bodySchema = z.object({
  reelFormat: z.enum(UGC_SUBMIT_FORMATS as unknown as [string, ...string[]]),
  script: z.string().trim().min(1, 'A script is required').max(HARD_MAX_SCRIPT_CHARS),
  voiceSlug: z.string().trim().min(1, 'A voice is required'),
  musicTrackId: z.string().trim().optional(),
  avatarSource: z.enum(['preset', 'generated', 'upload']).optional(),
  presetId: z.string().trim().optional(),
  portraitUrl: z.string().trim().optional(),
  uploadPath: z.string().trim().optional(),
  consent: z.boolean().optional(),
  // Optional real product image (public URL from POST /api/reels/upload-product). When
  // set, b-roll animates this image instead of AI-generating keyframes from text.
  productImageUrl: z.string().url().optional(),
  // Optional reviewed brief plan (R7) — validated server-side below; skips deriveReelSpec.
  reelSpec: z.unknown().optional(),
})

// GET /api/reels — paginated reel history for the current user
export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get('offset') ?? '0', 10) || 0)

  const { data, count } = await supabase
    .from('ugc_reels')
    .select('*', { count: 'exact' })
    .eq('publisher_id', user.id)
    .order('created_at', { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1)

  const total = count ?? 0
  return NextResponse.json({
    reels: data ?? [],
    hasMore: offset + PAGE_SIZE < total,
    total,
  })
}

// POST /api/reels — create a reel (derive spec + presenter/VO + b-roll)
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }
  const body = parsed.data
  const reelFormat = body.reelFormat as 'ugc_ad' | 'faceless'

  // Enforce the per-format script cap now that we know the format (ugc_ad 900 / faceless 3000).
  const scriptCap = maxScriptChars(reelFormat)
  if (body.script.length > scriptCap) {
    return NextResponse.json({ error: `That script is too long for a ${reelFormat === 'ugc_ad' ? 'presenter' : 'faceless'} reel (max ${scriptCap} characters)` }, { status: 400 })
  }

  // avatarSource is REQUIRED for ugc_ad; ignored for faceless.
  if (reelFormat === 'ugc_ad' && !body.avatarSource) {
    return NextResponse.json({ error: 'An avatar source is required' }, { status: 400 })
  }

  // Validate the music track (closed catalog) when supplied.
  if (body.musicTrackId && !getTrackById(body.musicTrackId)) {
    return NextResponse.json({ error: 'Unknown music track' }, { status: 400 })
  }

  // A supplied product image must be an owned upload (Supabase storage host) — it is handed to
  // the video provider as the b-roll keyframe, so an arbitrary client URL would let a caller
  // point the provider's fetcher anywhere. Mirrors isValidFrameUrl in the AI-video routes.
  if (body.productImageUrl && !isAllowedImageHost(body.productImageUrl)) {
    return NextResponse.json({ error: 'Product image must be uploaded via the reel uploader' }, { status: 400 })
  }

  // Validate a supplied brief plan server-side BEFORE spending anything (never trust the
  // client's spec). A malformed spec is a 400, not a background failure.
  let reelSpec: ReelSpec | undefined
  if (body.reelSpec !== undefined) {
    try {
      reelSpec = assertValidReelSpec(body.reelSpec, reelFormat)
    } catch {
      return NextResponse.json({ error: 'Invalid reel plan' }, { status: 400 })
    }
  }

  const serviceClient = await createServiceClient()

  const reelInput = {
    userId: user.id,
    reelFormat,
    script: body.script,
    voiceSlug: body.voiceSlug,
    musicTrackId: body.musicTrackId ?? null,
    avatarSource: body.avatarSource,
    presetId: body.presetId,
    portraitUrl: body.portraitUrl,
    uploadPath: body.uploadPath,
    consent: body.consent,
    productImageUrl: body.productImageUrl,
    reelSpec,
    serviceClient,
  }

  try {
    // Fast: claim the in-flight guard + insert the pending row, then respond 202.
    const { id } = await createReelPending(reelInput)
    // Heavy work (derive + presenter/VO + b-roll) runs in the background; guard released in its finally.
    after(async () => {
      await processReelGeneration(id, reelInput)
    })
    return NextResponse.json({ id }, { status: 202 })
  } catch (err) {
    if (err instanceof ReelInFlightError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof AvatarSubmitError || err instanceof ReelSubmitError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('[reels] submit failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Reel generation failed' }, { status: 500 })
  }
}
