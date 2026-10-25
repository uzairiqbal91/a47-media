import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { safeFetch } from '@/lib/net/safe-fetch'
import { contentDispositionValue } from '@/lib/content/output-image-download'
import {
  assertAllowedMediaDownloadUrl,
  isAllowedMediaDownloadUrl,
  MediaDownloadUrlRejected,
} from '@/lib/net/media-download-allowlist'
import { viewerMayReadMcImage } from '@/lib/storage/authorize-mc-image'
import { mcImageLinksDisabled, mcImageObjectOf } from '@/lib/storage/mc-image-object'

export const maxDuration = 60

/** Long enough for the browser to follow the redirect and start reading; never stored or logged. */
const STORED_PICTURE_REDIRECT_TTL_SECONDS = 120

/**
 * ENG-588 step 2 — a stored Mission Control picture (`A47`, `hero-images`) for a caller who may see
 * the run it belongs to (`viewerMayReadMcImage`): a 302 to a 2-minute signed link of the object,
 * minted with the service client. Those buckets are going private, and then their stored
 * `/object/public/` links answer 400 to everyone, so this is how the screens holding a stored link
 * (Library downloads and ZIP, the Word download) keep getting the picture.
 *
 * A redirect, not the bytes: a function's buffered response is capped at 4.5 MB, and most hero
 * pictures are larger. Storage serves the object (with CORS) and `fetch` follows the redirect.
 *
 * Null when the caller may not, or signing fails: the request then goes on exactly as before, a
 * plain fetch of the link, which opens only while the bucket is public. So another workspace's path
 * never gets a signed link.
 */
async function storedPictureResponse(url: string, userId: string, filename: string): Promise<NextResponse | null> {
  const object = mcImageLinksDisabled() ? null : mcImageObjectOf(url)
  if (!object) return null
  const service = await createServiceClient()
  if (!(await viewerMayReadMcImage(service, userId, object))) return null
  const { data, error } = await service.storage
    .from(object.bucket)
    .createSignedUrl(object.path, STORED_PICTURE_REDIRECT_TTL_SECONDS, { download: filename })
  // Only a signed link of this same object on our own storage host is ever handed back.
  const signed = !error && data?.signedUrl ? mcImageObjectOf(data.signedUrl) : null
  if (!signed || signed.bucket !== object.bucket || signed.path !== object.path) return null
  return new NextResponse(null, {
    status: 302,
    headers: {
      Location: data!.signedUrl,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  })
}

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

  const stored = await storedPictureResponse(url, user.id, filename).catch((error: unknown) => {
    console.warn('[media-download] stored picture read failed:', error instanceof Error ? error.name : 'unknown')
    return null
  })
  if (stored) return stored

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
