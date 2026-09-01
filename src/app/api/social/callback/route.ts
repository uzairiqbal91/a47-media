import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listAccounts } from '@/lib/social/postforme-client'
import { SOCIAL_CONNECTION_CONFLICT } from '@/lib/social/connection-scope'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import {
  clearWorkspaceConnectContext,
  readWorkspaceConnectContext,
  resolveConnectReturnUrl,
} from '@/lib/social/workspace-connect-context'

function redirectAndClear(url: URL) {
  const response = NextResponse.redirect(url)
  clearWorkspaceConnectContext(response)
  return response
}

/**
 * GET /api/social/callback
 *
 * Post for Me redirects here after a user completes OAuth.
 * We sync the newly connected account from Post for Me into our
 * social_connections table, then send the operator back to the page they
 * started from (recorded in the connect-context cookie, since Post for Me's
 * Quickstart mode allows only one fixed project-level callback URL).
 *
 * Post for Me's redirect includes query params with account info.
 * We also check Post for Me's account list to find the newly connected account
 * and store the postforme_account_id.
 */
export async function GET(req: NextRequest) {
  const connectContext = readWorkspaceConnectContext(req)
  // Only a context that actually carries a workspace id binds to a workspace.
  // A personal connect now stores a context too (for `returnTo`), so presence
  // of the cookie is no longer the same question as workspace scope.
  const workspaceContext = connectContext?.workspaceId
    ? { workspaceId: connectContext.workspaceId, platform: connectContext.platform }
    : null
  const settingsUrl = resolveConnectReturnUrl(connectContext, req.url)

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
      if (!actor.ok) {
        // Clear the context before bailing out. Leaving it set means the very
        // next connect this user starts is still read as workspace-scoped and
        // gets bound to a workspace they are not authorized for.
        const denied = workspaceActorErrorResponse(actor)
        const response = new NextResponse(denied.body, {
          status: denied.status,
          headers: denied.headers,
        })
        clearWorkspaceConnectContext(response)
        return response
      }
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
      // The upstream connection succeeded (Post for Me redirected here with
      // account ids) but nothing matched the identity we looked under. The
      // usual cause is a lost connect context: without it a workspace connect
      // is searched for under the operator's user id rather than
      // `workspace:<id>`, so a genuinely connected client account reads as
      // "Not connected" on the Connectors page. Log what we searched for —
      // otherwise the only symptom is a card that never flips.
      console.error('[social-callback] connected upstream but nothing matched', {
        searchedExternalId: externalId,
        hadConnectContext: !!connectContext,
        workspaceScoped: !!workspaceContext,
        accountIdsFromProvider: req.nextUrl.searchParams.get('accountIds'),
      })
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
