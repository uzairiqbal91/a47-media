import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { accountUsedElsewhere, DISCONNECT_UNREADABLE_MESSAGE } from '@/lib/social/connection-ownership'
import { disconnectProviderAccount } from '@/lib/social/disconnect-provider-account'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

/**
 * DELETE /api/social/disconnect
 *
 * Disconnect a social account. Calls Post for Me to revoke the connection,
 * then updates social_connections to mark it as disconnected.
 */
export async function DELETE(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const { platform } = await req.json()
    if (!platform) {
      return NextResponse.json({ error: 'Platform is required' }, { status: 400 })
    }

    // Look up the postforme_account_id from social_connections
    const serviceClient = await createServiceClient()
    const { data: connection } = await serviceClient
      .from('social_connections')
      .select('id, postforme_account_id')
      .eq('publisher_id', user.id)
      .eq('platform', platform)
      .is('client_workspace_id', null)
      .maybeSingle()

    // ENG-2382: never revoke an account another connection still posts through. When that cannot be read,
    // nothing changes: clearing our row would lose the account id while the vendor stays connected.
    const usedElsewhere = connection?.postforme_account_id
      ? await accountUsedElsewhere(serviceClient, connection.postforme_account_id, connection.id)
      : false
    if (usedElsewhere === null) {
      return NextResponse.json({ error: DISCONNECT_UNREADABLE_MESSAGE }, { status: 503 })
    }

    // Disconnect from Post for Me if we have an account ID
    if (connection?.postforme_account_id && !usedElsewhere) {
      try {
        await disconnectProviderAccount(connection.postforme_account_id)
      } catch (error) {
        // Log but don't fail — still mark as disconnected locally
        console.error('Post for Me disconnect error:', error)
      }
    }

    // Mark as disconnected in our database
    await serviceClient
      .from('social_connections')
      .update({
        connected: false,
        connected_at: null,
        postforme_account_id: null,
      })
      .eq('publisher_id', user.id)
      .eq('platform', platform)
      .is('client_workspace_id', null)

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Social disconnect error:', error)
    return NextResponse.json({ error: 'Disconnect failed' }, { status: 500 })
  }
}
