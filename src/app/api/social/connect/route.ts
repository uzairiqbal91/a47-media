import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAuthUrl } from '@/lib/social/postforme-client'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

const VALID_PLATFORMS = new Set(['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'])

/**
 * POST /api/social/connect
 *
 * Generate a Post for Me OAuth URL for connecting a social account.
 * The user is redirected to the platform's OAuth page (via Post for Me's
 * Quickstart app). After auth, Post for Me redirects to our project-level
 * redirect URL (set in the Post for Me dashboard), which should point to
 * /api/social/callback.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { platform, workspaceId } = body as { platform?: string; workspaceId?: string }

    if (!platform || !VALID_PLATFORMS.has(platform)) {
      return NextResponse.json(
        { error: `Invalid platform. Must be one of: ${Array.from(VALID_PLATFORMS).join(', ')}` },
        { status: 400 }
      )
    }

    let externalId = user.id
    if (workspaceId) {
      const actor = await resolveWorkspaceActor(workspaceId, user.id)
      if (!actor.ok) return workspaceActorErrorResponse(actor)
      externalId = `workspace:${workspaceId}`
    }

    // Build auth URL params for Post for Me
    const params: Parameters<typeof getAuthUrl>[0] = {
      platform,
      // Pass user ID as external_id so the callback can map the connection
      external_id: externalId,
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
    if (workspaceId) {
      response.cookies.set(
        'pfm_workspace_connect',
        Buffer.from(JSON.stringify({ workspaceId, platform, createdAt: Date.now() })).toString('base64url'),
        {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          maxAge: 10 * 60,
          path: '/',
        },
      )
    }
    return response
  } catch (error) {
    console.error('Social connect error:', error)
    return NextResponse.json(
      { error: 'Failed to generate connection URL' },
      { status: 500 }
    )
  }
}
