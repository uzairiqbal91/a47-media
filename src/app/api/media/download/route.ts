import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { safeFetch } from '@/lib/net/safe-fetch'
import { contentDispositionValue } from '@/lib/content/output-image-download'
import {
  assertAllowedMediaDownloadUrl,
  isAllowedMediaDownloadUrl,
  MediaDownloadUrlRejected,
} from '@/lib/net/media-download-allowlist'

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const url = request.nextUrl.searchParams.get('url')
  const filename = request.nextUrl.searchParams.get('filename') || 'download'
  if (!url) return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 })
  if (!isAllowedMediaDownloadUrl(url)) {
    return NextResponse.json({ error: 'URL is not allowed' }, { status: 400 })
  }

  try {
    const response = await safeFetch(url, {
      headers: {
        Accept: '*/*',
      },
    }, {
      connectTimeIpCheck: true,
      assertHopUrl: assertAllowedMediaDownloadUrl,
    })

    if (!response.ok) {
      return NextResponse.json({ error: 'Failed to fetch media file' }, { status: response.status })
    }

    const contentType = response.headers.get('content-type') || 'application/octet-stream'
    const contentLength = response.headers.get('content-length')

    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Disposition': contentDispositionValue(filename),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (contentLength) {
      headers['Content-Length'] = contentLength
    }

    return new NextResponse(response.body, {
      status: 200,
      headers,
    })
  } catch (error) {
    console.error('[media-download] fetch failed:', error instanceof Error ? error.name : 'unknown')
    if (error instanceof MediaDownloadUrlRejected) {
      return NextResponse.json({ error: 'URL is not allowed' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Download failed' }, { status: 502 })
  }
}
