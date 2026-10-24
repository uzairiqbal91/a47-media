/**
 * ENG-1524 — the second half of a shelf file upload: prove the bytes are a document we can read, read
 * its text ONCE, and put it on the shelf. The text is kept in `workspace_knowledge_items.sections`;
 * nothing downstream parses the file again. Anything we cannot read is DELETED and the operator is
 * told why in a sentence.
 */

import { NextRequest, NextResponse } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { uploadFailureMessage } from '@/lib/agent/chat-attachments'
import { isSlideDeck, readSlideDeck, readUploadedDocument } from '@/lib/agent/chat-document-extract'
import { parseUploadObjectPath } from '@/lib/agent/chat-video-upload'
import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { addShelfItem, assertShelfRoom, findShelfFile } from '@/lib/knowledge/shelf-store'
import { shelfChanged } from '@/lib/knowledge/schedule-brief-rebuild'
import { KNOWLEDGE_BUCKET, SHELF_DOCUMENT_LIMITS, SHELF_MAX_FILE_BYTES, tidyShelfText } from '@/lib/knowledge/knowledge-shelf'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// The read (≤ 50 s), then the brief's rebuild after the response (`shelfChanged`).
export const maxDuration = 300

/** Reads per user per hour: each may spend up to 50 s parsing, so a re-POSTed bad file is bounded. */
const MAX_FINALIZES_PER_HOUR = 40
const HOUR_MS = 60 * 60 * 1000

export async function POST(req: NextRequest, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response

  const limit = checkRateLimit(`knowledge-finalize:${access.actorUserId}`, MAX_FINALIZES_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many uploads — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const objectPath = parseUploadObjectPath(body?.objectPath, access.workspaceId, ['pdf', 'docx', 'pptx'])
  if (!objectPath) {
    return NextResponse.json({ error: 'That upload could not be matched to this client.' }, { status: 400 })
  }
  const name = tidyShelfText(typeof body?.name === 'string' ? body.name : '').replace(/\n/g, ' ').slice(0, 160) || 'Document'

  const storage = access.client.storage.from(KNOWLEDGE_BUCKET)
  /**
   * Refuse this upload: delete its file and answer `refusal` — UNLESS a shelf item already points at
   * the file. A twin request (a retry, a double-click) may have saved it while this one was reading;
   * then that item owns the file and is the answer, whatever went wrong here. When the check itself
   * fails, the file is left for `sweepOrphanShelfFiles`, never deleted on a guess.
   */
  const refuse = async (refusal: NextResponse): Promise<NextResponse> => {
    let saved
    try {
      saved = await findShelfFile(access.client, access.workspaceId, objectPath)
    } catch (e) {
      console.error('[knowledge-shelf] could not check a refused upload; leaving it to the sweep:', (e as Error).message)
      return refusal
    }
    if (saved) return NextResponse.json({ item: saved })
    const { error } = await storage.remove([objectPath])
    if (error) console.error('[knowledge-shelf] could not remove a refused upload:', error.message)
    return refusal
  }

  try {
    // Sent twice (a retry, a double-click): answer with the item it already became. Its file is that
    // item's now, so nothing below may read or delete it.
    const existing = await findShelfFile(access.client, access.workspaceId, objectPath)
    if (existing) return NextResponse.json({ item: existing })

    // An upload whose finalize never runs, or dies mid-read, is swept by `sweepOrphanShelfFiles`.
    const { data: blob, error: downloadError } = await storage.download(objectPath)
    if (downloadError || !blob) {
      // The browser's PUT never completed: nothing to clean up.
      return NextResponse.json({ error: 'That upload did not finish — try adding the file again.' }, { status: 400 })
    }
    if (blob.size > SHELF_MAX_FILE_BYTES) {
      return refuse(NextResponse.json(
        { error: `That file is ${Math.round(blob.size / 1024 / 1024)} MB — the limit is ${SHELF_MAX_FILE_BYTES / 1024 / 1024} MB.`, code: 'too_large' },
        { status: 413 },
      ))
    }

    const buffer = Buffer.from(await blob.arrayBuffer())
    // The SNIFFED bytes decide the kind, never the extension the upload route minted. Both readers
    // promise never to throw; a file that breaks that promise is still discarded, not kept.
    const read = await (isSlideDeck(buffer)
      ? Promise.resolve(readSlideDeck(buffer, name, SHELF_DOCUMENT_LIMITS))
      : readUploadedDocument(buffer, name, SHELF_DOCUMENT_LIMITS)
    ).catch((e: unknown) => {
      console.error('[knowledge-shelf] a reader threw:', (e as Error)?.message)
      return { ok: false as const, error: `"${name}" could not be read. Try exporting it again as a PDF.` }
    })
    if (!read.ok) return refuse(NextResponse.json({ error: read.error }, { status: 400 }))

    try {
      await assertShelfRoom(access.client, access.workspaceId)
      const item = await addShelfItem(access.client, access.workspaceId, access.actorUserId, {
        kind: 'file',
        fileKind: read.document.kind,
        title: name,
        sections: read.document.sections,
        storagePath: objectPath,
        fileSizeBytes: blob.size,
        pageCount: read.document.total_pages,
        truncated: read.document.truncated,
      })
      await shelfChanged(access.client, { workspaceId: access.workspaceId, actorUserId: access.actorUserId, clientName: access.workspace.name })
      return NextResponse.json({ item })
    } catch (e) {
      return refuse(shelfErrorResponse(e))
    }
  } catch (e) {
    console.error('[knowledge-shelf] finalize failed:', (e as Error).message)
    return NextResponse.json({ error: uploadFailureMessage((e as Error).message) }, { status: 500 })
  }
}
