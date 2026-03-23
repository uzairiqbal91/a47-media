import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

// Allowed image content types
const ALLOWED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'image/avif',
])

// Max image size: 10MB
const MAX_SIZE = 10 * 1024 * 1024

export async function GET(request: NextRequest) {
  try {
    // Auth check
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const url = request.nextUrl.searchParams.get('url')
    if (!url) {
      return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 })
    }

    // Validate URL
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return NextResponse.json({ error: 'Invalid URL' }, { status: 400 })
    }

    // Only allow HTTPS (and HTTP for localhost dev)
    if (!['https:', 'http:'].includes(parsed.protocol)) {
      return NextResponse.json({ error: 'Only HTTP(S) URLs allowed' }, { status: 400 })
    }

    // Block private/internal IPs (SSRF protection)
    const hostname = parsed.hostname
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname.startsWith('10.') ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('172.') ||
      hostname === '169.254.169.254' ||
      hostname.endsWith('.local')
    ) {
      return NextResponse.json({ error: 'Internal URLs not allowed' }, { status: 400 })
    }

    // Fetch the image
    const response = await fetch(url, {
      headers: {
        'Accept': 'image/*',
        'User-Agent': 'A47-ImageProxy/1.0',
      },
      signal: AbortSignal.timeout(15000),
    })

    if (!response.ok) {
      return NextResponse.json(
        { error: `Image fetch failed: ${response.status}` },
        { status: 502 },
      )
    }

    // Validate content type
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || ''
    if (!ALLOWED_TYPES.has(contentType)) {
      return NextResponse.json(
        { error: `Not an image: ${contentType}` },
        { status: 400 },
      )
    }

    // Read body with size limit
    const contentLength = parseInt(response.headers.get('content-length') || '0', 10)
    if (contentLength > MAX_SIZE) {
      return NextResponse.json({ error: 'Image too large' }, { status: 413 })
    }

    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > MAX_SIZE) {
      return NextResponse.json({ error: 'Image too large' }, { status: 413 })
    }

    // Return the image with CORS headers and caching
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*',
      },
    })
  } catch (error: any) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return NextResponse.json({ error: 'Image fetch timeout' }, { status: 504 })
    }
    console.error('[Image Proxy] Error:', error)
    return NextResponse.json({ error: 'Proxy error' }, { status: 500 })
  }
}
