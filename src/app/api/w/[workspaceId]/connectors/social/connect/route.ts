import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getAuthUrl } from '@/lib/social/postforme-client'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  safeReturnTo,
  setWorkspaceConnectContext,
} from '@/lib/social/workspace-connect-context'
import { VALID_SOCIAL_PLATFORMS } from '@/lib/social/posting-registry'

/**
 * Mission Control's workspace-only Post for Me connection entry point.
 *
 * Keeping this separate from `/api/social/connect` makes the tenant boundary
 * structural: a workspace card cannot accidentally create a personal binding
 * because the workspace id comes from the URL and is authorized server-side.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)

    // External Mission Control users are blocked. Regular creators and staff can.
    {
      const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const body = await req.json().catch(() => ({}))
    const platform = typeof body.platform === 'string' ? body.platform : ''
    if (!VALID_SOCIAL_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: 'A valid platform is required' }, { status: 400 })
    }

    const authParams: Parameters<typeof getAuthUrl>[0] = {
      platform,
      external_id: `workspace:${workspaceId}`,
    }
    if (platform === 'instagram') {
      authParams.platform_data = {
        instagram: { connection_type: 'instagram' },
      }
    } else if (platform === 'linkedin') {
      authParams.platform_data = {
        linkedin: { connection_type: 'organization' },
      }
    }

    const result = await getAuthUrl(authParams)
    const response = NextResponse.json({
      auth_url: result.url,
      platform: result.platform,
    })
    setWorkspaceConnectContext(response, {
      workspaceId,
      platform,
      returnTo: safeReturnTo(body.returnTo),
    })
    return response
  } catch (error) {
    console.error('[workspace social connect]', error)
    return NextResponse.json(
      { error: 'Failed to generate workspace connection URL' },
      { status: 500 },
    )
  }
}
