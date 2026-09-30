import { NextRequest, NextResponse, after } from 'next/server'
import { recordRejectionLearning } from '@/lib/learning/record-rejection'
import { complianceDecisionResponseSchema } from '@/lib/api/v1/review-publish-schemas'
import { serverErrorResponse } from '@/lib/api/v1/machine-auth'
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
  approvePiece,
  gateErrorToHttp,
  loadPiece,
  rejectPiece,
  resolveActorContext,
  submitForApproval,
  type CompliancePiece,
} from '@/lib/compliance/gate'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import type { ZodTypeAny } from 'zod'

type Action = 'approve' | 'reject' | 'submit'

/**
 * Bearer twin of `/api/compliance/:pieceId` submit, approve, and reject.
 * The human is `X-Actor-Id`, re-checked as workspace owner or staff, then the
 * compliance gate runs. Actor email comes from Auth, never the body.
 */
export async function handleV1ComplianceDecision(
  req: NextRequest,
  pieceId: string,
  action: Action,
  schema: ZodTypeAny,
): Promise<NextResponse> {
  const opened = await openV1Actor(req, {
    route: `/api/v1/compliance/[pieceId]/${action}`,
    resourceId: pieceId,
    resourceField: 'piece_id',
  })
  if (!opened.ok) return opened.response
  // Approve and reject are the review an external user may do; submit is not (ENG-925).
  if (action === 'submit') {
    const externalDenial = await refuseExternalV1Actor(opened)
    if (externalDenial) return externalDenial
  }

  const parsed = schema.safeParse(await readJsonBody(req))
  if (!parsed.success) {
    opened.log(400)
    return invalidRequest()
  }

  try {
    let piece: CompliancePiece
    try {
      piece = await loadPiece(opened.supabase, pieceId)
    } catch (err) {
      const mapped = gateErrorToHttp(err)
      opened.log(mapped.status)
      return complianceHttp(mapped)
    }

    const actor = await resolveWorkspaceActor(piece.client_workspace_id, opened.actorId, opened.supabase)
    if (!actor.ok) {
      const response = actorFailure(actor)
      opened.log(response.status)
      return response
    }

    const context = await resolveActorContext(opened.supabase, piece, opened.actorId)
    if (action === 'submit' && !context.isStaff && !context.isCreator) {
      opened.log(403)
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }
    if (action !== 'submit' && !context.isApprover) {
      opened.log(403)
      return NextResponse.json({ error: 'not_approver' }, { status: 403 })
    }

    const actorEmail = await lookupActorEmail(opened.supabase, opened.actorId)
    const fields = complianceFields(parsed.data)
    const expectedVersion = fields.expectedVersion
    if (action === 'approve') {
      await approvePiece(opened.supabase, {
        pieceId,
        userId: opened.actorId,
        actorEmail,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      })
    } else if (action === 'reject') {
      await rejectPiece(opened.supabase, {
        pieceId,
        userId: opened.actorId,
        actorEmail,
        reason: fields.reason ?? '',
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      })
      // ENG-892 — a regulated client's rejection teaches its workspace like any other.
      const { client_workspace_id: workspaceId, content_output_id: contentOutputId } = piece
      const reason = fields.reason ?? ''
      const client = opened.supabase
      const createdBy = opened.actorId
      after(() => recordRejectionLearning({ client, workspaceId, contentOutputId, createdBy, rejectionReason: reason }))
    } else {
      await submitForApproval(opened.supabase, {
        pieceId,
        userId: opened.actorId,
        actorEmail,
      })
    }

    const stored = await loadPiece(opened.supabase, pieceId)
    opened.log(200, { action })
    return jsonOut(complianceDecisionResponseSchema, {
      role: 'propose',
      piece_id: pieceId,
      action,
      status: stored.status,
    })
  } catch (err) {
    const mapped = gateErrorToHttp(err)
    if (mapped.status >= 500 && !mapped.body.code) {
      console.error('[api/v1] compliance decision failed', err)
    }
    opened.log(mapped.status >= 500 && !mapped.body.code ? 500 : mapped.status)
    return complianceHttp(mapped)
  }
}

function complianceFields(data: unknown): { reason?: string; expectedVersion?: number } {
  if (!data || typeof data !== 'object') return {}
  const rec = data as Record<string, unknown>
  const reason = typeof rec.reason === 'string' ? rec.reason : undefined
  const expectedVersion = typeof rec.expectedVersion === 'number' ? rec.expectedVersion : undefined
  return {
    ...(reason === undefined ? {} : { reason }),
    ...(expectedVersion === undefined ? {} : { expectedVersion }),
  }
}

function complianceHttp(mapped: { status: number; body: { code?: string } }): NextResponse {
  if (mapped.status >= 500 && !mapped.body.code) return serverErrorResponse()
  const code = mapped.body.code ?? (mapped.status === 404 ? 'not_found' : 'compliance_blocked')
  return NextResponse.json({ error: code }, { status: mapped.status })
}

async function lookupActorEmail(supabase: ServiceClient, actorId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.admin.getUserById(actorId)
    if (error || data?.user?.id !== actorId) return null
    const email = typeof data.user.email === 'string' ? data.user.email.trim() : ''
    return email.length > 0 ? email : null
  } catch {
    return null
  }
}
