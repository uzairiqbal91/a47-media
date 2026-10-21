/**
 * ENG-1524 — hand the browser a signed URL to upload a shelf file (PDF, Word or PowerPoint) straight
 * to the private `client-knowledge` bucket. The chat-document route's shape, for its reason: a file
 * runs to {@link SHELF_MAX_FILE_BYTES}, past what a function body may carry. `knowledge/finalize`
 * then reads the file back, sniffs it, keeps its text and deletes anything we cannot read.
 */

import { NextRequest, NextResponse } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { uploadFailureMessage } from '@/lib/agent/chat-attachments'
import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { assertShelfRoom } from '@/lib/knowledge/shelf-store'
import { KNOWLEDGE_BUCKET, SHELF_MAX_FILE_BYTES, shelfFileKind } from '@/lib/knowledge/knowledge-shelf'
import { transientAttachmentPath } from '@/lib/workspace/workspace-references'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Uploads per user per hour — a signed URL skips every body limit, so this is the ceiling on abuse. */
const MAX_UPLOADS_PER_HOUR = 40
const HOUR_MS = 60 * 60 * 1000
/** Smaller than any real PDF, .docx or .pptx. */
const MIN_FILE_BYTES = 100

export async function POST(req: NextRequest, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response

  const limit = checkRateLimit(`knowledge-upload:${access.actorUserId}`, MAX_UPLOADS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many uploads — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const fileSize = typeof body?.fileSize === 'number' ? body.fileSize : NaN
  const contentType = typeof body?.contentType === 'string' ? body.contentType : ''
  const name = typeof body?.name === 'string' ? body.name : ''

  const kind = shelfFileKind(contentType, name)
  if (!kind) {
    return NextResponse.json({ error: 'That file must be a PDF, a Word (.docx) or a PowerPoint (.pptx) file.' }, { status: 400 })
  }
  if (!Number.isFinite(fileSize) || fileSize < MIN_FILE_BYTES) {
    return NextResponse.json({ error: 'That file is too small to be a document.' }, { status: 400 })
  }
  if (fileSize > SHELF_MAX_FILE_BYTES) {
    return NextResponse.json(
      {
        error: `That file is ${Math.round(fileSize / 1024 / 1024)} MB — the limit is ${SHELF_MAX_FILE_BYTES / 1024 / 1024} MB. Export a smaller copy (or just the pages you need) and try again.`,
        code: 'too_large',
      },
      { status: 413 },
    )
  }

  try {
    await assertShelfRoom(access.client, access.workspaceId)
    const objectPath = transientAttachmentPath(access.workspaceId.toLowerCase(), kind)
    const { data: signed, error } = await access.client.storage.from(KNOWLEDGE_BUCKET).createSignedUploadUrl(objectPath)
    if (error || !signed) {
      console.error('[knowledge-shelf] signed upload url failed:', error?.message)
      return NextResponse.json({ error: uploadFailureMessage(error?.message) }, { status: 500 })
    }
    return NextResponse.json({ signedUrl: signed.signedUrl, token: signed.token, bucket: KNOWLEDGE_BUCKET, objectPath })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
