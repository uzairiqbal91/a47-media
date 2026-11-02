import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { providerSaysAccountMissing } from '@/lib/social/post-helpers'
import { collectStalePlatforms, extractPfmError, getAccount, listAccounts } from '@/lib/social/postforme-client'

/** One short read. The sheet already shows saved accounts and must not wait on retries. */
const HEALTH_READ = { timeoutMs: 4_000, retry: false }

/**
 * GET /api/social/connections/health
 *
 * Personal connections only. Compares stored Post for Me account ids with a
 * provider list/status and returns platform names that should offer Reconnect.
 * Does not write `social_connections` and does not call disconnect or post.
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  // Service role bypasses RLS, so this publisher filter is the authorization.
  const { data, error } = await service
    .from('social_connections')
    .select('platform, connected, postforme_account_id')
    .eq('publisher_id', user.id)
    .is('client_workspace_id', null)
    .eq('connected', true)

  if (error || !process.env.POSTFORME_API_KEY?.trim()) {
    return NextResponse.json({ reconnect: [] }, { headers: { 'Cache-Control': 'no-store' } })
  }

  try {
    // Match the stored id against the project list. An external_id filter would
    // hide a live account that Post for Me still has under a different label.
    const accounts = await listAccounts(undefined, HEALTH_READ)
    const reconnect = await collectStalePlatforms(data ?? [], accounts, async accountId => {
      try {
        return await getAccount(accountId, HEALTH_READ)
      } catch (lookupError) {
        const pfm = extractPfmError(lookupError)
        if (pfm && providerSaysAccountMissing(pfm.message, pfm.status)) return null
        return undefined
      }
    })
    return NextResponse.json({ reconnect }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ reconnect: [] }, { headers: { 'Cache-Control': 'no-store' } })
  }
}
