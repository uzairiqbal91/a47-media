import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  isAvatarStudioEnabled,
  MAX_HEYGEN_CONCURRENT,
} from '@/lib/ai/ai-avatar-models'
import { submitAvatarGeneration, AvatarSubmitError } from '@/lib/ai/avatar-submit'

// TTS + HeyGen asset upload + submit happen inline before returning 202.
export const maxDuration = 300

// GET /api/ai-avatars — paginated history for the current user
export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const PAGE_SIZE = 50
  const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get('offset') ?? '0', 10) || 0)

  const { data, count } = await supabase
    .from('ai_avatar_generations')
    .select('*', { count: 'exact' })
    .eq('publisher_id', user.id)
    .order('created_at', { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1)

  const total = count ?? 0
  return NextResponse.json({
    avatars: data ?? [],
    hasMore: offset + PAGE_SIZE < total,
    total,
    maxConcurrent: MAX_HEYGEN_CONCURRENT,
  })
}

// POST /api/ai-avatars — script → talking-avatar video.
// All validation + TTS + credit + HeyGen-submit logic lives in the shared
// submitAvatarGeneration() pipeline (reused by the agent's generate_avatar tool).
export async function POST(req: NextRequest) {
  if (!isAvatarStudioEnabled()) {
    return NextResponse.json({ error: 'AI Avatars is temporarily unavailable' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { avatarSource?: string; presetId?: string; portraitUrl?: string; uploadPath?: string; script?: string; voiceSlug?: string; consent?: boolean }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()

  try {
    const result = await submitAvatarGeneration(serviceClient, user.id, {
      avatarSource:
        body.avatarSource === 'generated' ? 'generated'
        : body.avatarSource === 'upload' ? 'upload'
        : 'preset',
      presetId: body.presetId,
      portraitUrl: body.portraitUrl,
      uploadPath: body.uploadPath,
      script: body.script,
      voiceSlug: body.voiceSlug,
      consent: body.consent,
    })
    return NextResponse.json(result, { status: 202 })
  } catch (err) {
    if (err instanceof AvatarSubmitError) {
      return NextResponse.json({ error: err.message, ...(err.extra ?? {}) }, { status: err.status })
    }
    console.error('[ai-avatars] unexpected submit error:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Avatar generation failed' }, { status: 502 })
  }
}
