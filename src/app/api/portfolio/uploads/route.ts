/**
 * ENG-1783 — the first half of adding a showcase piece: a one-time slot in the portfolio bucket for
 * the browser to send the original to directly (a function's request body caps at 4.5 MB, and an
 * editor's export can be 200 MB). Staff only. The server picks the path under `incoming/`, so the
 * finalize step can only ever touch this person's fresh upload. Same shape as Studio's (ENG-831).
 */

import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { incomingPiecePath, PORTFOLIO_UPLOAD_MAX_BYTES, portfolioUploadType } from '@/lib/portfolio/media'
import { PORTFOLIO_BUCKET } from '@/lib/portfolio/pieces'
import { requireStudioStaff } from '@/lib/studio/auth'

const MAX_UPLOADS_PER_HOUR = 40
const HOUR_MS = 60 * 60 * 1000

export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const limit = checkRateLimit(`portfolio-upload:${actor.user.id}`, MAX_UPLOADS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many uploads. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }

  const body = (await req.json().catch(() => null)) as { contentType?: unknown; bytes?: unknown } | null
  const type = portfolioUploadType(body?.contentType)
  if (!type) return NextResponse.json({ error: 'Add an MP4, MOV or WebM video, or a JPEG, PNG or WebP picture.' }, { status: 400 })
  const bytes = typeof body?.bytes === 'number' ? body.bytes : NaN
  if (!Number.isFinite(bytes) || bytes < 1_000) return NextResponse.json({ error: 'That file is too small.' }, { status: 400 })
  const max = PORTFOLIO_UPLOAD_MAX_BYTES[type.kind]
  if (bytes > max) {
    // Rounded up: a file just over the limit must not read as the limit itself.
    return NextResponse.json(
      { error: `That file is ${Math.ceil(bytes / 1048576)} MB. ${type.kind === 'video' ? 'Videos' : 'Pictures'} can be up to ${max / 1048576} MB.` },
      { status: 413 },
    )
  }

  const path = incomingPiecePath(actor.user.id, randomUUID(), type.ext)
  const { data, error: signError } = await actor.service.storage.from(PORTFOLIO_BUCKET).createSignedUploadUrl(path)
  if (signError || !data) {
    console.error('[portfolio] upload slot failed', signError?.message)
    return NextResponse.json({ error: 'The upload couldn’t start. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ bucket: PORTFOLIO_BUCKET, path, token: data.token })
}
