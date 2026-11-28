import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAccount, type SocialAccount } from '@/lib/social/postforme-client'
import {
  connectAccountName,
  connectAccountVerdict,
  saveSocialConnection,
} from '@/lib/social/connect-accounts'
import {
  clearConnectChoice,
  readConnectChoice,
  type ConnectChoice,
} from '@/lib/social/workspace-connect-context'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  type WorkspaceActorSession,
} from '@/lib/workspace/resolve-workspace-actor'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestConnector } from '@/lib/workspace/guest-own-account'

/**
 * ENG-2436: finish a brand connect that brought back several usable accounts by picking ONE.
 *
 * The callback offered the accounts in a signed cookie (`setConnectChoice`). Here every step is
 * checked again on the server: the same person, this brand, the actor re-authorized like the
 * callback (`resolveWorkspaceActor`, guest check), the id one the callback offered, and the account
 * re-read from Post for Me (this brand's external id, live, the right platform). Only the server
 * writes `social_connections` (ENG-2382). Accounts another brand uses were never offered.
 */

const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

type Authorized = { choice: ConnectChoice; actor: WorkspaceActorSession }

async function authorize(req: NextRequest, workspaceId: string): Promise<Authorized | Response> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const choice = readConnectChoice(req)
  if (!choice || choice.userId !== user.id || choice.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) {
    return NextResponse.json({ error: 'stale_choice' }, { status: 409 })
  }

  const actor = await resolveWorkspaceActor(choice.workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const guestDenial = guestCheckResponse(await checkGuestConnector(actor))
  if (guestDenial) return guestDenial
  return { choice, actor }
}

async function readUsable(choice: ConnectChoice, accountId: string): Promise<SocialAccount | null | 'unreadable'> {
  let account: SocialAccount
  try {
    account = await getAccount(accountId)
  } catch {
    return 'unreadable'
  }
  const verdict = connectAccountVerdict(account, accountId, choice.platform, `workspace:${choice.workspaceId}`)
  return verdict === 'usable' ? account : null
}

/** The accounts still on offer, by their public names. */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const authorized = await authorize(req, workspaceId)
    if (authorized instanceof Response) return authorized
    const { choice } = authorized

    const read = await Promise.all(choice.accountIds.map((id) => readUsable(choice, id)))
    if (read.some((account) => account === 'unreadable')) {
      return NextResponse.json({ error: 'try_again' }, { status: 503 })
    }
    const options = read
      .filter((account): account is SocialAccount => !!account && account !== 'unreadable')
      .map((account) => ({ id: account.id, name: connectAccountName(account) ?? 'Unnamed account' }))
    return NextResponse.json({ platform: choice.platform, options })
  } catch (error) {
    console.error('[workspace social choose GET]', error)
    return NextResponse.json({ error: 'Failed to load the accounts' }, { status: 500 })
  }
}

/** Connect the one account the person picked. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const authorized = await authorize(req, workspaceId)
    if (authorized instanceof Response) return authorized
    const { choice, actor } = authorized

    const body = await req.json().catch(() => ({}))
    const accountId = typeof body?.accountId === 'string' ? body.accountId : ''
    if (!ACCOUNT_ID_PATTERN.test(accountId) || !choice.accountIds.includes(accountId)) {
      console.warn('[social-choose] refused: not an account this connect offered', { platform: choice.platform })
      return NextResponse.json({ error: 'not_offered' }, { status: 400 })
    }

    const account = await readUsable(choice, accountId)
    if (account === 'unreadable') return NextResponse.json({ error: 'try_again' }, { status: 503 })
    if (!account) {
      console.warn('[social-choose] refused: the account is no longer this brand\'s', { platform: choice.platform })
      return NextResponse.json({ error: 'not_usable' }, { status: 409 })
    }

    await saveSocialConnection(actor.client, {
      publisherId: actor.workspace.created_by,
      workspaceId: choice.workspaceId,
      platform: choice.platform,
      account,
    })
    console.info('[social-choose] connected', { platform: choice.platform, offered: choice.accountIds.length })
    const response = NextResponse.json({
      success: true,
      platform: choice.platform,
      username: connectAccountName(account),
    })
    clearConnectChoice(response)
    return response
  } catch (error) {
    console.error('[workspace social choose POST]', error)
    return NextResponse.json({ error: 'Failed to connect the account' }, { status: 500 })
  }
}
