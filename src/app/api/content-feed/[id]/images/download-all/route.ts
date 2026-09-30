import { NextRequest, NextResponse } from 'next/server'
import JSZip from 'jszip'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import {
  contentDispositionValue,
  downloadVerifiedImage,
  isOutputImageDownloadError,
  loadOutputImageDownloadRow,
  MAX_CAROUSEL_DOWNLOAD_BYTES,
  OutputImageDownloadError,
  resolveOutputImageReferences,
  safeImageFilename,
} from '@/lib/content/output-image-download'

export const maxDuration = 60

function errorResponse(error: unknown): NextResponse {
  if (isOutputImageDownloadError(error)) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
  }
  console.error('[content-image-download-all] unexpected failure', {
    cause: error instanceof Error ? error.name : 'unknown',
  })
  return NextResponse.json({ error: 'The carousel could not be downloaded' }, { status: 500 })
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const search = request.nextUrl.searchParams
  if (search.has('url') || search.has('path')) {
    return NextResponse.json({ error: 'Asset URLs and storage paths are not accepted' }, { status: 400 })
  }
  const variantId = search.get('variantId')?.trim() || undefined
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!supabaseUrl) {
    return NextResponse.json({ error: 'Image downloads are not configured' }, { status: 500 })
  }

  try {
    const service = await createServiceClient()
    const output = await loadOutputImageDownloadRow(service, id)
    if (!output) return NextResponse.json({ error: 'Content not found' }, { status: 404 })

    if (output.clientWorkspaceId) {
      // Read-only: an external Mission Control viewer may look (ENG-914).
      const actor = await resolveWorkspaceActor(output.clientWorkspaceId, user.id, undefined, { allowViewer: true })
      if (!actor.ok) return workspaceActorErrorResponse(actor)
    } else if (output.publisherId !== user.id) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }

    const references = await resolveOutputImageReferences({
      service,
      output,
      kind: 'carousel',
      supabaseUrl,
      variantId,
      selectedOnly: true,
    })

    const assets = []
    let totalBytes = 0
    for (const reference of references) {
      try {
        const asset = await downloadVerifiedImage(service, reference)
        totalBytes += asset.sizeBytes
        if (totalBytes > MAX_CAROUSEL_DOWNLOAD_BYTES) {
          throw new OutputImageDownloadError(
            'This carousel is too large to download as one ZIP',
            413,
            'carousel_zip_too_large',
          )
        }
        assets.push(asset)
      } catch (error) {
        if (isOutputImageDownloadError(error) && error.status === 404 && reference.position) {
          throw new OutputImageDownloadError(
            `Slide ${reference.position} is no longer available`,
            404,
            'carousel_slide_missing',
          )
        }
        throw error
      }
    }

    const zip = new JSZip()
    for (const asset of assets) {
      const position = asset.position ?? 1
      zip.file(`slide-${String(position).padStart(2, '0')}.${asset.ext}`, asset.bytes)
    }
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' })
    const responseBody = Uint8Array.from(bytes).buffer
    const filename = safeImageFilename(output.title, 'carousel', 'zip')

    return new NextResponse(responseBody, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': contentDispositionValue(filename),
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    return errorResponse(error)
  }
}
