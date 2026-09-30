import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { disconnectAccount } from '@/lib/social/postforme-client'
import { VALID_SOCIAL_PLATFORMS } from '@/lib/social/posting-registry'

async function getActor(workspaceId: string, readOnly = false) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  }
  // Only the read path (GET) lets an external Mission Control viewer look (ENG-914).
  const actor = readOnly
    ? await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
    : await resolveWorkspaceActor(workspaceId, user.id)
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
    const result = await getActor(workspaceId, true)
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
    {
      const capabilityDenial = await forbidIfExternal(result.actor.client, result.actor.actorUserId)
      if (capabilityDenial) return capabilityDenial
    }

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
    if (readError) throw readError

    if (connection?.postforme_account_id) {
      try {
        await disconnectAccount(connection.postforme_account_id)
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
