import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getAccount, redactVendorLog, type SocialAccount } from '@/lib/social/postforme-client'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import {
  FACEBOOK_CHOOSE_ONE_PAGE_ERROR,
  TAKEN_ACCOUNT_PARAM,
  TAKEN_BRAND_PARAM,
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
  setConnectChoice,
} from '@/lib/social/workspace-connect-context'
import {
  connectAccountName,
  connectAccountVerdict,
  mapPfmPlatform,
  saveSocialConnection,
} from '@/lib/social/connect-accounts'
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
    // ENG-2436: a refused connect left no trace, so the cause of a wrong "already connected"
    // could not be told apart. One line per callback: no tokens, no other person's ids.
    const trace = {
      host: req.nextUrl.host,
      hadConnectContext: !!connectContext,
      workspaceScoped: !!workspaceContext,
      provider: providerPlatform,
      expectedPlatform,
      isSuccess: callbackSucceeded,
      // Post for Me's text names the account in the way, which may be another brand's: ids are cut.
      providerError: callbackError ? redactVendorLog(callbackError).replace(/\bspc_[A-Za-z0-9_-]+/g, 'spc_…').slice(0, 200) : null,
      accountCount: accountIds?.length ?? null,
      failedCount: failedAccountIds?.length ?? null,
    }
    console.info('[social-callback] received', trace)
    const finish = (outcome: string, extra: Record<string, unknown> = {}) => {
      console.info('[social-callback] outcome', { ...trace, outcome, ...extra })
      return redirectAndClear(settingsUrl)
    }

    // Every id the provider named is read back server-side. Post for Me sometimes reports an
    // already-linked page as a failure, or as isSuccess=false, instead of as the account we asked
    // for, so the failed ids are read too: the person hears why.
    const namedIds = [...new Set([...(accountIds ?? []), ...(failedAccountIds ?? [])])]
    const looked = expectedPlatform ? await lookUpAccounts(namedIds) : new Map<string, SocialAccount | null>()
    const verdictOf = (id: string) => connectAccountVerdict(looked.get(id) ?? null, id, expectedPlatform ?? '', externalId)
    // ENG-2436: LinkedIn in Page mode hands back every Page the person admins, including Pages
    // another brand already posts with. Those are skipped: never written, never disconnected.
    const takenIds = namedIds.filter((id) => verdictOf(id) === 'taken')
    const refuseTaken = async () => {
      console.warn('[social-callback] refused: an account came back under another owner', { ...trace, takenCount: takenIds.length })
      settingsUrl.searchParams.set('error', alreadyOnPostformeErrorCode(expectedPlatform ?? 'channel'))
      for (const name of takenIds.map((id) => connectAccountName(looked.get(id) ?? null)).filter(Boolean).slice(0, 3)) {
        settingsUrl.searchParams.append(TAKEN_ACCOUNT_PARAM, name as string)
      }
      const brand = takenIds.length === 1 ? await visibleBrandName(looked.get(takenIds[0]!) ?? null, user.id) : null
      if (brand) settingsUrl.searchParams.set(TAKEN_BRAND_PARAM, brand)
      return finish('taken', { takenCount: takenIds.length, brandNamed: !!brand })
    }

    // A failed account that is not another brand's is unexplained: it keeps the connect refused.
    const unexplainedFailure = (failedAccountIds ?? []).some((id) => verdictOf(id) !== 'taken')
    const onlyTakenInTheWay = takenIds.length > 0 && !unexplainedFailure
    // Post for Me's error text is explained only when it is its "External Id already exists"
    // refusal and the accounts it refused are taken. Any other error still refuses the connect.
    const providerAlreadyExists = callbackError
      ? alreadyOnPostformeErrorFromProvider(callbackError, expectedPlatform)
      : null
    const errorExplained = !callbackError || (!!providerAlreadyExists && onlyTakenInTheWay)

    if (callbackSucceeded === 'false' || !errorExplained) {
      if (onlyTakenInTheWay) return await refuseTaken()
      console.warn('[social-callback] refused: Post for Me reported a failure', { ...trace, alreadyConnected: !!providerAlreadyExists })
      settingsUrl.searchParams.set('error', providerAlreadyExists || callbackError || 'connection_cancelled')
      return finish('provider_failure', { alreadyConnected: !!providerAlreadyExists })
    }

    if (!expectedPlatform || !accountIds || !failedAccountIds || accountIds.length === 0) {
      if (onlyTakenInTheWay) return await refuseTaken()
      settingsUrl.searchParams.set('error', 'no_account_found')
      return finish('no_account_found')
    }

    // An account that failed for any reason but "another brand has it" is not explained, so the
    // connect stays refused as before rather than guessing which account the person wanted.
    if (unexplainedFailure) {
      settingsUrl.searchParams.set('error', singleDestinationRefusal(expectedPlatform) ?? 'connection_incomplete')
      return finish('failed_account')
    }

    // A returned account we could not read might be the one they wanted: try again, never guess.
    if (accountIds.some((id) => !looked.get(id))) {
      settingsUrl.searchParams.set('error', 'callback_failed')
      return finish('unreadable')
    }

    const usableIds = accountIds.filter((id) => verdictOf(id) === 'usable')
    if (accountIds.some((id) => verdictOf(id) === 'other')) {
      // The upstream connection succeeded but a returned account is disconnected, another
      // account than the id, or another platform. Bind nothing rather than guess.
      console.error('[social-callback] connected upstream but nothing matched', {
        hadConnectContext: !!connectContext,
        workspaceScoped: !!workspaceContext,
        usableCount: usableIds.length,
        takenCount: takenIds.length,
      })
      settingsUrl.searchParams.set('error', 'no_account_found')
      return finish('no_account_found')
    }

    if (usableIds.length === 0) return await refuseTaken()

    // More than one usable destination. There is exactly ONE row per (publisher, workspace,
    // platform), so binding them in a loop would keep an ARBITRARY one. A brand connect asks the
    // person which one (the server re-checks the pick); a personal connect has no picker and is
    // refused with the platform's note, as before.
    if (usableIds.length > 1) {
      if (workspaceContext) {
        settingsUrl.searchParams.set('choose', expectedPlatform)
        const response = finish('pick', { usableCount: usableIds.length, skippedTaken: takenIds.length })
        setConnectChoice(response, {
          userId: user.id,
          workspaceId: workspaceContext.workspaceId,
          platform: expectedPlatform,
          accountIds: usableIds,
        })
        return response
      }
      settingsUrl.searchParams.set('error', singleDestinationRefusal(expectedPlatform) ?? 'connection_incomplete')
      return finish('several_personal', { usableCount: usableIds.length })
    }

    await saveSocialConnection(await createServiceClient(), {
      publisherId: workspaceOwnerId ?? user.id,
      workspaceId: workspaceContext?.workspaceId ?? null,
      platform: expectedPlatform,
      account: looked.get(usableIds[0]!)!,
    })
    settingsUrl.searchParams.set(expectedPlatform, 'connected')
    return finish('connected', { skippedTaken: takenIds.length })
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

/** Each id read back from Post for Me; an unreadable one is null. */
async function lookUpAccounts(ids: string[]): Promise<Map<string, SocialAccount | null>> {
  const fetched = await Promise.all(ids.map(async (id) => {
    try {
      return await getAccount(id)
    } catch {
      return null
    }
  }))
  return new Map(ids.map((id, index) => [id, fetched[index] ?? null]))
}

const WORKSPACE_EXTERNAL_ID = /^workspace:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/**
 * The name of the brand that already posts with this account: only when Post for Me holds it for
 * that brand AND a live connection row of that brand uses it, and only when this person may open
 * that brand. A person's own (non-brand) connection is never named.
 */
async function visibleBrandName(account: SocialAccount | null, userId: string): Promise<string | null> {
  const workspaceId = account?.external_id?.match(WORKSPACE_EXTERNAL_ID)?.[1]
  if (!account || !workspaceId) return null
  try {
    const { data, error } = await (await createServiceClient())
      .from('social_connections')
      .select('id')
      .eq('postforme_account_id', account.id)
      .eq('client_workspace_id', workspaceId)
      .eq('connected', true)
      .limit(1)
    if (error || !data?.length) return null
    const actor = await resolveWorkspaceActor(workspaceId, userId)
    return actor.ok && actor.workspace.name ? actor.workspace.name : null
  } catch {
    return null
  }
}
