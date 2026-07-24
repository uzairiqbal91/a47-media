import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listAccounts } from '@/lib/social/postforme-client'
import { SOCIAL_CONNECTION_CONFLICT } from '@/lib/social/connection-scope'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

const WORKSPACE_COOKIE = 'pfm_workspace_connect'

interface WorkspaceConnectContext {
  workspaceId: string
  platform: string
  createdAt: number
}

function readWorkspaceContext(req: NextRequest): WorkspaceConnectContext | null {
  const value = req.cookies.get(WORKSPACE_COOKIE)?.value
  if (!value) return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as WorkspaceConnectContext
    if (
      !parsed.workspaceId ||
      !parsed.platform ||
      !Number.isFinite(parsed.createdAt) ||
      Date.now() - parsed.createdAt > 10 * 60 * 1000
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function redirectAndClear(url: URL) {
  const response = NextResponse.redirect(url)
  response.cookies.delete(WORKSPACE_COOKIE)
  return response
}

/**
 * GET /api/social/callback
 *
 * Post for Me redirects here after a user completes OAuth.
 * We sync the newly connected account from Post for Me into our
 * social_connections table, then redirect to Settings with a success indicator.
 *
 * Post for Me's redirect includes query params with account info.
 * We also check Post for Me's account list to find the newly connected account
 * and store the postforme_account_id.
 */
export async function GET(req: NextRequest) {
  const workspaceContext = readWorkspaceContext(req)
  const settingsUrl = new URL(
    workspaceContext ? `/w/${workspaceContext.workspaceId}/connectors` : '/dashboard/settings',
    req.url,
  )
  settingsUrl.searchParams.set('tab', 'integrations')

  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      settingsUrl.searchParams.set('error', 'not_authenticated')
      return redirectAndClear(settingsUrl)
    }

    const callbackSucceeded = req.nextUrl.searchParams.get('isSuccess')
    const callbackError = req.nextUrl.searchParams.get('error')
    if (callbackSucceeded === 'false' || callbackError) {
      settingsUrl.searchParams.set('error', callbackError || 'connection_cancelled')
      return redirectAndClear(settingsUrl)
    }

    let workspaceOwnerId: string | null = null
    let externalId = user.id
    if (workspaceContext) {
      const actor = await resolveWorkspaceActor(workspaceContext.workspaceId, user.id)
      if (!actor.ok) return workspaceActorErrorResponse(actor)
      workspaceOwnerId = actor.workspace.created_by
      externalId = `workspace:${workspaceContext.workspaceId}`
    }

    // Fetch accounts from Post for Me and scope to the current user.
    //
    // The Post for Me API key is tenant-wide, so `listAccounts()` returns
    // every account anyone has connected. We MUST filter by the `external_id`
    // we supplied at auth-url creation (user.id) — otherwise another user's
    // newly-connected account could be bound to this user's social_connections
    // row (cross-tenant account hijacking).
    const accounts = (await listAccounts({ externalId })).filter((account) => {
      if (account.external_id !== externalId) return false
      if (!workspaceContext) return true
      return mapPfmPlatform(account.platform) === workspaceContext.platform
    })

    if (accounts.length === 0) {
      settingsUrl.searchParams.set('error', 'no_account_found')
      return redirectAndClear(settingsUrl)
    }

    // Sync the user's own connected accounts into social_connections
    const serviceClient = await createServiceClient()
    let lastConnectedPlatform = ''

    for (const account of accounts) {
      if (account.status === 'disconnected') continue

      const platform = mapPfmPlatform(account.platform)
      if (!platform) continue

      lastConnectedPlatform = platform

      await serviceClient
        .from('social_connections')
        .upsert(
          {
            // Workspace connections use the workspace owner as their stable DB key.
            // This prevents a second staff operator from creating a duplicate binding.
            publisher_id: workspaceOwnerId ?? user.id,
            client_workspace_id: workspaceContext?.workspaceId ?? null,
            platform,
            connected: true,
            platform_user_id: account.platform_user_id || null,
            platform_username: account.platform_username || null,
            postforme_account_id: account.id,
            connected_at: new Date().toISOString(),
          },
          { onConflict: SOCIAL_CONNECTION_CONFLICT }
        )
    }

    if (lastConnectedPlatform) {
      settingsUrl.searchParams.set(lastConnectedPlatform, 'connected')
    }

    return redirectAndClear(settingsUrl)
  } catch (error) {
    console.error('Social callback error:', error)
    settingsUrl.searchParams.set('error', 'callback_failed')
    return redirectAndClear(settingsUrl)
  }
}

/** Map Post for Me platform names to our internal platform IDs. */
function mapPfmPlatform(pfmPlatform: string): string | null {
  const map: Record<string, string> = {
    youtube: 'youtube',
    tiktok: 'tiktok',
    facebook: 'facebook',
    instagram: 'instagram',
    linkedin: 'linkedin',
    twitter: 'x',
    x: 'x',
  }
  return map[pfmPlatform.toLowerCase()] ?? null
}
