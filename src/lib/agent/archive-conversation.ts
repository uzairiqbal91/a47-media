import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-119 (plan 2026-07-25-002, U6) — archive / unarchive a workspace chat.
 *
 * Archive is a VISIBILITY change, never a delete (R17): the `agent_conversations` row and every
 * `agent_messages` row under it are retained, the chat stays readable, and it stays searchable
 * (PR3 returns archived hits with a flag rather than hiding them). All that changes is which list
 * it appears in — the conversations route filters `archived_at IS NULL` by default and inverts that
 * under `?archived=1`.
 *
 * Both columns are server-managed at the database level (the `agent_conversations_block_attribution
 * _writes` trigger, migration 20260725_agent_conversations_archive.sql): a workspace owner cannot
 * PATCH them through PostgREST, so these helpers — running on the `resolveWorkspaceActor`
 * service-role client — are the ONLY way they ever move.
 *
 * Shaped after `src/lib/clients/archive-workspace.ts`: read first to tell `not_found` from
 * `already_archived`, then a CAS UPDATE. Two differences that matter here:
 *
 *  1. Every read and every write is scoped by `workspace_id` as well as the conversation id, so a
 *     conversation id lifted from ANOTHER workspace resolves to `not_found` instead of being
 *     writable through a route that only verified the workspace.
 *  2. `archived_by` is set in the SAME statement as `archived_at` (R11) — the pair is never written
 *     apart, which is also what the one-directional CHECK constraint assumes.
 */

/**
 * A conversation id that is not a UUID cannot match any row, but PostgREST rejects it at parse time
 * (`22P02 invalid input syntax for type uuid`) rather than returning zero rows — which the read-error
 * branch below would turn into a thrown 500. A non-existent id and a malformed id are the same
 * outcome to the caller, so both resolve to `not_found`.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ArchiveConversationResult =
  | { status: 'ok'; conversationId: string; archivedAt: string }
  | { status: 'not_found' }
  | { status: 'already_archived' }

export type UnarchiveConversationResult =
  | { status: 'ok'; conversationId: string; unarchivedAt: string }
  | { status: 'not_found' }
  | { status: 'not_archived' }

interface ConversationArchiveRow {
  id: string
  archived_at: string | null
}

export async function archiveConversation(
  client: SupabaseClient,
  params: { workspaceId: string; conversationId: string; actorUserId: string },
): Promise<ArchiveConversationResult> {
  if (!UUID_RE.test(params.conversationId)) return { status: 'not_found' }

  const { data: row, error: readErr } = await client
    .from('agent_conversations')
    .select('id, archived_at')
    .eq('id', params.conversationId)
    .eq('workspace_id', params.workspaceId)
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `archiveConversation: failed to read ${params.conversationId}: ${readErr.message}`,
    )
  }
  if (!row) return { status: 'not_found' }
  if ((row as ConversationArchiveRow).archived_at) return { status: 'already_archived' }

  const now = new Date().toISOString()
  // `.is('archived_at', null)` makes this a compare-and-swap: a concurrent archiver who got here
  // first left the row with a non-null `archived_at`, so this UPDATE matches zero rows.
  // `.select('id')` returns the affected rows, which is how we tell "we won the race" (one row)
  // from "someone else won" (empty). Without it the loser would silently overwrite `archived_by`
  // — replacing the real archiver's name with a bystander's on a chat they didn't retire, which is
  // exactly the audit lie the server-managed column exists to prevent.
  const { data: updated, error: updateErr } = await client
    .from('agent_conversations')
    .update({ archived_at: now, archived_by: params.actorUserId })
    .eq('id', params.conversationId)
    .eq('workspace_id', params.workspaceId)
    .is('archived_at', null)
    .select('id')

  if (updateErr) {
    throw new Error(
      `archiveConversation: failed to set archived_at on ${params.conversationId}: ${updateErr.message}`,
    )
  }
  if (!updated || updated.length === 0) {
    // Lost the race between the read and the UPDATE — the winner owns the attribution.
    return { status: 'already_archived' }
  }

  return { status: 'ok', conversationId: params.conversationId, archivedAt: now }
}

/**
 * Restore an archived chat. Takes no actor: there is no `unarchived_by` column to stamp — the schema
 * records WHO retired a chat, and un-retiring it erases that record rather than adding a second one.
 * The caller is still authorized (R13) before reaching here; the asymmetry is in the audit surface,
 * not the gate.
 */
export async function unarchiveConversation(
  client: SupabaseClient,
  params: { workspaceId: string; conversationId: string },
): Promise<UnarchiveConversationResult> {
  if (!UUID_RE.test(params.conversationId)) return { status: 'not_found' }

  const { data: row, error: readErr } = await client
    .from('agent_conversations')
    .select('id, archived_at')
    .eq('id', params.conversationId)
    .eq('workspace_id', params.workspaceId)
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `unarchiveConversation: failed to read ${params.conversationId}: ${readErr.message}`,
    )
  }
  if (!row) return { status: 'not_found' }
  if (!(row as ConversationArchiveRow).archived_at) return { status: 'not_archived' }

  // Mirror the CAS. Both columns are cleared TOGETHER: leaving `archived_by` behind on an active row
  // would violate the one-directional CHECK (attribution without an act) and, worse, would make the
  // next archive look like it was done by whoever archived it last time.
  const { data: updated, error: updateErr } = await client
    .from('agent_conversations')
    .update({ archived_at: null, archived_by: null })
    .eq('id', params.conversationId)
    .eq('workspace_id', params.workspaceId)
    .not('archived_at', 'is', null)
    .select('id')

  if (updateErr) {
    throw new Error(
      `unarchiveConversation: failed to clear archived_at on ${params.conversationId}: ${updateErr.message}`,
    )
  }
  if (!updated || updated.length === 0) {
    return { status: 'not_archived' }
  }

  return {
    status: 'ok',
    conversationId: params.conversationId,
    unarchivedAt: new Date().toISOString(),
  }
}
