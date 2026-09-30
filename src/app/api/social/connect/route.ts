import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getAuthUrl } from '@/lib/social/postforme-client'
import {
  safeReturnTo,
  setWorkspaceConnectContext,
} from '@/lib/social/workspace-connect-context'
import { VALID_SOCIAL_PLATFORMS } from '@/lib/social/posting-registry'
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

    // Build auth URL params for Post for Me
    const params: Parameters<typeof getAuthUrl>[0] = {
      platform,
      // Pass user ID as external_id so the callback can map the connection
      external_id: user.id,
    }

    // Instagram requires connection_type inside platform_data
    if (platform === 'instagram') {
      params.platform_data = { instagram: { connection_type: 'instagram' } }
    }
    // Quickstart projects require the organization connection type even when
    // the selected destination is a personal LinkedIn profile.
    if (platform === 'linkedin') {
      params.platform_data = { linkedin: { connection_type: 'organization' } }
    }

    const result = await getAuthUrl(params)

    const response = NextResponse.json({ auth_url: result.url, platform: result.platform })
    // Write a PERSONAL context (`workspaceId: null`). This both records where to
    // send the operator back to and overwrites any workspace-connect cookie left
    // behind by an abandoned per-client attempt — without that overwrite, starting
    // a workspace connect and then completing a PERSONAL one inside the cookie's
    // lifetime would bind the personal account to that stale workspace.
    setWorkspaceConnectContext(response, {
      workspaceId: null,
      platform,
      returnTo: safeReturnTo(returnTo),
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
