import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { accountUsedElsewhere, DISCONNECT_UNREADABLE_MESSAGE, isMoreThanOneRow } from '@/lib/social/connection-ownership'
import { disconnectProviderAccount } from '@/lib/social/disconnect-provider-account'
import { VALID_SOCIAL_PLATFORMS } from '@/lib/social/posting-registry'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestConnector } from '@/lib/workspace/guest-own-account'

async function getActor(workspaceId: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) } as const
  return { actor } as const
}

/** Return workspace-scoped connector status. Provider account ids stay server-side. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const result = await getActor(workspaceId)
    if ('response' in result) return result.response

    const { data, error } = await result.actor.client
      .from('social_connections')
      .select('platform, connected, connected_at, platform_username')
      .eq('client_workspace_id', workspaceId)

    if (error) throw error
    return NextResponse.json({ success: true, connections: data ?? [] })
  } catch (error) {
    console.error('[workspace social connector GET]', error)
    return NextResponse.json({ error: 'Failed to load social connections' }, { status: 500 })
  }
}

/** Disconnect exactly one workspace-bound Post for Me account. */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const result = await getActor(workspaceId)
    if ('response' in result) return result.response
    const { actor } = result
    const guestDenial = guestCheckResponse(await checkGuestConnector(actor))
    if (guestDenial) return guestDenial

    const body = await req.json().catch(() => ({}))
    const platform = typeof body.platform === 'string' ? body.platform : ''
    if (!VALID_SOCIAL_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: 'A valid platform is required' }, { status: 400 })
    }

    const { data: connection, error: readError } = await result.actor.client
      .from('social_connections')
      .select('id, postforme_account_id')
      .eq('client_workspace_id', workspaceId)
      .eq('platform', platform)
      .maybeSingle()
    if (isMoreThanOneRow(readError)) {
      return NextResponse.json(
        { error: 'More than one account is saved for this client. Nothing was disconnected. Ask A47 to remove the extra one.' },
        { status: 409 },
      )
    }
    if (readError) throw readError

    // ENG-2382: never revoke an account another connection still posts through. When that cannot be read,
    // nothing changes: clearing our row would lose the account id while the vendor stays connected.
    const usedElsewhere = connection?.postforme_account_id
      ? await accountUsedElsewhere(result.actor.client, connection.postforme_account_id, connection.id)
      : false
    if (usedElsewhere === null) {
      return NextResponse.json({ error: DISCONNECT_UNREADABLE_MESSAGE }, { status: 503 })
    }
    if (connection?.postforme_account_id && !usedElsewhere) {
      try {
        await disconnectProviderAccount(connection.postforme_account_id)
      } catch (error) {
        // Log but don't fail — still mark as disconnected locally, matching
        // /api/social/disconnect. A provider outage must not leave the client
        // showing "Connected" with no way for the operator to clear it.
        console.error('[workspace social connector DELETE] Post for Me disconnect error:', error)
      }
    }

    if (connection?.id) {
      const { error: updateError } = await result.actor.client
        .from('social_connections')
        .update({
          connected: false,
          connected_at: null,
          postforme_account_id: null,
        })
        .eq('id', connection.id)
      if (updateError) throw updateError
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[workspace social connector DELETE]', error)
    return NextResponse.json({ error: 'Failed to disconnect social account' }, { status: 500 })
  }
}
