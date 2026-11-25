/**
 * ENG-2382: is this `social_connections` row really the one to post through?
 *
 * Rows are written by the server only (`20261125_04`), and it always stores a workspace connection under
 * the workspace's owner. Publishing looks a connection up by workspace with full access, so it asks again
 * here before anything is claimed or sent:
 *
 *   - a workspace connection belongs to the workspace's owner, or to staff;
 *   - its account is not also connected by a different person. Staff may share one between workspaces.
 *
 * A row that fails is refused, never skipped for another one. What cannot be read is never an `ok`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { loadStaffIds } from '@/lib/usage/workspace-payer'

export type PostingConnection = { id: string; publisher_id: string; postforme_account_id: string }

export type ConnectionVerdict = 'ok' | 'not_workspace_owner' | 'account_in_use' | 'unreadable'

export async function verifyPostingConnection(
  service: SupabaseClient,
  input: { connection: PostingConnection; workspaceId: string | null; platform: string },
): Promise<ConnectionVerdict> {
  const { connection, workspaceId, platform } = input
  let verdict: ConnectionVerdict
  try {
    verdict = await decide(service, connection, workspaceId)
  } catch (error) {
    console.error('[social] connection check threw', connection.id, error instanceof Error ? error.message : error)
    return 'unreadable'
  }
  if (verdict === 'not_workspace_owner' || verdict === 'account_in_use') {
    console.error('[social] connection refused', { connectionId: connection.id, platform, workspaceId, verdict })
    await reportOpsAlert(service, {
      kind: 'social_connection_refused',
      dedupeKey: connection.id,
      message: verdict === 'not_workspace_owner'
        ? 'A post was refused: its social connection does not belong to the workspace owner or staff.'
        : 'A post was refused: its social account is also connected by a different person.',
      context: { connectionId: connection.id, publisherId: connection.publisher_id, workspaceId, platform, verdict },
    })
  }
  return verdict
}

async function decide(
  service: SupabaseClient,
  connection: PostingConnection,
  workspaceId: string | null,
): Promise<ConnectionVerdict> {
  if (workspaceId) {
    const { data: workspace, error } = await service
      .from('client_workspaces')
      .select('created_by')
      .eq('id', workspaceId)
      .maybeSingle()
    if (error || !workspace) return 'unreadable'
    if (workspace.created_by !== connection.publisher_id
      && !(await loadStaffIds(service, [connection.publisher_id])).has(connection.publisher_id)) {
      return 'not_workspace_owner'
    }
  }

  const { data: holders, error: holderError } = await service
    .from('social_connections')
    .select('publisher_id')
    .eq('postforme_account_id', connection.postforme_account_id)
    .eq('connected', true)
    .neq('publisher_id', connection.publisher_id)
  if (holderError || !holders) return 'unreadable'
  if (holders.length === 0) return 'ok'
  const people = [connection.publisher_id, ...holders.map((row) => row.publisher_id as string)]
  const staff = await loadStaffIds(service, people)
  return people.every((id) => staff.has(id)) ? 'ok' : 'account_in_use'
}

/** What the person posting is told. Null when the connection may be used. */
export function connectionRefusalMessage(verdict: ConnectionVerdict, platformName: string): string | null {
  switch (verdict) {
    case 'ok':
      return null
    case 'not_workspace_owner':
      return `${platformName} has to be connected again for this client before it can post. Nothing was posted.`
    case 'account_in_use':
      return `This ${platformName} account is also connected by somebody else, so nothing was posted. A47 staff have been told.`
    case 'unreadable':
      return 'Could not resolve the connected account.'
    default: {
      const never: never = verdict
      return never
    }
  }
}

/** Told when a disconnect could not check whether the account is shared. Nothing was changed. */
export const DISCONNECT_UNREADABLE_MESSAGE = 'This account could not be checked just now, so nothing was disconnected. Try again.'

/** PostgREST's answer when `maybeSingle` matches more than one row. */
export function isMoreThanOneRow(error: { code?: string } | null | undefined): boolean {
  return error?.code === 'PGRST116'
}

/**
 * Does another connection still use this account? Disconnecting one must not revoke it for the other.
 * Null when it could not be read: the caller changes nothing, on either side.
 */
export async function accountUsedElsewhere(
  service: SupabaseClient,
  accountId: string,
  connectionId: string,
): Promise<boolean | null> {
  try {
    const { data, error } = await service
      .from('social_connections')
      .select('id')
      .eq('postforme_account_id', accountId)
      .eq('connected', true)
      .neq('id', connectionId)
      .limit(1)
    if (error || !data) return null
    return data.length > 0
  } catch {
    return null
  }
}
