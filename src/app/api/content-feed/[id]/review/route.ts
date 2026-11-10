import { NextRequest, NextResponse, after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanReview, forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { approvalStartsPaidRender, isStyledVideoContent } from '@/lib/content/agent-media-kinds'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { recordRejectionLearning } from '@/lib/learning/record-rejection'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '@/lib/content/carousel-qa-snapshot'
import { ARTICLE_PICTURES_PENDING_CODE, articlePicturesRefusal } from '@/lib/content/article-pictures-state'
import { startAcceptedSlideshowAfterResponse } from '@/lib/editorial/morning-slideshow'
import { approveCarouselWithVideo, carouselApprovedWithVideo, type CarouselWithVideo } from '@/lib/clip-reel/video-carousel-approval'
import { startClientFeedbackTurn } from '@/lib/content/client-feedback'
import { cleanApprovalNote } from '@/lib/learning/approval-notes'
import { clearTakenBackOnApprove } from '@/lib/editorial/take-back-approval'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import { parseContentLog, readPieceLogSnapshot, recordVersionRejection } from '@/lib/content/content-log'
import { FIX_LIMIT_MESSAGE, MAX_FIXES_PER_PIECE, fixCount, fixRunning, startStaffFixTurn, type StaffFixStart } from '@/lib/content/staff-fix'
import { isStaffActor } from '@/lib/workspace/resolve-workspace-actor'

type RouteParams = { params: Promise<{ id: string }> }

/**
 * POST /api/content-feed/[id]/review
 *
 * Approve or reject a content output.
 *
 * Body:
 *   action: 'approve' | 'reject'
 *   rejection_reason?: string (required when action is 'reject')
 *   fix?: true — ENG-2009 "Reject & fix it": after the reject is stored, a staff turn fixes this same
 *     piece from the note and puts it back in review. Team only; at most three per piece.
 */
export async function POST(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // ENG-588 — the panel shows signed picture links; a note quoting one is saved with the stored pointer.
  const body = durableDisplayLinks(await req.json())
  const { action, rejection_reason } = body
  // ENG-1504 — an optional "what worked" note on an approval; ignored on a rejection.
  const approvalNote = action === 'approve' ? cleanApprovalNote(body.approval_note) : null

  if (!action || !['approve', 'reject'].includes(action)) {
    return NextResponse.json(
      { error: 'action must be "approve" or "reject"' },
      { status: 400 }
    )
  }

  if (action === 'reject' && (!rejection_reason || typeof rejection_reason !== 'string')) {
    return NextResponse.json(
      { error: 'rejection_reason is required when rejecting' },
      { status: 400 }
    )
  }

  const wantsFix = action === 'reject' && body.fix === true

  // Fetch via the SERVICE client. `content_outputs_{select,update}_own` are owner-only (run publisher
  // = auth.uid(), no is_staff arm), so the RLS user client would 0-row a STAFFER reviewing a client's
  // or colleague's content → a false 404. Authorization is enforced explicitly below (U13, R10).
  const serviceClient = await createServiceClient()
  const { data: contentOutput, error: fetchError } = await serviceClient
    .from('content_outputs')
    .select(`
      id, review_status, client_workspace_id, content, carousel_copy, hero_image, generated_image_urls,
      runs!inner (publisher_id)
    `)
    .eq('id', id)
    .single()

  if (fetchError || !contentOutput) {
    return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
  }

  // Verify authorization — created_by OR is_staff on the workspace (the canonical predicate), not a
  // bare existence check. Falls back to the run publisher for pre-workspace content.
  if (contentOutput.client_workspace_id) {
    const actor = await resolveWorkspaceActor(contentOutput.client_workspace_id, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    {
      const capabilityDenial = await assertCanReview(serviceClient, user.id, contentOutput.client_workspace_id)
      if (capabilityDenial) return capabilityDenial
    }

    // Regulated content must NOT be decided via this legacy review_status path — that would be a
    // shadow approval with no separation-of-duties, on a different column than the compliance gate
    // reads. The binding decision is an independent human approver through the gate (R14, mirrors the
    // agent path executeReviewContent). Non-regulated approval stays open to any authorized staff.
    if (await isRegulatedWorkspace(serviceClient, contentOutput.client_workspace_id)) {
      return NextResponse.json(
        {
          error:
            'This is a regulated workspace — content must be approved or rejected by an independent human approver through the compliance gate, not this review action.',
        },
        { status: 403 },
      )
    }
  } else {
    // Pre-migration content: verify via run publisher_id
    const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
    if ((run as Record<string, unknown>)?.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }
  }

  // ENG-925 — approving an agent-video storyboard starts its paid render (the agent-video-drain cron
  // picks up approved storyboards). An external reviewer may reject one but not approve it.
  if (action === 'approve' && approvalStartsPaidRender(contentOutput.content)) {
    const externalDenial = await forbidIfExternal(serviceClient, user.id)
    if (externalDenial) return externalDenial
  }

  // ENG-1271 — a style-matched video's PLAN is decided on its own card (styled-plan: it holds the
  // charge and starts the make step), never here. The finished video is approved only by a person who
  // ticked "I've checked this", and never by an external review-only user.
  if (isStyledVideoContent(contentOutput.content)) {
    const planStatus = (contentOutput.content as { plan_status?: unknown }).plan_status
    // A plan still waiting or being made (a failed or expired one may be cleared away here).
    const pending = planStatus === 'awaiting_approval' || planStatus === 'swapping' || planStatus === 'approved' || planStatus === 'remaking'
    if (pending || (action === 'approve' && planStatus !== 'made')) {
      return NextResponse.json({ error: 'This is a video plan: approve or turn it down on its card.' }, { status: 409 })
    }
    if (action === 'approve') {
      if (body.checked !== true) return NextResponse.json({ error: 'Tick "I\'ve checked this" before approving.' }, { status: 422 })
      const externalDenial = await forbidIfExternal(serviceClient, user.id)
      if (externalDenial) return externalDenial
    }
  }

  // ENG-2009 — refused BEFORE the reject is stored, so a reviewer who asked for a fix never ends up
  // with a plain reject they did not choose. Clients have their own "Request changes" (ENG-1258).
  if (wantsFix) {
    if (!contentOutput.client_workspace_id || !(await isStaffActor(serviceClient, user.id))) {
      return NextResponse.json({ error: 'Only the A47 team can ask for a fix. Use Reject instead.' }, { status: 403 })
    }
    if (contentOutput.review_status === 'rejected') {
      return NextResponse.json({ error: 'This piece is already rejected or being fixed. Wait for the fix to finish.' }, { status: 409 })
    }
    const log = parseContentLog((await readPieceLogSnapshot(serviceClient, id))?.contentLog)
    if (fixCount(log) >= MAX_FIXES_PER_PIECE) {
      return NextResponse.json({ error: FIX_LIMIT_MESSAGE, code: 'fix_limit' }, { status: 409 })
    }
    // One fix at a time: the agent's render can leave the piece `draft` mid-fix, which the check above
    // does not see.
    if (fixRunning(log)) {
      return NextResponse.json({ error: 'A fix is still running on this piece. Wait for it to come back.', code: 'fix_running' }, { status: 409 })
    }
  }

  let withVideo: CarouselWithVideo = { kind: 'alone' }
  if (action === 'approve') {
    // ENG-859 — an article's pictures are made after it is saved. Approving before they land would
    // approve a piece that is about to change, so approval waits (reject does not).
    const picturesWait = articlePicturesRefusal(contentOutput.hero_image, 'approve')
    if (picturesWait) {
      return NextResponse.json(
        { error: picturesWait, code: ARTICLE_PICTURES_PENDING_CODE },
        { status: 409 },
      )
    }
    const carouselCopy = contentOutput.carousel_copy
    // Gated on the RENDERER, not on "has slides" — see `carouselRequiresQaEvidence`.
    if (carouselRequiresQaEvidence(carouselCopy)) {
      const qa = readCarouselQaFromCarouselCopy(carouselCopy)
      if (!qa) {
        return NextResponse.json(
          {
            error: 'Render and verify every carousel slide before approval.',
            code: 'carousel_qa_required',
          },
          { status: 422 },
        )
      }
      if (carouselQaHasHardBlocker(qa)) {
        return NextResponse.json(
          {
            error: 'This carousel has copy or render failures that must be fixed before approval.',
            code: 'carousel_qa_blocked',
            reasons: qa.reasonCodes,
          },
          { status: 422 },
        )
      }
    }
    // ENG-1215 — approving a video carousel also approves the carousel it was made from, when that
    // carousel is still waiting for review: its own checks run first, and one failing approves nothing.
    withVideo = await carouselApprovedWithVideo(serviceClient, contentOutput)
    if (withVideo.kind === 'refused') {
      return NextResponse.json(
        { error: withVideo.error, code: withVideo.code, ...(withVideo.check ? { check: withVideo.check } : {}) },
        { status: withVideo.status },
      )
    }
  }

  const reviewedAt = new Date().toISOString()
  if (withVideo.kind === 'with_carousel' && !(await approveCarouselWithVideo(serviceClient, withVideo.carouselId, withVideo.slides, user.id, reviewedAt))) {
    return NextResponse.json(
      { error: 'Its carousel could not be approved (it was changed or rejected meanwhile), so nothing was approved. Reload and try again.', code: 'video_carousel_source_changed' },
      { status: 409 },
    )
  }

  // Update review status
  const updates: Record<string, unknown> = {
    review_status: action === 'approve' ? 'approved' : 'rejected',
    reviewed_by: user.id,
    reviewed_at: reviewedAt,
  }

  if (action === 'reject') {
    updates.rejection_reason = rejection_reason
  }
  if (approvalNote) updates.approval_note = approvalNote

  // Update via the SERVICE client too (actor already authorized) — the owner-only RLS would otherwise
  // 0-row a staffer's approval of non-owned content, silently no-op'ing the review.
  const styledVideo = isStyledVideoContent(contentOutput.content)
  let write = serviceClient.from('content_outputs').update(updates).eq('id', id)
  // ENG-1271 — only over the video as it was read: a change started since then wins (409, look again).
  if (styledVideo) write = write.eq('content->>plan_status', String((contentOutput.content as { plan_status?: unknown }).plan_status))
  const selected = write.select('id, review_status, reviewed_by, reviewed_at, rejection_reason')
  const { data: updated, error: updateError } = styledVideo ? await selected.maybeSingle() : await selected.single()

  if (!updateError && !updated) {
    return NextResponse.json(
      { error: styledVideo ? 'The video is being changed. Look at it again once the change shows.' : 'Content output not found' },
      { status: styledVideo ? 409 : 404 },
    )
  }
  if (updateError) {
    console.error('[content-feed/review] Update error:', updateError)
    return NextResponse.json({ error: 'Failed to update review status' }, { status: 500 })
  }

  // ENG-1862 — approving a piece whose story's approval was taken back is the person's yes again: the
  // story is released to post at its slot (at once when that has passed). The approval has landed, so
  // a failure here is logged, never returned; the card still offers "Looks right — post it".
  if (action === 'approve' && contentOutput.client_workspace_id) {
    try {
      await clearTakenBackOnApprove(serviceClient, {
        workspaceId: contentOutput.client_workspace_id as string,
        contentOutputId: id,
        actorUserId: user.id,
        now: new Date(),
      })
    } catch (error) {
      console.error('[content-feed/review] take-back release failed', { pieceId: id, error: error instanceof Error ? error.message : error })
    }
  }

  // Learning distill + insert must ride `after()`, not bare `void`. On Vercel the isolate
  // freezes once the response is sent, so a fire-and-forget Haiku call + DB write was routinely
  // killed before a proposed rule landed — reject looked broken even when review_status flipped.
  // Do NOT move this onto WorkflowAgent: human review is a sync HTTP action; `after()` is the
  // established pattern for best-effort post-response work in this repo.
  // ENG-1197 — an approved carousel whose story's photo slideshow a person accepted on the card is
  // made now (once, within the day's video cap). Best-effort after the response, like the learning.
  if (action === 'approve') startAcceptedSlideshowAfterResponse(serviceClient, id)
  if (withVideo.kind === 'with_carousel') startAcceptedSlideshowAfterResponse(serviceClient, withVideo.carouselId)

  let fix: StaffFixStart | null = null
  if (action === 'reject') {
    const reason = String(rejection_reason)
    await recordVersionRejection(serviceClient, id, reason)
    if (wantsFix && contentOutput.client_workspace_id) {
      fix = await startStaffFixTurn({
        client: serviceClient,
        requesterId: user.id,
        workspaceId: contentOutput.client_workspace_id as string,
        pieceId: id,
        note: reason,
      })
    }
    // A client's request starts the staff desk on this same piece. A staff reject does not.
    // A failed start must not undo the reject.
    if (contentOutput.client_workspace_id) {
      const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
      const publisherId = typeof (run as { publisher_id?: unknown } | null)?.publisher_id === 'string'
        ? (run as { publisher_id: string }).publisher_id
        : null
      try {
        await startClientFeedbackTurn({
          client: serviceClient,
          requesterId: user.id,
          workspaceId: contentOutput.client_workspace_id as string,
          pieceId: id,
          feedback: reason,
          publisherId,
        })
      } catch (error) {
        console.error('[content-feed/review] client feedback turn failed', {
          pieceId: id,
          error: error instanceof Error ? error.message : error,
        })
      }
    }
  }

  if (contentOutput.client_workspace_id && action === 'reject') {
    const workspaceId = contentOutput.client_workspace_id as string
    const rejectionReason = String(rejection_reason)
    const content = contentOutput.content
    const createdBy = user.id
    after(() =>
      recordRejectionLearning({
        client: serviceClient,
        workspaceId,
        contentOutputId: id,
        createdBy,
        rejectionReason,
        content,
      }),
    )
  }

  return NextResponse.json({
    contentOutput: updated,
    ...(withVideo.kind === 'with_carousel' ? { alsoApproved: [withVideo.carouselId] } : {}),
    ...(fix ? { fix: fix.started ? { started: true, conversationId: fix.conversationId } : { started: false } } : {}),
  })
}
