import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { dispatchReelPrep } from '@/lib/clip-reel/reel-dispatch'
import { builtInTemplateOf } from '@/lib/clip-reel/reel-style-recipe'
import { getReelStyle } from '@/lib/clip-reel/reel-style-store'
import { isReelKitRef, morningVideoKitsEnabled } from '@/lib/clip-reel/morning-kit'
import { reelLayoutPartsSchema } from '@/lib/clip-reel/reel-layout-parts'
import { verifyUploadedClip } from '@/lib/clip-reel/uploaded-clip'
import {
  VideoReviewRefusedError,
  approveFinishedVideo,
  requestVideoChange,
  withdrawVideoApproval,
} from '@/lib/editorial/video-review'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate, assertCanReview } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/w/[workspaceId]/today/items/[itemId]/video — ENG-1039. A person reviews the FINISHED
 * morning video: approve it (the only way it can post), take the approval back, or ask for a new
 * headline, a new trim or a different clip (a link, an uploaded file, or ENG-1503 one of the day's watched clips).
 * ENG-1846 — or several of headline, line, trim and style at once, made in one re-render.
 * ENG-1858 — or parts of the video in another of its reel template's layouts.
 *
 * Approving is a review, so a review-only (external) person may do it. A change re-renders the video
 * and spends money, so it is refused to them, like every other generation.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string; itemId: string }> }

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('withdraw') }),
  z.object({ action: z.literal('headline'), headline: z.string().max(400) }),
  // ENG-1625 — the line of context under the headline (empty takes it off).
  z.object({ action: z.literal('context'), context: z.string().max(400) }),
  z.object({ action: z.literal('trim'), start: z.number(), end: z.number() }),
  // ENG-1175 — re-make the video in another of the brand's styles.
  z.object({ action: z.literal('style'), ref: z.string().max(80) }),
  // ENG-1858 — parts of the video in another of its reel template's layouts (the whole list).
  z.object({ action: z.literal('layout'), parts: reelLayoutPartsSchema }),
  // ENG-1846 — several of the above at once, made in one re-render: only the parts that changed.
  z.object({
    action: z.literal('changes'),
    headline: z.string().max(400).optional(),
    context: z.string().max(400).optional(),
    trim: z.object({ start: z.number(), end: z.number() }).optional(),
    style: z.string().max(80).optional(),
    layout: reelLayoutPartsSchema.optional(),
  }),
  z.object({
    action: z.literal('swap'),
    /** The original post — always: it is the provenance and, usually, the credit. */
    url: z.string().url().max(2000),
    /** ENG-569 — a file the browser uploaded straight to the video bucket (`chat-video/finalize`). */
    storagePath: z.string().trim().min(1).max(600).optional(),
    /** Whose video it is, when the link does not name them (an Instagram /reel/ link does not). */
    account: z.string().trim().regex(/^@?[A-Za-z0-9._]{1,60}$/, 'Write the handle like @lovindubai.').optional(),
  }),
  // ENG-1503 — one of the clips this day's hunt watched: only its id; its link and credit are read off its row.
  z.object({ action: z.literal('use_clip'), candidateId: z.string().uuid() }),
])

const REFUSAL_STATUS: Record<string, number> = { not_found: 404, bad_change: 422, not_a_video: 422 }

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, itemId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'That request is not one this card can make.' }, { status: 400 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const service = await createServiceClient()
  const body = parsed.data
  const isReview = body.action === 'approve' || body.action === 'withdraw'
  const denial = isReview ? await assertCanReview(service, user.id, workspaceId) : await assertCanGenerate(service, user.id)
  if (denial) return denial

  const now = new Date()
  try {
    if (body.action === 'approve') {
      const result = await approveFinishedVideo(service, { workspaceId, itemId, actorUserId: user.id, now })
      return NextResponse.json({ approved: true, released: result.released })
    }
    if (body.action === 'withdraw') {
      await withdrawVideoApproval(service, { workspaceId, itemId, actorUserId: user.id })
      return NextResponse.json({ approved: false })
    }
    // Only one of THIS brand's styles: a built-in, or a learned one a person confirmed, or (ENG-1288)
    // one of its reel video styles.
    const styleRef = body.action === 'style' ? body.ref : body.action === 'changes' ? body.style : undefined
    if (styleRef !== undefined) {
      const ok = builtInTemplateOf(styleRef) !== null
        || (morningVideoKitsEnabled() && await isReelKitRef(actor.client, workspaceId, styleRef))
        || (z.string().uuid().safeParse(styleRef).success && (await getReelStyle(actor.client, workspaceId, styleRef).catch(() => null))?.status === 'confirmed')
      if (!ok) return NextResponse.json({ error: 'That is not one of your reel styles.', code: 'bad_change' }, { status: 422 })
    }
    if (body.action === 'style' || body.action === 'changes' || body.action === 'layout') {
      const change = body.action === 'style'
        ? { kind: 'style' as const, ref: body.ref }
        : body.action === 'layout'
          ? { kind: 'layout' as const, parts: body.parts }
          : { kind: 'changes' as const, headline: body.headline, context: body.context, trim: body.trim, style: body.style, layout: body.layout }
      const result = await requestVideoChange(service, { workspaceId, itemId, actorUserId: user.id, change, now })
      await dispatchReelPrep([result.reelId]).catch(() => undefined)
      return NextResponse.json({ changing: true, approvalWithdrawn: result.approvalWithdrawn }, { status: 202 })
    }
    const change = body.action === 'headline'
      ? { kind: 'headline' as const, headline: body.headline }
      : body.action === 'context'
        ? { kind: 'context' as const, context: body.context }
        : body.action === 'trim'
          ? { kind: 'trim' as const, start: body.start, end: body.end }
          : body.action === 'use_clip'
            ? { kind: 'clip' as const, candidateId: body.candidateId }
            : { kind: 'swap' as const, url: body.url, storagePath: undefined as string | undefined, account: body.account }
    if (body.action === 'swap' && body.storagePath) {
      // The path is caller-supplied: only this workspace's own object, existing, and sniffing as a video.
      const uploaded = await verifyUploadedClip(actor.client, workspaceId, body.storagePath)
      if (!uploaded.ok) return NextResponse.json({ error: uploaded.error, code: 'bad_upload' }, { status: 422 })
      if (change.kind === 'swap') change.storagePath = uploaded.path
    }
    const result = await requestVideoChange(service, { workspaceId, itemId, actorUserId: user.id, change, now })
    // Its own making slot; the per-minute sweep picks it up if this hand-off is lost.
    await dispatchReelPrep([result.reelId]).catch(() => undefined)
    return NextResponse.json({ changing: true, approvalWithdrawn: result.approvalWithdrawn }, { status: 202 })
  } catch (error) {
    if (error instanceof VideoReviewRefusedError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: REFUSAL_STATUS[error.code] ?? 409 })
    }
    throw error
  }
}
