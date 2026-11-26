import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getAccount } from '@/lib/social/postforme-client'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import {
  FACEBOOK_CHOOSE_ONE_PAGE_ERROR,
  SOCIAL_CONNECTION_CONFLICT,
  alreadyOnPostformeErrorCode,
  alreadyOnPostformeErrorFromProvider,
  singleDestinationErrorCode,
  singleDestinationNote,
} from '@/lib/social/connection-scope'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import {
  clearWorkspaceConnectContext,
  readWorkspaceConnectContext,
  resolveConnectReturnUrl,
} from '@/lib/social/workspace-connect-context'
import { checkGuestConnector } from '@/lib/workspace/guest-own-account'

function redirectAndClear(url: URL) {
  const response = NextResponse.redirect(url)
  clearWorkspaceConnectContext(response)
  return response
}

const MAX_CALLBACK_ACCOUNT_IDS = 50
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

function readCallbackAccountIds(searchParams: URLSearchParams, key: string): string[] | null {
  const values = searchParams.getAll(key)
  if (values.length === 0) return []

  const ids = [...new Set(values.flatMap((value) => value.split(',')).map((id) => id.trim()))]
  if (
    ids.length === 0
    || ids.length > MAX_CALLBACK_ACCOUNT_IDS
    || ids.some((id) => !ACCOUNT_ID_PATTERN.test(id))
  ) {
    return null
  }
  return ids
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
    // Personal dashboard connect stays review-only (ENG-925). Mission Control connect
    // (ENG-1017) is allowed for an allowlist user on their own client — `resolveWorkspaceActor`
    // below is the gate for that path.
    if (!workspaceContext) {
      const externalDenial = await forbidExternalUser(user.id)
      if (externalDenial) {
        settingsUrl.searchParams.set('error', externalDenial.status === 503 ? 'try_again' : 'limited_access')
        return redirectAndClear(settingsUrl)
      }
    }

    const callbackSucceeded = req.nextUrl.searchParams.get('isSuccess')
    const callbackError = req.nextUrl.searchParams.get('error')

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
      // ENG-2365: checked again here, where the account is bound.
      const guest = await checkGuestConnector(actor)
      if (guest !== 'clear') {
        settingsUrl.searchParams.set('error', guest === 'unknown' ? 'try_again' : 'limited_access')
        return redirectAndClear(settingsUrl)
      }
      workspaceOwnerId = actor.workspace.created_by
      externalId = `workspace:${workspaceContext.workspaceId}`
    }

    const providerPlatform = mapPfmPlatform(req.nextUrl.searchParams.get('provider') ?? '')
    const expectedPlatform = connectContext?.platform ?? providerPlatform
    const accountIds = readCallbackAccountIds(req.nextUrl.searchParams, 'accountIds')
    const failedAccountIds = readCallbackAccountIds(req.nextUrl.searchParams, 'failedAccountIds')
    // Post for Me sometimes reports an already-linked page as a failure, or as
    // isSuccess=false, instead of as the account we asked for. Look those ids up
    // before any generic "connection failed" so the operator hears why.
    const genericFailure = callbackSucceeded === 'false'
      || !!callbackError
      || !expectedPlatform
      || !accountIds
      || !failedAccountIds
      || accountIds.length === 0
      || failedAccountIds.length > 0
    // ENG-2436: a refused connect left no trace, so the cause of a wrong "already connected"
    // could not be told apart. One line per callback: no tokens, no other person's ids.
    const trace = {
      host: req.nextUrl.host,
      hadConnectContext: !!connectContext,
      workspaceScoped: !!workspaceContext,
      provider: providerPlatform,
      expectedPlatform,
      isSuccess: callbackSucceeded,
      providerError: callbackError ? callbackError.slice(0, 200) : null,
      accountCount: accountIds?.length ?? null,
      failedCount: failedAccountIds?.length ?? null,
    }
    console.info('[social-callback] received', trace)
    if (genericFailure && expectedPlatform) {
      const namedIds = [...new Set([...(accountIds ?? []), ...(failedAccountIds ?? [])])]
      if (await findAlreadyOnPostforme(namedIds, expectedPlatform, externalId)) {
        console.warn('[social-callback] refused: an account came back under another owner', trace)
        settingsUrl.searchParams.set('error', alreadyOnPostformeErrorCode(expectedPlatform))
        return redirectAndClear(settingsUrl)
      }
    }

    if (callbackSucceeded === 'false' || callbackError) {
      const alreadyConnected = callbackError
        ? alreadyOnPostformeErrorFromProvider(callbackError, expectedPlatform)
        : null
      console.warn('[social-callback] refused: Post for Me reported a failure', { ...trace, alreadyConnected: !!alreadyConnected })
      settingsUrl.searchParams.set('error', alreadyConnected || callbackError || 'connection_cancelled')
      return redirectAndClear(settingsUrl)
    }

    if (!expectedPlatform || !accountIds || !failedAccountIds || accountIds.length === 0) {
      settingsUrl.searchParams.set('error', 'no_account_found')
      return redirectAndClear(settingsUrl)
    }

    if (failedAccountIds.length > 0) {
      settingsUrl.searchParams.set('error', singleDestinationRefusal(expectedPlatform) ?? 'connection_incomplete')
      return redirectAndClear(settingsUrl)
    }

    // Callback ids identify this exact OAuth attempt. Each account is then fetched
    // server-side and checked against the external_id ownership boundary before use.
    const fetchedAccounts = await Promise.all(accountIds.map((accountId) => getAccount(accountId)))
    const accounts = fetchedAccounts.filter((account, index) => {
      if (account.id !== accountIds[index]) return false
      if (account.external_id !== externalId) return false
      if (account.status === 'disconnected') return false
      return mapPfmPlatform(account.platform) === expectedPlatform
    })

    if (accounts.length !== fetchedAccounts.length) {
      // The upstream connection succeeded (Post for Me redirected here with
      // account ids) but nothing matched the identity we looked under. The
      // usual cause is a lost connect context: without it a workspace connect
      // is searched for under the operator's user id rather than
      // `workspace:<id>`, so a genuinely connected client account reads as
      // "Not connected" on the Connectors page. Log what we searched for —
      // otherwise the only symptom is a card that never flips.
      const alreadyConnected = fetchedAccounts.some((account, index) => {
        if (account.id !== accountIds[index]) return false
        if (account.status === 'disconnected') return false
        if (mapPfmPlatform(account.platform) !== expectedPlatform) return false
        return account.external_id !== externalId
      })
      console.error('[social-callback] connected upstream but nothing matched', {
        searchedExternalId: externalId,
        hadConnectContext: !!connectContext,
        workspaceScoped: !!workspaceContext,
        alreadyConnected,
        accountIdsFromProvider: req.nextUrl.searchParams.get('accountIds'),
      })
      settingsUrl.searchParams.set(
        'error',
        alreadyConnected ? alreadyOnPostformeErrorCode(expectedPlatform) : 'no_account_found',
      )
      return redirectAndClear(settingsUrl)
    }

    // More than one destination came back. There is exactly ONE row per (publisher, workspace,
    // platform) to put it in, so the loop below would upsert each account over the last on the same
    // conflict key and silently bind an ARBITRARY one — the account that happened to be fetched
    // last. Refusing and naming the fix is the only honest option: a wrong Page bound without a
    // word is far worse than a connection that did not complete.
    const refusal = accounts.length > 1 ? singleDestinationRefusal(expectedPlatform) : null
    if (refusal) {
      settingsUrl.searchParams.set('error', refusal)
      return redirectAndClear(settingsUrl)
    }

    // Sync the user's own connected accounts into social_connections
    const serviceClient = await createServiceClient()
    let lastConnectedPlatform = ''

    for (const account of accounts) {
      if (account.status === 'disconnected') continue

      const platform = mapPfmPlatform(account.platform)
      if (!platform) continue

      const { error: upsertError } = await serviceClient
        .from('social_connections')
        .upsert(
          {
            // Workspace connections use the workspace owner as their stable DB key.
            // This prevents a second staff operator from creating a duplicate binding.
            publisher_id: workspaceOwnerId ?? user.id,
            client_workspace_id: workspaceContext?.workspaceId ?? null,
            platform,
            connected: true,
            platform_user_id: account.user_id ?? account.platform_user_id ?? null,
            platform_username: account.username ?? account.platform_username ?? null,
            postforme_account_id: account.id,
            connected_at: new Date().toISOString(),
          },
          { onConflict: SOCIAL_CONNECTION_CONFLICT }
        )
      if (upsertError) throw upsertError

      lastConnectedPlatform = platform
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

/**
 * The error code for a platform that can only hold one destination, or null for one that has no
 * multi-select consent screen (YouTube, TikTok, X) — those keep the generic incomplete-connection
 * path rather than being told to pick one of something they were never offered.
 */
function singleDestinationRefusal(platform: string): string | null {
  if (platform === 'facebook') return FACEBOOK_CHOOSE_ONE_PAGE_ERROR
  return singleDestinationNote(platform) ? singleDestinationErrorCode(platform) : null
}

/** Map Post for Me platform names to our internal platform IDs. */
async function findAlreadyOnPostforme(
  ids: string[],
  expectedPlatform: string,
  externalId: string,
): Promise<boolean> {
  if (ids.length === 0) return false
  const fetched = await Promise.all(ids.map(async (id) => {
    try {
      return await getAccount(id)
    } catch {
      return null
    }
  }))
  return fetched.some((account, index) => {
    if (!account || account.id !== ids[index]) return false
    if (account.status === 'disconnected') return false
    if (mapPfmPlatform(account.platform) !== expectedPlatform) return false
    return account.external_id !== externalId
  })
}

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
