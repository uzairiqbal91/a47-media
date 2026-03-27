import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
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

  const { video_url, frames } = body as Record<string, unknown>

  // Accept either client-side frames (base64 array) or video_url for server extraction
  const filteredFrames = Array.isArray(frames) ? frames.filter((f): f is string => typeof f === 'string') : []
  const base64Frames = filteredFrames.length > 0 ? filteredFrames : null

  if (!base64Frames && (!video_url || typeof video_url !== 'string')) {
    return NextResponse.json({ error: 'video_url or frames[] is required' }, { status: 400 })
  }

  if (video_url && typeof video_url === 'string') {
    // SSRF protection: only allow Supabase storage URLs or allowlisted video CDN hosts
    if (!video_url.startsWith(SUPABASE_VIDEO_PREFIX) && !isAllowedVideoUrl(video_url)) {
      return NextResponse.json({ error: 'Invalid video URL' }, { status: 400 })
    }
  }

  try {
    let imagesToAnalyze: Array<{ base64: string; mimeType: string }>

    if (base64Frames && base64Frames.length > 0) {
      // Use client-provided frames (no ffmpeg needed)
      // Validate: max 500KB decoded per frame (~667KB base64), must start with JPEG SOI marker
      const MAX_FRAME_B64_LENGTH = 667_000
      for (const b64 of base64Frames) {
        if (b64.length > MAX_FRAME_B64_LENGTH) {
          return NextResponse.json({ error: 'Frame too large (max 500KB per frame)' }, { status: 400 })
        }
        if (!b64.startsWith('/9j/')) {
          return NextResponse.json({ error: 'Invalid frame format (JPEG required)' }, { status: 400 })
        }
      }
      imagesToAnalyze = base64Frames.slice(0, 4).map(b64 => ({
        base64: b64,
        mimeType: 'image/jpeg',
      }))
    } else {
      // Fallback: extract keyframes server-side (requires ffmpeg)
      const { extractKeyframes } = await import('@/lib/ai/extract-keyframes')
      const extracted = await extractKeyframes(video_url as string)
      imagesToAnalyze = extracted.map(b64 => ({ base64: b64, mimeType: 'image/jpeg' }))
    }

    const analysis = await callOpenRouterVision(
      ANALYSIS_PROMPT,
      imagesToAnalyze,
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
