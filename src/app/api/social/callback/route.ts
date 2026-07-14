import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listAccounts } from '@/lib/social/postforme-client'
import { SOCIAL_CONNECTION_CONFLICT } from '@/lib/social/connection-scope'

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
  const settingsUrl = new URL('/dashboard/settings', req.url)
  settingsUrl.searchParams.set('tab', 'integrations')

  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      settingsUrl.searchParams.set('error', 'not_authenticated')
      return NextResponse.redirect(settingsUrl)
    }

    // Fetch accounts from Post for Me and scope to the current user.
    //
    // The Post for Me API key is tenant-wide, so `listAccounts()` returns
    // every account anyone has connected. We MUST filter by the `external_id`
    // we supplied at auth-url creation (user.id) — otherwise another user's
    // newly-connected account could be bound to this user's social_connections
    // row (cross-tenant account hijacking).
    const allAccounts = await listAccounts()
    const accounts = allAccounts.filter(a => a.external_id === user.id)

    if (accounts.length === 0) {
      settingsUrl.searchParams.set('error', 'no_account_found')
      return NextResponse.redirect(settingsUrl)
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
            publisher_id: user.id,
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

    return NextResponse.redirect(settingsUrl)
  } catch (error) {
    console.error('Social callback error:', error)
    settingsUrl.searchParams.set('error', 'callback_failed')
    return NextResponse.redirect(settingsUrl)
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
