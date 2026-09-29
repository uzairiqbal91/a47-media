import { NextRequest, NextResponse } from 'next/server'
import { forbiddenResponse, notFoundResponse, serverErrorResponse } from '@/lib/api/v1/machine-auth'
import { publishEligibilityResponseSchema } from '@/lib/api/v1/review-publish-schemas'
import {
  actorFailure,
  jsonOut,
  openV1Actor,
  type ServiceClient,
} from '@/lib/api/v1/v1-actor'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '@/lib/content/carousel-qa-snapshot'
import { ARTICLE_PICTURES_PENDING_CODE, articlePicturesPending } from '@/lib/content/article-pictures-state'
import { isContentClass, type ContentClass } from '@/lib/content/content-class'
import { sourcesGateReason } from '@/lib/content/publish-sources'
import { blockedByCancelledPlanItem } from '@/lib/editorial/sweep/approve-from-plan'
import { blockedByApprovalGate } from '@/lib/social/verify-ownership'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

const PUBLISHABLE_COMPLIANCE = new Set([
  'approved',
  'publishing',
  'partially_published',
  'publish_failed',
  'published',
])

type EligibilityRow = {
  id: string
  review_status: string | null
  client_workspace_id: string | null
  content_class: string | null
  created_at: string | null
  sources: unknown
  research_derived: boolean | null
  carousel_copy: unknown
  hero_image: unknown
}

/**
 * Read publish eligibility from server-owned rows.
 * Does not call `assertPublishAllowed` (that can re-queue) or the claim-check judge.
 */
export async function handleV1PublishEligibility(
  req: NextRequest,
  contentOutputId: string,
): Promise<NextResponse> {
  const opened = await openV1Actor(req, {
    route: '/api/v1/content/[id]/publish',
    resourceId: contentOutputId,
    resourceField: 'content_output_id',
  })
  if (!opened.ok) return opened.response

  try {
    const row = await loadRow(opened.supabase, contentOutputId)
    if (!row?.client_workspace_id) {
      opened.log(row ? 403 : 404)
      return row ? forbiddenResponse() : notFoundResponse()
    }
    const actor = await resolveWorkspaceActor(row.client_workspace_id, opened.actorId, opened.supabase)
    if (!actor.ok) {
      const response = actorFailure(actor)
      opened.log(response.status)
      return response
    }

    const regulated = await isRegulatedWorkspace(opened.supabase, row.client_workspace_id)
    const blockers: string[] = []
    if (!isWorkspaceUnlocked(actor.workspace.onboarding_status)) blockers.push('not_onboarded')

    const approval = await blockedByApprovalGate(row, async () => regulated)
    if (approval.blocked) blockers.push('not_approved')

    const cancelled = await blockedByCancelledPlanItem(opened.supabase, row.id)
    if (cancelled) blockers.push('cancelled_plan')

    // ENG-859 — an article whose pictures are still being made.
    if (articlePicturesPending(row.hero_image)) blockers.push(ARTICLE_PICTURES_PENDING_CODE)

    if (carouselRequiresQaEvidence(row.carousel_copy)) {
      const qa = readCarouselQaFromCarouselCopy(row.carousel_copy)
      blockers.push(!qa ? 'carousel_qa_required' : carouselQaHasHardBlocker(qa) ? 'carousel_qa_blocked' : '')
    }

    const sourceGate = sourcesGateReason({
      content_class: contentClassOf(row.content_class),
      created_at: row.created_at,
      sources: row.sources,
      research_derived: row.research_derived,
    })
    if (sourceGate) blockers.push('sources_required')

    if (regulated) {
      const piece = await loadPieceStatus(opened.supabase, row.id)
      if (!piece) blockers.push('no_compliance_piece')
      else if (!PUBLISHABLE_COMPLIANCE.has(piece)) blockers.push('compliance_not_approved')
    }

    const cleaned = blockers.filter((item) => item.length > 0)
    opened.log(200)
    return jsonOut(publishEligibilityResponseSchema, {
      role: 'read',
      content_output_id: row.id,
      review_status: row.review_status,
      regulated,
      blockers: cleaned,
      live_publish: cleaned.length > 0 ? 'blocked' : 'needs_execute_gates',
    })
  } catch (err) {
    console.error('[api/v1] publish eligibility failed', err)
    opened.log(500)
    return serverErrorResponse()
  }
}

async function loadRow(supabase: ServiceClient, id: string): Promise<EligibilityRow | null> {
  const { data, error } = await supabase
    .from('content_outputs')
    .select('id, review_status, client_workspace_id, content_class, created_at, sources, research_derived, carousel_copy, hero_image')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data?.id) return null
  return {
    id: String(data.id),
    review_status: typeof data.review_status === 'string' ? data.review_status : null,
    client_workspace_id: typeof data.client_workspace_id === 'string' ? data.client_workspace_id : null,
    content_class: typeof data.content_class === 'string' ? data.content_class : null,
    created_at: typeof data.created_at === 'string' ? data.created_at : null,
    sources: data.sources,
    research_derived: typeof data.research_derived === 'boolean' ? data.research_derived : null,
    carousel_copy: data.carousel_copy,
    hero_image: data.hero_image,
  }
}

function contentClassOf(value: string | null): ContentClass | null {
  // ENG-893 — every stored class, from the one list; an unknown string is still NULL (fail closed).
  return isContentClass(value) ? value : null
}

async function loadPieceStatus(supabase: ServiceClient, contentOutputId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('compliance_pieces')
    .select('status')
    .eq('content_output_id', contentOutputId)
    .maybeSingle()
  if (error) throw error
  return typeof data?.status === 'string' ? data.status : null
}
