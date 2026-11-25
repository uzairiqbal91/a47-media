import { NextRequest, NextResponse } from 'next/server'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { completePostizConnection } from '@/lib/social/postiz-connect'
import { VALID_SOCIAL_PLATFORMS } from '@/lib/social/posting-registry'
import { isPostizConfigured } from '@/lib/social/social-vendor'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import {
  clearWorkspaceConnectContext,
  readWorkspaceConnectContext,
} from '@/lib/social/workspace-connect-context'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestConnector } from '@/lib/workspace/guest-own-account'

/**
 * POST /api/social/postiz/complete
 *
 * Postiz OAuth returns to Postiz, not to /api/social/callback. After the
 * operator finishes authorizing, Newsroom lists integrations and binds the
 * matching unused channel onto social_connections.
 */
export async function POST(req: NextRequest) {
  if (!isPostizConfigured()) {
    return NextResponse.json({ error: 'Postiz is not configured' }, { status: 503 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const context = readWorkspaceConnectContext(req)
  if (!context?.platform || !VALID_SOCIAL_PLATFORMS.has(context.platform)) {
    return NextResponse.json({ error: 'No pending connection to finish' }, { status: 400 })
  }
  if (!Array.isArray(context.seenIntegrationIds)) {
    return NextResponse.json({ error: 'stale_connect', platform: context.platform }, { status: 409 })
  }

  let publisherId = user.id
  if (context.workspaceId) {
    const actor = await resolveWorkspaceActor(context.workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    const guestDenial = guestCheckResponse(await checkGuestConnector(actor))
    if (guestDenial) return guestDenial
    publisherId = actor.workspace.created_by
  } else {
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial
  }

  try {
    const service = await createServiceClient()
    const result = await completePostizConnection(service, {
      publisherId,
      workspaceId: context.workspaceId,
      platform: context.platform,
    }, context.seenIntegrationIds)

    if (!result.ok) {
      return NextResponse.json({ error: result.error, platform: context.platform }, { status: 409 })
    }
    const response = NextResponse.json({
      success: true,
      platform: context.platform,
      username: result.username,
    })
    clearWorkspaceConnectContext(response)
    return response
  } catch (error) {
    console.error('[postiz-complete]', error)
    return NextResponse.json({ error: 'Failed to finish Postiz connection' }, { status: 500 })
  }
}
