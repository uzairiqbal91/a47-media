/**
 * Video proxy for frame capture.
 *
 * Problem: BytePlus CDN videos lack CORS headers, so client-side canvas
 * capture fails (tainted canvas). This endpoint fetches the video
 * server-side and streams it back as same-origin, enabling frame capture.
 *
 * Fetches full video (Seedance videos are ~5-12MB for 4-10s clips).
 * SSRF-protected: only allows known video CDN hosts.
 * Auth-protected: requires logged-in user.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'

export const maxDuration = 30

// Max 20MB — Seedance videos are typically 5-12MB
const MAX_BYTES = 20 * 1024 * 1024

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const url = request.nextUrl.searchParams.get('url')
    if (!url) return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 })

    // SSRF protection — only allow known video CDN hosts
    if (!isAllowedVideoUrl(url)) {
      console.error('[Proxy Video] URL not allowed:', url)
      return NextResponse.json({ error: 'URL not allowed' }, { status: 403 })
    }

    // Fetch full video; follow redirects but validate final URL
    const fetchController = new AbortController()
    const fetchTimeout = setTimeout(() => fetchController.abort(), 25_000)
    let res: Response
    try {
      res = await fetch(url, {
        redirect: 'follow',
        signal: fetchController.signal,
      })
      // Validate final URL after redirects (SSRF protection)
      if (res.url && res.url !== url && !isAllowedVideoUrl(res.url)) {
        console.error('[Proxy Video] Redirect not allowed:', res.url)
        return NextResponse.json({ error: 'Redirect URL not allowed' }, { status: 403 })
      }
    } catch (fetchErr) {
      clearTimeout(fetchTimeout)
      if ((fetchErr as Error).name === 'AbortError') {
        return NextResponse.json({ error: 'CDN request timed out' }, { status: 504 })
      }
      console.error('[Proxy Video] Fetch error:', (fetchErr as Error).message)
      return NextResponse.json({ error: 'Failed to fetch video' }, { status: 502 })
    } finally {
      clearTimeout(fetchTimeout)
    }

    if (!res.ok) {
      console.error('[Proxy Video] CDN returned:', res.status)
      return NextResponse.json({ error: 'Failed to fetch video' }, { status: 502 })
    }

    // Guard against excessively large responses
    const contentLength = parseInt(res.headers.get('content-length') || '0', 10)
    if (contentLength > MAX_BYTES) {
      return NextResponse.json({ error: 'Response too large' }, { status: 502 })
    }

    const contentType = res.headers.get('content-type') || 'video/mp4'
    const body = res.body

    if (!body) {
      return NextResponse.json({ error: 'Empty response from CDN' }, { status: 502 })
    }

    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=300',
    }
    if (contentLength) {
      headers['Content-Length'] = String(contentLength)
    }

    return new NextResponse(body, { status: 200, headers })
  } catch (error) {
    console.error('[Proxy Video] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
