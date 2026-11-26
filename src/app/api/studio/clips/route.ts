/**
 * ENG-831 — the first half of a clip upload: a one-time slot in storage for the browser to send a
 * video or sound clip to directly (a function's request body caps at 4.5 MB). The server picks the
 * path, under `incoming/`, so the finalize step can only ever touch this person's fresh upload. A
 * picture over 4 MB takes the same way (ENG-838).
 */

import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { requireStudioStaff } from '@/lib/studio/auth'
import { CLIP_MAX_BYTES, clipUploadType, incomingClipPath, PICTURE_MAX_BYTES, pictureUploadType } from '@/lib/studio/clips'
import { STUDIO_BUCKET } from '@/lib/studio/storage'
import { HEIC_TOO_BIG_MESSAGE, looksLikeHeicFile } from '@/lib/media/heic-shared'

const MAX_CLIPS_PER_HOUR = 60
const HOUR_MS = 60 * 60 * 1000

export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const limit = checkRateLimit(`studio-clip-upload:${actor.user.id}`, MAX_CLIPS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many uploads. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }

  const body = (await req.json().catch(() => null)) as { contentType?: unknown; bytes?: unknown } | null
  const picture = pictureUploadType(body?.contentType)
  const clip = clipUploadType(body?.contentType)
  const upload = picture
    ? { ext: picture.ext, max: PICTURE_MAX_BYTES, noun: 'picture', limit: 'Pictures' }
    : clip
      ? { ext: clip.ext, max: CLIP_MAX_BYTES[clip.kind], noun: 'clip', limit: clip.kind === 'video' ? 'Clips' : 'Sound clips' }
      : null
  if (!upload) {
    // ENG-1117: storage never takes HEIC, so only a form upload (4 MB or less) converts one to JPEG.
    if (typeof body?.contentType === 'string' && looksLikeHeicFile({ type: body.contentType })) {
      return NextResponse.json({ error: HEIC_TOO_BIG_MESSAGE }, { status: 413 })
    }
    const isPicture = typeof body?.contentType === 'string' && body.contentType.startsWith('image/')
    return NextResponse.json(
      { error: isPicture ? 'Please upload a JPEG, PNG or WebP picture.' : 'Add an MP4, MOV or WebM video, or an MP3, WAV or M4A sound file.' },
      { status: 400 },
    )
  }
  const bytes = typeof body?.bytes === 'number' ? body.bytes : NaN
  if (!Number.isFinite(bytes) || bytes < 1_000) return NextResponse.json({ error: `That file is too small to be a ${upload.noun}.` }, { status: 400 })
  if (bytes > upload.max) {
    // Rounded up: a file just over the limit must not read as the limit itself.
    return NextResponse.json({ error: `That file is ${Math.ceil(bytes / 1048576)} MB. ${upload.limit} can be up to ${upload.max / 1048576} MB.` }, { status: 413 })
  }

  const path = incomingClipPath(actor.user.id, upload.ext)
  const { data, error: signError } = await actor.service.storage.from(STUDIO_BUCKET).createSignedUploadUrl(path)
  if (signError || !data) {
    console.error('[studio] clip upload slot failed', signError?.message)
    return NextResponse.json({ error: 'Studio couldn’t start the upload. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ bucket: STUDIO_BUCKET, path, token: data.token })
}
