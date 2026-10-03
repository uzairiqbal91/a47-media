/**
 * ENG-978 — hand the browser a signed URL it can upload a PDF or Word report straight to.
 *
 * The video route's shape (`chat-video/upload`), for the video route's reason: a report runs to
 * {@link MAX_CHAT_DOCUMENT_BYTES}, past what a function body may carry, so the bytes go browser →
 * Supabase and this route only decides whether they may. `…/chat-document/finalize` then reads the
 * file back, sniffs it, extracts its text and deletes anything that is not a report we can read.
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkRateLimit } from '@/lib/api/rate-limit'
import {
  TRANSIENT_DOCUMENT_BUCKET,
  transientAttachmentPath,
} from '@/lib/workspace/workspace-references'
import {
  chatDocumentExtension,
  MAX_CHAT_DOCUMENT_BYTES,
  uploadFailureMessage,
} from '@/lib/agent/chat-attachments'
import { WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Uploads per user per hour — a signed URL skips every body limit, so this is the ceiling on abuse. */
const MAX_UPLOADS_PER_HOUR = 30
const HOUR_MS = 60 * 60 * 1000
/** Smaller than any real PDF or .docx. */
const MIN_DOCUMENT_BYTES = 100

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    {
      const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
      requireOnboarded: true,
    })
    if (!actor.ok) {
      return actor.reason === 'not_onboarded'
        ? NextResponse.json({ error: WORKSPACE_LOCKED_REFUSAL }, { status: 403 })
        : workspaceActorErrorResponse(actor)
    }

    const limit = checkRateLimit(`chat-document-upload:${user.id}`, MAX_UPLOADS_PER_HOUR, HOUR_MS)
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `Too many document uploads — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
        { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
      )
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const fileSize = typeof body?.fileSize === 'number' ? body.fileSize : NaN
    const contentType = typeof body?.contentType === 'string' ? body.contentType.toLowerCase() : ''

    const ext = chatDocumentExtension(contentType)
    if (!ext) {
      return NextResponse.json({ error: 'That file must be a PDF or a Word (.docx) document.' }, { status: 400 })
    }
    if (!Number.isFinite(fileSize) || fileSize < MIN_DOCUMENT_BYTES) {
      return NextResponse.json({ error: 'That file is too small to be a document.' }, { status: 400 })
    }
    if (fileSize > MAX_CHAT_DOCUMENT_BYTES) {
      return NextResponse.json(
        {
          error: `That document is ${Math.round(fileSize / 1024 / 1024)} MB — the limit is ${MAX_CHAT_DOCUMENT_BYTES / 1024 / 1024} MB. Export a smaller copy (or just the pages you need) and try again.`,
          code: 'too_large',
        },
        { status: 413 },
      )
    }

    const objectPath = transientAttachmentPath(workspaceId.toLowerCase(), ext)
    const { data: signed, error: signError } = await actor.client.storage
      .from(TRANSIENT_DOCUMENT_BUCKET)
      .createSignedUploadUrl(objectPath)
    if (signError || !signed) {
      console.error('[chat-document] signed upload url failed:', signError?.message)
      return NextResponse.json({ error: uploadFailureMessage(signError?.message) }, { status: 500 })
    }

    return NextResponse.json({
      signedUrl: signed.signedUrl,
      token: signed.token,
      bucket: TRANSIENT_DOCUMENT_BUCKET,
      objectPath,
    })
  } catch (e) {
    console.error('[chat-document] upload route failed:', (e as Error).message)
    return NextResponse.json({ error: uploadFailureMessage((e as Error).message) }, { status: 500 })
  }
}
