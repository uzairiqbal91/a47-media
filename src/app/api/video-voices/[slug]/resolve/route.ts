import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { SLUG_REGEX } from '@/lib/validation/presenter-voice'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    // 1. Auth check
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // 2. Validate slug format
    const { slug } = await params
    if (!SLUG_REGEX.test(slug)) {
      return NextResponse.json({ error: 'Invalid slug' }, { status: 400 })
    }

    // 3. Fetch voice ID via service client (bypasses RLS) but scope to
    //    system defaults (created_by IS NULL) or caller-owned rows only.
    //    Without this filter any authenticated user could resolve any
    //    other user's ElevenLabs voice ID by iterating slugs.
    const serviceClient = await createServiceClient()
    const { data, error } = await serviceClient
      .from('video_voices')
      .select('elevenlabs_voice_id')
      .eq('slug', slug)
      .eq('status', 'active')
      .or(`created_by.is.null,created_by.eq.${user.id}`)
      .maybeSingle()

    if (error || !data) {
      return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
    }

    // 4. Return only the voice ID (minimal exposure)
    return new NextResponse(
      JSON.stringify({ voiceId: data.elevenlabs_voice_id }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'private, no-store',
        },
      }
    )
  } catch (err) {
    console.error('[video-voices/resolve] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
