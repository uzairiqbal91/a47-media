import { after, NextRequest, NextResponse } from 'next/server'
import { clearTakenBackOnApprove } from '@/lib/editorial/take-back-approval'
import {
  reviewDecisionInputSchema,
  reviewDecisionResponseSchema,
  reviewReadResponseSchema,
} from '@/lib/api/v1/review-publish-schemas'
import {
  forbiddenResponse,
  notFoundResponse,
  serverErrorResponse,
} from '@/lib/api/v1/machine-auth'
import {
  actorFailure,
  invalidRequest,
  jsonOut,
  openV1Actor,
  readJsonBody,
  refuseExternalV1Actor,
  type ServiceClient,
} from '@/lib/api/v1/v1-actor'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '@/lib/content/carousel-qa-snapshot'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { approvalStartsPaidRender } from '@/lib/content/agent-media-kinds'
import { ownCopyApprovalRefusal } from '@/lib/agent/own-copy-grounding'
import { agentVideoApprovalRefusal } from '@/lib/agent/video-approval'
import { ARTICLE_PICTURES_PENDING_CODE, articlePicturesPending } from '@/lib/content/article-pictures-state'
import { recordRejectionLearning } from '@/lib/learning/record-rejection'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { startAcceptedSlideshowAfterResponse } from '@/lib/editorial/morning-slideshow'
import { recordVersionRejection } from '@/lib/content/content-log'

const COMPLIANCE_REQUIRED = { error: 'compliance_gate_required' as const }

type OutputRow = {
  id: string
  review_status: string | null
  client_workspace_id: string | null
  content: unknown
  carousel_copy: unknown
  hero_image: unknown
  content_class: unknown
}

/**
 * Bearer twin of `POST /api/content-feed/:id/review`.
 * Unregulated pieces write server-owned `review_status`. Regulated pieces are
 * refused here; their decision is the compliance gate.
 */
export async function handleV1ReviewRead(req: NextRequest, contentOutputId: string): Promise<NextResponse> {
  const opened = await openV1Actor(req, {
    route: '/api/v1/content/[id]/review',
    resourceId: contentOutputId,
    resourceField: 'content_output_id',
  })
  if (!opened.ok) return opened.response

  try {
    const row = await loadOutput(opened.supabase, contentOutputId)
    if (!row) {
      opened.log(404)
      return notFoundResponse()
    }
    if (!row.client_workspace_id) {
      opened.log(403)
      return forbiddenResponse()
    }
    const actor = await resolveWorkspaceActor(row.client_workspace_id, opened.actorId, opened.supabase)
    if (!actor.ok) {
      const response = actorFailure(actor)
      opened.log(response.status)
      return response
    }
    const regulated = await isRegulatedWorkspace(opened.supabase, row.client_workspace_id)
    const piece = await loadPiece(opened.supabase, contentOutputId)
    opened.log(200)
    return jsonOut(reviewReadResponseSchema, {
      role: 'read',
      content_output_id: row.id,
      review_status: row.review_status,
      regulated,
      decision_path: regulated ? 'compliance' : 'content_feed',
      compliance_piece: piece,
    })
  } catch (err) {
    console.error('[api/v1] review read failed', err)
    opened.log(500)
    return serverErrorResponse()
  }
}

export async function handleV1ReviewDecision(req: NextRequest, contentOutputId: string): Promise<NextResponse> {
  const opened = await openV1Actor(req, {
    route: '/api/v1/content/[id]/review',
    resourceId: contentOutputId,
    resourceField: 'content_output_id',
  })
  if (!opened.ok) return opened.response

  const parsed = reviewDecisionInputSchema.safeParse(await readJsonBody(req))
  if (!parsed.success) {
    opened.log(400)
    return invalidRequest()
  }
  if (parsed.data.action === 'reject' && !parsed.data.rejection_reason) {
    opened.log(400)
    return invalidRequest()
  }

  try {
    const row = await loadOutput(opened.supabase, contentOutputId)
    if (!row) {
      opened.log(404)
      return notFoundResponse()
    }
    if (!row.client_workspace_id) {
      opened.log(403)
      return forbiddenResponse()
    }
    const actor = await resolveWorkspaceActor(row.client_workspace_id, opened.actorId, opened.supabase)
    if (!actor.ok) {
      const response = actorFailure(actor)
      opened.log(response.status)
      return response
    }
    if (await isRegulatedWorkspace(opened.supabase, row.client_workspace_id)) {
      opened.log(403)
      return NextResponse.json(COMPLIANCE_REQUIRED, { status: 403 })
    }

    // ENG-925 — approving an agent-video storyboard starts its paid render (agent-video-drain). An
    // external reviewer may reject one but not approve it.
    if (parsed.data.action === 'approve' && approvalStartsPaidRender(row.content)) {
      const externalDenial = await refuseExternalV1Actor(opened)
      if (externalDenial) return externalDenial
    }

    // ENG-893 review round 3, finding 8 — the client's own copy with a claim no source backs is approved
    // only by a person in the workspace; an API key is not one. The same rule (and words) the agent
    // gets from `ownCopyApprovalRefusal`; there is no shared approval function to put it in. A reject
    // stays allowed.
    const ownCopyRefused = parsed.data.action === 'approve' ? ownCopyApprovalRefusal(row.content_class) : null
    if (ownCopyRefused) {
      opened.log(403)
      return NextResponse.json({ error: 'own_copy_person_approval_required', message: ownCopyRefused }, { status: 403 })
    }

    // ENG-1181 — a reposted video reel is approved by a person who watched it; an API key is not one.
    const videoRefused = parsed.data.action === 'approve' ? agentVideoApprovalRefusal(row.content) : null
    if (videoRefused) {
      opened.log(403)
      return NextResponse.json({ error: 'video_person_approval_required', message: videoRefused }, { status: 403 })
    }

    // ENG-859 — an article whose pictures are still being made is not approved until they land.
    if (parsed.data.action === 'approve' && articlePicturesPending(row.hero_image)) {
      opened.log(409)
      return NextResponse.json({ error: ARTICLE_PICTURES_PENDING_CODE }, { status: 409 })
    }

    if (parsed.data.action === 'approve' && carouselRequiresQaEvidence(row.carousel_copy)) {
      const qa = readCarouselQaFromCarouselCopy(row.carousel_copy)
      if (!qa) {
        opened.log(422)
        return NextResponse.json({ error: 'carousel_qa_required' }, { status: 422 })
      }
      if (carouselQaHasHardBlocker(qa)) {
        opened.log(422)
        return NextResponse.json({ error: 'carousel_qa_blocked' }, { status: 422 })
      }
    }

    const updates: Record<string, unknown> = {
      review_status: parsed.data.action === 'approve' ? 'approved' : 'rejected',
      reviewed_by: opened.actorId,
      reviewed_at: new Date().toISOString(),
    }
    if (parsed.data.action === 'reject') updates.rejection_reason = parsed.data.rejection_reason

    const { data: updated, error } = await opened.supabase
      .from('content_outputs')
      .update(updates)
      .eq('id', contentOutputId)
      .select('id, review_status')
      .single()

    if (error || !updated) {
      console.error('[api/v1] review update failed', error)
      opened.log(500)
      return serverErrorResponse()
    }

    // ENG-1197 — an approved carousel whose photo slideshow a person accepted on the card is made now.
    if (parsed.data.action === 'approve') startAcceptedSlideshowAfterResponse(opened.supabase, contentOutputId)
    // ENG-1862 — approving a piece whose Today story's approval was taken back releases that story, as
    // Approve in the Library does. The approval has landed; a failure here is only logged.
    if (parsed.data.action === 'approve' && row.client_workspace_id) {
      try {
        await clearTakenBackOnApprove(opened.supabase, { workspaceId: row.client_workspace_id, contentOutputId, actorUserId: opened.actorId, now: new Date() })
      } catch (releaseError) {
        console.error('[api/v1] take-back release failed', { contentOutputId, error: releaseError instanceof Error ? releaseError.message : releaseError })
      }
    }

    if (parsed.data.action === 'reject' && parsed.data.rejection_reason) {
      const workspaceId = row.client_workspace_id
      const reason = parsed.data.rejection_reason
      const content = row.content
      const actorId = opened.actorId
      const client = opened.supabase
      await recordVersionRejection(client, contentOutputId, reason)
      after(() =>
        recordRejectionLearning({
          client,
          workspaceId,
          contentOutputId,
          createdBy: actorId,
          rejectionReason: reason,
          content,
        }),
      )
    }

    const reviewStatus = typeof updated.review_status === 'string' ? updated.review_status : null
    opened.log(200)
    return jsonOut(reviewDecisionResponseSchema, {
      role: 'propose',
      content_output_id: contentOutputId,
      action: parsed.data.action,
      review_status: reviewStatus,
    })
  } catch (err) {
    console.error('[api/v1] review decision failed', err)
    opened.log(500)
    return serverErrorResponse()
  }
}

async function loadOutput(supabase: ServiceClient, id: string): Promise<OutputRow | null> {
  const { data, error } = await supabase
    .from('content_outputs')
    .select('id, review_status, client_workspace_id, content, carousel_copy, hero_image, content_class')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data?.id) return null
  return {
    id: String(data.id),
    review_status: typeof data.review_status === 'string' ? data.review_status : null,
    client_workspace_id: typeof data.client_workspace_id === 'string' ? data.client_workspace_id : null,
    content: data.content,
    carousel_copy: data.carousel_copy,
    hero_image: data.hero_image,
    content_class: data.content_class,
  }
}

async function loadPiece(
  supabase: ServiceClient,
  contentOutputId: string,
): Promise<{ id: string; status: string } | null> {
  const { data, error } = await supabase
    .from('compliance_pieces')
    .select('id, status')
    .eq('content_output_id', contentOutputId)
    .maybeSingle()
  if (error) throw error
  if (!data?.id || typeof data.status !== 'string') return null
  return { id: String(data.id), status: data.status }
}
