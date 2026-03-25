import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { extractKeyframes } from '@/lib/ai/extract-keyframes'
import { callOpenRouterVision, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'

export const maxDuration = 60

// Supabase storage prefix for user-uploaded videos
const SUPABASE_VIDEO_PREFIX = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`

const ANALYSIS_PROMPT = `Analyze these keyframes from a generated AI video. Describe concisely:
1. Main subjects and their appearance
2. Actions and motion (what's happening between frames)
3. Camera angle and movement
4. Visual style, colors, lighting
5. Any artifacts or quality issues

Be concise (3-5 sentences). Focus on what's visually present, not interpretation.`

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const { video_url } = body as Record<string, unknown>

  if (!video_url || typeof video_url !== 'string') {
    return NextResponse.json({ error: 'video_url is required' }, { status: 400 })
  }

  // SSRF protection: only allow Supabase storage URLs or allowlisted video CDN hosts
  if (!video_url.startsWith(SUPABASE_VIDEO_PREFIX) && !isAllowedVideoUrl(video_url)) {
    return NextResponse.json({ error: 'Invalid video URL' }, { status: 400 })
  }

  try {
    // Extract keyframes from video
    const base64Frames = await extractKeyframes(video_url)

    // Send to Gemini Flash for visual analysis
    const analysis = await callOpenRouterVision(
      ANALYSIS_PROMPT,
      base64Frames.map(b64 => ({ base64: b64, mimeType: 'image/jpeg' })),
      'Describe what you see in these video keyframes.',
      {
        model: GEMINI_FLASH_MODEL,
        temperature: 0.3,
        maxTokens: 1024,
        timeout: 30_000,
      }
    )

    return NextResponse.json({ analysis })
  } catch (error) {
    console.error('[Analyze Video] Error:', error)
    return NextResponse.json(
      { error: 'Failed to analyze video' },
      { status: 500 }
    )
  }
}
