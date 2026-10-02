/**
 * ENG-978 — the second half of the direct-to-storage document upload: prove the bytes are a report we
 * can read, and read it, once.
 *
 * The file is downloaded whole (it is at most {@link MAX_CHAT_DOCUMENT_BYTES}), sniffed on its magic
 * bytes, and its text extracted under the page, text and unzip caps in `chat-document-extract.ts`. The text is
 * stored beside the file as `{file}.json`; nothing downstream parses the document again. Anything that
 * is not a readable PDF or .docx is DELETED and the operator is told why in a sentence.
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { TRANSIENT_DOCUMENT_BUCKET } from '@/lib/workspace/workspace-references'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { MAX_CHAT_DOCUMENT_BYTES, uploadFailureMessage } from '@/lib/agent/chat-attachments'
import { parseUploadObjectPath } from '@/lib/agent/chat-video-upload'
import { documentTextObjectPath } from '@/lib/agent/chat-documents'
import { readUploadedDocument } from '@/lib/agent/chat-document-extract'
import { WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const SIGNED_URL_TTL_SECONDS = 3600
/** Reads per user per hour: each one may spend up to 30 s parsing, so a re-POSTed bad file is bounded. */
const MAX_FINALIZES_PER_HOUR = 40
const HOUR_MS = 60 * 60 * 1000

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

    const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
      requireOnboarded: true,
    })
    if (!actor.ok) {
      return actor.reason === 'not_onboarded'
        ? NextResponse.json({ error: WORKSPACE_LOCKED_REFUSAL }, { status: 403 })
        : workspaceActorErrorResponse(actor)
    }
    const externalDenial = await forbidIfExternal(actor.client, user.id)
    if (externalDenial) return externalDenial

    const limit = checkRateLimit(`chat-document-finalize:${user.id}`, MAX_FINALIZES_PER_HOUR, HOUR_MS)
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `Too many document uploads — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
        { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
      )
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const objectPath = parseUploadObjectPath(body?.objectPath, workspaceId, ['pdf', 'docx'])
    if (!objectPath) {
      return NextResponse.json({ error: 'That upload could not be matched to this workspace.' }, { status: 400 })
    }
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : 'document'

    const storage = actor.client.storage.from(TRANSIENT_DOCUMENT_BUCKET)
    const discard = async () => {
      const { error } = await storage.remove([objectPath, documentTextObjectPath(objectPath)])
      if (error) console.error('[chat-document] could not remove a rejected upload:', error.message)
    }

    const { data: blob, error: downloadError } = await storage.download(objectPath)
    if (downloadError || !blob) {
      // The browser's PUT never completed: nothing to clean up.
      return NextResponse.json({ error: 'That upload did not finish — try attaching the document again.' }, { status: 400 })
    }
    if (blob.size > MAX_CHAT_DOCUMENT_BYTES) {
      await discard()
      return NextResponse.json(
        { error: `That document is ${Math.round(blob.size / 1024 / 1024)} MB — the limit is ${MAX_CHAT_DOCUMENT_BYTES / 1024 / 1024} MB.`, code: 'too_large' },
        { status: 413 },
      )
    }

    const read = await readUploadedDocument(Buffer.from(await blob.arrayBuffer()), name)
    if (!read.ok) {
      await discard()
      return NextResponse.json({ error: read.error }, { status: 400 })
    }

    const { error: textError } = await storage.upload(
      documentTextObjectPath(objectPath),
      Buffer.from(JSON.stringify(read.document)),
      { contentType: 'application/json', upsert: true },
    )
    if (textError) {
      console.error('[chat-document] could not store the extracted text:', textError.message)
      await discard()
      return NextResponse.json({ error: uploadFailureMessage(textError.message) }, { status: 500 })
    }

    const { data: signed } = await storage.createSignedUrl(objectPath, SIGNED_URL_TTL_SECONDS)
    return NextResponse.json({
      ok: true,
      path: `${TRANSIENT_DOCUMENT_BUCKET}/${objectPath}`,
      signedUrl: signed?.signedUrl ?? '',
      name,
      size: blob.size,
      pages: read.document.total_pages,
      truncated: read.document.truncated,
    })
  } catch (e) {
    console.error('[chat-document] finalize failed:', (e as Error).message)
    return NextResponse.json({ error: uploadFailureMessage((e as Error).message) }, { status: 500 })
  }
}
