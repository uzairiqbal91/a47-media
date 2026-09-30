/**
 * ENG-566 — the second half of the direct-to-storage video upload: prove the bytes are a video.
 *
 * ─── Why a second call at all ───
 *
 * The image path can sniff during the upload, because the bytes pass through our Server Action. A
 * video does not: it goes browser → Supabase on a signed URL, so at the moment the object lands
 * NOTHING has looked at it. Without this route the composer would attach whatever the operator
 * selected — a renamed zip, an HTML page, a 200 MB file of zeroes — and `watch_video` would spend a
 * charge discovering it. So the object is read BACK here, sniffed on its magic bytes exactly as
 * `sniffRasterImage` does for images, and anything that is not a video container is DELETED.
 *
 * ─── Why a range read, not a download ───
 *
 * `download()` would pull up to 200 MB into a function's heap to look at 12 bytes. A signed URL
 * plus a `Range` header reads the first 64 KB, and the response's `content-range` carries the real
 * object size — the authoritative one, not the `fileSize` the client claimed at upload time.
 *
 * A failure here always leaves storage clean: the object is removed, and the operator is told the
 * file was not a video rather than being handed an attachment that cannot be watched.
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { TRANSIENT_VIDEO_BUCKET } from '@/lib/workspace/workspace-references'
import { MAX_CHAT_VIDEO_BYTES, sniffVideo, uploadFailureMessage } from '@/lib/agent/chat-attachments'
import {
  HEAD_BYTES,
  parseUploadObjectPath,
  totalBytesFromContentRange,
} from '@/lib/agent/chat-video-upload'
import { WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * One link serves the read-back below AND the sent message's tile (ENG-841): a tile with no link reads
 * as "expired". An hour matches the image upload's preview and the history read's re-signing.
 */
const SIGNED_URL_TTL_SECONDS = 3600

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

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const objectPath = parseUploadObjectPath(body?.objectPath, workspaceId)
    if (!objectPath) {
      return NextResponse.json({ error: 'That upload could not be matched to this workspace.' }, { status: 400 })
    }
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : 'video'

    const storage = actor.client.storage.from(TRANSIENT_VIDEO_BUCKET)
    const discard = async () => {
      const { error } = await storage.remove([objectPath])
      if (error) console.error('[chat-video] could not remove a rejected upload:', error.message)
    }

    const { data: signed, error: signError } = await storage.createSignedUrl(objectPath, SIGNED_URL_TTL_SECONDS)
    if (signError || !signed?.signedUrl) {
      // The object is not there: the browser's PUT never completed. Nothing to clean up.
      return NextResponse.json(
        { error: 'That upload did not finish — try attaching the video again.' },
        { status: 400 },
      )
    }

    let head: Buffer
    let total: number | null
    try {
      const res = await fetch(signed.signedUrl, {
        headers: { range: `bytes=0-${HEAD_BYTES - 1}` },
        signal: AbortSignal.timeout(20_000),
      })
      if (!res.ok && res.status !== 206) {
        await discard()
        return NextResponse.json({ error: 'That upload could not be read back — try again.' }, { status: 400 })
      }
      head = Buffer.from(await res.arrayBuffer())
      total = totalBytesFromContentRange(res.headers.get('content-range')) ?? head.length
    } catch (e) {
      console.error('[chat-video] head read failed:', (e as Error).message)
      await discard()
      return NextResponse.json({ error: 'That upload could not be read back — try again.' }, { status: 400 })
    }

    // The declared size at upload time was a CLAIM. This is the object's real length.
    if (total > MAX_CHAT_VIDEO_BYTES) {
      await discard()
      return NextResponse.json(
        {
          error: `That video is ${Math.round(total / 1024 / 1024)} MB — the limit is ${MAX_CHAT_VIDEO_BYTES / 1024 / 1024} MB.`,
          code: 'too_large',
        },
        { status: 413 },
      )
    }

    const sniffed = sniffVideo(head)
    if (!sniffed) {
      await discard()
      return NextResponse.json(
        { error: `"${name}" isn’t a video we can read — use an MP4, MOV or WebM.` },
        { status: 400 },
      )
    }

    return NextResponse.json({
      ok: true,
      // The normalized `{bucket}/{path}` the chat route, the manifest and `watch_video` all speak.
      path: `${TRANSIENT_VIDEO_BUCKET}/${objectPath}`,
      signedUrl: signed.signedUrl,
      name,
      size: total,
      mime: sniffed.mime,
    })
  } catch (e) {
    console.error('[chat-video] finalize failed:', (e as Error).message)
    return NextResponse.json({ error: uploadFailureMessage((e as Error).message) }, { status: 500 })
  }
}
