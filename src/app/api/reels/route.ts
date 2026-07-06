import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getTrackById, REEL_FORMATS, type ReelSpec } from '@/lib/ai/reel/reel-models'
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

// Capped at 900 to match the HeyGen avatar's hard DB limit (ai_avatar_generations.script
// CHECK char_length BETWEEN 1 AND 900). A ugc_ad script > 900 would pass here but fail the
// avatar insert → the whole reel fails. 900 chars ≈ ~60s of speech, right for a short reel.
const MAX_SCRIPT_CHARS = 900
const PAGE_SIZE = 50

const bodySchema = z.object({
  reelFormat: z.enum(REEL_FORMATS as unknown as [string, ...string[]]),
  script: z.string().trim().min(1, 'A script is required').max(MAX_SCRIPT_CHARS),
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

  // avatarSource is REQUIRED for ugc_ad; ignored for faceless.
  if (reelFormat === 'ugc_ad' && !body.avatarSource) {
    return NextResponse.json({ error: 'An avatar source is required' }, { status: 400 })
  }

  // Validate the music track (closed catalog) when supplied.
  if (body.musicTrackId && !getTrackById(body.musicTrackId)) {
    return NextResponse.json({ error: 'Unknown music track' }, { status: 400 })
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
