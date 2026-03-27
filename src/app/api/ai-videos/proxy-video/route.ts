/**
 * Lightweight video proxy for frame capture.
 *
 * Problem: BytePlus CDN videos lack CORS headers, so client-side canvas
 * capture fails (tainted canvas). This endpoint fetches the video
 * server-side and streams it back as same-origin, enabling frame capture.
 *
 * Only fetches the first ~2MB (Range header) — enough for first keyframe.
 * SSRF-protected: only allows known video CDN hosts.
 * Auth-protected: requires logged-in user.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'

// Only fetch first 2MB — enough for metadata + first keyframe
const MAX_BYTES = 2 * 1024 * 1024

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const url = request.nextUrl.searchParams.get('url')
    if (!url) return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 })

    // SSRF protection — only allow known video CDN hosts
    if (!isAllowedVideoUrl(url)) {
      return NextResponse.json({ error: 'URL not allowed' }, { status: 403 })
    }

    // Fetch with Range header to limit bandwidth
    const res = await fetch(url, {
      headers: { Range: `bytes=0-${MAX_BYTES - 1}` },
    })

    if (!res.ok && res.status !== 206) {
      return NextResponse.json({ error: 'Failed to fetch video' }, { status: 502 })
    }

    const contentType = res.headers.get('content-type') || 'video/mp4'
    const body = res.body

    if (!body) {
      return NextResponse.json({ error: 'Empty response from CDN' }, { status: 502 })
    }

    // Stream back with permissive CORS (same-origin anyway, but explicit for clarity)
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'private, max-age=300', // 5 min cache
      },
    })
  } catch (error) {
    console.error('[Proxy Video] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
