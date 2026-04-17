import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { disconnectAccount } from '@/lib/social/postforme-client'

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

    const { platform } = await req.json()
    if (!platform) {
      return NextResponse.json({ error: 'Platform is required' }, { status: 400 })
    }

    // LinkedIn: fall back to direct integration
    if (platform === 'linkedin') {
      const res = await fetch(new URL('/api/linkedin/disconnect', req.url), { method: 'DELETE' })
      const data = await res.json()
      return NextResponse.json(data, { status: res.status })
    }

    // X: fall back to direct integration (revokes token with Twitter, deletes from storage)
    if (platform === 'x') {
      const res = await fetch(new URL('/api/x/disconnect', req.url), {
        method: 'DELETE',
        headers: { cookie: req.headers.get('cookie') || '' },
      })
      const data = await res.json()
      return NextResponse.json(data, { status: res.status })
    }

    // Look up the postforme_account_id from social_connections
    const serviceClient = await createServiceClient()
    const { data: connection } = await serviceClient
      .from('social_connections')
      .select('postforme_account_id')
      .eq('publisher_id', user.id)
      .eq('platform', platform)
      .single()

    // Disconnect from Post for Me if we have an account ID
    if (connection?.postforme_account_id) {
      try {
        await disconnectAccount(connection.postforme_account_id)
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

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Social disconnect error:', error)
    return NextResponse.json({ error: 'Disconnect failed' }, { status: 500 })
  }
}
