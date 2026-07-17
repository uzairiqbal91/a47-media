import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { z } from 'zod'
import { SLUG_REGEX, VOICE_ID_REGEX } from '@/lib/validation/presenter-voice'

export const maxDuration = 30
export const dynamic = 'force-dynamic'

const createVoiceSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100),
  slug: z.string().regex(SLUG_REGEX, 'Slug must be 2-30 characters, lowercase letters, numbers, and hyphens only'),
  elevenlabs_voice_id: z.string().regex(VOICE_ID_REGEX, 'Invalid ElevenLabs voice ID format'),
  elevenlabs_model: z.enum(['eleven_multilingual_v2', 'eleven_flash_v2_5']),
})

export async function POST(req: NextRequest) {
  try {
    // 1. Auth check
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 2. Env var guard
    if (!process.env.ELEVENLABS_API_KEY) {
      console.error('[video-voices] ELEVENLABS_API_KEY not configured')
      return NextResponse.json({ error: 'Voice validation service unavailable' }, { status: 503 })
    }

    // 3. Parse + validate with Zod
    const body = await req.json()
    const parsed = createVoiceSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten().fieldErrors }, { status: 400 })
    }
    const { name, slug, elevenlabs_voice_id, elevenlabs_model } = parsed.data

    // 4. Slug uniqueness via service client (global, not RLS-filtered)
    const serviceClient = await createServiceClient()
    const { count } = await serviceClient
      .from('video_voices')
      .select('id', { count: 'exact', head: true })
      .eq('slug', slug)
    if (count && count > 0) {
      return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
    }

    // 5. Validate voice ID with ElevenLabs API (10s timeout)
    let sampleUrl: string | null = null
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/voices/${elevenlabs_voice_id}`, {
        headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY },
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) {
        return NextResponse.json(
          { error: 'Voice ID not found or inaccessible with platform API key' },
          { status: 400 }
        )
      }
      // Read body to extract preview_url — DO NOT return full body to client (contains account metadata)
      const voiceData = await res.json()
      sampleUrl = typeof voiceData.preview_url === 'string' ? voiceData.preview_url : null
    } catch (fetchError) {
      return NextResponse.json(
        { error: 'Could not reach ElevenLabs to validate voice ID. Please try again.' },
        { status: 502 }
      )
    }

    // 6. Insert into video_voices
    const { data, error } = await supabase.from('video_voices').insert({
      name: name.trim(),
      slug,
      elevenlabs_voice_id,
      elevenlabs_model,
      created_by: user.id,
      sample_url: sampleUrl,
    }).select('id, name, slug, elevenlabs_model, is_default, created_by, sample_url').single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'This slug is already taken' }, { status: 409 })
      }
      throw error
    }

    // NOTE: response does NOT include elevenlabs_voice_id
    return NextResponse.json({ voice: data })
  } catch (err) {
    console.error('[video-voices] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * GET /api/video-voices — the active voices this user may narrate with (system voices +
 * the user's own), as {slug, name, is_default} only.
 *
 * Voice-id security rule: the response NEVER includes `elevenlabs_voice_id` — the client picks a
 * slug; the id is resolved server-side (`/api/video-voices/[slug]/resolve`, the avatar/agent submit
 * path). Same slug→display contract the AI-Avatars picker uses.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabase
    .from('video_voices')
    .select('slug, name, is_default')
    .eq('status', 'active')
    .or(`created_by.is.null,created_by.eq.${user.id}`)
    .order('is_default', { ascending: false })
    .order('name', { ascending: true })

  if (error) {
    console.error('[video-voices] GET error:', error)
    return NextResponse.json({ error: 'Failed to list voices' }, { status: 500 })
  }

  return NextResponse.json({ voices: data ?? [] })
}
