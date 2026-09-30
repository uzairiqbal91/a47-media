/**
 * POST /api/w/[workspaceId]/today/items/[itemId]/footage — ENG-533 (ENG-529 U3).
 *
 * The clip a reel will be made from, supplied by a human — either a pasted link, or a file.
 *
 * ── Two content types, one write ──
 *
 *   `application/json`     `{ clipUrl, licenceNote?, ownerHandle? }`  — a link they have rights to
 *   `multipart/form-data`  `file` (+ `licenceNote`, `ownerHandle`)     — an upload
 *
 * ── Why `ownerHandle` is asked for at all (ENG-534) ──
 *
 * D15 makes the on-screen credit a CONDITION of use, and the compositor's clearance gate refuses a
 * supplied clip that names nobody. A pasted Instagram permalink carries the handle in its path, so
 * the field is optional; a direct media URL or an upload carries it nowhere, and without it the
 * piece falls back to a carousel with the client never told why. One optional input is the whole
 * fix, and `supplyItemFootage` keeps the morning run's candidate handle when the field is left
 * blank.
 *
 * Both end in `supplyItemFootage`, which merges `footage` into `material` rather than replacing the
 * column. `material` also carries `facts_available` — the facts the morning run established — and a
 * wholesale write would take them with it, with nothing anywhere saying so.
 *
 * ── The upload's size ceiling is the PLATFORM's, and it is said out loud ──
 *
 * A Vercel API route's request body caps at 4.5 MB. A 20-second 1080p clip is frequently larger
 * than that, so the honest answer for a big file is the paste-a-link path, and the refusal below
 * says exactly that rather than failing at the edge with a 413 nobody can act on. `uploadChatAttachment`
 * is a Server Action for precisely this reason (`serverActions.bodySizeLimit` is 100 MB), and lifting
 * this ceiling means moving the upload arm there — see the PR's "what this does not do".
 *
 * ── The bytes decide, not the declared type ──
 *
 * `Content-Type` on an upload is attacker-controlled. The stored extension and the recorded mime
 * come from a magic-number sniff, and a file that sniffs as nothing we recognise is refused —
 * a private bucket is not a free CDN for arbitrary content.
 *
 * ── Why a link is not fetched ──
 *
 * Nothing here dereferences `clipUrl`. A server-side fetch of a caller-chosen address is an
 * outbound request amplifier, and the compositor (U4v) is the unit that will fetch the clip, behind
 * `safeFetch`, at the moment it needs the bytes. This route records a claim; it does not act on it.
 *
 * 200 → `{ item }`
 * 400 → malformed body, no file, or a file that is not a video
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or the workspace is not live
 * 404 → no such piece in this workspace
 * 409 → the piece is already being made — too late to change what it is made from
 * 413 → the upload is over what a route body can carry
 * 429 → over the per-user cap
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { supplyItemFootage } from '@/lib/editorial/footage-supply'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  transientAttachmentPath,
} from '@/lib/workspace/workspace-references'
import { sniffVideo } from '@/lib/agent/chat-attachments'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string; itemId: string }> }

const FOOTAGE_MAX_PER_WINDOW = 12
const FOOTAGE_WINDOW_MS = 60_000

/**
 * The route-body ceiling, held BELOW Vercel's own 4.5 MB so the refusal is ours and carries a
 * sentence, rather than the platform's, which arrives as a bare 413 at the edge.
 */
export const MAX_FOOTAGE_UPLOAD_BYTES = 4 * 1024 * 1024

/**
 * ENG-566 moved the sniffer to `chat-attachments.ts`, beside `sniffRasterImage`, when the chat
 * composer became the second caller. Same signatures, same posture — one copy, so a container this
 * route accepts and the chat upload rejects cannot happen.
 *
 * ⚠ The BUCKET below is a separate question, tracked as ENG-569: this route writes video into
 * `agent-chat-attachments`, whose production config is 10 MB and images only. Moving it to
 * `agent-chat-video` also means teaching the clip-reel consumer chain to re-sign from that bucket,
 * so it is deliberately not folded into this change.
 */

/**
 * A link the client pasted.
 *
 * `http`/`https` only, and a length cap that matches `itemFootageSchema.clip_url`'s 2000 characters
 * — a value the store would truncate is a value the client cannot verify was recorded.
 */
const pasteSchema = z.object({
  clipUrl: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine((value) => /^https?:\/\//i.test(value), {
      message: 'expected a web address starting with http:// or https://',
    }),
  licenceNote: z.string().trim().max(2000).nullish(),
  /** `@handle` or `handle`. Normalised by the store, which is the one place that spelling lives. */
  ownerHandle: z.string().trim().max(200).nullish(),
})

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId, itemId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const limit = checkRateLimit(`today-footage:${user.id}`, FOOTAGE_MAX_PER_WINDOW, FOOTAGE_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many uploads at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  const contentType = req.headers.get('content-type') ?? ''
  let clipUrl: string | null = null
  let clipStoragePath: string | null = null
  let licenceNote: string | null = null
  let ownerHandle: string | null = null

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    if (!form) return NextResponse.json({ error: 'Could not read that upload.' }, { status: 400 })

    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No clip was attached.' }, { status: 400 })
    }
    if (file.size === 0) return NextResponse.json({ error: 'That file is empty.' }, { status: 400 })
    if (file.size > MAX_FOOTAGE_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          error:
            'That clip is too big to upload here (4 MB is the limit). Put it somewhere you can link to and paste the link instead.',
          code: 'too_large',
        },
        { status: 413 },
      )
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    const sniffed = sniffVideo(buffer)
    if (!sniffed) {
      return NextResponse.json(
        {
          error: `"${file.name || 'That file'}" is not a video we can read — use an MP4, MOV or WebM.`,
        },
        { status: 400 },
      )
    }

    const objectPath = transientAttachmentPath(workspaceId, sniffed.ext)
    const { error: uploadError } = await actor.client.storage
      .from(TRANSIENT_ATTACHMENT_BUCKET)
      .upload(objectPath, buffer, { contentType: sniffed.mime, upsert: false })

    if (uploadError) {
      console.error('[today/footage] upload failed', { itemId, error: uploadError.message })
      return NextResponse.json({ error: 'Could not save that clip. Try again.' }, { status: 500 })
    }

    // The NORMALIZED `{bucket}/{path}`, which is what `normalizeOwnStorageReference` recognises and
    // what the compositor will re-sign from. Never a signed URL: its token would be stored on the
    // row and would expire long before the clip is used.
    clipStoragePath = `${TRANSIENT_ATTACHMENT_BUCKET}/${objectPath}`
    const note = form.get('licenceNote')
    licenceNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 2000) : null
    const handle = form.get('ownerHandle')
    ownerHandle = typeof handle === 'string' && handle.trim() ? handle.trim().slice(0, 200) : null
  } else {
    const parsed = pasteSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Paste a link to the clip, starting with http:// or https://.' },
        { status: 400 },
      )
    }
    clipUrl = parsed.data.clipUrl
    licenceNote = parsed.data.licenceNote?.trim() || null
    ownerHandle = parsed.data.ownerHandle?.trim() || null
  }

  try {
    const result = await supplyItemFootage(actor.client, {
      itemId,
      workspaceId,
      actorUserId: actor.actorUserId,
      clipUrl,
      clipStoragePath,
      licenceNote,
      ownerHandle,
    })

    if (!result.ok) {
      if (result.reason === 'item_not_found') {
        return NextResponse.json({ error: 'No such piece on this card.' }, { status: 404 })
      }
      return NextResponse.json(
        {
          error: 'This piece is already being made — too late to change what it is made from.',
          code: 'too_late',
        },
        { status: 409 },
      )
    }

    return NextResponse.json({ item: result.item })
  } catch (err) {
    console.error('[today/footage] supply failed', { itemId, err })
    return NextResponse.json({ error: 'Could not record that clip.' }, { status: 500 })
  }
}
