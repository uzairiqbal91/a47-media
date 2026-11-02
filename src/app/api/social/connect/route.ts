import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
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
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/social/connect
 *
 * Generate a Post for Me OAuth URL for connecting a **personal / self-serve**
 * social account. The user is redirected to the platform's OAuth page (via Post
 * for Me's Quickstart app). After auth, Post for Me redirects to our
 * project-level redirect URL (set in the Post for Me dashboard), which should
 * point to /api/social/callback.
 *
 * This route is personal-scope ONLY. Per-client (workspace) connections go
 * through POST /api/w/[workspaceId]/connectors/social/connect, where the
 * workspace id comes from the URL and is authorized server-side. Keeping the
 * tenant boundary structural — rather than trusting a `workspaceId` in this
 * body — is the whole point of that split.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // External Mission Control users are blocked. Regular creators and staff can.
    {
      const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const body = await req.json()
    const { platform, returnTo } = body as { platform?: string; returnTo?: string }

    if (!platform || !VALID_SOCIAL_PLATFORMS.has(platform)) {
      return NextResponse.json(
        { error: `Invalid platform. Must be one of: ${Array.from(VALID_SOCIAL_PLATFORMS).join(', ')}` },
        { status: 400 }
      )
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
      : await getAuthUrl(pfmConnectParams(platform, user.id))
    const authUrl = connected.url
    const responsePlatform = 'platform' in connected ? connected.platform : platform

    const response = NextResponse.json({
      auth_url: authUrl,
      platform: responsePlatform,
      vendor,
    })
    // Write a PERSONAL context (`workspaceId: null`). This both records where to
    // send the operator back to and overwrites any workspace-connect cookie left
    // behind by an abandoned per-client attempt — without that overwrite, starting
    // a workspace connect and then completing a PERSONAL one inside the cookie's
    // lifetime would bind the personal account to that stale workspace.
    setWorkspaceConnectContext(response, {
      workspaceId: null,
      platform,
      returnTo: safeReturnTo(returnTo),
      ...(seenIntegrationIds !== undefined ? { seenIntegrationIds } : {}),
    })
    return response
  } catch (error) {
    console.error('Social connect error:', error)
    return NextResponse.json(
      { error: 'Failed to generate connection URL' },
      { status: 500 }
    )
  }
}

function pfmConnectParams(platform: string, externalId: string): Parameters<typeof getAuthUrl>[0] {
  const params: Parameters<typeof getAuthUrl>[0] = {
    platform,
    external_id: externalId,
  }
  if (platform === 'instagram') {
    params.platform_data = { instagram: { connection_type: 'instagram' } }
  }
  if (platform === 'linkedin') {
    params.platform_data = { linkedin: { connection_type: linkedInConnectionType() } }
  }
  return params
}
