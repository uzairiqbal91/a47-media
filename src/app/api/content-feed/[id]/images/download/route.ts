import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import {
  contentDispositionValue,
  downloadVerifiedImage,
  isOutputImageDownloadError,
  loadOutputImageDownloadRow,
  resolveOutputImageReferences,
  safeImageFilename,
  type OutputImageKind,
} from '@/lib/content/output-image-download'

export const maxDuration = 60

const IMAGE_KINDS = new Set<OutputImageKind>(['hero', 'carousel'])

function errorResponse(error: unknown): NextResponse {
  if (isOutputImageDownloadError(error)) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
  }
  console.error('[content-image-download] unexpected failure', {
    cause: error instanceof Error ? error.name : 'unknown',
  })
  return NextResponse.json({ error: 'The original image could not be downloaded' }, { status: 500 })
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

  const kindValue = search.get('kind')
  if (!kindValue || !IMAGE_KINDS.has(kindValue as OutputImageKind)) {
    return NextResponse.json({ error: 'Image kind is invalid' }, { status: 400 })
  }
  const kind = kindValue as OutputImageKind
  const variantId = search.get('variantId')?.trim() || undefined
  const positionValue = search.get('position')
  const position = positionValue === null ? undefined : Number(positionValue)
  if (kind === 'carousel' && (!Number.isInteger(position) || Number(position) < 1)) {
    return NextResponse.json({ error: 'Carousel slide position is invalid' }, { status: 400 })
  }
  if (kind !== 'carousel' && (positionValue !== null || variantId)) {
    return NextResponse.json({ error: 'Carousel selectors are not valid for this image kind' }, { status: 400 })
  }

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

    const [reference] = await resolveOutputImageReferences({
      service,
      output,
      kind,
      supabaseUrl,
      variantId,
      position,
    })
    if (!reference) return NextResponse.json({ error: 'The original image is no longer available' }, { status: 404 })

    const asset = await downloadVerifiedImage(service, reference)
    let suffix: string
    if (kind === 'hero') {
      suffix = 'hero'
    } else {
      suffix = `slide-${String(asset.position ?? position).padStart(2, '0')}`
    }
    const filename = safeImageFilename(output.title, suffix, asset.ext)

    return new NextResponse(new Uint8Array(asset.bytes), {
      status: 200,
      headers: {
        'Content-Type': asset.mime,
        'Content-Disposition': contentDispositionValue(filename),
        'Content-Length': String(asset.sizeBytes),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    return errorResponse(error)
  }
}
