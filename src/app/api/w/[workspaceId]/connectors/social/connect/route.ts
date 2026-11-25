import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAuthUrl, linkedInConnectionType } from '@/lib/social/postforme-client'
import type { SocialPlatform } from '@/lib/social/post-helpers'
import { getConnectUrl } from '@/lib/social/postiz-client'
import { POSTIZ_SEEN_INTEGRATION_CAP, seenPostizIntegrationIds } from '@/lib/social/postiz-connect'
import { VALID_SOCIAL_PLATFORMS } from '@/lib/social/posting-registry'
import { activeSocialVendor } from '@/lib/social/social-vendor'
import {
  safeReturnTo,
  setWorkspaceConnectContext,
} from '@/lib/social/workspace-connect-context'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestConnector } from '@/lib/workspace/guest-own-account'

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
    const guestDenial = guestCheckResponse(await checkGuestConnector(actor))
    if (guestDenial) return guestDenial

    // ENG-1017: allowlist users may connect on their own client. Staff keep the same flow.
    // `resolveWorkspaceActor` already refuses a workspace they are not allowlisted for.

    const body = await req.json().catch(() => ({}))
    const platform = typeof body.platform === 'string' ? body.platform : ''
    if (!VALID_SOCIAL_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: 'A valid platform is required' }, { status: 400 })
    }

    const vendor = activeSocialVendor()
    const seenIntegrationIds = vendor === 'postiz'
      ? await seenPostizIntegrationIds(platform)
      : undefined
    if (seenIntegrationIds && seenIntegrationIds.length > POSTIZ_SEEN_INTEGRATION_CAP) {
      return NextResponse.json(
        { error: 'Too many channels on this platform to connect safely' },
        { status: 409 },
      )
    }
    const connected = vendor === 'postiz'
      ? await getConnectUrl(platform as SocialPlatform)
      : await getAuthUrl(pfmWorkspaceAuthParams(platform, workspaceId))
    const authUrl = connected.url
    const responsePlatform = 'platform' in connected ? connected.platform : platform
    const response = NextResponse.json({
      auth_url: authUrl,
      platform: responsePlatform,
      vendor,
    })
    setWorkspaceConnectContext(response, {
      workspaceId,
      platform,
      returnTo: safeReturnTo(body.returnTo),
      ...(seenIntegrationIds !== undefined ? { seenIntegrationIds } : {}),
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

function pfmWorkspaceAuthParams(platform: string, workspaceId: string): Parameters<typeof getAuthUrl>[0] {
  const authParams: Parameters<typeof getAuthUrl>[0] = {
    platform,
    external_id: `workspace:${workspaceId}`,
  }
  if (platform === 'instagram') {
    authParams.platform_data = { instagram: { connection_type: 'instagram' } }
  } else if (platform === 'linkedin') {
    authParams.platform_data = { linkedin: { connection_type: linkedInConnectionType() } }
  }
  return authParams
}
