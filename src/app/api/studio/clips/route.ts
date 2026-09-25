/**
 * ENG-831 — the first half of a clip upload: a one-time slot in storage for the browser to send a
 * video or sound clip to directly (a function's request body caps at 4.5 MB). The server picks the
 * path, under `incoming/`, so the finalize step can only ever touch this person's fresh upload.
 */

import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { requireStudioStaff } from '@/lib/studio/auth'
import { CLIP_MAX_BYTES, clipUploadType, incomingClipPath } from '@/lib/studio/clips'
import { STUDIO_BUCKET } from '@/lib/studio/storage'

const MAX_CLIPS_PER_HOUR = 60
const HOUR_MS = 60 * 60 * 1000

export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const limit = checkRateLimit(`studio-clip-upload:${actor.user.id}`, MAX_CLIPS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many clip uploads. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }

  const body = (await req.json().catch(() => null)) as { contentType?: unknown; bytes?: unknown } | null
  const type = clipUploadType(body?.contentType)
  if (!type) return NextResponse.json({ error: 'Add an MP4, MOV or WebM video, or an MP3, WAV or M4A sound file.' }, { status: 400 })
  const bytes = typeof body?.bytes === 'number' ? body.bytes : NaN
  if (!Number.isFinite(bytes) || bytes < 1_000) return NextResponse.json({ error: 'That file is too small to be a clip.' }, { status: 400 })
  const max = CLIP_MAX_BYTES[type.kind]
  if (bytes > max) {
    return NextResponse.json(
      { error: `That file is ${Math.round(bytes / 1048576)} MB. ${type.kind === 'video' ? 'Clips' : 'Sound clips'} can be up to ${max / 1048576} MB.` },
      { status: 413 },
    )
  }

  const path = incomingClipPath(actor.user.id, type.ext)
  const { data, error: signError } = await actor.service.storage.from(STUDIO_BUCKET).createSignedUploadUrl(path)
  if (signError || !data) {
    console.error('[studio] clip upload slot failed', signError?.message)
    return NextResponse.json({ error: 'Studio couldn’t start the upload. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ bucket: STUDIO_BUCKET, path, token: data.token })
}
