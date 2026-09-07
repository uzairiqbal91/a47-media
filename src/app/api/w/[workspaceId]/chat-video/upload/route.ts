/**
 * ENG-566 — hand the browser a signed URL it can upload a video straight to.
 *
 * ─── Why not the Server Action the images use ───
 *
 * `uploadChatAttachment` is a Server Action precisely because Vercel caps an API route's request
 * body at 4.5 MB while `serverActions.bodySizeLimit` is 100 MB — which was the right trade when the
 * payload was a phone photo. A video is up to 200 MB, so it cannot travel through OUR compute at
 * all: the bytes go browser → Supabase directly, and this route only decides whether they may.
 * `src/app/api/ai-videos/upload-video/route.ts` is the same shape, and this follows it deliberately
 * rather than inventing a second one.
 *
 * ─── What this route is actually protecting ───
 *
 * A signed upload URL bypasses every body limit, so the gates are here and nowhere else:
 * authentication, `resolveWorkspaceActor` (a still-onboarding workspace is not free CDN space), a
 * declared-size refusal, and a per-user rate limit. The bucket's own `file_size_limit` and
 * `allowed_mime_types` are what BIND server-side — a client that lies about `fileSize` gets a 413
 * from storage, not an accepted 2 GB object.
 *
 * The upload is only half of it: `POST …/chat-video/finalize` reads the first bytes back and
 * refuses anything that is not really a video, so a signed URL cannot be used to park arbitrary
 * bytes in the workspace's storage under an mp4 name.
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkRateLimit } from '@/lib/api/rate-limit'
import {
  TRANSIENT_VIDEO_BUCKET,
  transientAttachmentPath,
} from '@/lib/workspace/workspace-references'
import { MAX_CHAT_VIDEO_BYTES, uploadFailureMessage } from '@/lib/agent/chat-attachments'
import { WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Uploads per user per hour. A signed URL skips every body limit, so this is the ceiling on abuse. */
const MAX_UPLOADS_PER_HOUR = 30
const HOUR_MS = 60 * 60 * 1000

/** Smaller than any real video container's header — anything under this is not a file we can read. */
const MIN_VIDEO_BYTES = 1_000

/**
 * What the composer offers — and it must be a SUBSET of the bucket's own `allowed_mime_types`.
 *
 * The bucket is the thing that actually binds: supabase-js sends the browser `File`'s type on the
 * multipart part, and storage rejects a type outside its list before any of our code runs. The
 * bucket is `{video/mp4, video/webm}` on both environments, so listing `video/quicktime` here (and
 * in the picker's `accept`) only promised iPhone operators an upload that fails at the PUT with a
 * raw storage error. MOV support is a bucket change on BOTH environments, tracked separately —
 * until then this list tells the truth. `chat-attachments.ts` still SNIFFS MOV, deliberately: a
 * container that lies about itself is caught server-side either way.
 */
const ALLOWED_UPLOAD_TYPES: Record<string, 'mp4' | 'webm'> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
}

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

    // The same gate the chat route and the image upload use: a workspace still in onboarding is not
    // driven, and its storage is not a free CDN. Before the rate limiter, so a locked workspace's
    // refusals never consume another workspace's budget.
    const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
      requireOnboarded: true,
    })
    if (!actor.ok) {
      return actor.reason === 'not_onboarded'
        ? NextResponse.json({ error: WORKSPACE_LOCKED_REFUSAL }, { status: 403 })
        : workspaceActorErrorResponse(actor)
    }

    const limit = checkRateLimit(`chat-video-upload:${user.id}`, MAX_UPLOADS_PER_HOUR, HOUR_MS)
    if (!limit.allowed) {
      return NextResponse.json(
        { error: `Too many video uploads — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
        { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
      )
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const fileSize = typeof body?.fileSize === 'number' ? body.fileSize : NaN
    const contentType = typeof body?.contentType === 'string' ? body.contentType.toLowerCase() : ''

    const ext = ALLOWED_UPLOAD_TYPES[contentType]
    if (!ext) {
      return NextResponse.json({ error: 'That file must be an MP4, MOV or WebM video.' }, { status: 400 })
    }
    if (!Number.isFinite(fileSize) || fileSize < MIN_VIDEO_BYTES) {
      return NextResponse.json({ error: 'That file is too small to be a video.' }, { status: 400 })
    }
    if (fileSize > MAX_CHAT_VIDEO_BYTES) {
      return NextResponse.json(
        {
          error: `That video is ${Math.round(fileSize / 1024 / 1024)} MB — the limit is ${MAX_CHAT_VIDEO_BYTES / 1024 / 1024} MB. Trim it, or export it smaller, and try again.`,
          code: 'too_large',
        },
        { status: 413 },
      )
    }

    const objectPath = transientAttachmentPath(workspaceId, ext)
    const { data: signed, error: signError } = await actor.client.storage
      .from(TRANSIENT_VIDEO_BUCKET)
      .createSignedUploadUrl(objectPath)
    if (signError || !signed) {
      console.error('[chat-video] signed upload url failed:', signError?.message)
      return NextResponse.json({ error: uploadFailureMessage(signError?.message) }, { status: 500 })
    }

    return NextResponse.json({
      signedUrl: signed.signedUrl,
      token: signed.token,
      bucket: TRANSIENT_VIDEO_BUCKET,
      objectPath,
      // Not returned as a usable attachment path: nothing is attached until `finalize` has seen the
      // bytes. The client passes `objectPath` back there.
    })
  } catch (e) {
    console.error('[chat-video] upload route failed:', (e as Error).message)
    return NextResponse.json({ error: uploadFailureMessage((e as Error).message) }, { status: 500 })
  }
}
