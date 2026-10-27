/**
 * Bind a Postiz integration id onto `social_connections.postforme_account_id`.
 *
 * Postiz has no Newsroom-style `external_id=workspace:{id}`. The Public API
 * lists every channel on the one org that owns the API key. We store the
 * integration id on our row and refuse to steal one already bound to another
 * tenant. Customer groups exist in Postiz but are not wired here.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { SOCIAL_CONNECTION_CONFLICT } from '@/lib/social/connection-scope'
import {
  listIntegrations,
  postizMatchesPlatform,
  type PostizIntegration,
} from '@/lib/social/postiz-client'

export type PostizConnectScope = {
  publisherId: string
  workspaceId: string | null
  platform: string
}

export type PostizCompleteResult =
  | { ok: true; integrationId: string; username: string | null }
  | { ok: false; error: 'no_account_found' | 'choose_one' | 'already_bound_elsewhere' }

/** One platform's ids fit in the connect cookie. More than this refuses the connect. */
export const POSTIZ_SEEN_INTEGRATION_CAP = 40

interface BoundRow {
  postforme_account_id: string | null
  publisher_id: string
  client_workspace_id: string | null
}

function sameScope(row: BoundRow, scope: PostizConnectScope): boolean {
  if (row.publisher_id !== scope.publisherId) return false
  return (row.client_workspace_id ?? null) === (scope.workspaceId ?? null)
}

export function pickPostizIntegration(
  integrations: PostizIntegration[],
  bound: BoundRow[],
  scope: PostizConnectScope,
  seenIntegrationIds: readonly string[],
): PostizCompleteResult {
  const matching = integrations.filter(
    (row) => !row.disabled && postizMatchesPlatform(row.identifier, scope.platform),
  )
  if (matching.length === 0) return { ok: false, error: 'no_account_found' }

  const alreadyHere = matching.find((row) =>
    bound.some((b) => b.postforme_account_id === row.id && sameScope(b, scope)),
  )
  if (alreadyHere) {
    return {
      ok: true,
      integrationId: alreadyHere.id,
      username: alreadyHere.profile ?? alreadyHere.name ?? null,
    }
  }

  const seen = new Set(seenIntegrationIds)
  const takenElsewhere = new Set(
    bound
      .filter((row) => row.postforme_account_id && !sameScope(row, scope))
      .map((row) => row.postforme_account_id as string),
  )
  // Only a channel that appeared after Connect was clicked can be bound.
  // A channel that was already on the Postiz org stays unbound.
  const fresh = matching.filter((row) => !seen.has(row.id) && !takenElsewhere.has(row.id))
  if (fresh.length === 0) {
    const unseenTaken = matching.some((row) => !seen.has(row.id) && takenElsewhere.has(row.id))
    return unseenTaken
      ? { ok: false, error: 'already_bound_elsewhere' }
      : { ok: false, error: 'no_account_found' }
  }
  if (fresh.length > 1) return { ok: false, error: 'choose_one' }

  return {
    ok: true,
    integrationId: fresh[0].id,
    username: fresh[0].profile ?? fresh[0].name ?? null,
  }
}

export async function seenPostizIntegrationIds(platform: string): Promise<string[]> {
  const integrations = await listIntegrations()
  return integrations
    .filter((row) => postizMatchesPlatform(row.identifier, platform))
    .map((row) => row.id)
}

export async function completePostizConnection(
  service: SupabaseClient,
  scope: PostizConnectScope,
  seenIntegrationIds: readonly string[],
): Promise<PostizCompleteResult> {
  const [integrations, { data, error }] = await Promise.all([
    listIntegrations(),
    service
      .from('social_connections')
      .select('postforme_account_id, publisher_id, client_workspace_id')
      .not('postforme_account_id', 'is', null),
  ])
  if (error) throw error

  const picked = pickPostizIntegration(integrations, (data ?? []) as BoundRow[], scope, seenIntegrationIds)
  if (!picked.ok) return picked

  const { error: upsertError } = await service.from('social_connections').upsert(
    {
      publisher_id: scope.publisherId,
      client_workspace_id: scope.workspaceId,
      platform: scope.platform,
      connected: true,
      platform_user_id: picked.integrationId,
      platform_username: picked.username,
      postforme_account_id: picked.integrationId,
      connected_at: new Date().toISOString(),
    },
    { onConflict: SOCIAL_CONNECTION_CONFLICT },
  )
  if (upsertError) throw upsertError

  const { data: holders, error: holderError } = await service
    .from('social_connections')
    .select('postforme_account_id, publisher_id, client_workspace_id')
    .eq('postforme_account_id', picked.integrationId)
  if (holderError) throw holderError
  const takenByOther = ((holders ?? []) as BoundRow[]).some((row) => !sameScope(row, scope))
  if (!takenByOther) return picked

  let revert = service
    .from('social_connections')
    .update({
      connected: false,
      connected_at: null,
      postforme_account_id: null,
      platform_user_id: null,
      platform_username: null,
    })
    .eq('platform', scope.platform)
    .eq('publisher_id', scope.publisherId)
    .eq('postforme_account_id', picked.integrationId)
  revert = scope.workspaceId
    ? revert.eq('client_workspace_id', scope.workspaceId)
    : revert.is('client_workspace_id', null)
  const { error: revertError } = await revert
  if (revertError) throw revertError
  return { ok: false, error: 'already_bound_elsewhere' }
}
