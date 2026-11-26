/**
 * ENG-1316: a one-time slot in `ai_videos` for the Manual Video Upload to send its file to directly.
 * Showcase reviewers only. MP4 or MOV, up to 50 MB. The server picks the path under
 * `showcase/incoming/<user>/`, so the publish action can only ever use this person's own upload.
 * Same shape as the portfolio upload (ENG-1783).
 */

import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import {
  SHOWCASE_UPLOAD_BUCKET,
  showcaseIncomingPath,
  showcaseUploadExtension,
  showcaseUploadProblem,
} from '@/lib/dashboard/showcase-upload'

const MAX_UPLOADS_PER_HOUR = 40
const HOUR_MS = 60 * 60 * 1000

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 })
  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  if (!canOpenShowcaseReview({ email: user.email, isStaff: isStaff === true })) {
    return NextResponse.json({ error: 'Only showcase reviewers can upload showcase videos.' }, { status: 403 })
  }

  const limit = checkRateLimit(`showcase-upload:${user.id}`, MAX_UPLOADS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many uploads. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }

  const body = (await req.json().catch(() => null)) as { contentType?: unknown; bytes?: unknown } | null
  const contentType = typeof body?.contentType === 'string' ? body.contentType : ''
  const bytes = typeof body?.bytes === 'number' ? body.bytes : NaN
  const problem = showcaseUploadProblem({ contentType, bytes })
  const ext = showcaseUploadExtension(contentType)
  if (problem || !ext) {
    return NextResponse.json({ error: problem ?? 'Add an MP4 or MOV video.' }, { status: bytes > 0 && ext ? 413 : 400 })
  }

  const path = showcaseIncomingPath(user.id, randomUUID(), ext)
  const service = await createServiceClient()
  const { data, error } = await service.storage.from(SHOWCASE_UPLOAD_BUCKET).createSignedUploadUrl(path)
  if (error || !data) {
    console.error('[showcase] upload slot failed', error?.message)
    return NextResponse.json({ error: 'The upload couldn’t start. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ bucket: SHOWCASE_UPLOAD_BUCKET, path, token: data.token })
}
