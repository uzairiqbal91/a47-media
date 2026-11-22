import { NextRequest, NextResponse } from 'next/server'
import { notFoundResponse } from '@/lib/api/v1/machine-auth'
import { socialPublishInputSchema, socialPublishResponseSchema } from '@/lib/api/v1/review-publish-schemas'
import {
  actorFailure,
  invalidRequest,
  jsonOut,
  openV1Actor,
  refuseExternalV1Actor,
  readJsonBody,
  serverErrorResponse,
} from '@/lib/api/v1/v1-actor'
import { publishContentOutputHeadless } from '@/lib/social/publish-headless'
import type { SocialPlatform } from '@/lib/social/post-helpers'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

/**
 * Real social publish through `publishContentOutputHeadless` (the same stack as
 * `POST /api/social/post`). The workspace id is the row's, never the request.
 * A lost provider response is `unknown`, not a failure to retry.
 */
export async function handleV1SocialPublish(
  req: NextRequest,
  contentOutputId: string,
): Promise<NextResponse> {
  const opened = await openV1Actor(req, {
    route: '/api/v1/content/[id]/publish/social',
    resourceId: contentOutputId,
    resourceField: 'content_output_id',
  })
  if (!opened.ok) return opened.response
  const externalDenial = await refuseExternalV1Actor(opened)
  if (externalDenial) return externalDenial

  const parsed = socialPublishInputSchema.safeParse(await readJsonBody(req))
  if (!parsed.success) {
    opened.log(400)
    return invalidRequest()
  }

  try {
    const { data, error } = await opened.supabase
      .from('content_outputs')
      .select('id, client_workspace_id')
      .eq('id', contentOutputId)
      .maybeSingle()
    if (error) throw error
    if (!data?.id) {
      opened.log(404)
      return notFoundResponse()
    }
    const workspaceId = typeof data.client_workspace_id === 'string' ? data.client_workspace_id : ''
    if (!workspaceId) {
      opened.log(403)
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const actor = await resolveWorkspaceActor(workspaceId, opened.actorId, opened.supabase, {
      requireOnboarded: true,
    })
    if (!actor.ok) {
      const response = actorFailure(actor)
      opened.log(response.status)
      return response
    }

    const platform = parsed.data.platform as SocialPlatform
    const outcome = await publishContentOutputHeadless(opened.supabase, {
      contentOutputId,
      workspaceId,
      platform,
      actorUserId: opened.actorId,
      publisherUserId: opened.actorId,
      ...(parsed.data.postType ? { postType: parsed.data.postType } : {}),
      ...(parsed.data.includeSources === undefined ? {} : { includeSources: parsed.data.includeSources }),
      // ENG-2231 — no person is in front of the piece: an AI likeness of a real person is refused.
      machineActor: true,
      reason: { kind: 'operator' },
    })

    if (!outcome.ok && outcome.submitted === 'unknown') {
      opened.log(200, { channel: 'social', outcome: 'unknown' })
      return jsonOut(socialPublishResponseSchema, {
        role: 'execute',
        channel: 'social',
        content_output_id: contentOutputId,
        platform: parsed.data.platform,
        status: 'unknown',
        post_row_id: null,
        external_id: null,
        retry_safe: false,
      })
    }

    if (!outcome.ok) {
      if (outcome.actorFailure) {
        const response = actorFailure(outcome.actorFailure)
        opened.log(response.status)
        return response
      }
      const status = outcome.http?.status ?? 422
      opened.log(status, { channel: 'social', refusal: outcome.refusal.code })
      return NextResponse.json({ error: outcome.refusal.code }, { status })
    }

    opened.log(200, { channel: 'social', outcome: 'uploading' })
    return jsonOut(socialPublishResponseSchema, {
      role: 'execute',
      channel: 'social',
      content_output_id: contentOutputId,
      platform: parsed.data.platform,
      status: 'uploading',
      post_row_id: outcome.postRowId,
      external_id: outcome.externalId,
      retry_safe: false,
    })
  } catch (err) {
    console.error('[api/v1] social publish failed', err)
    opened.log(500)
    return serverErrorResponse()
  }
}
