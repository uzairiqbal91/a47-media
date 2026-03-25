import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export const maxDuration = 30

// Allowed image content types (no SVG — XSS vector via embedded scripts)
const ALLOWED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
])

// Max image size: 10MB
const MAX_SIZE = 10 * 1024 * 1024

/** Check if an IP address is private/internal (SSRF protection) */
function isPrivateIP(ip: string): boolean {
  // IPv6 loopback and link-local
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc00:') || ip.startsWith('fd00:')) return true
  // IPv4-mapped IPv6 (::ffff:x.x.x.x) — extract the IPv4 part
  const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  const v4 = v4Mapped ? v4Mapped[1] : ip

  const parts = v4.split('.').map(Number)
  if (parts.length !== 4 || parts.some(p => isNaN(p))) return !v4Mapped // non-IPv4 without mapped prefix — allow; with mapped prefix — block

  const [a, b] = parts
  if (a === 0) return true                         // 0.0.0.0/8
  if (a === 10) return true                        // 10.0.0.0/8
  if (a === 127) return true                       // 127.0.0.0/8
  if (a === 169 && b === 254) return true          // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true          // 192.168.0.0/16
  return false
}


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

    // Only allow HTTPS in production, HTTP allowed in dev only
    const isDev = process.env.NODE_ENV === 'development'
    if (parsed.protocol !== 'https:' && !(isDev && parsed.protocol === 'http:')) {
      return NextResponse.json({ error: 'Only HTTPS URLs allowed' }, { status: 400 })
    }

    // Block private/internal hostnames (pre-DNS check)
    const hostname = parsed.hostname
    if (hostname.endsWith('.local') || hostname === 'localhost') {
      return NextResponse.json({ error: 'Internal URLs not allowed' }, { status: 400 })
    }

    // Resolve DNS and validate the resolved IP (prevents DNS rebinding)
    let resolvedIP: string
    if (isIP(hostname)) {
      resolvedIP = hostname
    } else {
      try {
        const result = await lookup(hostname)
        resolvedIP = result.address
      } catch {
        return NextResponse.json({ error: 'DNS resolution failed' }, { status: 400 })
      }
    }

    if (isPrivateIP(resolvedIP)) {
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

    // Return the image with caching (same-origin only, no wildcard CORS)
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=3600',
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
