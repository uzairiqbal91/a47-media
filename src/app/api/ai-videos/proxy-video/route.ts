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

export const maxDuration = 30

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

    // Fetch with Range header to limit bandwidth; reject redirects to prevent SSRF bypass
    const fetchController = new AbortController()
    const fetchTimeout = setTimeout(() => fetchController.abort(), 20_000)
    let res: Response
    try {
      res = await fetch(url, {
        headers: { Range: `bytes=0-${MAX_BYTES - 1}` },
        redirect: 'error',
        signal: fetchController.signal,
      })
    } catch (fetchErr) {
      clearTimeout(fetchTimeout)
      if ((fetchErr as Error).name === 'AbortError') {
        return NextResponse.json({ error: 'CDN request timed out' }, { status: 504 })
      }
      // redirect: 'error' throws TypeError on redirect responses
      return NextResponse.json({ error: 'Failed to fetch video' }, { status: 502 })
    } finally {
      clearTimeout(fetchTimeout)
    }

    if (!res.ok && res.status !== 206) {
      return NextResponse.json({ error: 'Failed to fetch video' }, { status: 502 })
    }

    // Guard against CDN ignoring Range header and returning full video
    const contentLength = parseInt(res.headers.get('content-length') || '0', 10)
    if (contentLength > MAX_BYTES * 2) {
      return NextResponse.json({ error: 'Response too large' }, { status: 502 })
    }

    const contentType = res.headers.get('content-type') || 'video/mp4'
    const body = res.body

    if (!body) {
      return NextResponse.json({ error: 'Empty response from CDN' }, { status: 502 })
    }

    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=300',
      },
    })
  } catch (error) {
    console.error('[Proxy Video] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
